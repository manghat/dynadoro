// The sync client: encryption, live links and account sync (docs/SYNC.md). No DOM. It gets the network, a place
// to keep its own state, and the app's pages from outside, so tests can run two "devices" against one server.
//
// host: {
//   pages() → { id: page }, order() → [id], extras() → { settings, wins, pomoStreak, run },
//   apply(vault, mine),            // make the app match `vault`; `mine` is what it held a moment ago
//   page(id) → page | null, applyPage(id, page), addPage(page) → id,
//   untouched(id) → bool,          // a sample page nobody edited
//   busy() → bool,                 // mid-composition or mid-drag: apply later
//   backup(),                      // before the first account sync
//   changed(),                     // status or links changed: redraw
//   note(text) }
(function (root) {
  'use strict';
  const M = typeof module === 'object' && module.exports ? require('./merge.js') : root.DynaMerge;
  const C = root.crypto || (typeof require === 'function' ? require('crypto').webcrypto : null);
  const enc = new TextEncoder(), dec = new TextDecoder();
  const MAX = 4e6;

  // ─── Bytes ───
  const b64 = (u) => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
  const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const random = (n) => C.getRandomValues(new Uint8Array(n));
  async function through(bytes, stream) {
    const rd = new Blob([bytes]).stream().pipeThrough(stream).getReader(), out = []; let n = 0;
    for (;;) { const { done, value } = await rd.read(); if (done) break; n += value.length; if (n > MAX * 2) throw new Error('too long'); out.push(value); }
    const all = new Uint8Array(n); let i = 0; for (const x of out) { all.set(x, i); i += x.length; }
    return all;
  }

  // ─── Encryption: AES-GCM over (deflated) JSON. The first byte says how it was packed. ───
  const aes = (key) => C.subtle.importKey('raw', unb64(key), 'AES-GCM', false, ['encrypt', 'decrypt']);
  async function seal(key, value) {
    const raw = enc.encode(JSON.stringify(value));
    const packed = typeof CompressionStream === 'function' ? await through(raw, new CompressionStream('deflate-raw')) : null;
    const body = new Uint8Array(1 + (packed || raw).length); body[0] = packed ? 1 : 0; body.set(packed || raw, 1);
    const iv = random(12), ct = new Uint8Array(await C.subtle.encrypt({ name: 'AES-GCM', iv }, await aes(key), body));
    const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
    return b64(out);
  }
  async function open(key, data) {
    const u = unb64(data);
    let body;
    try { body = new Uint8Array(await C.subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12) }, await aes(key), u.subarray(12))); }
    catch (e) { throw Object.assign(new Error('wrong key'), { wrongKey: true }); }
    const raw = body[0] === 1 ? await through(body.subarray(1), new DecompressionStream('deflate-raw')) : body.subarray(1);
    return JSON.parse(dec.decode(raw));
  }

  // ─── The recovery key: the account key itself, written so a person can copy it (Crockford base32) ───
  const ABC = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  function toRecovery(key) {
    let bits = 0, v = 0, out = '';
    for (const byte of unb64(key)) { v = (v << 8) | byte; bits += 8; while (bits >= 5) { out += ABC[(v >>> (bits - 5)) & 31]; bits -= 5; } v &= (1 << bits) - 1; }
    if (bits) out += ABC[(v << (5 - bits)) & 31];
    return out.match(/.{1,4}/g).join('-');
  }
  function fromRecovery(text) {
    const s = String(text || '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
    if (s.length !== 52) return null;
    const out = new Uint8Array(32); let bits = 0, v = 0, n = 0;
    for (const ch of s) { const x = ABC.indexOf(ch); if (x < 0) return null; v = (v << 5) | x; bits += 5; if (bits >= 8) { out[n++] = (v >>> (bits - 8)) & 255; bits -= 8; } v &= (1 << bits) - 1; }
    return b64(out);
  }

  // ─── Live link codes: "L" + [server, room, key]. They travel after the # like copy links do. ───
  const cleanServer = (s) => {
    try { const u = new URL(String(s).trim()); if (u.protocol !== 'https:' && !(u.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(u.hostname))) return null; return (u.origin + u.pathname).replace(/\/+$/, ''); } catch (e) { return null; }
  };
  const linkCode = (l) => 'L' + b64(enc.encode(JSON.stringify([l.s, l.r, l.k])));
  function readLink(code) {
    try {
      const [s, r, k] = JSON.parse(dec.decode(unb64(code.slice(1))));
      if (code[0] !== 'L' || !cleanServer(s) || !/^[\w-]{10,40}$/.test(r) || !/^[\w-]{43}$/.test(k)) return null;
      return { s: cleanServer(s), r, k };
    } catch (e) { return null; }
  }
  // What someone else's link sends is theirs to write: only these three fields, bounded, no control characters.
  function cleanPage(p, kind) {
    if (!p || typeof p.text !== 'string' || typeof p.name !== 'string') throw new Error('not a page');
    const clean = (s) => s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
    return { kind: kind || (p.kind === 'project' ? 'project' : 'plan'), name: clean(p.name).replace(/\n/g, ' ').slice(0, 60), text: clean(p.text).slice(0, 200000) };
  }
  const copy = (v) => JSON.parse(JSON.stringify(v));
  const shared = (p) => ({ kind: p.kind, name: p.name, text: p.text });

  function createSync({ host, storage, fetch: f, server }) {
    const blank = () => ({ device: b64(random(9)), server: null, account: null, base: null, version: 0, links: {}, rooms: {}, sent: {}, said: {}, past: {}, left: {}, archive: {}, runAt: 0, ringer: null, verifier: null });
    const load = () => { try { return { ...blank(), ...JSON.parse(storage.get() || '{}') }; } catch (e) { return blank(); } };
    let st = load(), status = { at: 0, error: '' };
    const keep = () => storage.set(JSON.stringify(st));
    // A write can land while its answer is lost. Each one starts with 16 random characters, its name, noted with its
    // words before it's sent. What's stored also names the writes it was built on (`past`), so this device finds its own
    // there even when others have written on top. What it said then is what was last agreed.
    const PAST = 40, BIG = 3e5; // the newest words, BIG characters at most: this state has to fit in the browser's storage
    // Names in `sent`, as versions up to 2.9.2 have them, so going back to one works; the words are apart, in `said`.
    const sending = (k, data, value) => {
      const n = data.slice(0, 16), old = st.said[k] || {}, said = {}; let room = BIG;
      st.sent[k] = [...(st.sent[k] || []).slice(-7), n];
      for (const x of [...st.sent[k]].reverse()) { const v = x === n ? copy(value) : old[x]; if (v && (room -= JSON.stringify(v).length) >= 0) said[x] = v; }
      st.said[k] = said; keep(); return data;
    };
    const forget = (k) => { delete st.sent[k]; delete st.said[k]; };
    const after = (past, data) => [...past, data.slice(0, 8)].slice(-PAST);
    const pastOf = (v) => (v && Array.isArray(v.past) ? v.past.filter((x) => typeof x === 'string' && x.length === 8).slice(-PAST) : []);
    function agreed(k, data, theirs, past) {
      if (!data) return null;
      for (const n of [...(st.sent[k] || [])].reverse()) {
        if (data.startsWith(n)) return theirs;
        const v = (st.said[k] || {})[n]; if (v && past.includes(n.slice(0, 8))) return v;
      }
      return null;
    }
    const serverURL = () => st.server || server;

    async function call(base, method, path, body, token) {
      const res = await f(base + path, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
      let json = null; try { json = await res.json(); } catch (e) {}
      if (!res.ok && res.status !== 409) throw Object.assign(new Error((json && json.error) || `server said ${res.status}`), { status: res.status });
      if (!json && res.status !== 204) throw new TypeError('the answer was cut off');
      return { status: res.status, ...json };
    }

    const snapshot = () => {
      const x = host.extras();
      return { pages: host.pages(), order: host.order(), settings: x.settings, wins: x.wins, pomoStreak: x.pomoStreak, run: { v: x.run, at: st.runAt, by: st.ringer }, links: st.links };
    };
    // The app changed underneath the person: everything except the links, which live here.
    const withoutLinks = (v) => ({ ...v, links: null });

    // Joining an account for the first time on this device: its settings win over this device's, untouched sample
    // pages stay behind, and a page that's already there under another id isn't added twice. A timer that's going here
    // goes on, unless one is going in the account that was touched later.
    function firstJoin(mine, theirs) {
      const on = (r) => !!(r && r.v && r.v.phase !== 'done'), stays = on(mine.run) && !(on(theirs.run) && theirs.run.at >= mine.run.at);
      const have = new Map(Object.entries(theirs.pages || {}).map(([id, p]) => [M.stable(shared(p)), id])), twin = (id) => have.get(M.stable(shared(mine.pages[id])));
      const drop = Object.keys(mine.pages).filter((id) => !(theirs.pages || {})[id] && (twin(id) || (host.untouched(id) && !(stays && mine.run.v.docId === id))));
      const pages = { ...mine.pages }; drop.forEach((id) => delete pages[id]);
      const local = { ...mine, pages, order: mine.order.filter((id) => pages[id]) };
      if (stays && drop.includes(mine.run.v.docId)) local.run = { ...mine.run, v: { ...mine.run.v, docId: twin(mine.run.v.docId) } };
      return { local, base: { pages: {}, settings: mine.settings, run: stays ? theirs.run : mine.run, wins: mine.wins, pomoStreak: mine.pomoStreak, links: {} } };
    }

    // A page with a live link reaches this account's devices twice: through the link, and in here. Merging it on both
    // routes would take the slower one's older text for someone else's edit. So the link decides its words, also
    // while its server can't be reached: they wait on this device until it can. In here they're a copy, put there only by the device that wrote them
    // (`mine`), and only over words the link has had. Versions up to 2.9 put words in here before the link gets them:
    // writing the link's older ones over those would take the last few letters away from whoever is typing there.
    // An entry without `mine` was saved by such a version: it may have words the account doesn't, so it counts.
    const had = (room, t) => {
      if (room.copy === t.text) return true; // it came from the link
      const now = room.base.text.split('\n');
      return t.text.split('\n').every((l) => now.some((x) => x.startsWith(l)));
    };
    const linkedHere = () => Object.keys(st.links).filter((id) => st.rooms[id]);
    function linkWords(v, base, theirs, linked) {
      if (!linked.length) return v;
      const pages = { ...v.pages };
      for (const id of linked) {
        const room = st.rooms[id]; if (!pages[id] || !room) continue;
        const t = theirs && theirs.pages[id], b = base && base.pages[id];
        const from = !t || (room.mine !== false && b && b.text === t.text && b.name === t.name && had(room, t)) ? room.base : t;
        pages[id] = { ...pages[id], text: from.text, name: from.name };
      }
      return { ...v, pages };
    }
    // The account has this device's words for these pages now.
    function told(v, linked) { for (const id of linked) { const room = st.rooms[id], p = v.pages[id]; if (room && p && p.text === room.base.text && p.name === room.base.name) { room.mine = false; room.copy = p.text; } } }

    // When a link ends, the page goes back to merging through the account, whose words for it may be older or newer than
    // what the link last had here. So the account notes which version of the link its words have (`rooms`: { r, v }, with
    // the link's words beside it once the page's own have moved on), and a device keeps its own last version in `left`.
    // The older of the two is where both started from.
    function leave(id) {
      const l = st.links[id], room = st.rooms[id], v = room && (room.version || room.at);
      if (l && v && room.base && st.account) st.left[id] = { r: l.r, v, text: room.base.text, name: room.base.name };
      if (l) { forget(l.r); delete st.past[l.r]; }
      delete st.links[id]; delete st.rooms[id];
    }
    const words = (x) => ({ text: x.text, name: x.name });
    const noted = (v, id) => { const n = v && v.rooms && v.rooms[id], p = v && v.pages[id]; return n && p ? { ...words(p), ...n } : null; };
    function startedFrom(base, theirs) {
      if (!base || !theirs) return base;
      const pages = { ...base.pages };
      for (const [id, l] of Object.entries(st.left)) {
        const n = noted(theirs, id);
        if (!n || n.r !== l.r) continue;
        let from = n.v < l.v ? n : l;
        // What the account last had is in the page here too (`met`), so both started from that and the link's words.
        const m = l.met && noted(base, id);
        if (m && m.r === l.r) from = m.v < from.v ? M.mergePage(m, words(base.pages[id]), words(from)) : base.pages[id];
        pages[id] = { ...pages[id], ...words(from) };
      }
      return { ...base, pages };
    }
    // The newest version of its link that each page has the words of.
    function notes(merged, theirs, linked) {
      const out = {};
      for (const [id, p] of Object.entries(merged.pages)) {
        const t = theirs && theirs.pages[id], room = st.rooms[id], l = st.left[id];
        let n = noted(theirs, id);
        if (linked.includes(id) && room && st.links[id]) { if (!t || !M.same(words(t), words(p))) n = room.version ? { r: st.links[id].r, v: room.version, ...words(room.base) } : null; }
        else if (l && !(n && n.r === l.r && n.v >= l.v)) n = l;
        if (n) out[id] = { r: n.r, v: n.v, ...(M.same(words(n), words(p)) ? {} : words(n)) };
      }
      return Object.keys(out).length ? out : undefined;
    }
    // The notes alone are no reason to write: versions up to 2.9.2 drop them, and the two would go on for ever.
    const sameVault = (a, b) => M.same({ ...a, rooms: null }, { ...b, rooms: null });

    async function syncAccount() {
      const a = st.account; if (!a || !a.key) return;
      let linked = linkedHere();
      for (let tries = 0; tries < 5; tries++) {
        // Something to send: send it straight away. The server refuses it if anyone wrote since, and then we look.
        // Not after a send without an answer (`sent`): look first, or more failed ones would push out the name of one that landed.
        const direct = !tries && !!st.base && st.version > 0 && !st.sent[a.id] && !host.busy() && !sameVault(linkWords(copy(snapshot()), st.base, st.base, linked), st.base);
        const got = direct ? { version: st.version } : await call(a.server, 'GET', `/api/vault?v=${st.version}`, null, a.token);
        const theirs = got.data ? await open(a.key, got.data) : got.version && got.version === st.version ? st.base : null;
        const past = got.data ? after(pastOf(theirs), got.data) : st.past[a.id] || [];
        if (got.data) delete theirs.past;
        if (st.account !== a) return; // signed out while waiting
        if (host.busy()) return;
        const lastAgreed = agreed(a.id, got.data, theirs, past); if (lastAgreed) st.base = lastAgreed;
        // Ended on another of this account's devices: here too, before its words are merged.
        const was = (st.base && st.base.links) || {}, now = (theirs && theirs.links) || {};
        if (theirs) for (const id of linkedHere()) if (was[id] && M.same(was[id], st.links[id]) && (!now[id] || now[id].r !== was[id].r)) leave(id);
        // A send to an ended link may still be on its way. Whether it landed says which version this device had last.
        if (Object.keys(st.left).some((id) => !st.left[id].met && late().some(([k]) => k === id))) {
          keep(); await lateLinks();
          if (st.account !== a || host.busy()) return;
        }
        linked = linked.filter((id) => st.links[id] && st.rooms[id]); // one may have ended meanwhile
        const leaving = Object.keys(st.left);
        const mine = copy(snapshot());
        let local = linkWords(mine, st.base, theirs, linked), base = startedFrom(st.base, theirs);
        // Every page this device knew about is gone at once: that's lost storage, not a decision. Join afresh.
        const known = base ? Object.keys(base.pages || {}) : [];
        if (known.length > 1 && !known.some((id) => mine.pages[id])) base = null;
        if (!base && theirs) ({ local, base } = firstJoin(local, theirs));
        const merged = M.mergeVault(base, local, theirs);
        // `local` has the words to keep for these pages; they aren't merged again.
        for (const id of linked) if (merged.pages[id] && local.pages[id]) merged.pages[id] = { ...merged.pages[id], text: local.pages[id].text, name: local.pages[id].name };
        const rooms = notes(merged, theirs, linked); if (rooms) merged.rooms = rooms;
        // A link that arrived through the account: the page came with it, so that's where this device starts from.
        for (const id of Object.keys(merged.links || {})) if (!st.links[id] && !st.rooms[id] && theirs && theirs.pages[id]) st.rooms[id] = { base: shared(theirs.pages[id]), version: 0, at: (noted(theirs, id) || {}).v, mine: false, copy: theirs.pages[id].text };
        st.links = copy(merged.links || {}); // a copy: the base must not move when a link is added or removed
        // What's on screen stays as it is where the link decides.
        const show = { ...merged, pages: { ...merged.pages } };
        for (const id of linked) if (show.pages[id] && mine.pages[id]) show.pages[id] = { ...show.pages[id], text: mine.pages[id].text, name: mine.pages[id].name };
        if (!sameVault(withoutLinks(show), withoutLinks(mine))) {
          host.apply(show, mine);
          st.runAt = merged.run ? merged.run.at : st.runAt; st.ringer = merged.run ? merged.run.by : st.ringer;
        }
        const settled = () => { for (const id of leaving) delete st.left[id]; };
        if (theirs && sameVault(merged, theirs)) { settled(); st.base = theirs; st.version = got.version; st.past[a.id] = past; forget(a.id); told(merged, linked); keep(); return; }
        // Theirs is in the app now, so it's what the next round starts from, even if this write is refused. Otherwise
        // their words would look like ours next time, and come back beside their newer ones.
        if (theirs) { for (const id of leaving) if (st.left[id]) st.left[id].met = true; st.base = theirs; st.version = got.version; st.past[a.id] = past; if (got.data) forget(a.id); keep(); }
        const data = await seal(a.key, { ...merged, past });
        if (st.account !== a) return;
        let put;
        try { put = await call(a.server, 'PUT', '/api/vault', { data: sending(a.id, data, merged), version: got.version || 0 }, a.token); }
        catch (e) { if (direct && e.status === 404) { keep(); continue; } throw e; }
        if (st.account !== a) return;
        if (put.status !== 409) { settled(); st.base = copy(merged); st.version = put.version; st.past[a.id] = after(past, data); forget(a.id); told(merged, linked); keep(); return; }
        keep(); // someone else wrote first: go round again
      }
    }

    async function syncRoom(id) {
      const link = st.links[id]; if (!link) return;
      const ended = () => !st.links[id] || st.links[id].r !== link.r; // while we waited: stopped here, or gone from the account
      // Deleting a page you shared ends its link too.
      if (!host.page(id)) {
        if (link.o) { try { await call(link.s, 'DELETE', `/api/rooms/${link.r}`, null, link.o); } catch (e) { if (e.status !== 404) return; } }
        if (ended()) return;
        leave(id); delete st.left[id]; keep(); return;
      }
      for (let tries = 0; tries < 5; tries++) {
        const room = st.rooms[id] || { base: null, version: 0 };
        const direct = !tries && !!room.base && room.version > 0 && !st.sent[link.r] && !host.busy() && !M.same({ ...shared(host.page(id)), kind: '' }, { ...room.base, kind: '' });
        let got;
        try { got = direct ? { version: room.version } : await call(link.s, 'GET', `/api/rooms/${link.r}?v=${room.version}`); }
        catch (e) {
          if (ended()) return;
          if (e.status !== 404) throw e;
          leave(id); keep(); host.note('That live link has ended. Your copy of the page stays.'); host.changed(); return;
        }
        const read = got.data ? await open(link.k, got.data) : null;
        const theirs = read ? cleanPage(read, room.base && room.base.kind) : room.base, past = read ? after(pastOf(read), got.data) : st.past[link.r] || [];
        if (host.busy() || ended()) return;
        const page = host.page(id); if (!page || !theirs) return;
        const known = agreed(link.r, got.data, theirs, past), mine = shared(page), merged = M.mergePage(known || room.base || undefined, mine, theirs);
        merged.kind = mine.kind;
        if (!M.same(merged, mine)) host.applyPage(id, merged);
        const said = { mine: !!known || room.mine, copy: room.copy }; if (got.data) forget(link.r); st.past[link.r] = past; // what linkWords goes by
        if (M.same(merged, theirs)) { st.rooms[id] = { base: theirs, version: got.version, ...said }; keep(); return; }
        st.rooms[id] = { base: theirs, version: got.version, ...said }; keep(); // as in syncAccount: theirs is in the page now
        const data = await seal(link.k, { ...merged, past });
        if (ended()) return;
        let put;
        try { put = await call(link.s, 'PUT', `/api/rooms/${link.r}`, { data: sending(link.r, data, merged), version: got.version }); }
        catch (e) { if (ended()) return; if (direct && e.status === 404) continue; throw e; } // looking says properly that it has ended
        if (ended()) { // it got there first: the others may have these words from the link
          const l = st.left[id];
          if (l && !l.met && l.r === link.r && put.status !== 409 && put.version > l.v) { Object.assign(l, words(merged), { v: put.version }); keep(); }
          return;
        }
        // What the account has been told may have changed meanwhile, so `copy` is read now.
        if (put.status !== 409) { st.rooms[id] = { ...st.rooms[id], base: merged, version: put.version, mine: true }; st.past[link.r] = after(past, data); forget(link.r); keep(); return; }
      }
    }

    // The account and each link go at their own pace, so a request that hangs holds up only its own. One thing at a time
    // for each: a call while it's busy asks for one more go.
    // Links first where they're quick: what the account carries for a shared page is what its link last agreed on, and
    // linkWords keeps it right when they aren't. The account goes round again once a late link has answered (`owed`).
    const GRACE = 1500;
    const lanes = new Map(), errors = new Map(), owed = new Set();
    let idle = null, rest = null;
    function go(key, job) {
      const busy = lanes.get(key); if (busy) { busy.again = true; return; }
      const lane = { again: false, since: 0, turn: null }; lanes.set(key, lane);
      const turns = async () => {
        do {
          lane.again = false; lane.since = Date.now();
          lane.turn = job().then(() => '', (e) => (e.status ? e.message : 'offline'));
          const error = await lane.turn; lane.turn = null;
          errors.set(key, error);
          if (owed.delete(key) && !error) go('account', accountTurn);
          status = { at: Date.now(), error: [...errors].filter(([k]) => (k === 'account' ? st.account : st.links[k])).map(([, e]) => e).find(Boolean) || '' };
          host.changed();
          // Given up on after a long wait: the next check or edit tries again. At once, and a stuck server would keep this
          // busy for good, with whoever waits for sync() behind it.
          if (error && Date.now() - lane.since > GRACE) break;
        } while (lane.again);
      };
      turns().finally(() => { lanes.delete(key); if (!lanes.size) { const done = rest; idle = rest = null; done(); } });
    }
    const goLinks = (ids) => ids.forEach((id) => go(id, () => syncRoom(id)));
    const late = () => [...lanes].filter(([k, l]) => k !== 'account' && l.turn && Date.now() - l.since < GRACE);
    async function lateLinks() {
      const left = Math.max(0, ...late().map(([, l]) => l.since + GRACE - Date.now()));
      if (left) { let t; await Promise.race([Promise.all(late().map(([, l]) => l.turn)), new Promise((ok) => { t = setTimeout(ok, left); })]); clearTimeout(t); }
    }
    async function accountTurn() {
      await lateLinks();
      owed.clear(); if (!lanes.get('account').again) lanes.forEach((l, k) => { if (k !== 'account' && l.turn) owed.add(k); });
      const a = st.account, before = Object.keys(st.links);
      try { await syncAccount(); }
      catch (e) {
        if (st.account !== a) return; // signed out while waiting: not about this account
        if (e.status === 401) { signOutHere(); host.note('You’ve been signed out. Your pages are still on this device.'); }
        else if (e.wrongKey) { st.account.key = null; keep(); }
        else throw e;
      }
      goLinks(Object.keys(st.links).filter((id) => !before.includes(id)));
    }
    // Resolves once nothing is on its way any more.
    function sync() {
      idle = idle || new Promise((ok) => { rest = ok; });
      const all = idle; goLinks(Object.keys(st.links)); go('account', accountTurn);
      return all;
    }

    // ─── Live links ───
    async function share(id) {
      if (!st.links[id]) {
        const s = cleanServer(serverURL()), page = shared(host.page(id)), k = b64(random(32));
        const made = await call(s, 'POST', '/api/rooms', { data: await seal(k, page) });
        st.links[id] = { s, r: made.id, k, o: made.owner };
        st.rooms[id] = { base: page, version: made.version, mine: true }; delete st.left[id];
        keep(); host.changed();
      }
      const l = st.links[id];
      return `${l.s}/app/#p=${linkCode(l)}`;
    }
    async function join(code) {
      const link = readLink(code); if (!link) throw new Error('not a link');
      const known = Object.keys(st.links).find((id) => st.links[id].r === link.r && host.page(id));
      if (known) return known;
      const got = await call(link.s, 'GET', `/api/rooms/${link.r}?v=0`);
      const page = cleanPage(await open(link.k, got.data));
      const id = host.addPage(page);
      st.links[id] = link; st.rooms[id] = { base: page, version: got.version };
      keep(); host.changed();
      return id;
    }
    // The person who made the link ends it for everyone; anyone else just leaves it.
    async function stop(id) {
      const l = st.links[id]; if (!l) return;
      if (l.o) { try { await call(l.s, 'DELETE', `/api/rooms/${l.r}`, null, l.o); } catch (e) { if (e.status !== 404) throw e; } }
      leave(id); keep(); host.changed(); sync();
    }

    // ─── Accounts ───
    // The page opens this address; the server sends back a one-time code that only this device can redeem.
    async function signInUrl(flow) {
      // The sign-in finishes on the server it started with, whatever the setting says by then.
      st.verifier = b64(random(32)); st.pending = cleanServer(serverURL()); keep();
      const challenge = b64(new Uint8Array(await C.subtle.digest('SHA-256', enc.encode(st.verifier))));
      return `${st.pending}/api/auth/google?flow=${flow}&challenge=${challenge}`;
    }
    async function redeem(code) {
      if (!st.verifier) throw new Error('start signing in from here first');
      const s = st.pending || cleanServer(serverURL());
      const r = await call(s, 'POST', '/api/auth/redeem', { code, verifier: st.verifier });
      st.verifier = null; st.pending = null; st.server = s === server ? null : s;
      const old = st.archive[r.account];
      st.account = { server: s, id: r.account, token: r.token, email: r.email, key: old ? old.key : null, isNew: false };
      st.base = old ? old.base : null; st.version = 0;
      host.backup();
      // A new account: this device makes the key, and claims the account by writing first.
      if (!st.account.key && !r.hasData) { st.account.key = b64(random(32)); st.account.isNew = true; }
      keep(); host.changed();
      await sync();
    }
    async function enterKey(text) {
      const a = st.account, key = fromRecovery(text);
      if (!a || !key) return false;
      const got = await call(a.server, 'GET', '/api/vault?v=0', null, a.token);
      if (got.data) { try { await open(key, got.data); } catch (e) { return false; } }
      a.key = key; keep(); host.changed(); await sync();
      return true;
    }
    // The key and what was last agreed stay here (not the session), so signing in again doesn't double pages.
    function signOutHere() {
      const a = st.account; if (!a) return;
      if (a.key) st.archive[a.id] = { key: a.key, base: st.base };
      st.account = null; st.base = null; st.version = 0; keep(); host.changed();
    }
    async function signOut() {
      const a = st.account; if (!a) return;
      try { await call(a.server, 'POST', '/api/auth/logout', null, a.token); } catch (e) {}
      signOutHere();
    }
    async function deleteAccount() {
      const a = st.account; if (!a) return;
      await call(a.server, 'DELETE', '/api/account', null, a.token);
      delete st.archive[a.id]; forget(a.id); delete st.past[a.id]; st.left = {}; st.account = null; st.base = null; st.version = 0; keep(); host.changed();
    }

    return {
      savedKey() { if (st.account) { st.account.isNew = false; keep(); } },
      sync, share, join, stop, signInUrl, redeem, enterKey, signOut, deleteAccount,
      // Something a person did to the timer: this device now rings, and its timer is the newest.
      touchedRun() { if (!lanes.size) st = load(); st.runAt = Date.now(); st.ringer = st.device; keep(); },
      quiet: () => !!(st.account && st.account.key && st.ringer && st.ringer !== st.device),
      linked: (id) => st.links[id] || null,
      active: () => !!((st.account && st.account.key) || Object.keys(st.links).length),
      account: () => st.account,
      recoveryKey: () => (st.account && st.account.key ? toRecovery(st.account.key) : ''),
      server: serverURL,
      setServer(s) { const c = s ? cleanServer(s) : null; if (s && !c) return false; st.server = c; keep(); host.changed(); return true; },
      status: () => status,
      reload() { st = load(); },
    };
  }

  const api = { createSync, seal, open, toRecovery, fromRecovery, linkCode, readLink, cleanServer };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DynaSync = api;
})(typeof self !== 'undefined' ? self : globalThis);
