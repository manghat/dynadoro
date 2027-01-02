// Three-way merging for sync and live links (docs/SYNC.md). Pure: no DOM, no network, no clock.
// `base` is what both sides last agreed on, `mine` is this device, `theirs` is the other side.
// The rule everywhere: a change on one side wins over no change; when both sides changed the same
// thing, nothing anyone wrote is thrown away.
(function (root) {
  'use strict';

  // Equality that ignores key order.
  const stable = (v) => {
    if (v === undefined) return 'u';
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
    return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
  };
  const same = (a, b) => stable(a) === stable(b);
  const pick = (b, m, t) => (same(m, b) ? t : m);
  const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

  // ─── Lines ───
  // A line is its indentation, its tick or checkbox, and the rest. Each merges on its own, so ticking a
  // line on one device and rewording it on another gives one line with both.
  const PARTS = /^([ \t]*)((?:✓|✔)[ \t]*|\[[xX]\][ \t]*|[-*+][ \t]+\[[ xX]\][ \t]*)?([\s\S]*)$/;
  const parts = (s) => { const m = PARTS.exec(s); return { indent: m[1], mark: m[2] || '', body: m[3] }; };
  // The dates at the end of a line are a part of their own, also while one is being typed ("Write - 20 !20"). Looser than
  // what counts as a date in the app: whatever this takes off is put back as it was.
  const DATES = /(?:\s+!(?:[\d:-]*|by?(?: [\d-]*)?|ev?e?r?y?(?: [a-z\d ]*)?))+\s*$/i;
  const undated = (s) => { const m = s.includes('!') && DATES.exec(s); return m ? [s.slice(0, m.index), m[0]] : [s, '']; };
  // The line's name without its estimate and dates: "Write - 20" and "Write - 30 !2027-01-15" are the same line, changed.
  const identity = (s) => undated(parts(s).body)[0].replace(/\s*[-–—:|=@]\s*[\d.]+\s*[a-z🍅]*\s*$/i, '').trim().toLowerCase();

  // How alike two lines are: 0 (not the same line) to 3 (identical).
  function score(a, b) {
    if (a === b) return 3;
    const x = identity(a), y = identity(b);
    if (!x || !y) return 0;
    if (x === y) return 2;
    let p = 0, q = 0;
    const n = Math.min(x.length, y.length);
    while (p < n && x[p] === y[p]) p++;
    while (q < n - p && x[x.length - 1 - q] === y[y.length - 1 - q]) q++;
    const r = (p + q) / Math.max(x.length, y.length);
    if (r >= 0.5) return r;
    // One is the start of the other: the same line, still being typed ("Ema", "Email bob").
    const [short, long] = x.length < y.length ? [x, y] : [y, x];
    return long.startsWith(short) && (short.length > 2 || /[^\p{L}\p{N}]/u.test(long[short.length])) ? 0.5 : 0;
  }

  // Pairs of [index in a, index in b] for lines that are the same line, in order (a weighted LCS).
  function align(a, b) {
    let s = 0, e = 0;
    while (s < a.length && s < b.length && a[s] === b[s]) s++;
    while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
    const n = a.length - s - e, m = b.length - s - e, pairs = [];
    for (let i = 0; i < s; i++) pairs.push([i, i]);
    if (n && m && n * m <= 4e6) {
      const W = m + 1, T = new Float32Array((n + 1) * W), S = new Float32Array(n * m);
      for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
        const w = S[i * m + j] = score(a[s + i], b[s + j]);
        T[i * W + j] = Math.max(T[(i + 1) * W + j], T[i * W + j + 1], w ? w + T[(i + 1) * W + j + 1] : 0);
      }
      for (let i = 0, j = 0; i < n && j < m;) {
        const w = S[i * m + j];
        if (w && T[i * W + j] === Math.fround(w + T[(i + 1) * W + j + 1])) { pairs.push([s + i, s + j]); i++; j++; }
        else if (T[(i + 1) * W + j] >= T[i * W + j + 1]) i++;
        else j++;
      }
    }
    for (let i = e; i > 0; i--) pairs.push([a.length - i, b.length - i]);
    return pairs;
  }

  // Two versions of a line's words, both changed. If the changes are in different places they join; if one is the
  // other with more typed, the longer one; otherwise null (they don't fit together).
  function mergeWords(base, mine, theirs) {
    if (mine === theirs || theirs === base) return mine;
    if (mine === base) return theirs;
    const words = (s) => s.match(/\s+|\S+/g) || [], b = words(base);
    const hunk = (o) => {
      let s = 0, e = 0;
      while (s < b.length && s < o.length && b[s] === o[s]) s++;
      while (e < b.length - s && e < o.length - s && b[b.length - 1 - e] === o[o.length - 1 - e]) e++;
      return { s, e: b.length - e, put: o.slice(s, o.length - e) };
    };
    const m = hunk(words(mine)), t = hunk(words(theirs));
    const [x, y] = m.s < t.s || (m.s === t.s && m.e <= t.e) ? [m, t] : [t, m];
    if (x.e <= y.s && !(x.s === y.s && x.e === y.e)) return [...b.slice(0, x.s), ...x.put, ...b.slice(x.e, y.s), ...y.put, ...b.slice(y.e)].join('');
    if (theirs.startsWith(mine)) return theirs;
    if (mine.startsWith(theirs)) return mine;
    return null;
  }
  // The estimate at the end of a line (also one still being typed: "Write -") is a part of its own.
  const ESTIMATE = /^([\s\S]*?)(\s*[-–—:|=@]\s*[\d.]+\s*[a-z🍅]*\s*|\s+[-–—|=@]\s*)$/i;
  const cut = (s) => { const m = ESTIMATE.exec(s); return m ? [m[1], m[2]] : [s, '']; };
  function mergeBody(base, mine, theirs) {
    const b = undated(base), m = undated(mine), t = undated(theirs);
    const body = mergeSized(b[0], m[0], t[0]), dates = body === null ? null : mergeWords(b[1], m[1], t[1]);
    return dates === null ? null : body + dates;
  }
  function mergeSized(base, mine, theirs) {
    const b = cut(base), m = cut(mine), t = cut(theirs), name = mergeWords(b[0], m[0], t[0]);
    if (name === null) return null;
    if (m[1] === t[1] || t[1] === b[1]) return name + m[1];
    if (m[1] === b[1]) return name + t[1];
    if (t[1].startsWith(m[1])) return name + t[1];
    return m[1].startsWith(t[1]) ? name + m[1] : null;
  }

  // Both sides changed one line. Returns the lines to keep: one if the changes fit together, both if not.
  function mergeLine(base, mine, theirs) {
    if (mine === theirs) return [mine];
    if (mine === base) return [theirs];
    if (theirs === base) return [mine];
    const b = parts(base), m = parts(mine), t = parts(theirs);
    const body = mergeBody(b.body, m.body, t.body);
    return body === null ? [mine, theirs] : [pick(b.indent, m.indent, t.indent) + pick(b.mark, m.mark, t.mark) + body];
  }

  // Where each base line went on one side, and what was added before it.
  function side(base, other) {
    const at = new Array(base.length).fill(null), added = Array.from({ length: base.length + 1 }, () => []);
    let j = 0, i = 0;
    for (const [bi, oi] of align(base, other)) {
      // Lines added between two kept ones go just before the next base line.
      added[bi].push(...other.slice(j, oi));
      at[bi] = other[oi]; j = oi + 1; i = bi + 1;
    }
    added[base.length].push(...other.slice(j));
    return { at, added, i };
  }

  // Lines both sides added in the same place: once each, however many times they arrived.
  // One side having the other's lines with more typed after them is the same writing, seen at two moments.
  function union(m, t) {
    if (!m.length || !t.length) return m.concat(t);
    const x = m.join('\n'), y = t.join('\n');
    if (y.startsWith(x)) return t;
    if (x.startsWith(y)) return m;
    const left = new Map();
    for (const x of m) left.set(x, (left.get(x) || 0) + 1);
    return m.concat(t.filter((x) => { const n = left.get(x); if (n) { left.set(x, n - 1); return false; } return true; }));
  }

  // A line that's in another place on one side looks deleted there, and added. If the other side changed it, or has it in
  // another place again, both would stay. So it goes where it was moved to, once, with both sides' changes. Only a line
  // whose name is there once in each version, as otherwise it isn't certain which is which.
  function moves(b, M, T) {
    const count = (L) => { const n = new Map(); for (const x of L) { const k = identity(x); if (k) n.set(k, (n.get(k) || 0) + 1); } return n; };
    const inBase = count(b), all = [M, T].map((s) => count([...s.at.filter((x) => x != null), ...s.added.flat()]));
    const find = (s, k) => { for (const g of s.added) { const i = g.findIndex((x) => typeof x === 'string' && identity(x) === k); if (i >= 0) return { g, i }; } return null; };
    b.forEach((l, n) => {
      const k = identity(l); if (!k || (M.at[n] != null && T.at[n] != null) || inBase.get(k) !== 1 || all.some((c) => c.get(k) !== 1)) return;
      const m = M.at[n] == null ? find(M, k) : null, t = T.at[n] == null ? find(T, k) : null;
      if ((M.at[n] == null && !m) || (T.at[n] == null && !t)) return;
      const both = mergeLine(l, m ? m.g[m.i] : M.at[n], t ? t.g[t.i] : T.at[n]);
      (m || t).g[(m || t).i] = both; if (m && t) t.g[t.i] = [];
      M.at[n] = T.at[n] = null;
    });
    for (const s of [M, T]) s.added = s.added.map((g) => g.flat());
  }

  function mergeText(base, mine, theirs) {
    if (mine === theirs || theirs === base) return mine;
    if (mine === base) return theirs;
    const lines = (s) => (s === '' ? [] : s.split('\n'));
    const b = lines(base), M = side(b, lines(mine)), T = side(b, lines(theirs)), out = [];
    moves(b, M, T);
    for (let i = 0; i <= b.length; i++) {
      const gm = M.added[i], gt = T.added[i];
      out.push(...(same(gm, gt) ? gm : union(gm, gt)));
      if (i === b.length) break;
      const l = b[i], m = M.at[i], t = T.at[i];
      if (m != null && t != null) out.push(...mergeLine(l, m, t));
      // Deleted on one side: gone, unless the other side changed it.
      else if (m != null && m !== l) out.push(m);
      else if (t != null && t !== l) out.push(t);
    }
    return out.join('\n');
  }

  // Where line `i` of `from` is in `to` (or the nearest place to it), so a caret can stay with its line.
  function followLine(from, to, i) {
    const pairs = align(from.split('\n'), to.split('\n'));
    let before = null;
    for (const [a, b] of pairs) {
      if (a === i) return b;
      if (a > i) break;
      before = [a, b];
    }
    const max = to.split('\n').length - 1;
    return Math.max(0, Math.min(max, before ? before[1] + (i - before[0]) : i));
  }

  // Where column `i` of a line is after the line became `to`.
  function followCol(from, to, i) {
    const n = Math.min(from.length, to.length);
    let p = 0, q = 0;
    while (p < n && from[p] === to[p]) p++;
    while (q < n - p && from[from.length - 1 - q] === to[to.length - 1 - q]) q++;
    if (i <= p) return i;
    return i >= from.length - q ? to.length - (from.length - i) : Math.min(i, to.length - q);
  }

  // ─── Keyed values: per key, one side's change wins; both changed → `both(mine, theirs)` (default: mine) ───
  function mergeMap(base, mine, theirs, both) {
    const b = base || {}, m = mine || {}, t = theirs || {}, out = {};
    for (const k of new Set([...Object.keys(m), ...Object.keys(t)])) {
      let v;
      if (same(m[k], t[k])) v = m[k];
      else if (same(m[k], b[k])) v = t[k];
      else if (same(t[k], b[k])) v = m[k];
      else if (m[k] === undefined) v = t[k];
      else if (t[k] === undefined) v = m[k];
      else v = both ? both(m[k], t[k]) : m[k];
      if (v !== undefined) out[k] = clone(v);
    }
    return out;
  }
  // Counts (pomodoros logged) never go backwards when both sides moved.
  const most = (a, b) => (typeof a === 'number' && typeof b === 'number' ? Math.max(a, b) : a);

  // ─── Pages ───
  const EMPTY_PAGE = { name: '', text: '' };
  function mergePage(base, mine, theirs) {
    const b = base || EMPTY_PAGE, out = {};
    for (const k of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
      let v;
      if (k === 'text') v = mergeText(b.text || '', mine.text || '', theirs.text || '');
      else if (k === 'progress') v = mergeMap(b[k], mine[k], theirs[k], most);
      else if (k === 'took' || k === 'folded') v = mergeMap(b[k], mine[k], theirs[k]);
      else v = clone(pick(b[k], mine[k], theirs[k]));
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  function mergePages(base, mine, theirs) {
    const b = base || {}, out = {};
    for (const id of new Set([...Object.keys(mine || {}), ...Object.keys(theirs || {})])) {
      const o = b[id], m = (mine || {})[id], t = (theirs || {})[id];
      if (m && t) out[id] = mergePage(o, m, t);
      else {
        const left = m || t;
        // Missing on one side: new (keep), deleted and untouched here (drop), or deleted there but edited here (keep).
        if (!o || !same(o, left)) out[id] = clone(left);
      }
    }
    return out;
  }

  // ─── Folders ───
  // { list: [path], at: { page id: path } }: every folder in order ("Clients", "Clients/Northwind"), and the folder each
  // page is in (none: the top level). They travel in the account's settings, not on the pages: an app from before folders
  // passes settings on as they are, but would take a field it doesn't know off every page it sends.
  const okDir = (p) => (typeof p === 'string' ? p.normalize('NFC').split('/').filter((x) => x && x[0] !== '.' && !/[\u0000-\u001f\u007f]/.test(x)).slice(0, 12).join('/') : '');
  // Safe paths only, every parent listed, and one spelling for names that differ only by case (one folder on a Mac).
  // The same input gives the same answer on every device, and tidying twice changes nothing.
  function tidyFolders(f) {
    const seen = new Map(), list = [], at = {};
    const add = (p) => okDir(p).split('/').filter(Boolean).reduce((up, x) => {
      const path = up ? `${up}/${x}` : x, k = path.toLowerCase();
      if (!seen.has(k)) { seen.set(k, path); list.push(path); }
      return seen.get(k);
    }, '');
    ((f && f.list) || []).forEach(add);
    Object.keys((f && f.at) || {}).sort().forEach((id) => { const p = add(f.at[id]); if (p) at[id] = p; });
    return { list, at };
  }
  // A folder deleted on one side comes back if the other side put a page in it meanwhile.
  function mergeFolders(base, mine, theirs, pages) {
    const b = (base && base.list) || [], m = mine && mine.list, t = theirs && theirs.list;
    const at = !mine ? theirs.at : !theirs ? mine.at : mergeMap(base && base.at, mine.at, theirs.at);
    const list = !m ? t : !t ? m : (same(m, b) ? [...t, ...m] : [...m, ...t]).filter((x) => (m.includes(x) && t.includes(x)) || !b.includes(x));
    return tidyFolders({ list, at: Object.fromEntries(Object.entries(at || {}).filter(([id]) => pages[id])) });
  }

  // ─── The whole account ───
  // { pages: { id: page }, order: [id], settings, wins: { day, n }, pomoStreak, run: { v, at }, links: { id: link } }
  function mergeVault(base, mine, theirs) {
    if (!theirs) return mine;
    const b = base || {};
    const pages = mergePages(b.pages, mine.pages, theirs.pages);
    const order = [];
    // Only a side that moved something goes first, or two devices would each keep putting their own order back.
    const first = same(mine.order, b.order) ? [theirs.order, mine.order] : [mine.order, theirs.order];
    for (const id of [...(first[0] || []), ...(first[1] || []), ...Object.keys(pages)]) if (pages[id] && !order.includes(id)) order.push(id);
    const out = { pages, order };
    if (mine.settings || theirs.settings) out.settings = mergeMap(b.settings, mine.settings, theirs.settings);
    const fm = mine.settings && mine.settings.folders, ft = theirs.settings && theirs.settings.folders;
    if (fm || ft) out.settings.folders = mergeFolders(b.settings && b.settings.folders, fm, ft, pages);
    if (mine.links || theirs.links) out.links = mergeMap(b.links, mine.links, theirs.links);
    if (mine.wins || theirs.wins) {
      const m = mine.wins || { day: '', n: 0 }, t = theirs.wins || { day: '', n: 0 };
      out.wins = clone(m.day === t.day ? { day: m.day, n: Math.max(m.n, t.n) } : m.day > t.day ? m : t);
    }
    if (mine.pomoStreak !== undefined || theirs.pomoStreak !== undefined) {
      const o = b.pomoStreak, m = mine.pomoStreak, t = theirs.pomoStreak;
      out.pomoStreak = m === o && t !== undefined ? t : t === o || t === undefined ? m : Math.max(m || 0, t);
    }
    // One timer: whoever touched it last. `at` is stamped only by something a person did.
    const mr = mine.run, tr = theirs.run;
    if (mr || tr) out.run = clone(!tr ? mr : !mr ? tr : same(mr, b.run) ? tr : same(tr, b.run) ? mr : tr.at > mr.at ? tr : mr);
    return out;
  }

  // ─── Collaborator roster (`people`) ───
  const PERSON_TTL = 30 * 864e5, PERSON_FUTURE = 864e5;
  const cleanName = (s) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40) : '');
  function cleanPeople(raw, now = Date.now()) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out = {};
    for (const [id, v] of Object.entries(raw)) {
      if (!/^[\w-]{4,40}$/.test(id) || !v || typeof v !== 'object' || Array.isArray(v)) continue;
      const rawAt = Number(v.updatedAt);
      if (!Number.isFinite(rawAt) || rawAt <= 0) continue;
      const updatedAt = rawAt > now + PERSON_FUTURE ? now : rawAt;
      if (v.removed === true) { out[id] = { removed: true, updatedAt }; continue; }
      const name = cleanName(v.name);
      if (!name) continue;
      out[id] = { name, updatedAt, ...(v.bells && typeof v.bells === 'object' && !Array.isArray(v.bells) ? { bells: clone(v.bells) } : {}) };
    }
    return out;
  }
  function mergePeople(mine, theirs, now = Date.now()) {
    const m = cleanPeople(mine, now), t = cleanPeople(theirs, now), out = {};
    for (const id of new Set([...Object.keys(m), ...Object.keys(t)])) {
      const a = m[id], b = t[id];
      const win = !a ? b : !b ? a : b.updatedAt > a.updatedAt ? b : a.updatedAt > b.updatedAt ? a : (a.removed && !b.removed ? b : a);
      if (win.removed && now - win.updatedAt > PERSON_TTL) continue;
      out[id] = clone(win);
    }
    return out;
  }

  const api = { stable, same, identity, score, align, mergeLine, mergeText, followLine, followCol, mergeMap, mergePage, mergeVault, tidyFolders, cleanPeople, mergePeople };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DynaMerge = api;
})(typeof self !== 'undefined' ? self : globalThis);
