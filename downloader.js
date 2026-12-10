// /download engine (Discord's main process). Loaded the first time /download is used, never at start-up.
// Fetches yt-dlp, ffmpeg/ffprobe and deno into %APPDATA%\twilight-cord\bin on first use (shared by Stable and PTB),
// downloads the link on THIS PC, turns the result into a Discord-friendly file that fits your upload limit, and hands it to the page.
// Nothing goes anywhere except the site the link points to, and GitHub (to fetch/update the tools).
// Approach modelled on the MediaDrop Vencord plugin a friend shared; this is our own code.
const fs = require('fs'), fsp = fs.promises, path = require('path'), os = require('os'), cp = require('child_process');

const ROOT = path.join(process.env.APPDATA || os.homedir(), 'twilight-cord');
const BIN = path.join(ROOT, 'bin');
const TMP = path.join(os.tmpdir(), 'twilight-dl');
const CLIP = path.join(TMP, '_clip'); // the last result, kept so the clipboard copy stays pasteable
const LOG = path.join(ROOT, 'reports', 'download.txt');
// Windows' own tools by full path: Discord's main process doesn't always have System32 on its PATH.
const SYS = path.join(process.env.SystemRoot || process.env.windir || 'C:\\Windows', 'System32');
const TAR = path.join(SYS, 'tar.exe'), PS = path.join(SYS, 'WindowsPowerShell', 'v1.0', 'powershell.exe'), TASKKILL = path.join(SYS, 'taskkill.exe');

const TOOLS = [
  { name: 'yt-dlp', files: ['yt-dlp.exe'], url: 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe' },
  { name: 'ffmpeg', files: ['ffmpeg.exe', 'ffprobe.exe'], url: 'https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip', zip: true },
  { name: 'deno', files: ['deno.exe'], url: 'https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip', zip: true },
];
// Picture posts yt-dlp can't do, fetched from each site's own public data (sitePics below). X goes there first: one call gives photos and videos.
const PIC_FIRST = /(?:^|\.)(?:x\.com|twitter\.com|fxtwitter\.com|vxtwitter\.com|fixupx\.com|fixvx\.com)$/i;
const PIC_HOSTS = /(?:^|\.)(?:instagram\.com|x\.com|twitter\.com|fxtwitter\.com|vxtwitter\.com|fixupx\.com|reddit\.com|redd\.it|imgur\.com|bsky\.app|tumblr\.com|pinterest\.[a-z.]+|pin\.it|tiktok\.com|threads\.(?:net|com)|deviantart\.com|artstation\.com|pixiv\.net|flickr\.com|facebook\.com)$/i;
const exe = n => path.join(BIN, n + '.exe');
const have = t => t.files.every(f => fs.existsSync(path.join(BIN, f)));

// A value inside a PowerShell single-quoted string. PowerShell also treats the curly quotes U+2018 to U+201B as quote marks, so all are doubled.
const psq = s => `'${String(s).replace(/['\u2018\u2019\u201a\u201b]/g, '$&$&')}'`;

const log = s => { try { fs.mkdirSync(path.dirname(LOG), { recursive: true }); fs.appendFileSync(LOG, `${new Date().toISOString()} ${s}\n`); const st = fs.statSync(LOG); if (st.size > 400000) fs.writeFileSync(LOG, fs.readFileSync(LOG, 'utf8').slice(-200000)); } catch {} };

// ---------------------------------------------------------------- processes
function run(bin, args, o = {}) {
  return new Promise((resolve, reject) => {
    let p; try { p = cp.spawn(bin, args, { windowsHide: true, cwd: o.cwd || TMP, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' } }); } catch (e) { return reject(e); }
    let out = '', err = '';
    const kill = () => { try { cp.execFile(TASKKILL, ['/PID', String(p.pid), '/T', '/F'], { windowsHide: true }, () => {}); } catch {} };
    const t = o.timeout ? setTimeout(kill, o.timeout) : null;
    const abort = () => kill(); o.signal?.addEventListener('abort', abort);
    p.stdout.setEncoding('utf8'); p.stderr.setEncoding('utf8'); // whole characters, never half of one
    const feed = which => { let buf = ''; return d => { const s = String(d); if (which === 'out') out = (out + s).slice(-300000); else err = (err + s).slice(-300000); buf += s; const parts = buf.split(/\r?\n|\r/); buf = parts.pop(); for (const l of parts) if (l.trim()) o.line?.(l, which); }; };
    p.stdout.on('data', feed('out')); p.stderr.on('data', feed('err'));
    const fin = () => { clearTimeout(t); o.signal?.removeEventListener('abort', abort); };
    p.on('error', e => { fin(); reject(e); });
    p.on('close', code => { fin(); if (code === 0) resolve({ out, err }); else reject(Object.assign(new Error(`${path.basename(bin)} exited with ${code}`), { out, err })); });
  });
}

// ---------------------------------------------------------------- tools
const setup = { state: 'idle', step: '', pct: 0, error: '' };
let setupP = null;

// Names are looked up too, so an ordinary-looking domain that points at the home network is refused like the address itself.
const BLOCKED = 'That link points at this PC or the home network, so it won\'t be fetched';
async function isLocal(h) {
  if (localHost(h)) return true;
  try { return (await require('dns').promises.lookup(String(h).replace(/^\[|\]$/g, ''), { all: true })).some(a => localHost(a.address)); } catch { return false; } // unknown name: the fetch itself fails
}
// fetch() that follows redirects one step at a time and checks where each one leads before going there.
async function safeFetch(url, headers) {
  let u = new URL(url);
  for (let hop = 0; hop <= 10; hop++) {
    if (!/^https?:$/.test(u.protocol) || await isLocal(u.hostname)) throw new Error(BLOCKED);
    const r = await fetch(u.href, { redirect: 'manual', headers });
    const to = r.status >= 300 && r.status < 400 && r.headers.get('location'); if (!to) return r;
    await r.body?.cancel(); u = new URL(to, u);
  }
  throw new Error('too many redirects');
}

async function fetchTo(url, dest, onPct) {
  const r = await safeFetch(url, { 'User-Agent': 'twilight-cord' });
  if (!r.ok || !r.body) throw new Error(`download failed (${r.status})`);
  const total = +r.headers.get('content-length') || 0; let done = 0;
  const f = fs.createWriteStream(dest);
  try {
    for await (const chunk of r.body) { done += chunk.length; onPct(total ? done / total : 0); if (!f.write(chunk)) await new Promise(res => f.once('drain', res)); }
  } finally { await new Promise(res => f.end(res)); }
  if (total && done < total) throw new Error('download cut off');
}

async function unzip(zip, files) {
  const dir = zip + '.x'; await fsp.rm(dir, { recursive: true, force: true }); await fsp.mkdir(dir, { recursive: true });
  // Windows 10+ ships bsdtar, which reads zips without loading them into memory; PowerShell as a fallback.
  try { await run(TAR, ['-xf', zip, '-C', dir], { timeout: 300000 }); }
  catch { await run(PS, ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -LiteralPath ${psq(zip)} -DestinationPath ${psq(dir)} -Force`], { timeout: 300000 }); }
  const found = new Set();
  const walk = async d => { for (const e of await fsp.readdir(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) await walk(p); else if (files.includes(e.name)) { await fsp.rm(path.join(BIN, e.name), { force: true }); await fsp.rename(p, path.join(BIN, e.name)); found.add(e.name); } } };
  await walk(dir); await fsp.rm(dir, { recursive: true, force: true });
  for (const f of files) if (!found.has(f)) throw new Error(`${f} missing from the download`);
}

async function install(t, i, n) {
  setup.step = `Getting ${t.name}`;
  const tmp = path.join(BIN, `.${t.name}.part`);
  await fetchTo(t.url, tmp, x => { setup.pct = Math.round(((i + x) / n) * 100); });
  if (t.zip) { setup.step = `Unpacking ${t.name}`; await unzip(tmp, t.files); await fsp.rm(tmp, { force: true }); }
  else { await fsp.rm(path.join(BIN, t.files[0]), { force: true }); await fsp.rename(tmp, path.join(BIN, t.files[0])); }
  log(`installed ${t.name}`);
}

async function doSetup() {
  await fsp.mkdir(BIN, { recursive: true }); await fsp.mkdir(TMP, { recursive: true });
  const missing = TOOLS.filter(t => !have(t));
  Object.assign(setup, { state: 'working', step: 'Preparing', pct: 0, error: '' });
  for (let i = 0; i < missing.length; i++) await install(missing[i], i, missing.length);
  // Sites change all the time and break yt-dlp's site support, so keep it fresh (checked once a day).
  const stamp = path.join(BIN, '.updated'), last = await fsp.stat(stamp).then(s => s.mtimeMs, () => 0);
  if (Date.now() - last > 86400000) {
    setup.step = 'Updating yt-dlp';
    await run(exe('yt-dlp'), ['-U'], { timeout: 120000, cwd: BIN }).then(r => log('yt-dlp -U: ' + r.out.trim().split('\n').pop()), e => log('yt-dlp -U failed: ' + e.message));
    await fsp.writeFile(stamp, new Date().toISOString());
  }
  Object.assign(setup, { state: 'ready', step: '', pct: 100 });
}
const ensure = () => {
  if (setup.state === 'ready') return Promise.resolve();
  return setupP ||= doSetup().catch(e => { Object.assign(setup, { state: 'error', step: '', error: String(e.message || e) }); setupP = null; log('setup failed: ' + e.message); throw e; });
};

// ---------------------------------------------------------------- jobs
const jobs = new Map();
const IMG = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif']);
const IMG_CONVERT = new Set(['heic', 'heif', 'avif', 'bmp', 'tif', 'tiff', 'jfif']);
const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg' };

// more: 'yes' = the post had over 10 items and only 10 were taken; 'maybe' = 10 came back and the site didn't say how many there are.
const pub = j => ({ id: j.id, more: j.more || j.total > 10 ? 'yes' : !j.exact && !j.total && j.files.length >= 10 ? 'maybe' : '', status: j.status, stage: j.stage, pct: Math.round(j.pct), error: j.error, site: j.site, title: j.title,
  files: j.files.map(f => ({ path: f.path, name: f.name, mime: f.mime, size: f.size, kind: f.kind, note: f.note || '' })) });
const prog = (j, stage, pct) => { pct = Math.max(0, Math.min(100, pct)); if (j.stage === stage && pct < j.pct) return; j.stage = stage; j.pct = pct; };

function cleanErr(e) {
  const t = `${e?.err || ''}\n${e?.out || ''}`.split('\n').map(l => l.trim()).filter(l => /^ERROR|error:/i.test(l));
  let m = (t.at(-1) || String(e?.message || e)).replace(/^ERROR:\s*(\[[^\]]+\]\s*[\w-]*:\s*)?/i, '').replace(/;?\s*please report this issue.*$/i, '').replace(/\s*Use --cookies.*$/i, '');
  if (/login|log in|sign in|cookies|authenticat|private|rate-limit|age/i.test(m)) m += ' (this post needs you to be signed in: set Cookies in the Download page of the menu)';
  return m.slice(0, 260);
}
async function listFiles(dir) {
  const out = [];
  const walk = async d => { for (const e of (await fsp.readdir(d, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) { const p = path.join(d, e.name); if (e.isDirectory()) await walk(p); else if (!/\.(part|ytdl|json|txt|temp|description|vtt|srt)$/i.test(e.name) && !e.name.includes('.part-')) out.push(p); } };
  await walk(dir).catch(() => {});
  return out;
}

async function ytdlp(j, dir, cookies) {
  const o = j.opts, yt = /youtu\.?be/.test(j.host);
  const filters = ['!is_live']; if (o.maxMin > 0 && !o.clip) filters.push(`duration<=?${o.maxMin * 60}`); // a clip is only part of a long video, so its length does not count
  const fmt = o.mode === 'audio' ? ['-f', 'ba/b', '-x', '--audio-format', 'mp3', '--audio-quality', '2']
    : ['-S', `res:${o.maxH},vcodec:h264,acodec:aac,ext:mp4:m4a`, '-f', 'bv*+ba/b', '--merge-output-format', 'mp4'];
  const args = ['--ignore-config', '--encoding', 'utf-8', '--newline', '--no-colors', '--no-mtime', '--restrict-filenames', '--no-part',
    '--js-runtimes', `deno:${exe('deno')}`, ...(yt ? ['--remote-components', 'ejs:github'] : []),
    '--ffmpeg-location', BIN, '-P', dir, '-o', '%(playlist_index|0)03d_%(title).60B.%(ext)s',
    ...fmt, ...(o.clip ? ['--download-sections', `*${o.clip.from}-${o.clip.to}`, '--force-keyframes-at-cuts'] : []), '--match-filter', filters.join(' & '),
    yt ? '--no-playlist' : '--yes-playlist', '--playlist-items', '1:10',
    ...(yt ? [] : ['--ignore-no-formats-error', '--ignore-errors']), // a picture slide in a post (Instagram carousels) no longer stops the videos after it
    '--print', 'video:TWITEM|%(playlist_index|0)s|%(vcodec|none)s|%(acodec|none)s|%(playlist_count|0)s|%(thumbnail|)s',
    ...(o.strict ? ['--use-extractors', 'default,-generic'] : []), // strict (someone else asked): real site extractors only, never "fetch whatever page this is"
    '--no-simulate', '--progress', '--print', 'before_dl:TWINFO|%(extractor_key)s|%(title).80s',
    '--progress-template', 'download:TWPROG|%(info.playlist_index)s|%(info.n_entries)s|%(progress.filename)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s',
    ...(cookies ? ['--cookies-from-browser', cookies] : []), j.url];
  const parts = new Map();
  try { await run(exe('yt-dlp'), args, { signal: j.abort.signal, timeout: 30 * 60000, cwd: dir, line: l => {
    if (l.startsWith('TWINFO|')) { const [, site, title] = l.split('|'); j.site ||= site; j.title ||= title; return; }
    if (l.startsWith('TWITEM|')) { const [, idx, vc, ac, count, ...th] = l.split('|'); j.total = Math.max(j.total || 0, +count || 0); (j.items ||= []).push({ idx: +idx || 0, pic: (!vc || vc === 'none' || vc === 'NA') && (!ac || ac === 'none' || ac === 'NA'), thumb: th.join('|') }); return; }
    if (!l.startsWith('TWPROG|')) { j.log.push(l); if (j.log.length > 200) j.log.shift(); return; }
    const [, idx, n, file, d, t, est] = l.split('|');
    parts.set(file, { d: +d || 0, t: +t || +est || 0 });
    let D = 0, T = 0; for (const p of parts.values()) { D += p.d; T += p.t; }
    const c = +n || 1, i = +idx || 1, item = T ? D / T : 0;
    prog(j, 'downloading', c > 1 ? ((i - 1 + item) / c) * 100 : item * 100);
  } }); } finally { await pics(j, dir).catch(() => {}); } // pictures too when one item of the post failed
  if (!(await listFiles(dir)).length && o.maxMin > 0 && !PIC_HOSTS.test(j.host)) throw Object.assign(new Error(`Skipped: longer than ${o.maxMin} minutes (change the limit in the Download page), or a live stream`), { skip: true });
}

// Items yt-dlp found with nothing to download (a photo in a post): their picture is the item's own image on the site's CDN, saved under the
// same number so the order stays as posted. Only https, never this PC or the home network.
async function pics(j, dir) {
  const have = new Set((await listFiles(dir)).map(f => path.basename(f).slice(0, 3)));
  for (const it of (j.items || []).filter(x => x.pic && x.thumb).slice(0, 10)) {
    const n = String(it.idx).padStart(3, '0'); if (have.has(n)) continue;
    let u; try { u = new URL(it.thumb); } catch { continue; } if (u.protocol !== 'https:' || localHost(u.hostname)) continue;
    const ext = (u.pathname.match(/\.(jpe?g|png|webp|heic|avif)$/i)?.[1] || 'jpg').toLowerCase();
    try { await fetchTo(u.href, path.join(dir, `${n}_picture.${ext}`), () => {}); have.add(n); } catch (e) { j.log.push(`picture ${n} failed: ${e.message}`); }
  }
}

// ---- picture posts from the sites' own public data (no extra programs). Each returns up to 10 media links in post order.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) twilight-cord';
async function getJSON(url) { const r = await safeFetch(url, { 'User-Agent': UA, Accept: 'application/json' }); if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}`); return r.json(); }
async function sitePics(j) {
  const u = new URL(j.url), h = u.hostname.replace(/^(www|m|old|new|mobile)\./, ''), out = [], add = (url, kind) => { if (!url) return; if (out.length < 10) out.push({ url, kind }); else j.more = true; };
  if (PIC_FIRST.test(h)) { // X: FxTwitter's public API (photos, videos and GIFs of the post, in order)
    const id = u.pathname.match(/\/status(?:es)?\/(\d+)/)?.[1]; if (!id) return out;
    const t = (await getJSON(`https://api.fxtwitter.com/status/${id}`)).tweet; if (!t) return out;
    j.site ||= 'X'; j.title ||= t.author?.screen_name ? `${t.author.screen_name}_${id}` : id;
    for (const m of t.media?.all || []) add(m.url, m.type === 'photo' ? 'image' : 'video');
  } else if (h === 'bsky.app') { // Bluesky: the public AppView
    const [, who, rkey] = u.pathname.match(/^\/profile\/([^/]+)\/post\/([^/?#]+)/) || []; if (!rkey) return out;
    const did = who.startsWith('did:') ? who : (await getJSON(`https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(who)}`)).did;
    const post = (await getJSON(`https://public.api.bsky.app/xrpc/app.bsky.feed.getPosts?uris=${encodeURIComponent(`at://${did}/app.bsky.feed.post/${rkey}`)}`)).posts?.[0]; if (!post) return out;
    j.site ||= 'Bluesky'; j.title ||= `${post.author?.handle || 'bluesky'}_${rkey}`;
    const e = post.embed || {}, imgs = e.images || e.media?.images || []; for (const i of imgs) add(i.fullsize || i.thumb, 'image');
  } else if (/(^|\.)(reddit\.com|redd\.it)$/.test(h)) { // Reddit: the post's .json (galleries, single pictures)
    let id = u.pathname.match(/\/(?:comments|gallery)\/([a-z0-9]+)/i)?.[1] || (h === 'redd.it' ? u.pathname.slice(1).split('/')[0] : null);
    if (!id && /\/s\//.test(u.pathname)) { const r = await safeFetch(j.url, { 'User-Agent': UA }); id = new URL(r.url).pathname.match(/\/comments\/([a-z0-9]+)/i)?.[1]; }
    if (!id) return out;
    let d = (await getJSON(`https://www.reddit.com/comments/${id}.json?raw_json=1`))?.[0]?.data?.children?.[0]?.data; if (!d) return out; if (d.crosspost_parent_list?.[0]) d = d.crosspost_parent_list[0];
    j.site ||= 'Reddit'; j.title ||= d.title || id;
    if (d.is_gallery && d.gallery_data?.items) for (const it of d.gallery_data.items) { const m = d.media_metadata?.[it.media_id]; const s = m?.s; if (s) add(s.mp4 || s.gif || s.u, s.mp4 ? 'video' : 'image'); }
    else if (/\.(jpe?g|png|gif|webp)$/i.test(d.url || '')) add(d.url, 'image');
  } else if (/(^|\.)imgur\.com$/.test(h)) { // Imgur albums and posts: the API the site itself uses
    const id = u.pathname.match(/^\/(?:a|gallery|t\/[^/]+)\/(?:[^/]*-)?([A-Za-z0-9]{5,8})$/)?.[1]; if (!id) return out;
    const a = await getJSON(`https://api.imgur.com/post/v1/albums/${id}?client_id=546c25a59c58ad7&include=media`);
    j.site ||= 'Imgur'; j.title ||= a.title || id; for (const m of a.media || []) add(m.url, /^video/.test(m.mime_type || '') ? 'video' : 'image');
  }
  return out;
}
async function pullPics(j, dir) {
  const list = await sitePics(j); let n = 0;
  for (const [i, m] of list.entries()) {
    let u; try { u = new URL(m.url); } catch { continue; } if (u.protocol !== 'https:' || localHost(u.hostname)) continue;
    const ext = (u.pathname.match(/\.(jpe?g|png|gif|webp|mp4|mov|webm)$/i)?.[1] || (m.kind === 'video' ? 'mp4' : 'jpg')).toLowerCase();
    await fetchTo(u.href, path.join(dir, `${String(i + 1).padStart(3, '0')}_media.${ext}`), x => prog(j, 'downloading', ((i + x) / list.length) * 100)); n++;
  }
  if (n) j.exact = true; // the site's own list was read in full, so j.more says whether anything was left out
  return n;
}

async function probe(f) {
  const { out } = await run(exe('ffprobe'), ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', f], { timeout: 60000 });
  const x = JSON.parse(out), v = x.streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic), a = x.streams.find(s => s.codec_type === 'audio');
  return { dur: +x.format.duration || +v?.duration || 0, v: v && { codec: v.codec_name, pix: v.pix_fmt, w: v.width, h: v.height, frames: +v.nb_frames || 0 }, a: a && { codec: a.codec_name } };
}

function ffmpeg(j, args, dur, i, n, stage = 'processing') {
  return run(exe('ffmpeg'), ['-hide_banner', '-loglevel', 'error', '-y', '-nostats', '-progress', 'pipe:1', ...args], { signal: j.abort.signal, timeout: 60 * 60000,
    line: l => { const m = l.match(/^out_time_us=(\d+)/); if (m && dur > 0) prog(j, stage, ((i + Math.min(1, m[1] / 1e6 / dur)) / n) * 100); } });
}
const scaleTo = h => `scale='trunc(min(iw,iw*${h}/ih)/2)*2':'trunc(min(ih,${h})/2)*2'`;

async function convert(j, file, i, n) {
  const o = j.opts, limit = o.limitMB * 1e6, target = limit * 0.94, base = path.join(j.dir, `p${i}`);
  let ext = path.extname(file).slice(1).toLowerCase(); if (ext === 'jpeg') ext = 'jpg';
  const res = (p, kind, e, note) => ({ path: p, kind, ext: e, note });
  if (IMG.has(ext) && o.mode !== 'gif') { prog(j, 'processing', ((i + 1) / n) * 100); return res(file, ext === 'gif' ? 'gif' : 'image', ext); }
  let info; try { info = await probe(file); } catch (e) { j.log.push('ffprobe failed: ' + e.message); return null; }
  if (IMG_CONVERT.has(ext) || (info.v && !info.a && info.dur <= 0.05 && info.v.frames <= 1)) { await ffmpeg(j, ['-i', file, '-frames:v', '1', base + '.png'], 0, i, n); return res(base + '.png', 'image', 'png'); }

  if (!info.v || o.mode === 'audio') {
    if (!info.a) return null;
    let out = file, e = ext;
    if (!['mp3', 'm4a', 'ogg'].includes(ext)) { out = base + '.mp3'; e = 'mp3'; await ffmpeg(j, ['-i', file, '-vn', '-c:a', 'libmp3lame', '-q:a', '2', out], info.dur, i, n); }
    if ((await fsp.stat(out)).size > limit && info.dur) { // squeeze the bitrate down until it fits
      const kbps = Math.floor(target * 8 / info.dur / 1000); if (kbps < 32) throw new Error(`Too long to fit in ${o.limitMB} MB even as audio`);
      out = base + '_s.mp3'; e = 'mp3'; await ffmpeg(j, ['-i', file, '-vn', '-c:a', 'libmp3lame', '-b:a', Math.min(kbps, 192) + 'k', out], info.dur, i, n, 'compressing');
    }
    return res(out, 'audio', e);
  }

  if (o.mode === 'gif') {
    for (const [w, fps] of [[480, 20], [360, 15], [280, 12], [220, 10]]) {
      const out = base + `_${w}.gif`;
      await ffmpeg(j, ['-t', '30', '-i', file, '-vf', `fps=${fps},scale='min(${w},iw)':-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`, '-loop', '0', out], Math.min(30, info.dur), i, n);
      if ((await fsp.stat(out)).size <= limit) return res(out, 'gif', 'gif', info.dur > 30 ? 'first 30 seconds' : '');
      await fsp.rm(out, { force: true });
    }
    throw new Error(`Couldn't make the GIF small enough for ${o.limitMB} MB`);
  }

  // Video: Discord plays H.264 + AAC in MP4 everywhere (desktop, web, iPhone). Copy when it already is that, else re-encode.
  const v = info.v, ok = v.codec === 'h264' && /^yuvj?420p$/.test(v.pix || '') && v.h <= o.maxH && (!info.a || info.a.codec === 'aac');
  let out = base + '.mp4';
  if (ok) await ffmpeg(j, ['-i', file, '-map', '0:v:0', '-map', '0:a:0?', '-c', 'copy', '-movflags', '+faststart', out], info.dur, i, n);
  else await ffmpeg(j, ['-i', file, '-map', '0:v:0', '-map', '0:a:0?', '-vf', scaleTo(o.maxH), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', out], info.dur, i, n);
  let size = (await fsp.stat(out)).size, note = '';
  for (let k = 1, f = 1; size > limit && k <= 3; k++, f *= 0.88) {
    if (!info.dur) throw new Error('Too big, and its length is unknown so it can\'t be shrunk');
    const aK = info.a ? (k === 1 ? 128 : 96) : 0, vK = Math.floor(target * 8 * f / info.dur / 1000 - aK);
    if (vK < 120) throw new Error(`Too long (${Math.round(info.dur / 60)} min) to fit in ${o.limitMB} MB. Try format: Audio`);
    const h = Math.min(o.maxH, vK > 3500 ? 1080 : vK > 1500 ? 720 : vK > 700 ? 480 : vK > 350 ? 360 : 240);
    j.log.push(`shrink ${k}: ${vK} kb/s at <=${h}p`);
    const s = base + `_c${k}.mp4`;
    await ffmpeg(j, ['-i', file, '-map', '0:v:0', '-map', '0:a:0?', '-vf', scaleTo(h), '-c:v', 'libx264', '-preset', 'veryfast', '-b:v', vK + 'k', '-maxrate', Math.floor(vK * 1.25) + 'k', '-bufsize', vK * 2 + 'k', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', (aK || 96) + 'k', '-movflags', '+faststart', s], info.dur, i, n, 'compressing');
    await fsp.rm(out, { force: true }); out = s; size = (await fsp.stat(out)).size; note = `shrunk to ${h}p to fit ${o.limitMB} MB`;
  }
  if (size > limit) throw new Error(`Couldn't get it under ${o.limitMB} MB`);
  return res(out, 'video', 'mp4', note);
}

const safeName = (s, ext) => (String(s || 'video').replace(/[\\/:*?"<>|#%&{}$!'@+`=;\u0000-\u001f\u2018-\u201f\u2028\u2029]/g, '').replace(/\s+/g, '_').replace(/_+/g, '_').replace(/^[._]+|[._]+$/g, '').slice(0, 60) || 'video') + '.' + ext;

async function work(j) {
  try {
    await ensure();
    j.status = 'downloading'; prog(j, 'downloading', 0);
    const raw = path.join(j.dir, 'raw');
    const tries = j.opts.cookies ? [null, j.opts.cookies] : [null]; // anonymous first; your browser's sign-in only if that fails
    let files = []; const errs = [];
    if (PIC_FIRST.test(j.host) && j.opts.mode !== 'audio') { // X: one call gives every photo and video of the post
      try { await fsp.rm(raw, { recursive: true, force: true }); await fsp.mkdir(raw, { recursive: true }); if (await pullPics(j, raw)) { files = await listFiles(raw); log(`${j.id} ${j.url} downloaded from FxTwitter`); } }
      catch (e) { log(`${j.id} FxTwitter failed: ${e.message}`); }
    }
    for (const ck of files.length ? [] : tries) {
      if (j.abort.signal.aborted) throw new Error('Cancelled');
      const label = 'yt-dlp' + (ck ? ` + ${ck} sign-in` : '');
      try {
        await fsp.rm(raw, { recursive: true, force: true }); await fsp.mkdir(raw, { recursive: true });
        await ytdlp(j, raw, ck);
        files = await listFiles(raw);
        if (files.length) { log(`${j.id} ${j.url} downloaded with ${label}`); break; }
        errs.push('Nothing to download there');
      } catch (e) { if (e.skip) throw e; errs.push(cleanErr(e)); log(`${j.id} ${label} failed: ${cleanErr(e)}`);
        files = await listFiles(raw); if (files.length) { log(`${j.id} kept the ${files.length} item(s) that did download`); break; } }
      if (!files.length && PIC_HOSTS.test(j.host) && j.opts.mode !== 'audio' && !ck) { // a picture post: yt-dlp only does videos
        try { await fsp.rm(raw, { recursive: true, force: true }); await fsp.mkdir(raw, { recursive: true }); if (await pullPics(j, raw)) { files = await listFiles(raw); log(`${j.id} ${j.url} downloaded from the site's own data`); break; } }
        catch (e) { errs.unshift(String(e.message || e)); log(`${j.id} site pictures failed: ${e.message}`); }
      }
    }
    if (!files.length) throw Object.assign(new Error(errs.at(-1) || 'Nothing to download there'), { clean: true });
    j.status = 'processing'; prog(j, 'processing', 0);
    const out = [];
    for (let i = 0; i < files.length; i++) { if (j.abort.signal.aborted) throw new Error('Cancelled'); const f = await convert(j, files[i], i, files.length); if (f) out.push(f); }
    if (!out.length) throw new Error('Nothing in there Discord can show');
    const title = j.title || j.site || 'download', used = new Set();
    for (let i = 0; i < out.length; i++) {
      const f = out[i]; let name = safeName(out.length > 1 ? `${title}_${i + 1}` : title, f.ext);
      while (used.has(name.toLowerCase())) name = name.replace(/(\.\w+)$/, '_' + i + '$1'); used.add(name.toLowerCase());
      const dest = path.join(j.dir, name); await fsp.rename(f.path, dest);
      Object.assign(f, { path: dest, name, size: (await fsp.stat(dest)).size, mime: MIME[f.ext] || 'application/octet-stream' });
    }
    await fsp.rm(raw, { recursive: true, force: true });
    j.files = out; j.status = 'ready'; prog(j, 'ready', 100);
    log(`${j.id} ready: ${out.map(f => `${f.name} ${(f.size / 1e6).toFixed(2)}MB${f.note ? ' (' + f.note + ')' : ''}`).join(', ')}`);
  } catch (e) {
    j.status = 'error'; j.error = j.abort.signal.aborted ? 'Cancelled' : (e.skip || e.clean ? e.message : cleanErr(e));
    log(`${j.id} ${j.url} FAILED: ${j.error}${j.log.length ? '\n    ' + j.log.slice(-6).join('\n    ') : ''}`);
  }
}

function inTmp(p) { const n = path.normalize(String(p)); if (!n.startsWith(TMP + path.sep)) throw new Error('outside the download folder'); return n; }

// Puts the files on the Windows clipboard as files (like copying them in Explorer), so Ctrl+V works in any app.
async function clip(paths) {
  await fsp.rm(CLIP, { recursive: true, force: true }); await fsp.mkdir(CLIP, { recursive: true });
  const kept = [];
  for (const p of paths) { const d = path.join(CLIP, path.basename(p)); await fsp.copyFile(inTmp(p), d); kept.push(d); }
  const list = kept.map(psq).join(',');
  await run(PS, ['-NoProfile', '-NonInteractive', '-STA', '-Command', `Set-Clipboard -LiteralPath ${list}`], { timeout: 20000 });
  return true;
}

// Old leftovers (a crash mid-download, an unsent job) are cleared once per run.
// Links that point at this PC or the home network (loopback, private, link-local, CGNAT, unspecified; IPv4 in any notation, IPv6, and
// names that only make sense locally). Never fetched, whoever asks: there is nothing to download there and it reaches devices behind the router.
function localHost(h) {
  h = String(h || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!h || !h.includes('.') && !h.includes(':')) return true; // "localhost", "router", other single-label names
  if (/(^|\.)(localhost|local|lan|home|internal|intranet|corp|home\.arpa|localdomain)$/.test(h)) return true;
  if (h.includes(':')) { // IPv6
    if (h === '::' || h === '::1' || /^f[cd]/.test(h) || /^fe[89ab]/.test(h)) return true;
    const m = /^::ffff:(.+)$/.exec(h); if (m) return localHost(m[1].includes('.') ? m[1] : '0.0.0.0'); return false;
  }
  if (/^[\d.x]+$/.test(h) || /^0x[\da-f]+$/.test(h) || /^\d+$/.test(h)) { // numeric IPv4, including 0x.. / octal / single-number forms
    const parts = h.split('.'); if (parts.length > 4) return true;
    const nums = parts.map(p => /^0x/.test(p) ? parseInt(p, 16) : /^0\d/.test(p) ? parseInt(p, 8) : +p); if (nums.some(n => !Number.isFinite(n) || n < 0)) return true;
    let v = 0; for (let i = 0; i < nums.length - 1; i++) { if (nums[i] > 255) return true; v = v * 256 + nums[i]; }
    v = v * 256 ** (5 - nums.length) + nums[nums.length - 1]; if (v > 0xffffffff) return true;
    const a = Math.floor(v / 2 ** 24), b = Math.floor(v / 2 ** 16) % 256;
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  return false;
}
exports._localHost = localHost; // for tests
let swept = false;
const sweep = async () => { if (swept) return; swept = true; try { for (const n of await fsp.readdir(TMP)) { if (n === '_clip') continue; const p = path.join(TMP, n), s = await fsp.stat(p); if (Date.now() - s.mtimeMs > 6 * 3600000) await fsp.rm(p, { recursive: true, force: true }); } } catch {} };

exports.cmd = async c => {
  try {
    switch (c.op) {
      case 'setup': return { ...setup, have: Object.fromEntries(TOOLS.map(t => [t.name, have(t)])) };
      case 'prepare': ensure().catch(() => {}); return { ...setup };
      case 'start': {
        const url = String(c.url || '').trim();
        let u; try { u = new URL(url); } catch { return { error: 'That isn\'t a link' }; }
        if (!/^https?:$/.test(u.protocol)) return { error: 'That isn\'t a web link' };
        if (await isLocal(u.hostname)) return { error: BLOCKED };
        await fsp.mkdir(TMP, { recursive: true }); sweep();
        const o = c.opts || {}, id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        const j = { id, url, host: u.host.toLowerCase(), status: 'setup', stage: 'setup', pct: 0, error: '', files: [], log: [], site: '', title: '',
          dir: path.join(TMP, id), abort: new AbortController(),
          opts: { mode: ['video', 'audio', 'gif'].includes(o.mode) ? o.mode : 'video', limitMB: Math.max(1, Math.min(2000, +o.limitMB || 10)), maxH: [360, 480, 720, 1080, 1440].includes(+o.maxH) ? +o.maxH : 720,
            maxMin: Math.max(0, Math.min(600, +o.maxMin || 0)), strict: !!o.strict,
            clip: o.clip && +o.clip.from >= 0 && +o.clip.to > +o.clip.from && +o.clip.to - +o.clip.from <= 1800 ? { from: Math.floor(+o.clip.from), to: Math.ceil(+o.clip.to) } : null, cookies: !o.strict && /^(firefox|chrome|edge|brave|opera|vivaldi|chromium)$/.test(o.cookies || '') ? o.cookies : '' } };
        await fsp.mkdir(j.dir, { recursive: true });
        jobs.set(id, j); work(j);
        return pub(j);
      }
      case 'job': { const j = jobs.get(c.id); if (!j) return { error: 'gone' }; const r = pub(j); if (j.status === 'setup' || setup.state === 'working') { r.setup = { step: setup.step, pct: setup.pct }; } if (setup.state === 'error' && j.status === 'setup') { j.status = 'error'; j.error = 'Setup failed: ' + setup.error; } return r; }
      case 'read': { // a chunk of a finished file, as base64 (Twilight's page <-> main process channel is JSON, so raw bytes would not survive)
        const fh = await fsp.open(inTmp(c.path), 'r');
        try { const len = Math.max(0, Math.min(8 * 1024 * 1024, +c.len || 0)), b = Buffer.alloc(len), { bytesRead } = await fh.read(b, 0, len, +c.at || 0); return { b64: b.subarray(0, bytesRead).toString('base64'), n: bytesRead }; } finally { await fh.close(); }
      }
      case 'clip': return { ok: await clip((c.paths || []).slice(0, 10)) };
      case 'log': { const j = jobs.get(c.id); return { log: j ? j.log.slice(-40) : [] }; }
      case 'cancel': case 'done': {
        const j = jobs.get(c.id); if (!j) return { ok: true };
        if (c.op === 'cancel') j.abort.abort();
        jobs.delete(c.id); setTimeout(() => fsp.rm(j.dir, { recursive: true, force: true }).catch(() => {}), c.op === 'cancel' ? 1500 : 0);
        return { ok: true };
      }
      case 'reset': await fsp.rm(BIN, { recursive: true, force: true }); Object.assign(setup, { state: 'idle', step: '', pct: 0, error: '' }); setupP = null; return { ok: true };
      case 'size': { let n = 0; try { for (const f of await fsp.readdir(BIN)) n += (await fsp.stat(path.join(BIN, f))).size; } catch {} return { bytes: n }; }
    }
    return { error: 'unknown op' };
  } catch (e) { return { error: String(e.message || e).slice(0, 200) }; }
};
