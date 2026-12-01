// Runs inside a YouTube embed frame (twilight.js puts it there). The player asks /youtubei/v1/player what to play; the ad
// fields are removed from that answer before the player reads it. Resolves with how many were removed from the first
// answer (for reports/launch.txt). Nothing else is read or changed.
(() => {
  if (window.__twYtFilter) return null;
  window.__twYtFilter = true;
  const AD_KEYS = ['adPlacements', 'playerAds', 'adSlots'];
  let report; const first = new Promise(r => { report = r; });
  const isPlayer = res => { try { const u = new URL(res.url); return u.origin === location.origin && u.pathname === '/youtubei/v1/player'; } catch { return false; } };
  const strip = data => {
    let n = 0;
    if (data && typeof data === 'object') for (const k of AD_KEYS) if (Object.prototype.hasOwnProperty.call(data, k)) { delete data[k]; n++; }
    report(n);
    return n;
  };
  const { json, text } = Response.prototype;
  Response.prototype.json = async function () {
    const data = await json.call(this);
    if (isPlayer(this)) strip(data);
    return data;
  };
  Response.prototype.text = async function () {
    const body = await text.call(this);
    if (!isPlayer(this)) return body;
    try { const data = JSON.parse(body); return strip(data) ? JSON.stringify(data) : body; } catch { return body; }
  };
  return first;
})();
