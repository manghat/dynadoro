// The sync client: encryption, live links and account sync (docs/SYNC.md). No DOM. It gets the network, a place
// to keep its own state, and the app's pages from outside, so tests can run two "devices" against one server.
//
// host: {
//   pages() → { id: page }, order() → [id], extras() → { settings, wins, pomoStreak, run },
//   apply(vault, mine),            // make the app match `vault`; `mine` is what it held a moment ago
//   page(id) → page | null, applyPage(id, page), addPage(page) → id,
//   branch(id, line) → { kind, name, text } | null, // one line of a page and what's under it, and nothing else
//   title(kind, line) → string,    // what a line is called, without its tick, number and tags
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
  async function sealHere(key, roomId, value) {
    const raw = enc.encode(JSON.stringify(value));
    const iv = random(12), additionalData = enc.encode(`here|${roomId}`);
    const ct = new Uint8Array(await C.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, await aes(key), raw));
    const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
    return b64(out);
  }
  async function openHere(key, roomId, data) {
    const u = unb64(data), additionalData = enc.encode(`here|${roomId}`);
    const raw = new Uint8Array(await C.subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12), additionalData }, await aes(key), u.subarray(12)));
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
  async function openView(code, data) {
    const l = readLink(code, 'V'); if (!l) throw new Error('not a link');
    return cleanPage(await open(l.k, data));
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

  // ─── A line edited together: cutting it out and putting it back (docs/SYNC.md, "Editing one line together") ───
  // Indentation alone says what's in it. The only place that cuts it out: nothing else about the page may be in here.
  const strip = (x, n) => { let c = 0, i = 0; while (c < n && (x[i] === ' ' || x[i] === '\t')) c += x[i++] === '\t' ? 2 : 1; return ' '.repeat(Math.max(0, c - n)) + x.slice(i); };
  const canon = (x) => (x.trim() ? x : '');
  function cutLine(text, i) { const L = text.split('\n'), at = columns(L[i]); return L.slice(i, branchEnd(L, i) + 1).map((x) => canon(x) && strip(x, at)).join('\n'); }
  // Blank lines someone's caret may be on keep the spaces they have in `from`.
  function keepBlanks(from, to) {
    const A = from.split('\n'); if (!A.some((x) => x && !x.trim())) return to;
    const B = to.split('\n'); for (const [a, b] of M.align(A.map(canon), B.map(canon))) if (!A[a].trim() && !B[b].trim()) B[b] = A[a];
    return B.join('\n');
  }
  function putLine(text, i, body) {
    const L = text.split('\n'), lead = /^[ \t]*/.exec(L[i])[0];
    L.splice(i, branchEnd(L, i) - i + 1, ...body.split('\n').map((x) => x && lead + x));
    return keepBlanks(text, L.join('\n'));
  }
  // What the other person sent, as it goes on the page: everything under its first line. { body, before, after: the blank
  // lines round it, tidy: whether it was like that already }, or null if there are no words.
  function inside(text) {
    const L = text.split('\n'), k = L.findIndex((x) => x.trim()); if (k < 0) return null;
    let last = L.length - 1, left = null; while (!L[last].trim()) last--;
    const at = columns(L[k]), own = L.slice(k, last + 1).map(canon), bare = (x) => x.replace(/^[ \t]+/, '');
    const body = own.map((x, n) => {
      if (!x || !n) return bare(x);
      const c = columns(x); if (c <= (left ?? at)) left = c;
      return left === null ? strip(x, at) : ' '.repeat(c - left + 2) + bare(x);
    }).join('\n');
    return { body, before: L.slice(0, k), after: L.slice(last + 1), tidy: body === own.join('\n') };
  }
  const first = (body) => body.split('\n', 1)[0];
  // `body` with what changed between `from` and what's in the room now.
  function takeIn(body, from, room) { const got = inside(M.mergeText(from, body, room ? room.body : first(from))); return got ? got.body : first(body); }
  // Lines that cross the edge of a shared one. `B`, `X`, `Y`: the parts of the three versions. Merged part by part, a line that
  // left one part and came into another looks new there, and would stay in both if the other side changed or moved it too.
  // So it's settled first, for lines whose name is there once in each version: it goes where it was moved to, with both changes.
  function across(B, X, Y) {
    const parts = [B, X, Y].map((v) => v.map((t) => t.split('\n')));
    const [b, x, y] = parts.map((v) => { const n = new Map(); v.forEach((L, k) => L.forEach((l, i) => { const w = l.trim() && M.identity(l); if (w && (i || k === v.length - 1)) n.set(w, n.has(w) ? null : { k, l }); })); return n; });
    const at = (v, k, l) => parts[v][k].lastIndexOf(l), lead = (l) => /^[ \t]*/.exec(l)[0];
    for (const [w, o] of b) {
      const m = x.get(w), t = y.get(w); if (!o || !m || !t || (m.k === o.k && t.k === o.k)) continue;
      const mover = m.k !== o.k ? 1 : 2, [to, other] = mover === 1 ? [m, t] : [t, m], body = M.mergeText(o.l.trim(), m.l.trim(), t.l.trim()).split('\n').map((l) => lead(to.l) + l);
      parts[3 - mover][other.k].splice(at(3 - mover, other.k, other.l), 1);
      parts[mover][to.k].splice(at(mover, to.k, to.l), 1, ...body);
    }
    return parts.map((v) => v.map((L) => L.join('\n')));
  }
  // A page's merge with the shared lines apart from the rest, so one can move while it's edited. `at`: [{ b, m, t }], where
  // each is in the three versions. → { text, at: [where each is now] }, or null if they can't be told apart.
  function mergeAround(base, mine, theirs, at) {
    if (mine === theirs || theirs === base) return { text: mine, at: at.map((x) => x.m) };
    if (mine === base) return { text: theirs, at: at.map((x) => x.t) };
    const mark = (k) => String.fromCharCode(0xe000 + k).repeat(4), MARK = /^([ \t]*)([\ue000-\uefff])\2{3}$/;
    const parted = (text, key) => {
      const L = text.split('\n'), out = [];
      const spans = at.map((x, k) => ({ k, i: x[key], e: branchEnd(L, x[key]) })).sort((x, y) => x.e - x.i - (y.e - y.i) || y.i - x.i);
      for (const { k, i, e } of spans) {
        const n = columns(text.split('\n')[i]), lead = /^[ \t]*/.exec(L[i])[0];
        out[k] = L.slice(i, e + 1).filter((x) => x !== null).map((x) => strip(x, n)).join('\n');
        L[i] = lead + mark(k); for (let j = i + 1; j <= e; j++) L[j] = null;
      }
      return [...out, L.filter((x) => x !== null).join('\n')];
    };
    // Nothing is under a mark. A line the merge put there belongs to what's above it, and would be shared by mistake.
    const clear = (text) => {
      const L = text.split('\n');
      for (let i = 0; i < L.length; i++) if (MARK.test(L[i])) { const e = branchEnd(L, i); if (e > i) { L.splice(i, e - i + 1, ...L.slice(i + 1, e + 1), L[i]); i--; } }
      return L.join('\n');
    };
    const [B, X, T] = across(parted(base, 'b'), parted(mine, 'm'), parted(theirs, 't')), both = X.map((m, k) => clear(M.mergeText(B[k], m, T[k])));
    const out = [], to = [];
    const grow = (text, lead) => {
      for (const x of text.split('\n')) {
        const m = MARK.exec(x), k = m && m[2].charCodeAt(0) - 0xe000;
        if (!m || k >= at.length) out.push(x && lead + x);
        else if (to[k] === undefined) { const got = inside(both[k]); if (got) { to[k] = out.length; grow(got.body, lead + m[1]); } } // moved on both sides: one of the places
      }
    };
    grow(both[at.length], '');
    return at.every((_, k) => to[k] !== undefined) ? { text: keepBlanks(mine, out.join('\n')), at: to } : null;
  }
  // `track` for edits made elsewhere, which can be many at once: what's under a line also says which one it is.
  // `loose`: a name that's there once is enough. Only for merging a page whose words another link decides.
  function find(before, after, i, loose) {
    const to = track(before, after, i, false); if (to >= 0 || i < 0) return to;
    const a = before.split('\n'), b = after.split('\n'); if (i >= a.length || !a[i].trim()) return -1;
    const A = under(a, i).split('\n').slice(1).filter(Boolean); if (!A.length && !loose) return -1;
    const kept = (n) => { const B = under(b, n).split('\n').slice(1).filter(Boolean); return A.filter((x) => B.some((y) => M.score(x.replace(/^\d+/, ''), y.replace(/^\d+/, '')) >= 2)).length; };
    // The only line of that name, before and after, and something under it is the same.
    const named = (L) => L.flatMap((x, n) => (M.score(a[i].trim(), x.trim()) >= 2 ? [n] : [])), now = named(b);
    if (now.length === 1 && named(a).length === 1 && (loose || kept(now[0]))) return now[0];
    const pair = M.align(a.map((x) => x.trim()), b.map((x) => x.trim())).find(([x]) => x === i);
    return pair && b[pair[1]].trim() && A.length && kept(pair[1]) * 2 >= A.length ? pair[1] : -1;
  }
  // Tells two versions of a page's text apart. Not a secret: it's only kept where the text is.
  function hash(s) { let a = 0x811c9dc5, b = 5381; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = (Math.imul(b, 33) + c) | 0; } return `${s.length}.${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`; }
  // ─── Who wrote it: an app that doesn't know where a shared line ends may have put something private under it ───
  // Devices that know the line leave a print of the page (`g`) and of the line with what's under it (`c`) beside each
  // text they write. Others can't, so after one of them changed the line neither fits.
  const print = (text, i, was) => ({ g: hash(text), c: i >= 0 ? hash(cutLine(text, i)) : was && was.c });
  // Whether `text` is as such a device left it, or has the line exactly as it did, in one place: { i: where, if it was looked for }.
  function vouched(x, text) {
    if (!x || !x.g) return null; if (x.g === hash(text)) return {};
    const all = text.split('\n').flatMap((l, n) => (l.trim() && x.c && hash(cutLine(text, n)) === x.c ? [n] : []));
    return all.length === 1 ? { i: all[0] } : null;
  }
  // Which of the owner's words the room's were built on: the newest it names. When it has lost count, the nearest.
  function builtOn(e, room) {
    const outs = e.out || [], has = (n) => room.n === n || room.past.includes(n);
    for (const o of [...outs].reverse()) if (has(o.n)) return o.text;
    // The write straight after that version would be the newest one.
    if (!outs.length || room.v === e.v + 1 || (e.n && has(e.n))) return e.b;
    const now = new Set(room.text.split('\n').map((x) => x.trim())), near = (t) => { const l = t.split('\n'); return l.filter((x) => now.has(x.trim())).length / l.length; };
    return [e.b, ...outs.map((o) => o.text)].reduce((a, b) => (near(b) > near(a) ? b : a)); // if in doubt the older: a line may come back, but none goes missing
  }

  // The account carries view-only links among the settings, one each, because versions up to 2.9.4 keep the settings
  // they don't know but drop any other new part of the account. The app never sees them. An ended one is 0.
  const VIEW = 'link.';
  // Lines edited together go the same way.
  const LINE = 'line.', PERSON = 'person.', own = (k) => k.startsWith(VIEW) || k.startsWith(LINE) || k.startsWith(PERSON);
  const plain = (s) => s && Object.fromEntries(Object.entries(s).filter(([k]) => !own(k)));
  const linesIn = (v) => Object.fromEntries(Object.entries((v && v.settings) || {}).filter(([k, x]) => k.startsWith(LINE) && (x === 0 || (x && x.r === k.slice(LINE.length)))).map(([k, x]) => [k.slice(LINE.length), x]));
  const viewsIn = (v) => Object.fromEntries(Object.entries((v && v.settings) || {}).filter(([k, x]) => k.startsWith(VIEW) && (x === 0 || (x && x.r === k.slice(VIEW.length)))).map(([k, x]) => [k.slice(VIEW.length), x]));
  const personIdsIn = (v) => Object.fromEntries(Object.entries((v && v.settings) || {}).filter(([k, x]) => k.startsWith(PERSON) && (x === 0 || (typeof x === 'string' && /^[\w-]{4,40}$/.test(x)))).map(([k, x]) => [k.slice(PERSON.length), x]));
  const withViews = (s, views, lines, persons) => ({ ...plain(s), ...Object.fromEntries([...Object.entries(views).map(([r, x]) => [VIEW + r, x]), ...Object.entries(lines).map(([r, x]) => [LINE + r, x]), ...Object.entries(persons || {}).map(([r, x]) => [PERSON + r, x])]) });

  function createSync({ host, storage, fetch: f, server }) {
    const blank = () => ({ device: b64(random(9)), server: null, account: null, base: null, version: 0, links: {}, rooms: {}, sent: {}, said: {}, past: {}, left: {}, archive: {}, views: {}, on: {}, at: {}, lost: {}, had: {}, put: {}, lines: {}, spots: {}, giving: {}, split: {}, told: {}, mess: {}, person: {}, dropPerson: {}, nameAt: 0, lastName: '', runAt: 0, ringer: null, verifier: null });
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
    // `value`: what of it this device's pages have. `split`: what's stored has more (words from a shared line's room).
    const sending = (k, data, value, split) => {
      const n = data.slice(0, 16), old = st.said[k] || {}, said = {}; let room = BIG;
      st.sent[k] = [...(st.sent[k] || []).slice(-7), n];
      for (const x of [...st.sent[k]].reverse()) { const v = x === n ? copy(value) : old[x]; if (v && (room -= JSON.stringify(v).length) >= 0) said[x] = v; }
      st.said[k] = said; if (split) st.split[k] = [...(st.split[k] || []).slice(-7), n]; keep(); return data;
    };
    // The last write was turned down. With none before it still unanswered, a line being handed over stays where it was.
    const unsend = (k) => {
      const n = (st.sent[k] || []).pop(); if (st.said[k]) delete st.said[k][n]; if (st.split[k]) st.split[k] = st.split[k].filter((x) => x !== n);
      if (!(st.sent[k] || []).length) { forget(k); for (const r of Object.keys(st.giving)) if (keeps(r)) delete st.giving[r]; } keep();
    };
    const forget = (k) => { delete st.sent[k]; delete st.said[k]; delete st.split[k]; };
    const after = (past, data) => [...past, data.slice(0, 8)].slice(-PAST);
    const pastOf = (v) => (v && Array.isArray(v.past) ? v.past.filter((x) => typeof x === 'string' && x.length === 8).slice(-PAST) : []);
    function agreed(k, data, theirs, past) {
      if (!data) return null;
      for (const n of [...(st.sent[k] || [])].reverse()) {
        if (data.startsWith(n)) return (st.split[k] || []).includes(n) ? (st.said[k] || {})[n] || null : theirs;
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
      return { pages: placeless(host.pages()), order: host.order(), settings: withViews(x.settings, st.views, linesOut(st.base), st.person), wins: x.wins, pomoStreak: x.pomoStreak, run: { v: x.run, at: st.runAt, by: st.ringer }, links: st.links };
    };
    const cleanDisplayName = (s) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40) : '');
    const myName = () => {
      const n = cleanDisplayName((host.extras().settings || {}).displayName);
      if (n !== st.lastName) { st.lastName = n; st.nameAt = Date.now(); keep(); }
      return n;
    };
    const personIdFor = (r) => { if (!r) return null; if (!st.person[r] || st.person[r] === 0) { st.person[r] = b64(random(9)); keep(); } return st.person[r]; };
    const peopleOf = (v) => M.cleanPeople(v && v.people);
    const localRoster = (r, basePeople) => {
      const pid = personIdFor(r), name = myName(), out = { ...(basePeople || {}) };
      const now = Date.now(), cur = out[pid], at = st.nameAt || now;
      if (name) {
        if (!cur || cur.removed || cur.name !== name) out[pid] = { ...(cur && !cur.removed ? cur : {}), name, updatedAt: Math.max(at, cur ? cur.updatedAt + 1 : 0) };
      } else if (cur && !cur.removed) {
        out[pid] = { removed: true, updatedAt: Math.max(at, cur.updatedAt + 1) };
      }
      for (const old of st.dropPerson[r] || []) {
        if (old === pid) continue;
        const prev = out[old];
        if (!prev || !prev.removed) out[old] = { removed: true, updatedAt: Math.max(now, prev ? prev.updatedAt + 1 : 0) };
      }
      return out;
    };
    // The app changed underneath the person: everything except the links (both kinds), which live here.
    const withoutLinks = (v) => ({ ...v, links: null, settings: plain(v.settings) });

    // Joining an account for the first time on this device: its settings win over this device's, untouched sample
    // pages stay behind, and a page that's already there under another id isn't added twice. A timer that's going here
    // goes on, unless one is going in the account that was touched later.
    function firstJoin(mine, theirs) {
      const on = (r) => !!(r && r.v && r.v.phase !== 'done'), stays = on(mine.run) && !(on(theirs.run) && theirs.run.at >= mine.run.at);
      const have = new Map(Object.entries(theirs.pages || {}).map(([id, p]) => [M.stable(shared(p)), id])), twin = (id) => have.get(M.stable(shared(mine.pages[id])));
      const drop = Object.keys(mine.pages).filter((id) => !(theirs.pages || {})[id] && (twin(id) || (host.untouched(id) && !onPage(id).length && !linesOn(id).length && !(stays && mine.run.v.docId === id))));
      for (const r of drop.flatMap(onPage)) st.views[r].d = twin(st.views[r].d); // the same page, under its other id
      for (const r of drop.flatMap(linesOn)) st.lines[r].d = twin(st.lines[r].d);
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
      if (l) { forget(l.r); delete st.past[l.r]; pushed.delete(l.r); delete st.dropPerson[l.r]; if (st.person[l.r]) st.person[l.r] = 0; }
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
        const merged = M.mergeVault(base, local, theirs), placed = joinViews(st.base, theirs); joinLines(theirs, !!got.data); checkLines(st.base, mine, theirs, linked);
        if (theirs) {
          const bp = personIdsIn(st.base), tp = personIdsIn(theirs);
          const activeRooms = new Set(Object.values(merged.links || {}).map((l) => l && l.r).filter(Boolean));
          for (const [r, tpid] of Object.entries(tp)) {
            const mpid = st.person[r];
            if (tpid === 0) {
              if (!activeRooms.has(r)) { st.person[r] = 0; delete st.dropPerson[r]; }
            } else if (mpid === undefined) {
              st.person[r] = tpid;
            } else if (mpid === 0) {
              if (activeRooms.has(r)) st.person[r] = tpid;
            } else if (mpid !== tpid) {
              // Account's existing id wins; if both made at once, smaller wins; give up the other with a tombstone.
              const win = bp[r] === tpid ? tpid : bp[r] === mpid ? mpid : tpid < mpid ? tpid : mpid;
              if (win !== mpid) {
                st.person[r] = win;
                const drops = st.dropPerson[r] || [];
                if (!drops.includes(mpid)) st.dropPerson[r] = [...drops, mpid];
              }
            }
          }
        }
        if (merged.settings) merged.settings = withViews(merged.settings, st.views, linesOut(theirs), st.person);
        const spots = mergeLines(merged, base, mine, theirs, linked);
        if (theirs && unseen(Object.keys(spots), (id) => merged.pages[id].text, (id) => (theirs.pages[id] || {}).text, spots).length) merged.settings = withViews(merged.settings, st.views, linesOut(theirs), st.person);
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
        for (const [r, i] of Object.entries(spots)) place(r, i);
        // Theirs is in the app now, so it's what the next round starts from, even if this write is refused. Otherwise
        // their words would look like ours next time, and come back beside their newer ones.
        // Noted before anything is waited for: the app may be closed meanwhile.
        if (theirs) { for (const id of leaving) if (st.left[id]) st.left[id].met = true; st.base = theirs; st.version = got.version; st.past[a.id] = past; if (got.data) forget(a.id); keep(); }
        // What goes to the account: this, and what the shared lines' rooms have that it doesn't.
        const sent = await carry(merged, spots, linked); if (st.account !== a) return;
        const full = sent.vault;
        const settled = () => { for (const id of leaving) delete st.left[id]; };
        if (theirs && sameVault(full, theirs)) { settled(); st.base = theirs; st.version = got.version; st.past[a.id] = past; forget(a.id); told(merged, linked); keep(); return; }
        const data = await seal(a.key, { ...full, past });
        if (st.account !== a) return;
        let put;
        try { put = await call(a.server, 'PUT', '/api/vault', { data: sending(a.id, data, merged, full !== merged), version: got.version || 0 }, a.token); }
        catch (e) {
          if (direct && e.status === 404) { keep(); continue; }
          if (e.status === 402) unsend(a.id); // refused, so it can't have landed
          throw e;
        }
        if (st.account !== a) return;
        if (put.status !== 409) {
          // Busy, and there's something to show: the next round finds this write in the account and takes it from there.
          if (!showLines(merged, sent)) { settled(); keep(); return; }
          settled(); st.base = copy(full); st.version = put.version; st.past[a.id] = after(past, data); forget(a.id); told(merged, linked); keep(); sent.out.forEach((x) => { box.set(x.r, x); go(LINE + x.r, () => lineTurn(x.r)); }); return;
        }
        keep(); // someone else wrote first: go round again
      }
    }

    const pushed = new Map();
    function pushRoom(r, version, data) {
      if (typeof r !== 'string' || typeof version !== 'number' || typeof data !== 'string') return;
      const cur = pushed.get(r);
      if (!cur || version > cur.version) pushed.set(r, { version, data });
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
        const curPage = host.page(id);
        if (!curPage) {
          if (link.o) { try { await call(link.s, 'DELETE', `/api/rooms/${link.r}`, null, link.o); } catch (e) { if (e.status !== 404) return; } }
          if (ended()) return;
          leave(id); delete st.left[id]; keep(); return;
        }
        const room = st.rooms[id] || { base: null, version: 0 };
        const p = pushed.get(link.r);
        const wantPeople = localRoster(link.r, room.people);
        const hasUnsent = !room.base || !M.same({ ...shared(curPage), kind: '' }, { ...room.base, kind: '' }) || !M.same(wantPeople, room.people || {});
        const direct = !tries && !!room.base && room.version > 0 && !st.sent[link.r] && !host.busy() && hasUnsent;
        let got, fromPush = false;
        if (p && p.version > room.version) { got = { version: p.version, data: p.data }; fromPush = true; }
        else if (p && p.version <= room.version && !hasUnsent && !st.sent[link.r]) { pushed.delete(link.r); return; }
        else {
          if (p) pushed.delete(link.r);
          try { got = direct ? { version: room.version } : await call(link.s, 'GET', `/api/rooms/${link.r}?v=${room.version}`); }
          catch (e) {
            if (ended()) return;
            if (e.status !== 404) throw e;
            leave(id); keep(); host.note('That live link has ended. Your copy of the page stays.'); host.changed(); return;
          }
        }
        let read = null, theirs = room.base;
        if (got.data) {
          try {
            read = await open(link.k, got.data);
            theirs = cleanPage(read, room.base && room.base.kind);
          } catch (e) {
            if (!fromPush) throw e;
            if (pushed.get(link.r) === p) pushed.delete(link.r);
            fromPush = false;
            try { got = await call(link.s, 'GET', `/api/rooms/${link.r}?v=${room.version}`); }
            catch (ge) {
              if (ended()) return;
              if (ge.status !== 404) throw ge;
              leave(id); keep(); host.note('That live link has ended. Your copy of the page stays.'); host.changed(); return;
            }
            read = got.data ? await open(link.k, got.data) : null;
            theirs = read ? cleanPage(read, room.base && room.base.kind) : room.base;
          }
        }
        const past = read ? after(pastOf(read), got.data) : st.past[link.r] || [];
        if (host.busy() || ended()) return;
        if (fromPush && pushed.get(link.r) === p) pushed.delete(link.r);
        const page = host.page(id); if (!page || !theirs) return;
        const known = agreed(link.r, got.data, theirs, past), mine = shared(page), from = known || room.base || undefined, merged = M.mergePage(from, mine, theirs);
        merged.kind = mine.kind; follow(false);
        const prints = read ? printsOf(read) : room.c || {}, owes = checkRoom(id, prints, room.c || {}, theirs.text, from && from.text, mine.text);
        const lines = from && linesOn(id).length ? mergeOne(id, merged.text, from.text, mine.text, theirs.text, {}, {}, (r) => !keeps(r) && !vouched(printIn(prints, r), theirs.text)) : null; if (lines) merged.text = lines.text;
        if (!M.same(merged, mine)) { follow(false); host.applyPage(id, merged); follow(false); if (lines) for (const [r, i] of Object.entries(lines.at)) place(r, i); }
        const hidden = lines ? unseen(linesOn(id), () => merged.text, () => theirs.text, lines.at) : [];
        const theirPeople = read ? peopleOf(read) : (room.people || {});
        const people = M.mergePeople(localRoster(link.r, room.people), theirPeople, Date.now());
        const peopleChanged = !M.same(people, theirPeople), roomPeopleChanged = !M.same(people, room.people || {});
        const clearDrops = () => { if (st.dropPerson[link.r] && st.dropPerson[link.r].every((old) => !people[old] || people[old].removed)) delete st.dropPerson[link.r]; };
        const said = { mine: !!known || room.mine, copy: room.copy, c: prints, people }; if (got.data) forget(link.r); st.past[link.r] = past; // what linkWords goes by
        if (!owes && !peopleChanged && M.same(merged, theirs)) { st.rooms[id] = { base: theirs, version: got.version, ...said }; clearDrops(); keep(); if (roomPeopleChanged) host.changed(); return; }
        st.rooms[id] = { base: theirs, version: got.version, ...said }; keep(); // as in syncAccount: theirs is in the page now
        for (const r of linesOn(id)) if (st.on[id] === merged.text) note(r, merged.text, st.at[r]);
        const c = printRoom(id, prints, theirs.text, merged.text, hidden), data = await seal(link.k, { ...merged, past, ...(Object.keys(c).length ? { c } : {}), ...(Object.keys(people).length ? { people } : {}) });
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
        if (put.status !== 409) { st.rooms[id] = { ...st.rooms[id], base: merged, version: put.version, mine: true, c, people }; clearDrops(); st.past[link.r] = after(past, data); forget(link.r); keep(); if (roomPeopleChanged) host.changed(); return; }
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
          status = { at: Date.now(), error: [...errors].filter(([k]) => (k === 'account' ? st.account : k === 'views' ? liveViews().length : k.startsWith(LINE) ? st.lines[k.slice(LINE.length)] : st.links[k])).map(([, e]) => e).find(Boolean) || '' };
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
      const was = a.plan && !a.plan.due && a.plan.state; let plan;
      try { plan = (await call(a.server, 'GET', `/api/account${a.buying ? '?fresh=1' : ''}`, null, a.token)).plan || null; }
      catch (e) { if (e.status !== 404) throw e; plan = null; } // a server from before plans
      if (st.account !== a) return null;
      a.plan = plan && plan.state !== 'free' ? plan : null; a.planAt = Date.now(); if (!ended()) a.rested = false;
      if (a.buying && plan && plan.state === 'paid' && !plan.due) { a.buying = 0; if (was !== 'paid') host.note('Thank you. Your pages are syncing.'); }
      keep(); host.changed();
      return a.plan;
    }
    // Off to the page that takes the money: look at the plan next time, and with `buying` keep looking for an hour. The state
    // may have been read again (reload) while the address was on its way, so it's noted on the account as it is now.
    function been(was, buying) {
      const a = st.account; if (!a || a.id !== was.id) return;
      if (buying) a.buying = Date.now(); else a.planAt = 0;
      keep();
    }
    const stopped = () => Object.assign(new Error('Sync has stopped. Your pages are safe on this device.'), { status: 402 });
    let gathering = false; // the account is about to go, and takes whatever the links answer meanwhile
    async function accountTurn() {
      gathering = true; try { await lateLinks(); } finally { gathering = false; }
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
      const all = idle; goLinks(Object.keys(st.links)); liveLines().forEach((r) => go(LINE + r, () => lineTurn(r))); go('account', accountTurn);
      return all;
    }

    // ─── Live links ───
    async function share(id) {
      if (!st.links[id]) {
        await claimLines(id);
        const s = cleanServer(serverURL()), page = shared(host.page(id)), k = b64(random(32));
        follow(false); for (const r of linesOn(id)) if (st.on[id] === page.text) note(r, page.text, st.at[r]);
        const c = printRoom(id, {}, page.text, page.text, []);
        const pid = b64(random(9)), name = myName();
        const people = name ? { [pid]: { name, updatedAt: st.nameAt || Date.now() } } : {};
        const made = await call(s, 'POST', '/api/rooms', { data: await seal(k, { ...page, ...(Object.keys(c).length ? { c } : {}), ...(Object.keys(people).length ? { people } : {}) }) });
        st.person[made.id] = pid;
        st.links[id] = { s, r: made.id, k, o: made.owner };
        st.rooms[id] = { base: page, version: made.version, mine: true, c, people }; delete st.left[id];
        keep(); host.changed(); claimed.delete(id);
      }
      const l = st.links[id];
      return `${l.s}/app/#p=${linkCode(l)}`;
    }
    async function join(code) {
      const link = readLink(code); if (!link) throw new Error('not a link');
      const known = Object.keys(st.links).find((id) => st.links[id].r === link.r && host.page(id));
      if (known) return known;
      const line = st.lines[link.r]; if (line && host.page(line.d)) return line.d; // one of your own lines
      const got = await call(link.s, 'GET', `/api/rooms/${link.r}?v=0`);
      const read = await open(link.k, got.data), page = cleanPage(read), people = peopleOf(read);
      const id = host.addPage(page);
      personIdFor(link.r);
      st.links[id] = link; st.rooms[id] = { base: page, version: got.version, c: printsOf(read), people }; st.past[link.r] = after(pastOf(read), got.data);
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
    const liveLines = () => Object.keys(st.lines).filter((r) => st.lines[r]);
    const linesOn = (id) => liveLines().filter((r) => st.lines[r].d === id);
    const entry = (r) => st.views[r] || st.lines[r], followed = (id) => [...onPage(id).filter(isLine), ...linesOn(id)];
    const only = (L, words) => { const all = L.flatMap((x, n) => (x.trim() === words ? [n] : [])); return all.length === 1 ? all[0] : -1; };
    function put(r, L, i, here, was) {
      const v = entry(r);
      if (was !== undefined && !st.lost[r]) st.had[r] = was;
      if (i < 0 || !L[i].trim()) { const back = L.flatMap((x, n) => (x.trim() && under(L, n) === st.had[r] ? [n] : [])); if (back.length === 1) i = back[0]; }
      // Paused, its name is enough: nothing goes anywhere before its owner has opened it and looked.
      if (i < 0 && v.p) i = L.findIndex((x) => x.trim() === v.t);
      st.at[r] = i;
      if (i >= 0 && L[i].trim()) { if (st.views[r] || v.by) { v.t = L[i].trim(); v.i = i; } delete st.lost[r]; delete st.had[r]; }
      else st.lost[r] = st.lost[r] || Date.now() + (here ? LOST : LOST_THERE);
    }
    // Call after every edit: the smaller the step, the surer it is where a line went.
    function follow(here) {
      let any = false;
      for (const id of new Set([...Object.keys(st.on), ...liveViews().filter(isLine).map((r) => st.views[r].d), ...liveLines().map((r) => st.lines[r].d)])) {
        const lines = followed(id), page = lines.length ? host.page(id) : null, was = st.on[id];
        if (!lines.length) { delete st.on[id]; any = true; continue; }
        if (!page || (was === page.text && lines.every((r) => st.at[r] !== undefined))) continue;
        const L = page.text.split('\n');
        for (const r of lines) {
          if (st.at[r] === undefined || was === undefined) locate(r, L);
          else { const i = st.at[r]; put(r, L, i < 0 ? -1 : track(was, page.text, i, here), here, i < 0 ? undefined : under(was.split('\n'), i)); }
        }
        st.on[id] = page.text; any = true; anchor(id);
      }
      if (any) keep();
    }
    // Where another device says the line is.
    function locate(r, L) { const v = entry(r); put(r, L, L[v.i] !== undefined && L[v.i].trim() === v.t ? v.i : only(L, v.t)); }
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

    // ─── Lines edited together (docs/SYNC.md, "Editing one line together") ───
    // `lines`: { id: entry | 0 once ended }. An entry without `by` is the account's: here it's as the account last said, and
    // changes only by a write to it. With `by` it's that device's, and its own copy is the one that counts.
    // `spots`: where each line is in the last few texts of its page; `giving`: being handed to the account, outcome unknown.
    // In memory: `seen`, each room as last read, and `box`, a write the account has noted and the room hasn't answered.
    // `refused`: the last write too long for the room. It never landed, and those words aren't sent again.
    const seen = new Map(), box = new Map(), waits = new Map(), refused = new Map(), claimed = new Set(), PATIENCE = 20e3;
    const keeps = (r) => !!st.lines[r] && st.lines[r].by === st.device;
    function dropLine(r) { delete st.lines[r]; delete st.spots[r]; delete st.giving[r]; delete st.told[r]; delete st.mess[r]; for (const k of LOCAL) delete st[k][r]; forget(r); delete st.past[r]; seen.delete(r); box.delete(r); waits.delete(r); refused.delete(r); }
    function endedLine(r) { pushed.delete(r); dropLine(r); st.lines[r] = 0; }
    function keepLine(r, e) {
      const { out, ...rest } = copy(e); st.lines[r] = rest; forget(r); delete st.giving[r]; box.delete(r);
      if (out && out.length) { st.sent[r] = out.map((o) => o.n); st.said[r] = Object.fromEntries(out.map((o) => [o.n, { text: o.text }])); }
    }
    const unanswered = (r) => (st.sent[r] || []).flatMap((n) => { const x = (st.said[r] || {})[n]; return x ? [{ n: n.slice(0, 8), text: x.text }] : []; });
    // As the account has them. One that a device keeps needs no more there than to be shown and ended.
    function linesOut(v) {
      const t = linesIn(v);
      return Object.fromEntries(Object.entries(st.lines).map(([r, x]) => { if (!x || !x.by) return [r, x]; const { d, s, k, o, t: words, i, by } = x; const { p, ...rest } = t[r] && t[r].by ? t[r] : { d, s, r, k, o, q: x.q, t: words, i, by }, why = keeps(r) ? x.p : p; return [r, why ? { ...rest, p: why } : rest]; }));
    }
    function joinLines(theirs, news) {
      for (const [r, x] of Object.entries(linesIn(theirs))) {
        if (st.lines[r] === 0) continue;
        if (x === 0) endedLine(r);
        else if (keeps(r)) { if (st.giving[r] && !x.by) { forget(r); delete st.giving[r]; st.lines[r] = copy(x); } } // it has it now
        else if (x.by === st.device) keepLine(r, x);
        else st.lines[r] = copy(x);
      }
      if (news || !st.account || !st.sent[st.account.id]) for (const r of Object.keys(st.giving)) if (keeps(r)) delete st.giving[r]; // that write never landed, and can't any more
    }
    // ─── Paused: nothing is sent or taken in until the owner has looked (docs/SYNC.md, "When an app that doesn't know the line changed it") ───
    // `p`: why. 'old': an app from before this. 'page': someone with the link to the whole page.
    const resuming = new Map(); // a line → the print of its page when the owner had looked and said to go on
    function pause(r, why) { if (!st.lines[r].p) st.lines[r].p = why; box.delete(r); waits.delete(r); }
    function announce() {
      for (const r of liveLines()) {
        const e = st.lines[r]; if (!e.p) { delete st.told[r]; continue; } if (st.told[r]) continue; st.told[r] = 1;
        const page = host.page(e.d), name = page ? titled(page.kind, e.t) : '';
        host.note(`Editing ${name ? `“${name}”` : 'a line'} together is paused. ${e.p === 'old' ? 'An older version of Dynadoro' : 'Someone with the link to the whole page'} changed it. Open it, then Share, to resume.`);
      }
    }
    // Any change an older app made to the page's text counts, also beside the line: a line it meant for inside may have landed there.
    // What the account has, before anything of it goes further. It depends on nothing but those words, so each round says the same.
    function checkLines(base, mine, theirs, linked) {
      for (const r of liveLines()) {
        const e = st.lines[r], t = theirs && theirs.pages[e.d]; if (!t || e.p || (e.by && (!keeps(r) || linked.includes(e.d)))) continue;
        // One this device still keeps has no prints in the account yet: as it is here, or as last agreed, is all that's sure.
        const b = base && base.pages && base.pages[e.d], m = mine.pages[e.d], at = b ? spot(r, b.text) : undefined;
        const ok = e.by ? (b && b.text === t.text) || vouched(m && print(m.text, st.at[r]), t.text) || vouched(at >= 0 ? print(b.text, at) : null, t.text) : e.g === hash(t.text);
        if (!ok) pause(r, 'old'); else if (ok.i >= 0) note(r, t.text, ok.i);
      }
      announce();
    }
    // `mess`: this device merged the page whole while it had words of its own to add. They may have landed under the line, or
    // one meant for it outside, and the owner can't have seen that on another device. So until all of it is where the others
    // have it, this device vouches for nothing: it pauses the line (again). Answers the lines that goes for.
    function unseen(rs, text, theirs, at) {
      const out = rs.filter((r) => { if (!st.mess[r] || !st.lines[r]) return false; const id = st.lines[r].d; if (text(id) === theirs(id)) { delete st.mess[r]; return false; } return at[r] !== undefined; });
      for (const r of out) if (!st.lines[r].by || keeps(r)) pause(r, 'old');
      if (out.length) announce(); return out;
    }
    // The same for a page with a link of its own. There the prints are in what the link stores, by each line's `q`, and
    // whoever doesn't know the line passes them on (an older app drops them). Answers whether this device has to leave new ones.
    const printsOf = (read) => Object.fromEntries(Object.entries(read.c && typeof read.c === 'object' ? read.c : {}).filter(([q, x]) => q.length === 8 && Array.isArray(x)).slice(-40));
    const printIn = (c, r) => { const x = c[st.lines[r].q]; return x ? { g: x[0], c: x[1] } : null; };
    function checkRoom(id, c, had, text, from, mine) {
      let owes = false;
      for (const r of linesOn(id)) {
        if (!keeps(r)) continue;
        const known = vouched(printIn(c, r), text), at = from === undefined ? undefined : spot(r, from); owes = owes || !known;
        const older = !known && !printIn(c, r) && !!printIn(had, r); // newer apps pass the prints on
        const ok = older || (!known && (printIn(c, r) || {}).g === '') ? null : known || from === text || vouched(at >= 0 ? print(from, at) : null, text) || vouched(st.at[r] >= 0 ? print(mine, st.at[r]) : null, text);
        if (!ok) { if (!st.lines[r].p) accountSoon(); pause(r, older ? 'old' : 'page'); } else if (ok.i >= 0) note(r, text, ok.i);
      }
      announce(); return owes;
    }
    function printRoom(id, c, theirs, now, hidden) {
      const out = { ...c };
      for (const r of linesOn(id)) { const was = printIn(c, r), q = st.lines[r].q; if (q && hidden.includes(r) && !keeps(r)) out[q] = ['', '']; /* for its keeper to pause */ else if (q && (keeps(r) || vouched(was, theirs))) { const x = print(now, spot(r, now) ?? -1, was); out[q] = [x.g, x.c]; } }
      return out;
    }
    const pausedLine = (id, line) => { const r = linesOn(id).find((x) => st.at[x] === line), e = r && st.lines[r]; return e && e.p ? { why: e.p, here: !e.by || keeps(r) } : null; };
    // The owner has looked at what's under it: all of that is shared from here on. Only that: if the page changes before the
    // account has heard, it stays paused.
    async function resumeLine(r) {
      follow(true); const e = st.lines[r], page = e && host.page(e.d), i = st.at[r]; if (!e || !e.p) return;
      if (!page || !(i >= 0)) throw new Error('the line isn’t there');
      if (e.by && !keeps(r)) throw new Error('another device keeps it');
      if (e.by && !st.giving[r]) { delete e.p; delete st.mess[r]; delete st.told[r]; keep(); host.changed(); await sync(); return; }
      delete st.mess[r]; resuming.set(r, hash(page.text)); try { await sync(); } finally { resuming.delete(r); }
      if (st.lines[r] && st.lines[r].p) throw new Error('still paused');
    }
    const spot = (r, text, e) => { if (text === undefined) return undefined; const h = hash(text), x = (st.spots[r] || []).find(([y]) => y === h); return e && e.h === h ? e.i : x && x[1]; };
    function note(r, text, i) { const h = hash(text); st.spots[r] = [...(st.spots[r] || []).filter(([x]) => x !== h).slice(-11), [h, i]]; }
    // Where the page's shared lines are in what its own link last agreed on: worked out before they move.
    function anchor(id) {
      const room = st.rooms[id], page = room && room.base && host.page(id); if (!page) return;
      for (const r of linesOn(id)) if (st.at[r] >= 0 && spot(r, room.base.text) === undefined) { const i = find(page.text, room.base.text, st.at[r]); if (i >= 0) note(r, room.base.text, i); }
    }
    function place(r, i) {
      const e = st.lines[r], page = e && host.page(e.d); if (!page) return;
      if (i < 0 && st.at[r] === -1) return;
      put(r, page.text.split('\n'), i, false); st.on[e.d] = page.text;
    }
    // One page's merge where there are shared lines on it. `text`: merged as usual. → that, with each shared line merged apart
    // from the rest, and where they are in it.
    function mergeOne(id, text, b, m, t, W = {}, E = {}, messy = () => false) {
      const rs = linesOn(id), where = rs.map((r) => {
        const x = { b: spot(r, b, W[r]), t: spot(r, t, E[r]), m: m !== undefined && st.on[id] === m ? st.at[r] : spot(r, m) };
        for (let i = 0; i < 2; i++) for (const [to, other] of [['b', b], ['t', t], ['m', m]]) {
          if (x[to] !== undefined || other === undefined) continue;
          const [from, old] = [['b', b], ['t', t], ['m', m]].find(([k]) => x[k] >= 0) || [];
          if (from) x[to] = find(old, other, x[from], !!st.links[id]);
        }
        if (x.t === undefined && t !== undefined) x.t = only(t.split('\n'), st.lines[r].t); // placed by a device that isn't here any more
        for (const [k, other] of [['b', b], ['t', t], ['m', m]]) if (x[k] !== undefined && other !== undefined) note(r, other, x[k]);
        return x;
      });
      // Paused, or about to be: an older app may have moved lines across its edge, so the page is merged whole, like any other.
      // Kept apart, a line that left on one side and changed on the other would be there twice.
      rs.forEach((r, k) => { where[k].whole = !!st.lines[r].p || messy(r); });
      const all = (x) => !x.whole && x.b >= 0 && x.m >= 0 && x.t >= 0, apart = b !== undefined && where.some(all) ? mergeAround(b, m, t, where.filter(all)) : null, at = {};
      if (apart) text = apart.text;
      // Both sides changed the page, and it isn't certain where the line is on one of them: a line from the rest of the page
      // may have been merged in under it. So it's taken for gone, and nothing is sent.
      const unsure = b !== undefined && m !== undefined && t !== undefined && m !== t && m !== b && t !== b;
      let n = 0;
      rs.forEach((r, k) => {
        const x = where[k]; if (unsure && !(apart && all(x))) st.mess[r] = 1;
        at[r] = apart && all(x) ? apart.at[n++] : unsure && !st.lines[r].p ? -1 : text === t && x.t !== undefined ? x.t : text === m && x.m !== undefined ? x.m : Math.max(x.t >= 0 ? find(t, text, x.t) : -1, x.m >= 0 && !(x.t >= 0) ? find(m, text, x.m) : -1);
        note(r, text, at[r]);
      });
      return { text, at };
    }
    // The pages in `merged` with shared lines on them, merged line by line of those. → where each is in it.
    function mergeLines(merged, base, mine, theirs, linked) {
      const spots = {}, pages = (v, id) => (v && v.pages[id] ? v.pages[id].text : undefined), E = linesIn(theirs), W = linesIn(base);
      for (const id of new Set(liveLines().map((r) => st.lines[r].d))) {
        const now = pages(merged, id); if (now === undefined || linked.includes(id)) continue;
        const got = mergeOne(id, now, pages(base, id), pages(mine, id), pages(theirs, id), W, E);
        merged.pages[id] = { ...merged.pages[id], text: got.text }; Object.assign(spots, got.at);
      }
      return spots;
    }
    const titled = (kind, body) => (host.title(kind, first(body)) || '').slice(0, 60);
    // What the room should say, when that isn't what it says: { body, page }. `e`: what it was last known to have.
    function toSend(e, kind, body, room) {
      const got = inside(room.text); if (body === e.b && (!got || got.tidy)) return null;
      const title = titled(kind, body), now = got ? [...got.before, keepBlanks(room.text, body), ...got.after].join('\n') : body;
      return { body, title, page: { kind, name: title === e.nt ? room.name : title, text: now } };
    }
    const taken = (e, room, from) => { const got = inside(room.text); return { ...e, v: room.v, b: got ? got.body : first(from), n: room.n, out: undefined }; };
    // The account's turn for the lines it keeps: what the rooms have that it doesn't goes in, and what the page has that
    // the rooms don't is noted, before it's sent. → { vault, out: what to send then, at: where each line is in `vault` }
    async function carry(merged, spots, linked) {
      const at = { ...spots }, text = {}, E = {}, out = [], still = new Set(), shared = (d) => linked.includes(d) || !!(merged.links || {})[d] || claimed.has(d);
      const mine = liveLines().filter((r) => merged.pages[st.lines[r].d]);
      for (const r of mine) {
        const e = st.lines[r], id = e.d, kept = keeps(r), here = at[r] ?? st.at[r] ?? -1;
        if (e.by && !kept) continue;
        if (shared(id)) { if (!kept) E[r] = { ...e, by: st.device }; continue; } // the page's own link decides its words now
        if (here < 0 || st.left[id]) { if (!kept) { E[r] = e; still.add(r); } continue; }
        if (kept) { const { raw, by, ...x } = copy(e); E[r] = { ...x, ...(unanswered(r).length ? { out: unanswered(r) } : {}) }; st.giving[r] = 1; continue; } // from here the account has it
        E[r] = e; const room = seen.get(r), now = text[id] ?? merged.pages[id].text;
        if (e.p) { if (resuming.get(r) !== hash(now)) continue; const { p, ...x } = e; E[r] = x; }
        if (!room || room.v <= e.v) continue;
        const body = cutLine(now, here), from = builtOn(e, room), to = takeIn(body, from, inside(room.text));
        E[r] = taken(e, room, from);
        if (to === body) continue;
        const next = putLine(now, here, to), size = (x) => x.split('\n').length; text[id] = next;
        for (const o of mine) if (o !== r && st.lines[o].d === id && at[o] > here) at[o] = at[o] < here + size(body) ? ((i) => (i < 0 ? -1 : here + i))(find(body, to, at[o] - here)) : at[o] + size(next) - size(now);
      }
      for (const r of Object.keys(E)) {
        const e = E[r], id = e.d, room = seen.get(r), now = text[id] ?? merged.pages[id].text;
        if (!e.by && at[r] !== undefined) {
          Object.assign(e === st.lines[r] ? (E[r] = { ...e }) : e, print(now, at[r], e), at[r] >= 0 ? { t: now.split('\n')[at[r]].trim(), i: at[r], h: hash(now) } : {});
          if (still.has(r) || e.p) continue;
          const send = room && room.v === e.v && !box.has(r) && !st.giving[r] ? toSend(e, merged.pages[id].kind, cutLine(now, at[r]), room) : null, last = (e.out || []).at(-1);
          const no = refused.get(r); if (!send || (no && no.h === hash(send.body))) continue;
          // Someone has noted a write that hasn't shown up. It may be on its way.
          if (last && !(no && no.n === last.n)) { const w = waits.get(r); if (!w || w.n !== last.n) { waits.set(r, { n: last.n, since: Date.now() }); continue; } if (Date.now() - w.since < PATIENCE) continue; }
          const lp = room.people && Object.keys(room.people).length ? { people: room.people } : {};
          const data = await seal(e.k, { ...send.page, past: room.past, ...lp }), n = data.slice(0, 8); let left = BIG;
          E[r] = { ...E[r], nt: send.title, out: [...(e.out || []).slice(-7), { n, text: send.body }].reverse().filter((o) => (left -= o.text.length) >= 0 || o.n === n).reverse() };
          out.push({ r, v: e.v, n, data, body: send.body, room: { v: e.v + 1, text: send.page.text, name: send.page.name, n, past: after(room.past, data), people: room.people || {} } });
        }
      }
      const lines = Object.fromEntries(Object.entries(E).map(([r, x]) => [LINE + r, copy(x)]));
      const vault = Object.keys(text).length || Object.entries(lines).some(([k, x]) => !M.same(merged.settings[k], x))
        ? { ...merged, settings: { ...merged.settings, ...lines }, pages: { ...merged.pages, ...Object.fromEntries(Object.entries(text).map(([id, t]) => [id, { ...merged.pages[id], text: t }])) } } : merged;
      for (const [r, i] of Object.entries(at)) { const p = st.lines[r] && vault.pages[st.lines[r].d]; if (p) note(r, p.text, i); }
      return { vault, out, at, text, entries: E };
    }
    // The account has it: now it's on the page here too, as an edit. False if nothing can be changed just now.
    function showLines(merged, sent) {
      const ids = Object.keys(sent.text); if (ids.length && host.busy()) return false;
      follow(false);
      for (const id of ids) {
        const page = host.page(id), was = merged.pages[id].text, now = sent.text[id]; if (!page) continue;
        const rs = linesOn(id), where = rs.map((r) => ({ b: spot(r, was), m: st.at[r], t: sent.at[r] })), ok = where.every((x) => x.b >= 0 && x.m >= 0 && x.t >= 0);
        const all = (ok && mergeAround(was, page.text, now, where)) || { text: M.mergeText(was, page.text, now) };
        if (!all.at && page.text !== was) rs.forEach((r) => { st.mess[r] = 1; });
        host.applyPage(id, { ...page, text: all.text }); follow(false);
        // Merged whole because a line couldn't be told apart: taken for gone until the account says where it is.
        rs.forEach((r, k) => place(r, all.at ? all.at[k] : page.text === was ? sent.at[r] : -1));
      }
      for (const [r, e] of Object.entries(sent.entries)) {
        if (!st.lines[r]) continue; // ended while we waited
        if (e.by) keepLine(r, e); else { if (st.giving[r]) { forget(r); delete st.giving[r]; } st.lines[r] = copy(e); }
      }
      return true;
    }
    async function readRoom(e, v) {
      const p = pushed.get(e.r);
      let got, fromPush = false;
      if (p && p.version > v) {
        pushed.delete(e.r);
        got = { version: p.version, data: p.data };
        fromPush = true;
      } else {
        if (p) pushed.delete(e.r);
        got = await call(e.s, 'GET', `/api/rooms/${e.r}?v=${v}`);
      }
      if (!got.data) return null;
      let read, page;
      try {
        read = await open(e.k, got.data);
        page = cleanPage(read);
      } catch (err) {
        if (!fromPush) throw err;
        got = await call(e.s, 'GET', `/api/rooms/${e.r}?v=${v}`);
        if (!got.data) return null;
        read = await open(e.k, got.data);
        page = cleanPage(read);
      }
      return { v: got.version, text: page.text, name: page.name, n: got.data.slice(0, 8), past: after(pastOf(read), got.data), people: peopleOf(read) };
    }
    async function endLine(r, say) {
      const e = st.lines[r]; if (!e) return;
      try { await call(e.s, 'DELETE', `/api/rooms/${r}`, null, e.o); } catch (x) { if (x.status !== 404) throw x; }
      if (st.lines[r]) endedLine(r);
      follow(false); keep(); if (say) host.note(say); host.changed();
    }
    // A shared line's own turn: send what the account has noted, or keep it from here, and see what's new.
    async function lineTurn(r) {
      const e = st.lines[r]; if (!e) return; follow(false);
      if (!e.by || keeps(r)) {
        if (!host.page(e.d)) return endLine(r); // deleting a page ends its links
        if (st.lost[r] && Date.now() >= st.lost[r]) { await endLine(r, 'The line you shared is gone, so its live link has ended.'); return accountSoon(); }
      }
      if (e.p) return;
      try {
        if (keeps(r)) return st.giving[r] ? undefined : await keepRoom(r);
        if (e.by || !st.account || !st.account.key) return;
        const x = box.get(r); let sent = false;
        if (x && x.v === e.v) {
          let put;
          try { put = await call(e.s, 'PUT', `/api/rooms/${r}`, { data: x.data, version: x.v }); }
          catch (no) { if (no.status === 413) { refused.set(r, { n: x.n, h: hash(x.body) }); if (box.get(r) === x) box.delete(r); } throw no; }
          if (put.status !== 409) { seen.set(r, x.room); sent = true; }
        }
        if (x && box.get(r) === x) box.delete(r);
        if (!sent) { const room = await readRoom(e, seen.has(r) ? seen.get(r).v : 0); if (room) seen.set(r, room); }
        const now = st.lines[r], room = seen.get(r), page = now && host.page(now.d); if (!page || !room) return;
        const i = st.at[r]; if (sent ? i >= 0 && cutLine(page.text, i) !== x.body : room.v > now.v) accountSoon();
        const no = refused.get(r); if (no && i >= 0) { if (hash(cutLine(page.text, i)) === no.h) throw tooBig(); } // still too long: keep saying so
      } catch (x) {
        if (x.status !== 404 || !st.lines[r]) throw x;
        endedLine(r); follow(false); keep(); host.note('The live link to a line of yours has ended. The line stays.'); host.changed(); accountSoon();
      }
    }
    const accountSoon = () => { if (st.account && st.account.key && !gathering) go('account', accountTurn); };
    // This device keeps the line: its own page is where the two meet, as with a link to a whole page.
    async function keepRoom(r) {
      const mine = () => keeps(r) && !st.giving[r] && !st.lines[r].p;
      for (let tries = 0; tries < 5; tries++) {
        const was = st.lines[r], page = () => host.page(st.lines[r].d);
        const changed = st.at[r] >= 0 && cutLine(page().text, st.at[r]) !== was.b;
        let room = was.raw === undefined ? null : { v: was.v, text: was.raw, name: was.nm, n: was.n, past: st.past[r] || [], people: was.people || {} };
        if (!room || tries || !changed || st.sent[r]) { const got = await readRoom(was, room ? room.v : 0); if (!mine()) return; if (got) room = got; else if (!tries || !room) { if (!room) return; } }
        if (host.busy() || !page()) return;
        follow(false); const i = st.at[r]; if (!(i >= 0)) return;
        let e = st.lines[r];
        if (room.v > e.v || e.raw === undefined) {
          const text = page().text, body = cutLine(text, i), known = { ...e, out: unanswered(r) }, from = builtOn(known, room), to = room.v > e.v ? takeIn(body, from, inside(room.text)) : body;
          if (to !== body) { host.applyPage(e.d, { ...page(), text: putLine(text, i, to) }); const rest = linesOn(e.d).filter((o) => o !== r); follow(false); place(r, i); for (const o of rest) if (st.at[o] === i) put(o, page().text.split('\n'), -1, false); }
          const { out, ...now } = taken(st.lines[r], room, from); e = st.lines[r] = { ...now, raw: room.text, nm: room.name, people: room.people || {} }; if (room.v > known.v) forget(r); st.past[r] = room.past;
        }
        keep();
        const send = toSend(e, page().kind, cutLine(page().text, i), room); if (!send) return;
        const lp = room.people && Object.keys(room.people).length ? { people: room.people } : {};
        const data = await seal(e.k, { ...send.page, past: room.past, ...lp }); if (!mine()) return;
        const put = await call(e.s, 'PUT', `/api/rooms/${r}`, { data: sending(r, data, { text: send.body }), version: e.v });
        if (!mine()) return;
        if (put.status !== 409) { st.lines[r] = { ...st.lines[r], v: put.version, b: send.body, raw: send.page.text, nm: send.page.name, nt: send.title, n: data.slice(0, 8), people: room.people || {} }; st.past[r] = after(room.past, data); forget(r); keep(); return; }
      }
    }
    // Before a page with such lines is shared whole: this device keeps them from then on.
    async function claimLines(id) {
      if (linesOn(id).every((r) => st.lines[r].by)) return;
      claimed.add(id); await sync();
      if (!linesOn(id).every((r) => st.lines[r].by)) { claimed.delete(id); throw new Error('couldn’t reach the account'); }
    }
    async function shareLine(id, line) {
      follow(true);
      let r = linesOn(id).find((x) => st.at[x] === line);
      if (!r) {
        const page = host.page(id); if (!page || !host.branch(id, line)) throw new Error('nothing to share');
        const text = page.text, body = cutLine(text, line), s = cleanServer(serverURL()), k = b64(random(32)), title = titled(page.kind, body);
        const data = await seal(k, { kind: page.kind, name: title, text: body }), made = await call(s, 'POST', '/api/rooms', { data });
        follow(true); r = made.id;
        st.lines[r] = { d: id, s, r, k, o: made.owner, by: st.device, q: b64(random(6)), t: text.split('\n')[line].trim(), i: line, v: made.version, b: body, raw: body, n: data.slice(0, 8), nm: title, nt: title };
        st.past[r] = after([], data); st.at[r] = line;
        const now = host.page(id); if (now) { st.on[id] = now.text; put(r, now.text.split('\n'), track(text, now.text, line, true), true, under(text.split('\n'), line)); anchor(id); } // it may have moved while we waited
        keep(); host.changed(); sync();
      }
      return `${st.lines[r].s}/app/#p=${linkCode(st.lines[r])}`;
    }
    async function stopLine(r) { await endLine(r); sync(); }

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
      // So do its lines, except one that only this device keeps.
      for (const r of Object.keys(st.lines)) if (!keeps(r) || st.giving[r]) dropLine(r);
      for (const r of Object.keys(personIdsIn(st.base))) if (!Object.values(st.links).some((l) => l.r === r)) delete st.person[r];
      pushed.clear();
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
      for (const r of liveLines()) if (!keeps(r)) keepLine(r, { ...st.lines[r], by: st.device }); // it's the only one left to
      delete st.archive[a.id]; forget(a.id); delete st.past[a.id]; pushed.clear(); st.left = {}; st.account = null; st.base = null; st.version = 0; keep(); host.changed();
    }

    return {
      savedKey() { if (st.account) { st.account.isNew = false; keep(); } },
      sync, share, join, stop, signInUrl, redeem, enterKey, signOut, deleteAccount, checkPlan,
      // The address of the page that takes the payment ('year' or 'month'), and of the one for receipts and cancelling.
      async checkout(every) {
        const a = st.account, { url } = await call(a.server, 'POST', '/api/billing/checkout', { every }, a.token);
        been(a, true); return url;
      },
      async manage() { const a = st.account, { url } = await call(a.server, 'POST', '/api/billing/manage', {}, a.token); been(a, !!(a.plan && a.plan.due)); return url; }, // with a payment due, they're there to put the card right
      // Something a person did to the timer: this device now rings, and its timer is the newest.
      touchedRun() { if (!lanes.size) st = load(); st.runAt = Date.now(); st.ringer = st.device; keep(); },
      // Nothing arrives once sync has stopped, so then every device rings for itself.
      quiet: () => !!(st.account && st.account.key && !ended() && st.ringer && st.ringer !== st.device),
      linked: (id) => st.links[id] || null,
      shareView, stopView, viewOf, shareLine, stopLine, pausedLine, resumeLine,
      // The link to a line edited together, and where this page's are.
      lineOf: (id, line) => linesOn(id).find((r) => st.at[r] === line) || null,
      together: (id) => linesOn(id).map((r) => (st.at[r] === undefined ? st.lines[r].i : st.at[r])),
      // Lines of this page shared by themselves: where each is, -1 for one that's gone.
      linesOf: (id) => onPage(id).filter(isLine).map((r) => (st.at[r] === undefined ? st.views[r].i : st.at[r])),
      follow(here = true) { if (!liveViews().length && !liveLines().length) return; if (!lanes.size) st = load(); follow(here); },
      active: () => !!((st.account && st.account.key) || Object.keys(st.links).length || liveViews().length || liveLines().length),
      account: () => st.account,
      recoveryKey: () => (st.account && st.account.key ? toRecovery(st.account.key) : ''),
      server: serverURL,
      setServer(s) { const c = s ? cleanServer(s) : null; if (s && !c) return false; st.server = c; keep(); host.changed(); return true; },
      status: () => status,
      reload() { st = load(); },
      pushRoom,
      personId: (id) => (st.links[id] ? personIdFor(st.links[id].r) : null),
      people: (id) => {
        const raw = (st.rooms[id] && st.rooms[id].people) || {};
        return Object.fromEntries(Object.entries(raw).filter(([, v]) => v && !v.removed));
      },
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

  const api = { createSync, planWords, trialWords, look, openView, track, inside, mergeAround, seal, open, sealHere, openHere, toRecovery, fromRecovery, linkCode, readLink, cleanServer };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DynaSync = api;
})(typeof self !== 'undefined' ? self : globalThis);
