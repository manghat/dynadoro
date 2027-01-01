// The sync client: encryption, live links and account sync (docs/SYNC.md). No DOM. It gets the network, a place
// to keep its own state, and the app's pages from outside, so tests can run two "devices" against one server.
//
// host: {
//   pages() → { id: page }, order() → [id], extras() → { settings, wins, pomoStreak, run },
//   apply(vault, mine),            // make the app match `vault`; `mine` is what it held a moment ago
//   page(id) → page | null, applyPage(id, page), addPage(page) → id,
//   branch(id, line) → { kind, name, text } | null, // one line of a page and what's under it, and nothing else
//   untouched(id) → bool,          // a sample page nobody edited
//   busy() → bool,                 // mid-composition or mid-drag: apply later
//   backup(),                      // before the first account sync
//   joined(),                      // optional: this device just joined an account that has pages already
//   changed(),                     // status or links changed: redraw
//   note(text) }
(function (root) {
  'use strict';
  const M = typeof module === 'object' && module.exports ? require('./merge.js') : root.DynaMerge;
  const C = root.crypto || (typeof require === 'function' ? require('crypto').webcrypto : null);
  const enc = new TextEncoder(), dec = new TextDecoder();
  const MAX = 4e6, tooBig = () => Object.assign(new Error('too long'), { status: 413 });

  // ─── Bytes ───
  const b64 = (u) => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
  const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const random = (n) => C.getRandomValues(new Uint8Array(n));
  async function through(bytes, stream) {
    const rd = new Blob([bytes]).stream().pipeThrough(stream).getReader(), out = []; let n = 0;
    for (;;) { const { done, value } = await rd.read(); if (done) break; n += value.length; if (n > MAX * 2) throw tooBig(); out.push(value); }
    const all = new Uint8Array(n); let i = 0; for (const x of out) { all.set(x, i); i += x.length; }
    return all;
  }

  // ─── Encryption: AES-GCM over (deflated) JSON. The first byte says how it was packed. ───
  const aes = (key) => C.subtle.importKey('raw', unb64(key), 'AES-GCM', false, ['encrypt', 'decrypt']);
  async function seal(key, value) {
    const raw = enc.encode(JSON.stringify(value)); if (raw.length > MAX * 2) throw tooBig(); // nobody could open it again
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
  // A view-only link is "V" + the same three, and opens something else (docs/SYNC.md, "View-only links").
  const linkCode = (l, kind = 'L') => kind + b64(enc.encode(JSON.stringify([l.s, l.r, l.k])));
  function readLink(code, kind = 'L') {
    try {
      const [s, r, k] = JSON.parse(dec.decode(unb64(code.slice(1))));
      if (code[0] !== kind || !cleanServer(s) || !/^[\w-]{10,40}$/.test(r) || !/^[\w-]{43}$/.test(k)) return null;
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

  // What a view-only link shows now: { version, page }, with no page if nothing has changed since `version`. It needs
  // nothing kept, so it's apart from the client. Throws { status: 404 } once the link has ended.
  async function look(f, code, version = 0) {
    const l = readLink(code, 'V'); if (!l) throw new Error('not a link');
    const res = await f(`${l.s}/api/views/${l.r}?v=${version}`, { method: 'GET', cache: 'no-store' });
    if (!res.ok) throw Object.assign(new Error(`server said ${res.status}`), { status: res.status });
    const got = await res.json();
    return { version: got.version, page: got.data ? cleanPage(await open(l.k, got.data)) : null };
  }

  // ─── Following a shared line through edits (docs/SYNC.md, "Sharing one line") ───
  const columns = (s) => { let c = 0; for (const x of s) { if (x === '\t') c += 2; else if (x === ' ') c++; else break; } return c; };
  // The last line of the branch that starts at `i`, going by indentation.
  function branchEnd(L, i) {
    let end = i; const at = columns(L[i]);
    for (let n = i + 1; n < L.length; n++) { if (!L[n].trim()) continue; if (columns(L[n]) <= at) break; end = n; }
    return end;
  }
  // A branch's words, wherever it is and however deep. Two lines with one name are told apart by this.
  const under = (L, n) => { const at = columns(L[n]); return L.slice(n, branchEnd(L, n) + 1).map((x) => (x.trim() ? columns(x) - at + x.trim() : '')).join('\n'); };
  // Where line `i` of `before` is in `after`, or -1 when that isn't certain: the wrong line would be shown to people it
  // wasn't meant for. `here`: the edit was made in this app just now, so what replaces a line in its place is that line.
  function track(before, after, i, here) {
    const a = before.split('\n'), b = after.split('\n'); if (before === after || i < 0 || i >= a.length) return i < a.length ? i : -1;
    let p = 0; while (p < a.length && p < b.length && a[p] === b[p]) p++;
    let s = 0; while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
    const to = a.length - s, shift = b.length - a.length, words = a[i].trim(); // a[p..to) is what changed
    const where = (L) => L.flatMap((x, n) => (x.trim() === words ? [n] : []));
    const was = words ? where(a) : [], now = words ? where(b) : [];
    if (was.length > 1 || now.length > 1) {
      // Several lines say the same. What's under them tells them apart.
      const end = branchEnd(a, i), mine = under(a, i), same = now.filter((n) => under(b, n) === mine);
      if (same.length === 1) return same[0];
      if (now.length < was.length) return -1;
      if (!same.length) return now.length === was.length && p > i && to <= end + 1 ? i : -1; // changed inside it, nowhere else
      return p > end ? i : to <= i ? i + shift : -1;
    }
    // In its old place, or moved with everything under it. The same words over other lines may be a new line.
    const still = i < p ? i : i >= to ? i + shift : a.length === b.length ? i : -1;
    if (now.length) return now[0] === still || under(a, i) === under(b, now[0]) ? now[0] : -1;
    if (i < p || i >= to) return still; // an empty line
    const A = a.slice(p, to), B = b.slice(p, b.length - s);
    if (A.length === 1 && B.length === 1) return here || M.score(words, B[0].trim()) > 0 ? p : -1;
    const pair = M.align(A.map((x) => x.trim()), B.map((x) => x.trim())).find(([x]) => x === i - p), like = pair ? M.score(words, B[pair[1]].trim()) : 0;
    return like >= 2 || (here && like > 0) ? p + pair[1] : -1;
  }

  // The account carries view-only links among the settings, one each, because versions up to 2.9.4 keep the settings
  // they don't know but drop any other new part of the account. The app never sees them. An ended one is 0.
  const VIEW = 'link.';
  const plain = (s) => s && Object.fromEntries(Object.entries(s).filter(([k]) => !k.startsWith(VIEW)));
  const viewsIn = (v) => Object.fromEntries(Object.entries((v && v.settings) || {}).filter(([k, x]) => k.startsWith(VIEW) && (x === 0 || (x && x.r === k.slice(VIEW.length)))).map(([k, x]) => [k.slice(VIEW.length), x]));
  const withViews = (s, views) => ({ ...plain(s), ...Object.fromEntries(Object.entries(views).map(([r, x]) => [VIEW + r, x])) });

  function createSync({ host, storage, fetch: f, server }) {
    const blank = () => ({ device: b64(random(9)), server: null, account: null, base: null, version: 0, links: {}, rooms: {}, sent: {}, said: {}, past: {}, left: {}, archive: {}, views: {}, on: {}, at: {}, lost: {}, had: {}, put: {}, runAt: 0, ringer: null, verifier: null });
    const load = () => {
      try {
        const s = JSON.parse(storage.get() || '{}');
        return { ...blank(), ...s, ...(s.views ? {} : { views: copy(viewsIn(s.base)) }) }; // written by 2.9.4, which had them among the settings
      } catch (e) { return blank(); }
    };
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

    // The line you have open (`zoom`) is where you are, so it stays on this device: pages go out with the one they came
    // with. It can't just be left out: copies of the app up to 2.9.4 open whatever it says.
    const placeless = (pages) => {
      const was = (st.base && st.base.pages) || {};
      return Object.fromEntries(Object.entries(pages).map(([id, p]) => [id, was[id] && 'zoom' in p ? { ...p, zoom: was[id].zoom } : p]));
    };
    const snapshot = () => {
      const x = host.extras();
      return { pages: placeless(host.pages()), order: host.order(), settings: withViews(x.settings, st.views), wins: x.wins, pomoStreak: x.pomoStreak, run: { v: x.run, at: st.runAt, by: st.ringer }, links: st.links };
    };
    // The app changed underneath the person: everything except the links (both kinds), which live here.
    const withoutLinks = (v) => ({ ...v, links: null, settings: plain(v.settings) });

    // Joining an account for the first time on this device: its settings win over this device's, untouched sample
    // pages stay behind, and a page that's already there under another id isn't added twice. A timer that's going here
    // goes on, unless one is going in the account that was touched later.
    function firstJoin(mine, theirs) {
      const on = (r) => !!(r && r.v && r.v.phase !== 'done'), stays = on(mine.run) && !(on(theirs.run) && theirs.run.at >= mine.run.at);
      const have = new Map(Object.entries(theirs.pages || {}).map(([id, p]) => [M.stable(shared(p)), id])), twin = (id) => have.get(M.stable(shared(mine.pages[id])));
      const drop = Object.keys(mine.pages).filter((id) => !(theirs.pages || {})[id] && (twin(id) || (host.untouched(id) && !onPage(id).length && !(stays && mine.run.v.docId === id))));
      for (const r of drop.flatMap(onPage)) st.views[r].d = twin(st.views[r].d); // the same page, under its other id
      const pages = { ...mine.pages }; drop.forEach((id) => delete pages[id]);
      const local = { ...mine, pages, order: mine.order.filter((id) => pages[id]) };
      if (stays && drop.includes(mine.run.v.docId)) local.run = { ...mine.run, v: { ...mine.run.v, docId: twin(mine.run.v.docId) } };
      // Folders join up rather than one side's winning: this device's pages keep the place they had.
      const { folders, ...settings } = mine.settings || {};
      return { local, base: { pages: {}, settings, run: stays ? theirs.run : mine.run, wins: mine.wins, pomoStreak: mine.pomoStreak, links: {} } };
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
        if (!base && theirs) { ({ local, base } = firstJoin(local, theirs)); if (host.joined) host.joined(); }
        const merged = M.mergeVault(base, local, theirs), placed = joinViews(st.base, theirs);
        if (merged.settings) merged.settings = withViews(merged.settings, st.views);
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
          follow(false); host.apply({ ...show, settings: plain(show.settings) }, mine);
          st.runAt = merged.run ? merged.run.at : st.runAt; st.ringer = merged.run ? merged.run.by : st.ringer;
        }
        follow(false); relocate(placed);
        const settled = () => { for (const id of leaving) delete st.left[id]; };
        if (theirs && sameVault(merged, theirs)) { settled(); st.base = theirs; st.version = got.version; st.past[a.id] = past; forget(a.id); told(merged, linked); keep(); return; }
        // Theirs is in the app now, so it's what the next round starts from, even if this write is refused. Otherwise
        // their words would look like ours next time, and come back beside their newer ones.
        if (theirs) { for (const id of leaving) if (st.left[id]) st.left[id].met = true; st.base = theirs; st.version = got.version; st.past[a.id] = past; if (got.data) forget(a.id); keep(); }
        const data = await seal(a.key, { ...merged, past });
        if (st.account !== a) return;
        let put;
        try { put = await call(a.server, 'PUT', '/api/vault', { data: sending(a.id, data, merged), version: got.version || 0 }, a.token); }
        catch (e) {
          if (direct && e.status === 404) { keep(); continue; }
          if (e.status === 402) { const n = (st.sent[a.id] || []).pop(); if (st.said[a.id]) delete st.said[a.id][n]; keep(); } // refused, so it can't have landed
          throw e;
        }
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
        if (!M.same(merged, mine)) { follow(false); host.applyPage(id, merged); follow(false); }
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
          lane.turn = job().then(() => '', (e) => (e.status === 413 ? (key === 'account' ? 'Your pages are too big to sync together: 8 MB of text is the most. They’re safe on this device.' : 'A shared page is too long to sync. Your words are safe on this device.') : e.status ? e.message : 'offline'));
          const error = await lane.turn; lane.turn = null;
          errors.set(key, error);
          if (owed.delete(key) && !error) go('account', accountTurn);
          status = { at: Date.now(), error: [...errors].filter(([k]) => (k === 'account' ? st.account : k === 'views' ? liveViews().length : st.links[k])).map(([, e]) => e).find(Boolean) || '' };
          host.changed();
          // Given up on after a long wait: the next check or edit tries again. At once, and a stuck server would keep this
          // busy for good, with whoever waits for sync() behind it.
          if (error && Date.now() - lane.since > GRACE) break;
        } while (lane.again);
      };
      turns().finally(() => { lanes.delete(key); if (!lanes.size) { const done = rest; idle = rest = null; done(); } });
    }
    const goLinks = (ids) => ids.forEach((id) => go(id, () => syncRoom(id)));
    const late = () => [...lanes].filter(([k, l]) => k !== 'account' && k !== 'views' && l.turn && Date.now() - l.since < GRACE);
    async function lateLinks() {
      const left = Math.max(0, ...late().map(([, l]) => l.since + GRACE - Date.now()));
      if (left) { let t; await Promise.race([Promise.all(late().map(([, l]) => l.turn)), new Promise((ok) => { t = setTimeout(ok, left); })]); clearTimeout(t); }
    }
    // ─── The plan, on a server that charges for sync (docs/SYNC.md, "Paying for sync") ───
    // `plan` is the server's last answer, null from one that doesn't charge. Once it has ended the account rests here:
    // links go on, pages stay, and it's asked again now and then, or soon after a visit to the checkout (`buying`).
    const ended = () => !!(st.account && st.account.plan && st.account.plan.state === 'ended');
    const planDue = (a) => Date.now() - (a.planAt || 0) > (a.buying && Date.now() - a.buying < 36e5 ? 15e3 : ended() ? 6e5 : 432e5);
    async function checkPlan() {
      const a = st.account; if (!a) return null;
      const was = a.plan && a.plan.state; let plan;
      try { plan = (await call(a.server, 'GET', `/api/account${a.buying ? '?fresh=1' : ''}`, null, a.token)).plan || null; }
      catch (e) { if (e.status !== 404) throw e; plan = null; } // a server from before plans
      if (st.account !== a) return null;
      a.plan = plan && plan.state !== 'free' ? plan : null; a.planAt = Date.now(); if (!ended()) a.rested = false;
      if (a.buying && plan && plan.state === 'paid') { a.buying = 0; if (was !== 'paid') host.note('Thank you. Your pages are syncing.'); }
      keep(); host.changed();
      return a.plan;
    }
    const stopped = () => Object.assign(new Error('Sync has stopped. Your pages are safe on this device.'), { status: 402 });
    async function accountTurn() {
      await lateLinks();
      owed.clear(); if (!lanes.get('account').again) lanes.forEach((l, k) => { if (k !== 'account' && k !== 'views' && l.turn) owed.add(k); });
      const a = st.account, before = Object.keys(st.links); let refused = null;
      try {
        if (a && planDue(a)) try { await checkPlan(); } catch (e) { if (e.status === 401) throw e; }
        // Reading never needs a plan, so a device that hasn't looked since it ended gets what's there, once.
        const last = st.account === a && ended() && !!a.key; if (last && a.rested) throw stopped();
        try { await syncAccount(); } catch (e) { if (last && e.status === 402) { a.rested = true; keep(); } throw e; }
        if (last && st.account === a) { a.rested = true; keep(); throw stopped(); }
      }
      catch (e) {
        if (st.account !== a) return; // signed out while waiting: not about this account
        if (e.status === 401) { signOutHere(); host.note('You’ve been signed out. Your pages are still on this device.'); }
        else if (e.wrongKey) { st.account.key = null; keep(); }
        else if (e.status === 402) { if (!ended()) { a.plan = { ...a.plan, state: 'ended' }; a.planAt = 0; keep(); } refused = stopped(); }
        else throw e;
      }
      goLinks(Object.keys(st.links).filter((id) => !before.includes(id)));
      if (liveViews().length) go('views', viewsTurn); // after the account, so what's published isn't older than what it has
      if (refused) throw refused; // said in Settings; the links above don't need a plan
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

    // ─── View-only links (docs/SYNC.md) ───
    // `views`: { id: { d: page, s: server, r: id, k: reading key, w: writing secret, t, i: a shared line's words and
    // place } | 0 once ended }, the part that syncs. This device's own: `on`, each page's text when its shared lines were
    // last followed; `at`, where they are here (-1: gone); `lost`, when that ends its link, and `had`, what it was; `put`, what this device last published.
    // Gone by an edit made here: time to undo it, or to paste it somewhere. By one from elsewhere: this device may only be behind.
    const LOST = 60e3, LOST_THERE = 600e3, DAY = 864e5, LOCAL = ['at', 'lost', 'had', 'put'];
    const liveViews = () => Object.keys(st.views).filter((r) => st.views[r]);
    const onPage = (id) => liveViews().filter((r) => st.views[r].d === id);
    const isLine = (r) => st.views[r].t !== undefined;
    const only = (L, words) => { const all = L.flatMap((x, n) => (x.trim() === words ? [n] : [])); return all.length === 1 ? all[0] : -1; };
    function put(r, L, i, here, was) {
      const v = st.views[r];
      if (was !== undefined && !st.lost[r]) st.had[r] = was;
      if (i < 0 || !L[i].trim()) { const back = L.flatMap((x, n) => (x.trim() && under(L, n) === st.had[r] ? [n] : [])); if (back.length === 1) i = back[0]; }
      st.at[r] = i;
      if (i >= 0 && L[i].trim()) { v.t = L[i].trim(); v.i = i; delete st.lost[r]; delete st.had[r]; }
      else st.lost[r] = st.lost[r] || Date.now() + (here ? LOST : LOST_THERE);
    }
    // Call after every edit: the smaller the step, the surer it is where a line went.
    function follow(here) {
      let any = false;
      for (const id of new Set([...Object.keys(st.on), ...liveViews().filter(isLine).map((r) => st.views[r].d)])) {
        const lines = onPage(id).filter(isLine), page = lines.length ? host.page(id) : null, was = st.on[id];
        if (!lines.length) { delete st.on[id]; any = true; continue; }
        if (!page || (was === page.text && lines.every((r) => st.at[r] !== undefined))) continue;
        const L = page.text.split('\n');
        for (const r of lines) {
          if (st.at[r] === undefined || was === undefined) locate(r, L);
          else { const i = st.at[r]; put(r, L, i < 0 ? -1 : track(was, page.text, i, here), here, i < 0 ? undefined : under(was.split('\n'), i)); }
        }
        st.on[id] = page.text; any = true;
      }
      if (any) keep();
    }
    // Where another device says the line is.
    function locate(r, L) { const v = st.views[r]; put(r, L, L[v.i] !== undefined && L[v.i].trim() === v.t ? v.i : only(L, v.t)); }
    // Another device's word on a line it renamed or moved. If its words aren't here yet, what's known here stands.
    function relocate(rs) {
      for (const r of rs) {
        const v = st.views[r], page = v && isLine(r) && host.page(v.d); if (!page) continue;
        const L = page.text.split('\n'); if ((L[v.i] !== undefined && L[v.i].trim() === v.t) || only(L, v.t) >= 0) locate(r, L);
      }
    }
    // The account's links and this device's. A side without one never means it ended (an older version may have written);
    // that's always said, with a 0. Answers the ones whose line another device placed.
    function joinViews(base, theirs) {
      const b = viewsIn(base), t = viewsIn(theirs), changed = [];
      for (const [r, x] of Object.entries(t)) {
        const m = st.views[r];
        if (m === 0 || M.same(m, x)) continue;
        if (x === 0) forgetView(r);
        else if (m === undefined || M.same(m, b[r])) { st.views[r] = copy(x); changed.push(r); }
      }
      return changed;
    }
    function forgetView(r) { st.views[r] = 0; for (const k of LOCAL) delete st[k][r]; }
    async function endView(r) {
      const v = st.views[r]; if (!v) return;
      try { await call(v.s, 'DELETE', `/api/views/${r}`, null, v.w); } catch (e) { if (e.status !== 404) throw e; }
      if (st.views[r]) forgetView(r);
      follow(false); keep(); host.changed();
    }
    // What a link shows: the page, or the line and what's under it. This is all that's ever encrypted for it.
    const shownBy = (id, line) => { const p = line == null ? host.page(id) : host.branch(id, line); return p ? shared(p) : null; };
    const digest = async (p) => b64(new Uint8Array(await C.subtle.digest('SHA-256', enc.encode(M.stable(shared(p))))));
    async function publish(r) {
      const v = st.views[r]; if (!v) return;
      if (!host.page(v.d)) return endView(r); // deleting a page ends its links
      if (isLine(r) && st.lost[r]) {
        if (Date.now() < st.lost[r]) return;
        await endView(r); host.note('The line you shared is gone, so its view-only link has ended.'); return;
      }
      const page = shownBy(v.d, isLine(r) ? st.at[r] : null); if (!page) return;
      const h = await digest(page), done = (version) => { if (st.views[r]) { st.put[r] = { v: version, h, at: Date.now() }; keep(); } };
      let last = st.put[r];
      if (last && last.h === h && Date.now() - last.at < DAY) return;
      try {
        for (let tries = 0; tries < 4; tries++) {
          let version = last ? last.v : 0;
          // Never published from here, someone else wrote, or the daily look that keeps the link alive.
          if (!last || last.h === h) {
            const got = await call(v.s, 'GET', `/api/views/${r}?v=${version}`);
            if (!got.data || (last && last.h === h) || (await digest(await open(v.k, got.data))) === h) return done(got.version);
            version = got.version;
          }
          const data = await seal(v.k, page); if (!st.views[r]) return;
          const sent = await call(v.s, 'PUT', `/api/views/${r}`, { data, version }, v.w);
          if (sent.status !== 409) return done(sent.version);
          last = null;
        }
      } catch (e) {
        if (e.status === 413) { done(last ? last.v : 0); throw e; } // too long to send: not again until it changes
        if (e.status !== 404) throw e;
        if (!st.views[r]) return;
        forgetView(r); follow(false); keep(); host.note('A view-only link of yours has ended.'); host.changed();
      }
    }
    async function viewsTurn() {
      follow(false); if (host.busy()) return;
      let error = null;
      for (const r of liveViews()) try { await publish(r); } catch (e) { error = e; }
      if (error) throw error;
    }
    // `line`: a line of the page, or null for all of it.
    const viewOf = (id, line = null) => onPage(id).find((r) => (line == null ? !isLine(r) : isLine(r) && st.at[r] === line)) || null;
    async function shareView(id, line = null) {
      follow(true);
      let r = viewOf(id, line);
      if (!r) {
        const page = shownBy(id, line); if (!page) throw new Error('nothing to share');
        const s = cleanServer(serverURL()), k = b64(random(32)), text = host.page(id).text;
        const made = await call(s, 'POST', '/api/views', { data: await seal(k, page) });
        r = made.id; st.views[r] = { d: id, s, r, k, w: made.owner };
        if (line != null) {
          // It may have moved while we waited.
          const L = text.split('\n'), v = st.views[r]; Object.assign(v, { t: L[line].trim(), i: line }); st.at[r] = line;
          delete st.views[r]; follow(true); st.views[r] = v; // the page's other lines first: `on` is for all of them
          const now = host.page(id); if (now) { st.on[id] = now.text; put(r, now.text.split('\n'), track(text, now.text, line, true), true, under(L, line)); }
        }
        st.put[r] = { v: made.version, h: await digest(page), at: Date.now() };
        keep(); host.changed(); sync();
      }
      return `${st.views[r].s}/app/#p=${linkCode(st.views[r], 'V')}`;
    }
    async function stopView(r) { await endView(r); sync(); }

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
      // The account's view-only links go on from its other devices.
      for (const r of Object.keys(viewsIn(st.base))) { delete st.views[r]; for (const k of LOCAL) delete st[k][r]; }
      follow(false); st.account = null; st.base = null; st.version = 0; keep(); host.changed();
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
      sync, share, join, stop, signInUrl, redeem, enterKey, signOut, deleteAccount, checkPlan,
      // The address of the page that takes the payment ('year' or 'month'), and of the one for receipts and cancelling.
      async checkout(every) {
        const a = st.account, { url } = await call(a.server, 'POST', '/api/billing/checkout', { every }, a.token);
        a.buying = Date.now(); keep(); return url;
      },
      async manage() { const a = st.account, { url } = await call(a.server, 'POST', '/api/billing/manage', {}, a.token); a.planAt = 0; keep(); return url; },
      // Something a person did to the timer: this device now rings, and its timer is the newest.
      touchedRun() { if (!lanes.size) st = load(); st.runAt = Date.now(); st.ringer = st.device; keep(); },
      // Nothing arrives once sync has stopped, so then every device rings for itself.
      quiet: () => !!(st.account && st.account.key && !ended() && st.ringer && st.ringer !== st.device),
      linked: (id) => st.links[id] || null,
      shareView, stopView, viewOf,
      // Lines of this page shared by themselves: where each is, -1 for one that's gone.
      linesOf: (id) => onPage(id).filter(isLine).map((r) => (st.at[r] === undefined ? st.views[r].i : st.at[r])),
      follow(here = true) { if (!liveViews().length) return; if (!lanes.size) st = load(); follow(here); },
      active: () => !!((st.account && st.account.key) || Object.keys(st.links).length || liveViews().length),
      account: () => st.account,
      recoveryKey: () => (st.account && st.account.key ? toRecovery(st.account.key) : ''),
      server: serverURL,
      setServer(s) { const c = s ? cleanServer(s) : null; if (s && !c) return false; st.server = c; keep(); host.changed(); return true; },
      status: () => status,
      reload() { st = load(); },
    };
  }

  // What the plan says in Settings, the same words in both apps. `buy`: offer the two prices. `manage`: there's a
  // subscription, or was one.
  function planWords(plan, now = Date.now()) {
    if (!plan) return null;
    const on = (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }), manage = !!plan.customer;
    if (plan.due && plan.state === 'paid') return { title: 'Your last payment didn’t go through', sub: `Your card will be tried again. To keep syncing after ${on(plan.until)}, update it under Manage.`, buy: false, manage };
    if (plan.state === 'paid') return { title: 'Sync is paid for', sub: plan.renews ? `Renews on ${on(plan.until)}.` : `Ends on ${on(plan.until)}. Your pages stay on your devices.`, buy: false, manage };
    if (plan.state === 'trial') { const n = Math.max(1, Math.ceil((plan.until - now) / 864e5)); return { title: `${n} ${n === 1 ? 'day' : 'days'} left of your trial`, sub: 'After that, sync stops unless you subscribe. Your pages stay on your devices. A subscription starts the day you pay.', buy: true, manage }; }
    if (plan.due && plan.state === 'ended') return { title: 'Sync has stopped', sub: 'Your last payment didn’t go through. Your pages are safe on this device. Update your card under Manage and they carry on syncing.', buy: false, manage };
    return { title: 'Sync has stopped', sub: 'Your pages are safe on this device. Subscribe and they carry on syncing where they left off.', buy: true, manage };
  }
  const trialWords = (b) => (b ? `${b.trial ? `Free for ${b.trial} days, no card needed. Then ` : ''}${b.year} a year or ${b.month} a month, plus any tax.` : '');

  const api = { createSync, planWords, trialWords, look, track, seal, open, toRecovery, fromRecovery, linkCode, readLink, cleanServer };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DynaSync = api;
})(typeof self !== 'undefined' ? self : globalThis);
