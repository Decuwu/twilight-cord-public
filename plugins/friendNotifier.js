// Friend notifier: tells you when someone removes you as a friend, comes online, changes name / avatar or changes status.
// 1.27.0: covers every friend. Each alert has a switch at the top (your own choices / on for everyone / off for everyone),
// each friend has the same icons, and a friend can be ignored completely. The top switch never rewrites your own choices.
Twilight.definePlugin({
  name: 'FriendNotifier',
  vs: 'Nothing: Discord never says when someone removes you, and has no per-friend alerts',
  desc: 'Alerts for every friend: removed you, came online, name / avatar change, status change. Choose per friend or for everyone',
  KINDS: [
    { k: 'removed', def: true, label: 'Removed you as a friend', icon: '<circle cx="9" cy="8" r="4"/><path d="M2 21v-1a6 6 0 0 1 6-6h2a6 6 0 0 1 6 6v1M16 11h6"/>' },
    { k: 'online', def: false, label: 'Came online', icon: '<path d="M6 9a6 6 0 0 1 12 0c0 6 2 7 2 8H4c0-1 2-2 2-8M10 21h4"/>' },
    { k: 'profile', def: false, label: 'Changed name or avatar', icon: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="11" r="2"/><path d="M6 16c.5-1.500 1.5-2 3-2s2.5.5 3 2M15 10h3M15 14h3"/>' },
    { k: 'status', def: false, label: 'Changed status (idle, do not disturb…)', icon: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2.5" fill="currentColor"/>' },
  ],
  ICON: { all: '<path d="m2 13 5 5L17 7M13 17l1 1L23 8"/>', eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>', eyeOff: '<path d="M3 3l18 18M10 5.2A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3 3.6M6.5 6.6C3.700 8.5 2 12 2 12s4 7 10 7a10 10 0 0 0 4-.8"/>' },
  // Saved as { all: { kind: 'on' | 'off' } (missing = your own choices), per: { id: { kind: true | false } }, ignored: [ids] }
  cfg() {
    const T = Twilight; let c = T.ls.get('friendalerts', null);
    if (!c) { // first run after 1.26: carry over the old watched list and the old switches
      c = { all: {}, per: {}, ignored: [] };
      const o = (k, d) => T.opt('FriendNotifier', k, d);
      if (!o('removed', true)) c.all.removed = 'off';
      for (const id of T.ls.get('friendwatch', [])) c.per[id] = { online: !!o('online', true), profile: !!o('profile', true), status: !!o('status', false) };
      T.ls.set('friendalerts', c);
    }
    return { all: c.all || {}, per: c.per || {}, ignored: c.ignored || [] };
  },
  save(c) { Twilight.ls.set('friendalerts', c); },
  choice(c, id, k) { return c.per[id]?.[k] ?? this.KINDS.find(x => x.k === k).def; },
  wants(id, k) { const c = this.cfg(); if (c.ignored.includes(id)) return false; const a = c.all[k]; return a ? a === 'on' : this.choice(c, id, k); },
  friends() { return Twilight.findStore('RelationshipStore')?.getFriendIDs?.() || []; },
  nameOf(id) { const u = Twilight.findStore('UserStore')?.getUser?.(id); return u ? (u.globalName || u.username) : 'user ' + id; },
  CSS: `.tw-fn{display:flex;align-items:center;gap:4px;padding:5px 2px;border-bottom:1px solid var(--tw-line,rgba(255,255,255,.1))}
.tw-fn>.n{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:500 14px "gg sans","Segoe UI",sans-serif;color:var(--tw-text,#dbdee1)}
.tw-fn.top{border:1px solid var(--tw-line,rgba(255,255,255,.14));border-radius:8px;padding:8px;margin:2px 0 6px;background:color-mix(in srgb,var(--tw-text,#fff) 5%,transparent)}
.tw-fn.top>.n{font-weight:700;color:var(--tw-head,#fff)}.tw-fn:not(.top){padding-right:9px}
.tw-fn.ign>.n{opacity:.45;text-decoration:line-through}
.tw-fni{position:relative;flex:none;width:32px;height:30px;display:flex;align-items:center;justify-content:center;border:1px solid transparent;border-radius:6px;background:transparent;color:var(--tw-muted,#949ba4);padding:0;cursor:pointer}
.tw-fni svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.tw-fni:not([aria-disabled=true]):hover{background:color-mix(in srgb,var(--tw-text,#fff) 10%,transparent);color:var(--tw-head,#fff)}
.tw-fni.on,.tw-fni.on:not([aria-disabled=true]):hover{background:var(--tw-brand,#5865f2);color:#fff}
.tw-fni.off,.tw-fni.off:not([aria-disabled=true]):hover{background:color-mix(in srgb,#ed4245 20%,transparent);border-color:#ed4245;color:#ed4245}
.tw-fni.off::before{content:"";position:absolute;left:6px;right:6px;top:50%;height:2px;background:currentColor;transform:rotate(-45deg);border-radius:2px}
.tw-fni[aria-disabled=true]{cursor:default}.tw-fni[aria-disabled=true] svg{opacity:.35}.tw-fni.on[aria-disabled=true]{background:color-mix(in srgb,var(--tw-brand,#5865f2) 35%,transparent)}
.tw-fni::after{content:attr(data-tip);position:absolute;right:0;bottom:calc(100% + 6px);z-index:9;width:max-content;max-width:230px;padding:6px 9px;border-radius:6px;background:#111214;color:#fff;box-shadow:0 4px 14px rgba(0,0,0,.45);font:500 12px/1.35 "gg sans","Segoe UI",sans-serif;text-align:left;pointer-events:none;opacity:0;visibility:hidden}
.tw-fn.top .tw-fni::after{bottom:auto;top:calc(100% + 6px)}.tw-fni:hover::after,.tw-fni:focus-visible::after{opacity:1;visibility:visible}
.tw-fn-key{margin:0 0 8px;font:500 12px/1.4 "gg sans","Segoe UI",sans-serif;color:var(--tw-muted,#949ba4)}`,
  tab: {
    name: 'Friends',
    render() {
      const T = Twilight, { h } = T, p = T.plugins.get('FriendNotifier');
      const q = T.ui.input('Search friends', p.query || ''), top = h('div'), list = h('div'), title = h('div', { className: 'twd-sec' });
      const btn = (icon, cls, tip, fn, locked) => {
        const b = h('button', { type: 'button', className: 'tw-fni' + (cls ? ' ' + cls : '') });
        b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>`;
        b.setAttribute('data-tip', tip); b.setAttribute('aria-label', tip); if (locked) b.setAttribute('aria-disabled', 'true');
        b.onclick = () => { if (!locked) { fn(); draw(); } };
        return b;
      };
      const draw = () => {
        const c = p.cfg(), allOn = p.KINDS.every(x => c.all[x.k] === 'on');
        top.replaceChildren(h('div', { className: 'tw-fn top' }, h('span', { className: 'n', textContent: 'Everyone' }),
          ...p.KINDS.map(({ k, label, icon }) => {
            const a = c.all[k], tip = a === 'on' ? `${label}: ON for everyone. Click to turn off for everyone` : a === 'off' ? `${label}: OFF for everyone. Click to choose per friend` : `${label}: your choice per friend. Click to turn on for everyone`;
            return btn(icon, a || '', tip, () => { const n = p.cfg(); if (!a) n.all[k] = 'on'; else if (a === 'on') n.all[k] = 'off'; else delete n.all[k]; p.save(n); });
          }),
          btn(p.ICON.all, allOn ? 'on' : '', allOn ? 'Everything is on for everyone. Click to go back to your own choices' : 'Turn every alert on for everyone (your own choices are kept)',
            () => { const n = p.cfg(); n.all = allOn ? {} : Object.fromEntries(p.KINDS.map(x => [x.k, 'on'])); p.save(n); })));
        const ids = p.friends(), f = (p.query || '').toLowerCase();
        const found = ids.map(id => [id, p.nameOf(id)]).filter(([, n]) => n.toLowerCase().includes(f)).sort((a, b) => a[1].localeCompare(b[1]));
        const max = p.shown || 30, ign = c.ignored.filter(id => ids.includes(id)).length;
        title.textContent = `Friends (${ids.length})` + (ign ? ` · ${ign} ignored` : '');
        list.replaceChildren(...found.slice(0, max).map(([id, name]) => {
          const ignored = c.ignored.includes(id);
          return h('div', { className: 'tw-fn' + (ignored ? ' ign' : '') }, h('span', { className: 'n', textContent: name }),
            ...p.KINDS.map(({ k, label, icon }) => {
              const a = c.all[k], mine = p.choice(c, id, k);
              const tip = ignored ? `${name} is ignored` : a ? `${label}: ${a.toUpperCase()} for everyone (set at the top). Your choice, ${mine ? 'on' : 'off'}, is kept` : `${label}: ${mine ? 'on' : 'off'} for ${name}`;
              return btn(icon, mine && !ignored ? 'on' : '', tip, () => { const n = p.cfg(); n.per[id] = { ...n.per[id], [k]: !mine }; p.save(n); }, ignored || !!a);
            }),
            btn(ignored ? p.ICON.eyeOff : p.ICON.eye, ignored ? 'off' : '', ignored ? `Stop ignoring ${name}` : `Ignore ${name}: no alerts at all`,
              () => { const n = p.cfg(); n.ignored = ignored ? n.ignored.filter(x => x !== id) : [...n.ignored, id]; p.save(n); }));
        }));
        if (!found.length) list.append(h('div', { className: 'twd-out', textContent: ids.length ? 'No friends match.' : 'Friend list not available yet.' }));
        if (found.length > max) list.append(T.ui.action(`Show more (${found.length - max} left)`, () => { p.shown = max + 50; draw(); }));
      };
      q.oninput = () => { p.query = q.value; p.shown = 30; draw(); };
      draw();
      const id = p.friends()[0] || '0';
      const tests = h('div', { className: 'twd-chips' }, ...[['removed', 'Removed'], ['online', 'Online'], ['name', 'Name'], ['avatar', 'Avatar'], ['status', 'Status']]
        .map(([kind, label]) => h('div', { className: 'twd-chip', textContent: label, title: 'Shows the real alert with a [TEST] tag', onclick: () => p.fire(kind, id, true) })));
      return [h('style', { textContent: p.CSS }), top, h('div', { className: 'tw-fn-key', textContent: 'Top icons: plain = choose per friend, filled = on for everyone, red = off for everyone. Hover any icon to see what it does.' }),
        title, q, list, T.ui.sec('Test an alert'), tests, T.ui.info('Events seen', p.seen || 0)];
    },
  },
  // One place for every alert, used by the real events and by the test buttons.
  fire(kind, id, test) {
    const T = Twilight, n = this.nameOf(id), tag = test ? '[TEST] ' : '';
    const M = { removed: [tag + 'Friend removed', `${n} is no longer your friend (they removed or blocked you)`, 'error'], online: [tag + 'Came online', `${n} is online`, 'success'], name: [tag + 'Name changed', `${n} changed their name`, 'info'],
      avatar: [tag + 'Avatar changed', `${n} changed their avatar`, 'info'], status: [tag + 'Status changed', `${n} changed their status`, 'info'] };
    const m = M[kind]; if (!m) return; T.notify(m[0], m[1], 6000, m[2]); T.log(`FriendNotifier: ${m[0]} ${m[1]}`);
  },
  start() {
    const T = Twilight, me = this; me.seen = 0;
    const mine = new Map(); // friends: last known name / avatar / status
    const isFriend = id => me.friends().includes(id);
    const snap = id => { const u = T.findStore('UserStore')?.getUser?.(id); mine.set(id, { name: u ? (u.globalName || u.username) : undefined, avatar: u?.avatar, status: T.findStore('PresenceStore')?.getStatus?.(id) }); };
    // Name / avatar: only fields that are really in the update are compared.
    const profile = u => {
      const old = mine.get(u.id) || {}, name = u.global_name ?? u.globalName ?? (old.name === undefined ? u.username : undefined), avatar = u.avatar;
      if (me.wants(u.id, 'profile')) { if (old.name && name && name !== old.name) me.fire('name', u.id); if (old.avatar !== undefined && avatar !== undefined && avatar !== old.avatar) me.fire('avatar', u.id); }
      mine.set(u.id, { ...old, name: name || old.name, avatar: avatar === undefined ? old.avatar : avatar });
    };
    const selfRemoved = new Map(); // ids you removed yourself (so only other people's removals alert)
    me.hook = r => { const m = /\/users\/@me\/relationships\/(\d+)/.exec(r.url || ''); if (m && /DELETE/i.test(r.method || '')) selfRemoved.set(m[1], Date.now()); };
    T.net.add(me.hook, 'FriendNotifier');
    me.cfg();
    me.t0 = setTimeout(() => me.friends().forEach(snap), 15000);
    me.undo = T.onFlux({
      RELATIONSHIP_REMOVE: a => {
        me.seen++; const rel = a.relationship || a, id = rel.id || a.id;
        if (rel.type !== 1 || !me.wants(id, 'removed') || Date.now() - (selfRemoved.get(id) || 0) < 15000) return;
        me.fire('removed', id);
      },
      USER_UPDATE: a => { const u = a.user; if (!u?.id || !isFriend(u.id)) return; me.seen++; profile(u); },
      PRESENCE_UPDATES: a => {
        for (const up of a.updates || []) {
          const id = up.user?.id; if (!id || !isFriend(id)) continue; me.seen++;
          if (up.user.avatar !== undefined || up.user.global_name !== undefined || up.user.globalName !== undefined) profile(up.user);
          const old = mine.get(id)?.status, st = up.status; mine.set(id, { ...(mine.get(id) || {}), status: st });
          if (old === undefined || st === undefined || old === st) continue;
          if (old === 'offline' && st !== 'invisible' && me.wants(id, 'online')) me.fire('online', id);
          else if (me.wants(id, 'status')) me.fire('status', id);
        }
      },
    }, 'FriendNotifier');
  },
  stop() { this.undo?.(); clearTimeout(this.t0); Twilight.net.remove(this.hook); },
});
