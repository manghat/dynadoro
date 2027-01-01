// PROTOTYPE, throwaway. Dates, room and the sums behind them. No DOM in here.
// It pretends today is Monday 4 January 2027, so the made-up week always tells the same story.
const DAY = 864e5, dn = (y, m, d) => Math.round(Date.UTC(y, m - 1, d) / DAY), D = (n) => new Date(n * DAY);
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], DOWL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], MONL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const START = dn(2027, 1, 4), dow = (n) => D(n).getUTCDay(), iso = (n) => D(n).toISOString().slice(0, 10);

const S = { today: START, pages: [], room: {}, perDay: 5, stale: false };
let uid = 0;
const row = (ind, text, o = {}) => ({ id: 'r' + ++uid, ind, text, logged: 0, done: false, ...o });
const W = (n) => START + n;
function seed() {
  uid = 0;
  const copy = row(2, 'Write the copy - 3', { logged: 1, when: W(0) }), notes = row(1, 'Interview notes - 1', { when: W(0) });
  Object.assign(S, { today: START, perDay: 5, stale: false, room: { [W(4)]: 3 }, pages: [
    { id: 'today', name: 'Today', kind: 'plan', rows: [
      row(0, 'Email - 25m'), row(0, 'lunch - 45m'), row(0, 'Call with Priya - 25m', { time: 14 * 60 }), row(0, '? left') ] },
    { id: 'web', name: 'Website', kind: 'project', rows: [
      row(0, 'Launch the site', { by: W(11) }),
      row(1, 'Landing page'), copy, row(2, 'Hero illustration - 2', { when: W(1) }), row(2, 'Build the page - 4'),
      row(1, 'Pricing'), row(2, 'Decide the tiers - 1', { when: W(1) }), row(2, 'Pricing table - 2'),
      row(1, 'Ship'), row(2, 'Test on phones - 2'), row(2, 'Announcement email - 2'), row(2, 'Press the button - 1'),
      row(0, '? fits') ] },
    { id: 'north', name: 'Northwind', kind: 'project', rows: [
      row(0, 'Proposal', { by: W(2) }), notes, row(1, 'Draft it - 3'), row(1, 'Edit and send - 2'), row(1, 'Numbers with Priya - 1', { when: W(1) }),
      row(0, 'Kickoff deck - 3', { by: W(9) }), row(0, 'Send the invoice - 1', { when: dn(2027, 2, 1), every: { n: 1, u: 'month', at: 1 } }) ] },
    { id: 'hire', name: 'Hiring', kind: 'project', rows: [
      row(0, 'Job post - 2', { when: W(2) }), row(0, 'Read applications - 3'), row(0, 'First calls - 4', { when: W(4) }),
      row(0, 'Sam’s references #waiting', { when: W(3) }) ] },
    { id: 'course', name: 'Course', kind: 'project', rows: [
      row(0, 'Record the lessons', { by: W(25) }), ...['Outlining', 'Sizes', 'Dates', 'Running a day', 'Looking back'].map((t) => row(1, `${t} - 4`)) ] },
    { id: 'home', name: 'Home', kind: 'project', rows: [
      row(0, 'Find last year’s tax return - 1', { when: W(-5) }), row(0, 'Renew passport - 1', { by: W(25) }), row(0, 'Water the plants - 10m', { when: W(5), every: { n: 1, u: 'week', at: 6 } }), row(0, 'Book the dentist - 10m') ] } ] });
}

// ── Sizes and the tree ──
const SIZE = /\s[-–:]\s*(\d+(?:\.\d+)?)\s*(p|m|h)?\s*$/i, REST = /\b(lunch|break|walk|coffee|dinner)\b/i;
let IX = new Map(), MEMO = null; // sums kept until the page or the layout on offer changes
const memo = () => (MEMO && MEMO.plan === plan ? MEMO : (MEMO = { plan, items: null, on: null, load: new Map(), by: new Map() }));
function index() {
  IX = new Map(); MEMO = null;
  for (const pg of S.pages) {
    const st = [];
    pg.rows.forEach((r, i) => {
      while (st.length && st[st.length - 1].r.ind >= r.ind) st.pop();
      const words = r.text.replace(/\s![^!]*$/, ''), m = words.match(SIZE), u = m && (m[2] || (pg.kind === 'plan' ? 'm' : 'p')).toLowerCase();
      const x = { r, pg, i, parent: st.length ? st[st.length - 1] : null, kids: [], sized: !!m, n: m ? +m[1] : 0, u,
        size: m ? (u === 'p' ? +m[1] : (u === 'h' ? 60 : 1) * m[1] / 25) : 0, rest: REST.test(r.text), q: /^\?/.test(r.text),
        name: words.replace(SIZE, '').replace(/\s#\S+/g, '').trim() };
      if (x.parent && !x.q) x.parent.kids.push(x);
      st.push(x); IX.set(r.id, x);
    });
    // A project can be due as a whole: it stands for every top line without a deadline of its own.
    if (pg.kind === 'project') IX.set(pg.id, { r: pg, pg, page: true, parent: null, sized: false, n: 0, size: 0, name: pg.name, kids: pg.rows.map((r) => IX.get(r.id)).filter((x) => !x.parent && !x.q && x.r.by == null) });
  }
}
const X = (id) => IX.get(id);
const branch = (x) => x.kids.some((k) => k.sized || k.r.when || branch(k));
const leaves = (x) => (branch(x) ? x.kids.flatMap(leaves) : [x]);
const isItem = (x) => !x.q && !x.r.link && !branch(x) && (x.sized || x.r.when != null) && x.pg.id !== 'today';
const isDone = (x) => x.r.done || (x.parent ? isDone(x.parent) : false);
const left = (x) => (branch(x) ? leaves(x).reduce((a, l) => a + left(l), 0) : isDone(x) ? 0 : Math.max(0, x.size - x.r.logged));
const items = () => { const m = memo(); return m.items || (m.items = [...IX.values()].filter((x) => isItem(x) && !isDone(x))); };
const linkRow = (id) => S.pages[0].rows.find((r) => r.link === id);

// ── When and by. A parent's date is its steps' date until they have one; the nearest deadline above a step is its own. ──
let plan = null; // a layout on offer: { root, map: id → day, … }. Shown as if it were true, never written until you keep it.
const own = (x) => (x.r.when != null ? x.r.when : x.parent ? own(x.parent) : null);
const whenOf = (x) => (plan && plan.map.has(x.r.id) ? plan.map.get(x.r.id) : own(x));
const byOf = (x) => { const a = x.r.by != null ? x.r.by : Infinity, b = x.parent ? byOf(x.parent) : x.pg.by != null ? x.pg.by : Infinity; return Math.min(a, b); };

// ── Room: what a day holds (pomodoros), less what's on it ──
const cap = (d) => (S.room[d] != null ? S.room[d] : dow(d) % 6 ? S.perDay : 0);
const dayItems = (d) => { const m = memo(); if (!m.on) { m.on = new Map(); items().forEach((x) => { const w = whenOf(x); if (!m.on.has(w)) m.on.set(w, []); m.on.get(w).push(x); }); } return m.on.get(d) || []; };
const todayOwn = () => [...IX.values()].filter((x) => x.pg.id === 'today' && !x.r.link && x.sized && !x.rest && !x.r.done && !x.q);
const load = (d, skip) => { if (skip) return sumDay(d, skip); const m = memo().load; if (!m.has(d)) m.set(d, sumDay(d)); return m.get(d); };
const sumDay = (d, skip) => dayItems(d).reduce((a, x) => a + (skip && skip.has(x.r.id) ? 0 : left(x)), 0) + (d === S.today ? todayOwn().reduce((a, x) => a + x.size, 0) : 0);
const free = (d, skip) => Math.max(0, cap(d) - load(d, skip));
const days = (a, b) => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i);
function soon(size, skip) {
  for (let d = S.today; d < S.today + 90; d++) if (cap(d) > 0 && free(d, skip) + 1e-6 >= size) return d;
  return S.today + 1;
}
// Does the work due by then fit? Everything undated that's due by `d` shares the same room, not just this line.
function fits(x, by = x.r.by) {
  const mine = leaves(x).filter((l) => !isDone(l) && left(l) > 0), un = mine.filter((l) => whenOf(l) == null), need = un.reduce((a, l) => a + left(l), 0);
  const ids = new Set(un.map((l) => l.r.id));
  const rest = items().filter((l) => !ids.has(l.r.id) && whenOf(l) == null && byOf(l) <= by), sum = (L) => L.reduce((a, l) => a + left(l), 0), others = sum(rest);
  const room = days(S.today, by).reduce((a, d) => a + free(d), 0);
  let start = by, got = 0; while (start >= S.today && (got += free(start)) + 1e-6 < need + sum(rest.filter((l) => byOf(l) >= start))) start--;
  return { by, left: mine.reduce((a, l) => a + left(l), 0), need, others, room, spare: room - others - need, start: Math.max(start, S.today), late: mine.filter((l) => whenOf(l) > by) };
}
// Put a branch's undated steps on days, in order, in the room that's left. Room that nearer deadlines still need is kept free.
function layOut(root, pace) {
  plan = null;
  const un = leaves(root).filter((l) => !isDone(l) && left(l) > 0 && whenOf(l) == null), by = Math.min(byOf(root), ...(root.r.by == null && byOf(root) === Infinity ? [S.today + 13] : []));
  const ids = new Set(un.map((l) => l.r.id)), room = new Map(days(S.today, by).map((d) => [d, free(d)])), kept = new Map();
  items().filter((l) => !ids.has(l.r.id) && whenOf(l) == null && byOf(l) <= by).sort((a, b) => byOf(a) - byOf(b)).forEach((l) => {
    let n = left(l); for (let d = byOf(l); d >= S.today && n > 0; d--) { const t = Math.min(n, room.get(d) || 0); room.set(d, room.get(d) - t); n -= t; }
    const top = (function up(x) { return x.parent && byOf(x.parent) < Infinity ? up(x.parent) : x; })(l); kept.set(top.name, (kept.get(top.name) || 0) + left(l));
  });
  const ds = [...room.keys()].filter((d) => cap(d) > 0), map = new Map(), no = [], total = un.reduce((a, l) => a + left(l), 0);
  const put = (l, i) => { map.set(l.r.id, ds[i]); room.set(ds[i], room.get(ds[i]) - left(l)); return i; }, ok = (l, i) => room.get(ds[i]) + 1e-6 >= left(l);
  if (pace === 'late') { let p = ds.length - 1; [...un].reverse().forEach((l) => { let i = p; while (i >= 0 && !ok(l, i)) i--; if (i < 0) no.push(l); else p = put(l, i); }); }
  else { let p = 0, cum = 0; un.forEach((l) => {
    const t = pace === 'steady' ? Math.floor(cum / total * ds.length) : 0; cum += left(l);
    let i = Math.max(p, t); while (i < ds.length && !ok(l, i)) i++;
    if (i >= ds.length) { i = p; while (i < ds.length && !ok(l, i)) i++; }
    if (i >= ds.length) no.push(l); else p = put(l, i); }); }
  plan = { root: root.r.id, map, no, kept, pace, by };
}

// ── Reading a date. Forgiving, and it never guesses twice: the picker shows what it understood before you press ↵. ──
const WORDS = [['today', () => S.today], ['tomorrow', () => S.today + 1], ['tmr', () => S.today + 1], ['weekend', () => nextDow(6)], ...DOWL.map((w, i) => [w.toLowerCase(), () => nextDow(i)])];
const nextDow = (i, from = S.today) => from + ((i - dow(from) + 7) % 7 || 7);
const monthEnd = (n) => { const t = D(n); return Math.round(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0) / DAY); };
function ahead(m, d) { const y = D(S.today).getUTCFullYear(), a = dn(y, m, d); return D(a).getUTCDate() !== d ? null : a < S.today ? dn(y + 1, m, d) : a; }
function stepEvery(e, from) {
  if (e.u === 'day') return from + e.n;
  if (e.u === 'weekday') { let d = from + 1; while (!(dow(d) % 6)) d++; return d; }
  if (e.u === 'week') return nextDow(e.at, from) + 7 * (e.n - 1);
  const t = D(from); return Math.round(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + e.n, Math.min(e.at, 28)) / DAY);
}
function readDate(raw) {
  let q = raw.trim().toLowerCase().replace(/\s+/g, ' '), by = false, time = null, m;
  if (/^!/.test(q)) { by = true; q = q.slice(1).trim(); }
  if ((m = q.match(/^by?(?:\s+|$)/))) { by = true; q = q.slice(m[0].length); }
  const kind = by ? 'by' : 'when';
  if (!q) return by ? { kind, d: null, open: true } : { kind, soon: true };
  if (/^(none|no date|clear|never)$/.test(q)) return { kind, clear: true };
  if ((m = q.match(/(?:^|\s)(?:at )?(?:(\d{1,2})(?::(\d\d))? ?(am|pm)|(\d{1,2}):(\d\d))$/)) ) {
    const h = m[1] ? (+m[1] % 12) + (m[3] === 'pm' ? 12 : 0) : +m[4], mi = +(m[2] || m[5] || 0);
    if (h < 24 && mi < 60) { time = h * 60 + mi; q = q.slice(0, m.index).trim(); if (!q) return { kind, d: S.today, time, timeOnly: true }; }
  }
  const out = (d, o) => (d == null ? null : { kind, d, time, ...o });
  if (q.length > 1 && 'soon'.startsWith(q) || q === 'free') return { kind: 'when', soon: true, time };
  if ((m = q.match(/^ev(?:ery|er|e)?\s*(.*)$/))) {
    const r = m[1]; let e = null, t;
    if (!r) return { kind: 'when', open: true, d: null };
    if (/^days?$/.test(r)) e = { n: 1, u: 'day' }; else if (/^weekd/.test(r)) e = { n: 1, u: 'weekday' }; else if (/^week?$/.test(r)) e = { n: 1, u: 'week', at: dow(S.today) };
    else if (/^mont?h?$/.test(r) && r !== 'mon') e = { n: 1, u: 'month', at: D(S.today).getUTCDate() };
    else if ((t = r.match(/^(?:(\d+)|other) (day|week|month)s?$/))) e = { n: +(t[1] || 2), u: t[2], at: t[2] === 'week' ? dow(S.today) : D(S.today).getUTCDate() };
    else if ((t = r.match(/^(\d{1,2})(st|nd|rd|th)$/))) e = { n: 1, u: 'month', at: +t[1] };
    else if ((t = DOWL.findIndex((w) => r.length > 1 && w.toLowerCase().startsWith(r.replace(/s$/, '')))) >= 0) e = { n: 1, u: 'week', at: t };
    if (!e) return null;
    let d = e.u === 'month' ? ahead(D(S.today).getUTCMonth() + 1, e.at) : stepEvery(e, S.today);
    if (e.u === 'month' && d > S.today + 32) d = stepEvery(e, dn(D(S.today).getUTCFullYear(), D(S.today).getUTCMonth() + 1, Math.min(e.at, 28)));
    return { kind: 'when', d, every: e, time };
  }
  if ((m = q.match(/^(?:in |\+)?(\d+) ?(d|days?|w|wks?|weeks?|months?)$/)) || (m = q.match(/^\+(\d+)()$/))) return out(S.today + +m[1] * (m[2][0] === 'w' ? 7 : m[2][0] === 'm' ? 30 : 1));
  if ('next week'.startsWith(q) && q.length > 2) return out(nextDow(1));
  if (/^(eow|end of week)$/.test(q)) return out(dow(S.today) === 5 ? S.today : nextDow(5));
  if (/^(eom|end of (the )?month)$/.test(q)) return out(monthEnd(S.today));
  if ((m = q.match(/^next (\w+)$/))) { const i = DOWL.findIndex((w) => w.toLowerCase().startsWith(m[1])); if (i >= 0) { const mon = nextDow(1); return out(mon + (i + 6) % 7); } }
  const mon = (s) => MONL.findIndex((w) => s.length > 2 && w.toLowerCase().startsWith(s)) + 1;
  if ((m = q.match(/^(\d{1,2})(?:st|nd|rd|th)?(?: (\w+))?$/))) {
    if (m[2]) return mon(m[2]) ? out(ahead(mon(m[2]), +m[1])) : 'janfebmaraprmayjunjulaugsepoctnovdec'.includes(m[2]) ? { kind, open: true, d: null } : null;
    const t = D(S.today), d = +m[1]; if (!d || d > 31) return null;
    const x = ahead(t.getUTCMonth() + 1, d); return out(x != null && x < S.today + 300 ? x : ahead((t.getUTCMonth() + 1) % 12 + 1, d));
  }
  if ((m = q.match(/^(\w{3,}) (\d{1,2})$/)) && mon(m[1])) return out(ahead(mon(m[1]), +m[2]));
  const w = WORDS.find(([k]) => k.startsWith(q.replace(/^(on|this) /, ''))); if (w) return out(w[1]());
  if (mon(q) || ['in', 'on', 'next', 'end of', 'n', 'ne'].includes(q)) return { kind, open: true, d: null };
  return null;
}

// ── Words ──
const near = (d) => d - S.today;
const dayName = (d) => { const n = near(d); return n === 0 ? 'today' : n === 1 ? 'tomorrow' : n > 0 && n < 7 ? DOW[dow(d)] : n > 0 && n < 21 ? `${DOW[dow(d)]} ${D(d).getUTCDate()}` : `${D(d).getUTCDate()} ${MON[D(d).getUTCMonth()]}`; };
const dayFull = (d) => `${DOWL[dow(d)]} ${D(d).getUTCDate()} ${MONL[D(d).getUTCMonth()]}`;
const inDays = (d) => { const n = near(d); return n === 0 ? 'today' : n === 1 ? 'tomorrow' : n === -1 ? 'yesterday' : n < 0 ? `${-n} days ago` : n < 14 ? `in ${n} days` : `in ${Math.round(n / 7)} weeks`; };
const amt = (x) => (x.u === 'p' ? P(left(x)) : dur(left(x) * 25));
const over = (d) => load(d) > cap(d) + 1e-6 && (cap(d) > 0 || load(d) >= 1);
const p1 = (n) => `${Math.round(n * 10) / 10}`, P = (n) => p1(n) + 'p';
const clock = (t) => `${Math.floor(t / 60) % 12 || 12}:${String(Math.round(t) % 60).padStart(2, '0')}`, ampm = (t) => `${clock(t)} ${t >= 720 ? 'pm' : 'am'}`;
const dur = (m) => { m = Math.round(m); return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`; };
const everyName = (e) => (e.u === 'weekday' ? 'every weekday' : e.u === 'week' ? `every ${e.n > 1 ? e.n + ' weeks, ' : ''}${DOW[e.at]}` : e.u === 'month' ? `every ${e.n > 1 ? e.n + ' months' : 'month'}` : `every ${e.n > 1 ? e.n + ' days' : 'day'}`);
// What the .md file holds: real dates, so a page still means the same thing next week and in any other app.
const fileLine = (r) => '  '.repeat(r.ind) + (r.done ? '✓ ' : '') + (r.link ? `[[${X(r.link).pg.name} › ${X(r.link).name}]] - ${r.size}p` : r.text)
  + (r.when != null ? ` !${iso(r.when)}` : '') + (r.time != null ? ` !${String(Math.floor(r.time / 60)).padStart(2, '0')}:${String(r.time % 60).padStart(2, '0')}` : '')
  + (r.every ? ` !${everyName(r.every).toLowerCase()}` : '') + (r.by != null ? ` !by ${iso(r.by)}` : '');

// ── Today: start times, things with a time of their own, and the gaps before them ──
function schedule() {
  let t = 540, prevP = false; const at = new Map();
  for (const r of S.pages[0].rows) {
    const x = X(r.id); if (!x || x.q || !(x.sized || r.link) || r.done) continue;
    const isP = !!r.link || x.u === 'p', n = r.link ? r.size : x.n, mins = isP ? n * 25 + (n - 1) * 5 : x.size * 25;
    if (isP && prevP) t += 5;
    const o = { mins, gap: 0, clash: 0 };
    if (r.time != null) { if (t < r.time) { o.gap = r.time - t; t = r.time; } else o.clash = t - r.time; }
    o.t = t; t += mins; prevP = isP; at.set(r.id, o);
  }
  at.end = t; return at;
}
function arrivals() {
  const out = [], seen = new Set(), add = (x, why) => { if (!seen.has(x.r.id) && !linkRow(x.r.id)) { seen.add(x.r.id); out.push({ x, why }); } };
  const L = items();
  L.filter((x) => own(x) < S.today && own(x) != null).sort((a, b) => own(a) - own(b)).forEach((x) => add(x, 'since'));
  L.filter((x) => own(x) === S.today).forEach((x) => add(x, 'today'));
  [...IX.values()].filter((x) => x.r.by != null && !isDone(x)).forEach((x) => { const f = fits(x); if (f.need > 0 && f.start <= S.today) { const n = leaves(x).find((l) => !isDone(l) && whenOf(l) == null && left(l) > 0); if (n) add(n, 'start'); } });
  return out;
}
