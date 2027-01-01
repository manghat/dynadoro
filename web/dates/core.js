// Dates: what each day holds, what's due, and whether it fits (docs/PRODUCT.md, "Dates"). Used by the Mac app and the web
// app as it is, the way web/sync/ is. No DOM and no clock in here: the app gives it the pages, the day, and says how a
// line's dates are read and written. A day is a whole number (days since 1970), so sums on days are sums on numbers.
(function (root) {
  'use strict';
  const DAY = 864e5, dn = (y, m, d) => Math.round(Date.UTC(y, m - 1, d) / DAY), D = (n) => new Date(n * DAY);
  const iso = (n) => D(n).toISOString().slice(0, 10), day = (s) => dn(...s.split('-').map(Number)), dow = (n) => D(n).getUTCDay();
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], DOWL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], MONL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const days = (a, b) => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i), EPS = 1e-6;
  const ord = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
  const nextDow = (i, from) => from + ((i - dow(from) + 7) % 7 || 7);
  const addMonths = (n, k, want) => { const t = D(n), y = t.getUTCFullYear(), m = t.getUTCMonth() + k; return dn(y, m + 1, Math.min(want || t.getUTCDate(), new Date(Date.UTC(y, m + 1, 0)).getUTCDate())); };
  // The day after `from` that `every` ("fri", "2 weeks", "1st") comes round.
  function nextEvery(every, from) {
    const e = String(every).toLowerCase(), i = DOW.findIndex((w) => w.toLowerCase() === e); let m;
    if (e === 'day') return from + 1;
    if (e === 'weekday') { let d = from + 1; while (!(dow(d) % 6)) d++; return d; }
    if (e === 'week') return from + 7;
    if (e === 'month') return addMonths(from, 1);
    if (i >= 0) return nextDow(i, from);
    if ((m = e.match(/^(\d+) (day|week|month)s$/))) return !+m[1] ? from + 1 : m[2] === 'month' ? addMonths(from, +m[1]) : from + m[1] * (m[2] === 'week' ? 7 : 1);
    if ((m = e.match(/^(\d+)/))) { const same = addMonths(from, 0, +m[1]); return same > from ? same : addMonths(from - D(from).getUTCDate() + 1, 1, +m[1]); }
    return from + 1;
  }

  // A line that repeats, checked off (`done`) or unchecked: its dates after that. Checked, it goes to the next day it comes
  // round after today; unchecked again, it's back on today. Null when nothing changes. `T`: today.
  function turn(ds, done, T) {
    if (!ds || !ds.every) return null;
    const was = ds.when ? day(ds.when) : null; let n = was == null ? T : was;
    if (done) { do n = nextEvery(ds.every, n); while (n <= T); } else if (was == null || was <= T) return null; else n = T;
    const out = { ...ds, when: iso(n) }; if (ds.by && was != null) out.by = iso(day(ds.by) + n - was);
    return out;
  }
  // Lines f..end as they were before they were checked off.
  const freshen = (raws, f, end) => raws.map((r, i) => (i < f || i > end ? r : r.replace(/^(\s*)(?:✓|✔|\[x\])\s*/i, '$1').replace(/^(\s*[-*+]\s+\[)[xX](\](?=\s|$))/, '$1 $2')));

  // ─── Reading a date. Forgiving, and it never guesses twice: the picker shows what it understood before you press ↵. ───
  // { kind: 'when' | 'by', d, time, every, soon, clear, open, timeOnly }, or null when it isn't one. `open`: so far so good.
  function readDate(raw, T, dayFirst = true) {
    let q = String(raw).trim().toLowerCase().replace(/\s+/g, ' '), by = false, time = null, m;
    const pad = (n) => String(n).padStart(2, '0');
    if (/^!/.test(q)) { by = true; q = q.slice(1).trim(); }
    if ((m = q.match(/^(?:by?|due)(?:\s+|$)/))) { by = true; q = q.slice(m[0].length); }
    const kind = by ? 'by' : 'when';
    if (!q) return by ? { kind, d: null, open: true } : { kind, soon: true };
    if (/^(none|no date|clear|never)$/.test(q)) return { kind, clear: true };
    if ((m = q.match(/(?:^|\s)(?:at )?(?:(\d{1,2})(?::(\d\d))? ?(am|pm)|(\d{1,2}):(\d\d))$/))) {
      const h = m[1] ? (+m[1] % 12) + (m[3] === 'pm' ? 12 : 0) : +m[4], mi = +(m[2] || m[5] || 0);
      if (h < 24 && mi < 60 && !(m[1] && +m[1] > 12)) { if (by) return null; time = `${pad(h)}:${pad(mi)}`; q = q.slice(0, m.index).trim(); if (!q) return { kind, d: T, time, timeOnly: true }; }
    }
    const year = D(T).getUTCFullYear(), real = (y, mo, d) => { if (mo < 1 || mo > 12) return null; const n = dn(y, mo, d), t = D(n); return t.getUTCDate() === d && t.getUTCMonth() === mo - 1 ? n : null; };
    const ahead = (mo, d) => { const a = real(year, mo, d); return a != null && a >= T ? a : real(year + 1, mo, d) ?? real(year + 2, mo, d); };
    const out = (d, o) => (d == null ? null : { kind, d, time, ...o });
    if (q === 'free' || (q.length > 1 && 'soon'.startsWith(q))) return { kind: 'when', soon: true, time };
    if ((m = q.match(/^ev(?:ery|er|e)?\s*(.*)$/))) {
      if (by) return null;
      const r = m[1]; let e = null, t;
      if (!r) return { kind, open: true, d: null };
      if (/^days?$/.test(r)) e = 'day'; else if (/^weekd/.test(r)) e = 'weekday'; else if (/^week?$/.test(r)) e = DOW[dow(T)].toLowerCase();
      else if (/^month?$/.test(r)) e = ord(D(T).getUTCDate());
      else if ((t = r.match(/^(\d{1,2}|other) (day|week|month)s?$/))) e = t[1] === '1' ? t[2] : +t[1] === 0 ? null : `${t[1] === 'other' ? 2 : +t[1]} ${t[2]}s`;
      else if ((t = r.match(/^(\d{1,2})(?:st|nd|rd|th)$/)) && +t[1] > 0 && +t[1] < 32) e = ord(+t[1]);
      else if ((t = DOWL.findIndex((w) => r.length > 1 && w.toLowerCase().startsWith(r.replace(/s$/, '')))) >= 0) e = DOW[t].toLowerCase();
      if (!e) return null;
      return { kind, d: nextEvery(e, T), every: e, time };
    }
    if ((m = q.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) return out(real(+m[1], +m[2], +m[3]));
    if (/^\d{4}-[\d-]*$/.test(q)) return { kind, open: true, d: null };
    if ((m = q.match(/^(\d{1,2})[/.](\d{1,2})(?:[/.](\d{2}|\d{4}))?$/))) { const [d, mo] = dayFirst ? [+m[1], +m[2]] : [+m[2], +m[1]]; return out(m[3] ? real(+m[3] + (m[3].length === 2 ? 2000 : 0), mo, d) : ahead(mo, d)); }
    if (/^\d{1,2}[/.]$/.test(q)) return { kind, open: true, d: null };
    if ((m = q.match(/^(?:in |\+)?(\d{1,3}) ?(d|days?|w|wks?|weeks?|months?)$/))) return out(m[2][0] === 'm' ? addMonths(T, +m[1]) : T + m[1] * (m[2][0] === 'w' ? 7 : 1));
    if ((m = q.match(/^\+(\d{1,3})$/))) return out(T + +m[1]);
    if ('next week'.startsWith(q) && q.length > 2) return out(nextDow(1, T));
    if (/^(eow|end of (the )?week)$/.test(q)) return out(dow(T) === 5 ? T : nextDow(5, T));
    if (/^(eom|end of (the )?month)$/.test(q)) return out(addMonths(T, 0, 31));
    if (q === 'next month') return out(addMonths(T, 1, 1));
    if ((m = q.match(/^next (\w{2,})$/))) { const i = DOWL.findIndex((w) => w.toLowerCase().startsWith(m[1])); if (i >= 0) return out(nextDow(1, T) + (i + 6) % 7); }
    const mon = (s) => MONL.findIndex((w) => s.length > 2 && w.toLowerCase().startsWith(s)) + 1;
    if ((m = q.match(/^(\d{1,2})(?:st|nd|rd|th)?(?: (\w+))?(?: (\d{4}))?$/))) {
      if (m[2]) return mon(m[2]) ? out(m[3] ? real(+m[3], mon(m[2]), +m[1]) : ahead(mon(m[2]), +m[1])) : MONL.some((w) => w.toLowerCase().startsWith(m[2])) ? { kind, open: true, d: null } : null;
      const t = D(T), d = +m[1]; if (!d || d > 31) return null;
      for (let k = 0; k < 3; k++) { const x = real(t.getUTCFullYear(), t.getUTCMonth() + 1 + k > 12 ? 13 : t.getUTCMonth() + 1 + k, d) ?? (t.getUTCMonth() + k > 11 ? real(t.getUTCFullYear() + 1, t.getUTCMonth() + k - 11, d) : null); if (x != null && x >= T) return out(x); }
      return null;
    }
    if ((m = q.match(/^(\w{3,}) (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?$/)) && mon(m[1])) return out(m[3] ? real(+m[3], mon(m[1]), +m[2]) : ahead(mon(m[1]), +m[2]));
    const WORDS = [['today', () => T], ['tonight', () => T], ['tomorrow', () => T + 1], ['tmr', () => T + 1], ['weekend', () => (dow(T) === 6 ? T : nextDow(6, T))], ...DOWL.map((w, i) => [w.toLowerCase(), () => nextDow(i, T)])];
    const w = WORDS.find(([k]) => k.startsWith(q.replace(/^(on|this) /, ''))); if (w) return out(w[1]());
    if (mon(q) || MONL.some((x) => x.toLowerCase().startsWith(q)) || ['i', 'in', 'o', 'on', 'n', 'ne', 'end', 'end of', 'e', 'eo'].includes(q) || /^(in|\+) ?\d*( \w*)?$/.test(q) || /^next \w?$/.test(q)) return { kind, open: true, d: null };
    return null;
  }

  // ─── Words ───
  const near = (d, T) => d - T;
  const dayName = (d, T) => { const n = near(d, T); return n === 0 ? 'today' : n === 1 ? 'tomorrow' : n > 0 && n < 7 ? DOW[dow(d)] : n > 0 && n < 21 ? `${DOW[dow(d)]} ${D(d).getUTCDate()}` : `${D(d).getUTCDate()} ${MON[D(d).getUTCMonth()]}${D(d).getUTCFullYear() !== D(T).getUTCFullYear() && Math.abs(n) > 200 ? ` ${D(d).getUTCFullYear()}` : ''}`; };
  const dayFull = (d) => `${DOWL[dow(d)]} ${D(d).getUTCDate()} ${MONL[D(d).getUTCMonth()]}`;
  const inDays = (d, T) => { const n = near(d, T); return n === 0 ? 'today' : n === 1 ? 'tomorrow' : n === -1 ? 'yesterday' : n < 0 ? `${-n} days ago` : n < 14 ? `in ${n} days` : `in ${Math.round(n / 7)} weeks`; };
  const typed = (d, T) => (near(d, T) === 0 ? 'today' : near(d, T) > 0 && near(d, T) < 7 ? DOW[dow(d)].toLowerCase() : near(d, T) > -1 && near(d, T) < 300 ? `${D(d).getUTCDate()} ${MON[D(d).getUTCMonth()].toLowerCase()}` : iso(d));
  const ampm = (t) => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h >= 12 ? 'pm' : 'am'}`; };
  const p1 = (n) => `${Math.round(n * 10) / 10}`, P = (n) => p1(n) + 'p';
  const mins = (m) => { m = Math.round(m); return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`; };
  const many = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  // What a date on a line says. `dates` as the parser reads them.
  const label = (k, x, T) => (k === 'by' ? `by ${dayName(day(x.by), T)}` : k === 'when' ? `${!x.done && day(x.when) < T ? 'since ' : x.done && x.every && day(x.when) > T ? 'again ' : ''}${dayName(day(x.when), T)}` : k === 'time' ? ampm(x.time) : `every ${x.every}`);

  // Sums read better whole; small ones keep their half.
  const about = (n) => P(n < 3 ? n : Math.round(n));

  // host: { today(), pomo(), settings(), pages(): [{ doc, lines(): parsed lines }], planned(): Map('id\0key' → { plan, line, i }), todayPlan(),
  //         linked(plan, line): { doc, line } | null, due(doc), cutDates, readDates, writeDates, withDue(meta, iso) }
  function make(host) {
    let T = 0, IX = new Map(), PAGES = [], MEMO = null, plan = null, lastKey = null;
    const cache = new Map(), ids = new Map(), rid = (k) => { let v = ids.get(k); if (!v) ids.set(k, (v = `d${ids.size}`)); return v; };
    const aside = (doc) => !!(host.aside && host.aside(doc)); // in a folder set aside: its dates show, but it asks for no room
    const memo = () => (MEMO && MEMO.plan === plan ? MEMO : (MEMO = { plan, items: null, on: null, load: new Map(), cap: new Map(), due: null, by: new Map(), own: null, fits: new Map() }));
    const room = () => { const s = host.settings(); return { per: +s.dayRoom >= 0 && s.dayRoom != null ? +s.dayRoom : 5, off: Array.isArray(s.daysOff) ? s.daysOff : [0, 6], on: s.roomOn && typeof s.roomOn === 'object' ? s.roomOn : {} }; };

    // ─── The tree: every line that is a step, a parent of steps, or carries a date ───
    function tree(doc, lines) {
      const pomo = host.pomo(), sig = `${doc.kind}|${pomo}|${JSON.stringify(doc.progress || {})}`, hit = cache.get(doc.id);
      if (hit && hit.text === doc.text && hit.sig === sig && hit.T === T && hit.doc === doc) return hit.nodes;
      lines = lines();
      const seen = new Map(), at = new Map(), nodes = [];
      for (const l of lines) {
        if (!['task', 'group', 'note'].includes(l.type) || !(l.title || '').trim()) continue;
        const k = `${doc.id}\u0000${l.key}`, n = seen.get(k) || 0; seen.set(k, n + 1);
        const ds = l.dates || {}, step = l.type === 'task', size = !step ? 0 : l.count != null ? l.count : (l.mins || 0) / pomo, when = ds.when ? day(ds.when) : null, again = l.own && !!ds.every && when > T;
        const log = doc.kind === 'project' && !again ? ((doc.progress || {})[l.key] || 0) / (l.count != null ? 1 : pomo) : 0;
        const x = { id: rid(k + (n ? `\u0000${n}` : '')), doc, line: l.line, key: l.key, step, name: l.title, size, mins: step && l.count == null, rest: !!l.isBreak, budget: l.type === 'group' && l.budget > 0 ? (l.bmins || doc.kind === 'plan' ? l.budget / pomo : l.budget) : 0,
          when, by: ds.by ? day(ds.by) : null, time: ds.time || null, every: ds.every || null, again, own: l.own, done: again ? false : l.done, logged: log, parent: null, kids: [] };
        for (let a = l.parent; a >= 0 && !x.parent; a = lines[a].parent) if (at.has(a)) x.parent = at.get(a);
        if (x.parent) x.parent.kids.push(x);
        at.set(l.line, x); nodes.push(x);
      }
      cache.set(doc.id, { doc, text: doc.text, sig, T, nodes });
      return nodes;
    }
    // Reads the pages again if anything changed. Cheap when nothing did: only changed pages are gone through.
    function index() {
      if (lastKey && host.fresh && host.fresh()) return; // the app knows nothing has changed since the last look
      const t = host.today(), list = host.pages(), planned = host.planned(), tp = host.todayPlan(), r = room();
      const key = [t, host.pomo(), tp && tp.id, JSON.stringify(r), plan, [...planned].map(([k, p]) => `${k}:${p.i}`).join(), ...list.flatMap(({ doc }) => [doc.id, doc.name, doc.text, doc.kind, JSON.stringify(doc.progress || {}), (doc.meta || []).join('\n'), aside(doc)])];
      if (lastKey && key.length === lastKey.length && key.every((v, i) => v === lastKey[i])) return;
      lastKey = key; T = t; IX = new Map(); MEMO = null; PAGES = [];
      for (const { doc, lines } of list) {
        const today = !!tp && doc.id === tp.id, nodes = tree(doc, lines), page = { doc, today, nodes, root: null, aside: aside(doc) }; PAGES.push(page);
        for (const x of nodes) {
          x.page = page; x.onToday = null; x.link = null; x.lent = null; x.listed = false; x.slot = null; IX.set(x.id, x);
          if (doc.kind === 'plan') x.link = x.step && doc.text.includes('[[') ? host.linked(doc, lines()[x.line]) : null;
          else if (x.step && planned.size) { const p = planned.get(`${doc.id}\u0000${x.key}`); if (p) x.slot = [p.plan.id, p.line.line]; /* its line on the list */ const w = p && p.line.dates && p.line.dates.when ? day(p.line.dates.when) : null; if (w > T) x.lent = w; /* its line on the list says a later day */ else if (p && p.i) x.listed = true; /* on a plan that isn't a day: the day above it isn't its own */ else if (p) x.onToday = (p.line.count != null ? p.line.count : (p.line.mins || 0) / host.pomo()); }
        }
        // A project can be due as a whole: it stands for every top line without a deadline of its own.
        if (doc.kind === 'project') {
          const d = host.due(doc), x = { id: doc.id, doc, page, whole: true, line: -1, name: doc.name || 'Untitled project', size: 0, when: null, by: d ? day(d) : null, done: false, logged: 0, budget: 0, parent: null, kids: nodes.filter((y) => !y.parent && y.by == null) };
          page.root = x; IX.set(x.id, x);
        }
      }
      for (const id of cache.keys()) if (!PAGES.some((p) => p.doc.id === id)) cache.delete(id);
      if (plan) { for (const id of plan.map.keys()) if (!IX.has(id)) plan.map.delete(id); if (!IX.has(plan.root)) { plan = null; MEMO = null; } }
    }
    const X = (id) => IX.get(id), at = (docId, line) => { const p = PAGES.find((q) => q.doc.id === docId); if (!p) return null; if (!p.lines) p.lines = new Map(p.nodes.map((x) => [x.line, x])); return p.lines.get(line) || null; };
    const branch = (x) => !!x.whole || x.kids.some((k) => k.step || k.when != null || branch(k));
    const leaves = (x) => (branch(x) ? x.kids.flatMap(leaves) : [x]);
    const isDone = (x) => x.done || (!!x.parent && isDone(x.parent));
    // A line on a day plan is the plan's own business unless it says another day.
    const isItem = (x) => !x.whole && !x.page.aside && !x.rest && !x.link && !branch(x) && (x.doc.kind === 'project' ? x.step || x.when != null : x.when != null && !(x.page.today && x.when <= T));
    const left = (x) => (branch(x) ? leaves(x).reduce((a, l) => a + left(l), 0) : isDone(x) || x.rest ? 0 : Math.max(0, x.size - x.logged));
    // A parent written bigger than its steps add up to: work nobody has written down yet.
    const spare = (x) => (isDone(x) ? 0 : x.kids.reduce((a, k) => a + (branch(k) ? spare(k) : 0), 0) + (x.budget ? Math.max(0, x.budget - x.kids.reduce((a, k) => a + Math.max(k.budget || 0, k.whole ? 0 : branch(k) ? leaves(k).reduce((s, l) => s + l.size, 0) : k.size), 0)) : 0));
    const items = () => { const m = memo(); return m.items || (m.items = [...IX.values()].filter((x) => isItem(x) && !isDone(x))); };

    // ─── When and by. A parent's day is its steps' until they have one; the nearest deadline above a step is its own. ───
    const own = (x) => (x.when != null ? x.when : x.lent != null ? x.lent : x.parent && !x.listed ? own(x.parent) : null);
    const whenOf = (x) => (plan && plan.map.has(x.id) ? plan.map.get(x.id) : x.onToday != null ? T : own(x));
    const byOf = (x) => Math.min(x.by != null ? x.by : Infinity, x.whole ? Infinity : x.parent ? byOf(x.parent) : x.page.root && x.page.root.by != null && x.by == null ? x.page.root.by : Infinity);

    // ─── Room: what a day holds (pomodoros), less what's on it ───
    const cap = (d) => { const m = memo(); let c = m.cap.get(d); if (c == null) { const r = m.room || (m.room = room()), o = r.on[iso(d)]; m.cap.set(d, (c = o != null ? +o : r.off.includes(dow(d)) ? 0 : r.per)); } return c; };
    const dayItems = (d) => { const m = memo(); if (!m.on) { m.on = new Map(); items().forEach((x) => { const w = whenOf(x); if (!m.on.has(w)) m.on.set(w, []); m.on.get(w).push(x); }); } return m.on.get(d) || []; };
    const onDay = (x) => (x.onToday != null ? x.onToday : left(x));
    const todayOwn = () => { const m = memo(); return m.own || (m.own = PAGES.filter((p) => p.today).flatMap((p) => p.nodes.filter((x) => x.step && !x.rest && !x.link && !isDone(x) && !(x.when > T)))); };
    const sumDay = (d, skip) => dayItems(d).reduce((a, x) => a + (skip && skip.has(x.id) ? 0 : onDay(x)), 0) + (d === T ? todayOwn().reduce((a, x) => a + x.size, 0) : 0);
    const load = (d, skip) => { if (skip && skip.size) return sumDay(d, skip); const m = memo().load; if (!m.has(d)) m.set(d, sumDay(d)); return m.get(d); };
    const free = (d, skip) => Math.max(0, cap(d) - load(d, skip));
    const over = (d) => load(d) > cap(d) + EPS && (cap(d) > 0 || load(d) >= 1);
    // The first day with room. Something bigger than a day gets the first day that's empty.
    function soon(size, skip) {
      let bare = null;
      for (let d = T; d < T + 180; d++) { if (!(cap(d) > 0)) continue; if (free(d, skip) + EPS >= size) return d; if (bare == null && free(d, skip) >= cap(d) - EPS) bare = d; }
      return bare != null ? bare : T + 1;
    }
    // What has a deadline and no day yet, added up by deadline: once for all of them, not once for each.
    const dueSum = (L) => { const m = new Map(); L.forEach((l) => { const b = byOf(l); if (b < Infinity && whenOf(l) == null) m.set(b, (m.get(b) || 0) + left(l)); }); return m; };
    // Does the work due by then fit? Everything without a day that's due by then shares the same room, not just this line.
    function fits(x, by = x.by) {
      const m = memo().fits, mk = `${x.id}|${by}`; if (m.has(mk)) return m.get(mk);
      const sum = (L) => L.reduce((a, l) => a + left(l), 0), mine = leaves(x).filter((l) => !isDone(l) && !l.rest), un = mine.filter((l) => whenOf(l) == null), rough = branch(x) ? spare(x) : 0, need = sum(un) + rough;
      const all = memo().due || (memo().due = dueSum(items())), ours = dueSum(un.filter(isItem)), rest = (b) => (all.get(b) || 0) - (ours.get(b) || 0), total = days(T, by).reduce((a, d) => a + free(d), 0);
      let others = 0; for (const b of all.keys()) if (b <= by) others += rest(b); if (others < EPS) others = 0;
      let start = by + 1, got = 0, later = 0; while (start > T && got + EPS < need + later) { start--; got += free(start); later += rest(start); }
      const out = { by, left: sum(mine) + rough, open: mine.length, undated: un.filter((l) => left(l) > 0 || l.step).length, need, others, room: total, spare: total - others - need, start: Math.max(Math.min(start, by), T), late: mine.filter((l) => whenOf(l) != null && whenOf(l) > by) };
      m.set(mk, out); return out;
    }
    // Put a branch's steps without a day on days, in order, in the room that's left. Room nearer deadlines still need is kept.
    function layOut(id, pace) {
      plan = null; lastKey = null; index(); const root = X(id); if (!root) return null;
      const un = leaves(root).filter((l) => !isDone(l) && left(l) > 0 && !l.rest && !l.link && whenOf(l) == null), by = byOf(root) < Infinity ? byOf(root) : Math.max(T + 13, ...un.map((l) => (byOf(l) < Infinity ? byOf(l) : 0)));
      const mine = new Set(un.map((l) => l.id)), rm = new Map(days(T, by).map((d) => [d, free(d)])), kept = new Map();
      items().filter((l) => !mine.has(l.id) && whenOf(l) == null && byOf(l) <= by).sort((a, b) => byOf(a) - byOf(b)).forEach((l) => {
        let n = left(l); for (let d = byOf(l); d >= T && n > 0; d--) { const t = Math.min(n, rm.get(d) || 0); rm.set(d, rm.get(d) - t); n -= t; }
        const top = (function up(x) { return x.parent && byOf(x.parent) < Infinity ? up(x.parent) : x; })(l), nm = top.by != null ? top.name : top.doc.name || top.name; kept.set(nm, (kept.get(nm) || 0) + left(l));
      });
      const ds = [...rm.keys()].filter((d) => cap(d) > 0), map = new Map(), no = [], total = un.reduce((a, l) => a + left(l), 0);
      const put = (l, i) => { map.set(l.id, ds[i]); rm.set(ds[i], rm.get(ds[i]) - left(l)); return i; }, ok = (l, i) => ds[i] <= byOf(l) && (rm.get(ds[i]) + EPS >= left(l) || (left(l) > cap(ds[i]) && rm.get(ds[i]) >= cap(ds[i]) - EPS)); // bigger than a day: an empty one
      if (pace === 'late') { let p = ds.length - 1; [...un].reverse().forEach((l) => { let i = p; while (i >= 0 && !ok(l, i)) i--; if (i < 0) no.push(l.id); else p = put(l, i); }); }
      else { let p = 0, cum = 0; un.forEach((l) => {
        const t = pace === 'steady' ? Math.floor(cum / total * ds.length) : 0; cum += left(l);
        let i = Math.max(p, t); while (i < ds.length && !ok(l, i)) i++;
        if (i >= ds.length) { i = p; while (i < ds.length && !ok(l, i)) i++; }
        if (i >= ds.length) no.push(l.id); else p = put(l, i); }); }
      plan = { root: id, map: new Map(un.filter((l) => map.has(l.id)).map((l) => [l.id, map.get(l.id)])), no, kept, pace, by, firm: byOf(root) < Infinity }; MEMO = null; lastKey = null; index(); return plan;
    }

    // ─── What came due: offered under Today, never written in until you take it ───
    function arrivals() {
      const out = [], seen = new Set(), add = (x, why) => { if (!seen.has(x.id) && x.onToday == null && !x.page.today) { seen.add(x.id); out.push({ x, why }); } }, L = items().filter((x) => x.onToday == null);
      L.filter((x) => own(x) != null && own(x) < T).sort((a, b) => own(a) - own(b)).forEach((x) => add(x, 'since'));
      L.filter((x) => own(x) === T).forEach((x) => add(x, 'today'));
      [...IX.values()].filter((x) => x.by != null && !isDone(x)).sort((a, b) => a.by - b.by).forEach((x) => {
        if (x.by < T) return leaves(x).filter((l) => isItem(l) && !isDone(l) && own(l) == null).slice(0, 1).forEach((l) => add(l, 'past'));
        const f = fits(x); if (f.need > 0 && f.start <= T) { const n = leaves(x).find((l) => isItem(l) && !isDone(l) && whenOf(l) == null && left(l) > 0); if (n) add(n, 'start'); }
      });
      return out;
    }
    const roomToday = () => cap(T) - todayOwn().reduce((a, x) => a + x.size, 0) - dayItems(T).filter((x) => x.onToday != null).reduce((a, x) => a + x.onToday, 0);

    // ─── Changing dates: new texts for the pages that change. The app writes them. ───
    // changes: [{ id, set: { when, by, time, every } }], null takes one off. → [{ doc, text, meta }]
    function rewrite(changes) {
      const by = new Map();
      for (const { id, set } of changes) {
        const x = X(id); if (!x) continue;
        const e = by.get(x.doc.id) || { doc: x.doc, lines: x.doc.text.split('\n'), meta: x.doc.meta || [] }; by.set(x.doc.id, e);
        if (x.whole) { if ('by' in set) e.meta = host.withDue(e.meta, set.by == null ? null : iso(set.by)); continue; }
        const [body, tail] = host.cutDates(e.lines[x.line]), d = host.readDates(tail);
        for (const k of ['when', 'by']) if (k in set) { if (set[k] == null) delete d[k]; else d[k] = iso(set[k]); }
        for (const k of ['time', 'every']) if (k in set) { if (set[k] == null) delete d[k]; else d[k] = set[k]; }
        e.lines[x.line] = body.trimEnd() + host.writeDates(d);
      }
      return [...by.values()].map((e) => ({ doc: e.doc, text: e.lines.join('\n'), meta: e.meta }));
    }
    // Repeating lines that were checked off and whose day has come round again.
    // → [{ doc, text, keys }]: the page with their checks off, and the keys whose logged time starts again.
    function comeRound() {
      index(); const by = new Map();
      for (const x of IX.values()) {
        if (!x.own || !x.every || x.when == null || x.when > T) continue;
        const e = by.get(x.doc.id) || { doc: x.doc, raws: x.doc.text.split('\n'), keys: [] }; by.set(x.doc.id, e);
        const mine = [x]; for (const y of mine) mine.push(...y.kids);
        e.raws = freshen(e.raws, x.line, Math.max(...mine.map((y) => y.line))); e.keys.push(...mine.map((y) => y.key));
      }
      return [...by.values()].map((e) => ({ doc: e.doc, text: e.raws.join('\n'), keys: e.keys }));
    }

    // ─── What to say about a deadline ───
    function verdict(x) {
      const f = fits(x), free0 = days(T, f.start - 1).filter((d) => cap(d) > 0).length;
      if (isDone(x) || !f.open || (!f.left && !f.undated)) return { tone: 'ok', text: 'done', lay: false };
      const lay = f.undated > 0 && leaves(x).some((l) => whenOf(l) == null && left(l) > 0 && !isDone(l));
      if (x.by < T) return { tone: 'warn', text: `was due ${dayName(x.by, T)}`, lay: false };
      if (f.late.length) return { tone: 'warn', text: `${f.late.length} after the deadline`, lay };
      if (!f.need) return f.undated ? { tone: '', text: `${f.undated} without a day`, lay: false } : { tone: 'ok', text: 'every step has a day', lay: false };
      if (f.spare < -EPS) return { tone: 'warn', text: `${about(-f.spare)} too much by ${dayName(f.by, T)}`, lay };
      if (f.start <= T + 1) return { tone: 'warn', text: `start ${dayName(f.start, T)} to make it`, lay };
      return { tone: '', text: `${many(free0, 'day')} of slack`, lay };
    }
    // A date on a line, as it's shown there: { label, tone: '' | 'today' | 'past' | 'warn', by, title }. `k`: when, by, time or every.
    function look(x, k) {
      const done = isDone(x), d = k === 'by' ? x.by : k === 'when' ? x.when : null, o = { k, by: k === 'by', tone: '', label: '', title: '' };
      if (k === 'by') { const f = done ? null : fits(x); o.label = `by ${dayName(d, T)}`; o.title = `Done by ${dayFull(d)}`; if (f && (d < T ? f.left > 0 || f.undated > 0 : f.need && f.spare < -EPS)) o.tone = 'warn'; }
      else if (k === 'when') {
        const late = !done && !x.again && d > byOf(x), full = !done && left(x) > 0 && d > T && over(d);
        o.label = `${x.again ? 'again ' : !done && d < T ? 'since ' : ''}${dayName(d, T)}${late ? ', after its deadline' : ''}`;
        o.tone = late || full ? 'warn' : done || x.again ? '' : d === T ? 'today' : d < T ? 'past' : '';
        o.title = full ? `${dayFull(d)} holds ${P(cap(d))} and has ${P(load(d))} on it` : dayFull(d);
      } else if (k === 'time') o.label = o.title = ampm(x.time);
      else { o.label = `\u21bb ${x.every}`; o.title = `Comes back every ${x.every}`; }
      return o;
    }
    // `? fits`, `? week`, `? fri`: an answer in plain words, or null when it isn't a question about days.
    function answer(q, doc, line) {
      q = String(q).trim().toLowerCase();
      if (/^(does it )?fits?$/.test(q)) {
        const pg = PAGES.find((p) => p.doc.id === doc.id); if (!pg) return null;
        let b = null; for (let y = at(doc.id, line); y && !b; y = y.parent) if (y.by != null) b = y;
        b = b || pg.nodes.find((y) => y.by != null && !isDone(y)) || (pg.root && pg.root.by != null ? pg.root : null);
        if (!b) return 'give a line a !by date first';
        const f = fits(b); return !f.left ? 'nothing left to fit' : !f.need ? 'yes, every step has a day' : f.spare < -EPS ? `no, ${about(-f.spare)} too much by ${dayName(f.by, T)}` : `yes, ${about(f.spare)} to spare by ${dayName(f.by, T)}`;
      }
      if (/^(this )?week$/.test(q)) { const ds = days(T, T + 6); return `${about(ds.reduce((a, d) => a + load(d), 0))} planned, room for ${about(ds.reduce((a, d) => a + free(d), 0))} more`; }
      const r = q.length > 2 && q !== 'next' ? readDate(q, T, host.dayFirst ? host.dayFirst() : true) : null; if (!r || r.d == null || r.every || r.timeOnly || r.soon || r.kind !== 'when') return null;
      return `${P(load(r.d))} on ${dayName(r.d, T)}, ${over(r.d) ? `${P(load(r.d) - cap(r.d))} over` : cap(r.d) ? `room for ${P(free(r.d))}` : 'a day off'}`;
    }
    // One row per deadline, then what has none. `t`: the thing that's due; `xs`: its open steps.
    function groups() {
      const out = [];
      for (const p of PAGES) {
        if (p.doc.kind !== 'project' || p.aside) continue;
        const tops = p.nodes.filter((x) => !x.parent && !isDone(x) && (x.step || branch(x) || x.when != null || x.by != null)), rest = tops.filter((x) => x.by == null);
        tops.filter((x) => x.by != null).forEach((t) => out.push({ k: t.id, t, doc: p.doc, name: t.name, xs: leaves(t).filter((x) => isItem(x) && !isDone(x)) }));
        const xs = rest.flatMap(leaves).filter((x) => isItem(x) && !isDone(x)); if (xs.length || p.root.by != null) out.push({ k: p.doc.id, t: p.root.by != null ? p.root : null, doc: p.doc, name: p.root.name, xs });
      }
      return out.sort((a, b) => (a.t ? a.t.by : 1e9) - (b.t ? b.t.by : 1e9));
    }
    return {
      look, answer, groups, index, X, at, get T() { return T; }, get plan() { return plan; }, pages: () => PAGES, all: () => [...IX.values()],
      drop() { plan = null; lastKey = null; index(); }, move(id, d) { if (!plan) return; plan = { ...plan, map: new Map(plan.map).set(id, d) }; lastKey = null; index(); }, layOut,
      branch, leaves, isDone, isItem, left, items, own, whenOf, byOf, cap, dayItems, onDay, todayOwn, load, free, over, soon, fits, arrivals, roomToday, rewrite, comeRound, verdict,
      read: (q) => readDate(q, T, host.dayFirst ? host.dayFirst() : true), name: (d) => dayName(d, T), inDays: (d) => inDays(d, T), typed: (d) => typed(d, T),
    };
  }
  const api = { make, readDate, nextEvery, turn, label, dayName, dayFull, ampm, iso, day, dow, days, date: D, DOW, DOWL, MON, MONL, P, p1, about, mins, many };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.DynaDates = api;
})(typeof self !== 'undefined' ? self : globalThis);
