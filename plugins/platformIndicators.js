// Small icons next to a name showing which device someone is on (desktop, phone, web), coloured by their status.
// Shown in chat message headers, the member list and the direct messages list. The icons are drawn here (no emoji).
// 1.27.0: the icons are added while Discord draws each name (its element maker, jsx, is wrapped), so they arrive with the name and
// nothing searches the page. Names are recognised by the names of the properties Discord passes them, which stay readable across builds.
// If a Discord update changes them, that part switches itself off and the private build says so on the menu's Home page.
Twilight.definePlugin({
  name: 'PlatformIndicators',
  featured: 'Icons now appear together with the name',
  vs: 'You cannot see which device someone is on',
  desc: 'Desktop / phone / web icons next to names in chat, the member list and DMs',
  options: [
    { key: 'messages', label: 'Show in chat (next to the name above a message)', def: true },
    { key: 'members', label: 'Show in the member list', def: true },
    { key: 'dms', label: 'Show in the direct messages list', def: true },
    { key: 'colour', label: 'Colour by status (green online, yellow idle, red do not disturb). Off = plain grey', def: true },
    { key: 'offline', label: 'Show last device for offline people (faded; only people seen while this is on, saved on this PC)', def: false },
  ],
  start() {
    const T = Twilight, opt = (k, d = true) => T.opt('PlatformIndicators', k, d);
    // 24x24 outline icons, drawn for this mod.
    const PATH = {
      desktop: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
      mobile: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M10.5 18h3"/>',
      web: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.8 2.6 4 5.6 4 9s-1.2 6.4-4 9c-2.8-2.6-4-5.6-4-9s1.2-6.4 4-9z"/>',
    };
    const ORDER = ['desktop', 'web', 'mobile'], WORD = { desktop: 'desktop', mobile: 'phone', web: 'the web' };
    const COL = { online: '#23a55a', idle: '#f0b232', dnd: '#f23f43' }, STATE = { online: 'Online', idle: 'Idle', dnd: 'Do not disturb' };
    const KIND = { m: 'messages', mem: 'members', dm: 'dms' }, PART = { m: 'chat', mem: 'member list', dm: 'direct messages list' };

    this.css = Object.assign(document.createElement('style'), { textContent:
      '.tw-plat{display:inline-flex;align-items:center;gap:3px;margin-left:5px;vertical-align:middle;flex:none;line-height:0;cursor:default}.tw-plat:empty{display:none}' +
      // The name box is kept to its content, so the icons sit near the name even when a styled display name would stretch.
      '[class*="nameAndDecorators"]:has(.tw-plat:not(:empty)) > [class*="name"]{flex:0 1 auto!important}' +
      '.tw-plat svg{width:14px;height:14px;display:block;fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}' });
    document.documentElement.append(this.css);

    let store; const presence = () => store ||= T.findStore('PresenceStore');
    const sigOf = uid => {
      const c = presence()?.getState?.()?.clientStatuses?.[uid]; if (!c) return '';
      return ORDER.filter(k => c[k]).map(k => k + ':' + c[k]).join(',');
    };
    const html = new Map(); // each combination of icons is built once
    const icons = (sig, colour) => {
      const key = sig + (colour ? '+' : '-'); let s = html.get(key);
      if (s === undefined) html.set(key, s = !sig ? '' : sig.split(',').map(p => {
        const [k, st] = p.split(':'), label = `${STATE[st] || 'Online'} on ${WORD[k]}`;
        return `<svg viewBox="0 0 24 24" aria-label="${label}" style="color:${colour ? COL[st] || COL.online : 'var(--text-muted,#949ba4)'}"><title>${label}</title>${PATH[k]}</svg>`;
      }).join(''));
      return s;
    };
    // ---- last seen device (off unless chosen): Discord sends no device for offline or invisible people, so the last one it did send is
    // kept, with the time. Notes changes as Discord reports them, and once a minute refreshes who is still online and saves. ----
    const LAST_MAX = 5000, lastOn = () => opt('offline', false);
    let last = null, dirty = false, keeper = null;
    const online = new Set(), platsOf = c => ORDER.filter(k => c?.[k]).join(',');
    const note = (uid, plats) => {
      if (plats) { online.add(uid); const r = last.get(uid), now = Date.now(); if (!r || r[0] !== plats || now - r[1] > 30000) { last.set(uid, [plats, now]); dirty = true; } }
      else if (online.delete(uid) && last.has(uid)) { last.get(uid)[1] = Date.now(); dirty = true; } // just went offline
    };
    const keep = () => {
      const now = presence()?.getState?.()?.clientStatuses || {};
      for (const uid in now) note(uid, platsOf(now[uid]));
      for (const uid of [...online]) if (!now[uid]) note(uid, '');
      if (!dirty) return;
      if (last.size > LAST_MAX) last = new Map([...last].sort((a, b) => b[1][1] - a[1][1]).slice(0, LAST_MAX - 500)); // oldest go first
      T.ls.local.set('platLast', Object.fromEntries(last)); dirty = false;
    };
    const record = () => {
      if (!lastOn()) { keeper?.(); keeper = null; return; }
      if (keeper) return;
      last = new Map(Object.entries(T.ls.local.get('platLast', {})));
      const undoF = T.onFlux({ PRESENCE_UPDATES: a => { for (const u of a?.updates || []) if (u?.user?.id) note(u.user.id, platsOf(u.clientStatus)); } }, 'PlatformIndicators');
      const timer = setInterval(keep, 60000); window.addEventListener('pagehide', keep); keep();
      keeper = () => { keep(); undoF(); clearInterval(timer); window.removeEventListener('pagehide', keep); online.clear(); };
    };
    const ago = t => {
      const m = Math.floor((Date.now() - t) / 60000), [n, unit] = m < 60 ? [m, 'minute'] : m < 1440 ? [Math.floor(m / 60), 'hour'] : [Math.floor(m / 1440), 'day'];
      return m < 1 ? 'just now' : `${n} ${unit}${n === 1 ? '' : 's'} ago`;
    };
    const lastIcons = (plats, label) => plats.split(',').map(k => `<svg viewBox="0 0 24 24" aria-label="${label}" style="color:var(--text-muted,#949ba4);opacity:.45"><title>${label}</title>${PATH[k] || ''}</svg>`).join('');

    const paint = el => {
      const uid = el.dataset.uid, show = opt(KIND[el.dataset.kind]), sig = show ? sigOf(uid) : '', colour = opt('colour');
      const rec = show && !sig && lastOn() ? last?.get(uid) : null;
      const label = rec ? `Last seen on ${rec[0].split(',').map(k => WORD[k]).join(' and ')}, ${ago(rec[1])}` : '';
      const key = rec ? label : sig + (colour ? '+' : '-');
      if (el.dataset.sig !== key) { el.dataset.sig = key; el.innerHTML = rec ? lastIcons(rec[0], label) : icons(sig, colour); }
    };
    const all = () => document.querySelectorAll('.tw-plat[data-uid]');

    // ---- health: a part is working once one of its names has been drawn through the hook ----
    const seen = this.seen = {}, misses = { m: 0, mem: 0, dm: 0 }, broken = new Map(); let hooked = false, errors = 0, off = false;
    const save = () => {
      T.ls.set('platHookBroken', broken.size ? { parts: [...broken.keys()].map(k => PART[k]), why: [...new Set(broken.values())].join('; '), discord: window.DiscordNative?.app?.getVersion?.() || '?', build: window.GLOBAL_ENV?.BUILD_NUMBER || '?', at: Date.now() } : null);
      T.debug?.refresh?.();
      T.cmd?.({ type: 'report', name: 'platformindicators.json', text: JSON.stringify({ at: new Date().toISOString(), hooked, drawn: Object.keys(seen), broken: T.ls.get('platHookBroken', null), errors }, null, 1) });
    };
    T.ls.set('platHookBroken', null); // every start tries again, so a fixed version clears the notice by itself
    const healthy = k => { if (seen[k]) return; seen[k] = true; if (broken.delete(k)) save(); };

    // ---- the hook ----
    // One ref function for every icon holder: React hands it the new element, which is filled straight away.
    const ref = el => { if (el && !off) { paint(el); healthy(el.dataset.kind); } };
    const undo = [];
    const install = runtimes => {
      for (const rt of runtimes) {
        const real = { jsx: rt.jsx, jsxs: rt.jsxs }, wraps = new WeakMap(); let dmUid = null;
        const holder = (uid, kind) => real.jsx('span', { className: 'tw-plat', 'data-uid': uid, 'data-kind': kind, ref }, 'tw-plat-' + uid);
        const after = (first, uid, kind, key) => real.jsxs(rt.Fragment, { children: [first, holder(uid, kind)] }, key);
        // A DM row draws its layout inside a function child, so the user id is noted while that function runs.
        const dmRow = type => {
          let w = wraps.get(type);
          if (!w) wraps.set(type, w = function TwDmRow(props) {
            const el = type(props), child = el?.props?.children, uid = props.user?.id;
            if (typeof child !== 'function' || !uid) return el;
            return { ...el, props: { ...el.props, children: (...a) => { const was = dmUid; dmUid = uid; try { return child(...a); } finally { dmUid = was; } } } };
          });
          return w;
        };
        // This runs for EVERY element Discord draws, so the common case leaves at once: a name needs `decorations` (chat),
        // `user` (member list, DM row) or, inside a DM row, `avatar`. No array for the extra arguments either: React's
        // element maker takes (type, props, key); a call with more goes through unchanged. Measured: about 40 ns per element before, 20 ns now.
        const make = fn => function (type, props, key) {
          if (off || !props || (props.decorations === undefined && props.user === undefined && (dmUid === null || props.avatar === undefined))) return arguments.length > 3 ? fn.apply(this, arguments) : fn(type, props, key);
          let wrap = null;
          try {
            const d = props.decorations;
            // Chat header: the only username drawn with a "badges" slot (1). Reply previews have none. 24 = AutoMod alert.
            if (d && typeof d === 'object' && props.message && props.author && !props.isRepliedMessage && '1' in d) {
              const uid = props.message.author?.id;
              if (uid && props.message.type !== 24) props = { ...props, decorations: { ...d, 1: after(d[1], uid, 'm') } };
            } else if (props.onClickPremiumGuildIcon && 'ownerTooltipText' in props && !('status' in props) && props.user?.id) wrap = 'mem'; // member list: the row's badges
            else if (typeof type === 'function' && props.channel && props.user && 'voiceChannel' in props && 'nameplate' in props && 'isTyping' in props) type = dmRow(type);
            else if (dmUid && 'decorators' in props && props.avatar) props = { ...props, decorators: after(props.decorators, dmUid, 'dm') };
          } catch (e) { wrap = null; if (++errors === 5) setTimeout(fail, 0, 'error while drawing: ' + String(e?.message || e).slice(0, 80)); }
          const el = arguments.length > 3 ? fn.call(this, type, props, ...Array.prototype.slice.call(arguments, 2)) : fn(type, props, key);
          return wrap ? after(el, props.user.id, wrap, key) : el;
        };
        const mine = { jsx: make(real.jsx) }; mine.jsxs = real.jsxs === real.jsx ? mine.jsx : make(real.jsxs);
        rt.jsx = mine.jsx; rt.jsxs = mine.jsxs;
        undo.push(() => { if (rt.jsx === mine.jsx) rt.jsx = real.jsx; if (rt.jsxs === mine.jsxs) rt.jsxs = real.jsxs; });
      }
      hooked = true;
    };
    const unhook = () => { off = true; while (undo.length) undo.pop()(); };
    const fail = why => { unhook(); for (const k in PART) broken.set(k, why); this.stopCheck(); save(); };
    const isRuntime = m => typeof m?.jsx === 'function' && typeof m.jsxs === 'function' && !!m.Fragment && Object.keys(m).length === 3 && !!Object.getOwnPropertyDescriptor(m, 'jsx')?.writable;
    const connect = () => { const list = [...new Set(T.findAll(isRuntime, 50, 'jsxRuntime').map(x => x.x))]; if (list.length) install(list); return hooked; };

    // Repaint what is on screen when statuses change (batched; only elements whose icons differ are touched).
    let rt = 0; const repaint = () => { rt = 0; if (!document.hidden) all().forEach(el => { paint(el); healthy(el.dataset.kind); }); };
    this.onChange = () => { rt ||= setTimeout(repaint, 250); };
    let listening = null;
    const listen = () => { if (!listening && presence()?.addChangeListener) { listening = presence(); listening.addChangeListener(this.onChange); repaint(); } return !!listening; };

    // ---- a short check after start: names with a known status are on screen but none came through the hook = that part broke ----
    const waiting = {
      m: () => [...document.querySelectorAll('li[id^="chat-messages-"] h3')].some(h3 => { const m = /^chat-messages-(\d+)-(\d+)$/.exec(h3.closest('li').id), msg = m && T.findStore('MessageStore')?.getMessage?.(m[1], m[2]); return msg && msg.type !== 24 && sigOf(msg.author?.id); }),
      mem: () => [...document.querySelectorAll('[data-list-item-id^="members"]')].some(r => sigOf((r.dataset.listItemId.match(/(\d{15,})$/) || [])[1])),
      dm: () => [...document.querySelectorAll('[data-list-item-id^="private-channels"]')].some(r => { const ch = T.findStore('ChannelStore')?.getChannel?.((r.dataset.listItemId.match(/(\d{15,})$/) || [])[1]); return ch?.type === 1 && sigOf(ch.recipients?.[0]); }),
    };
    let checked = 0; const born = Date.now(), atBoot = performance.now() < 60000; // switched on later, rows already drawn would look like a failure
    const check = () => {
      listen();
      if (document.hidden || !hooked || Date.now() - born < 20000 || Date.now() - checked < 15000) return;
      checked = Date.now();
      for (const k in PART) {
        if (seen[k] || broken.has(k) || !opt(KIND[k]) || !waiting[k]()) continue;
        if (++misses[k] >= 3) { broken.set(k, 'names are on screen but the hook never saw them'); save(); }
      }
      if (Object.keys(PART).every(k => seen[k] || broken.has(k)) && listening) this.stopCheck();
    };
    this.stopCheck = () => { this.stopC?.(); this.stopC = null; };

    let tries = 0;
    const begin = () => {
      if (!hooked && !off && !connect() && ++tries >= 120) return fail('Discord\'s element maker was not found');
      if (!hooked || !listen()) this.bt = setTimeout(begin, tries < 20 ? 250 : 1000);
    };
    record();
    begin();
    if (atBoot) this.stopC = T.onDom('PlatformIndicators', check, 5000);
    this.onOpt = e => { if (e.detail?.plugin === 'PlatformIndicators') { record(); all().forEach(paint); } };
    window.addEventListener('tw-opt', this.onOpt);
    this.report = setTimeout(save, 70000);
    this.undoAll = () => {
      unhook(); keeper?.(); keeper = null; clearTimeout(rt); listening?.removeChangeListener?.(this.onChange);
      all().forEach(el => { el.textContent = ''; delete el.dataset.sig; }); // React owns these elements, so they are emptied, not removed
    };
  },
  stop() {
    clearTimeout(this.bt); clearTimeout(this.report); this.stopCheck?.(); this.undoAll?.();
    window.removeEventListener('tw-opt', this.onOpt); this.css?.remove();
    Twilight.ls.set('platHookBroken', null);
  },
});
