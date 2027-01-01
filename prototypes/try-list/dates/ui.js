// PROTOTYPE, throwaway. The page, the picker, Today's arrivals, and three ways to look ahead. All in memory.
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const url = new URLSearchParams(location.search), V = { page: 'web', ahead: url.get('ahead') || 'runway', def: 'runway', open: new Set(), from: 0, file: false, sel: [], anchor: null, cur: null };
document.documentElement.dataset.theme = url.get('theme') || 'dark';
const HUE = { web: 18, north: 205, hire: 275, course: 150, home: 48, today: 30 };
const FLAG = '<svg viewBox="0 0 9 10" aria-hidden="true"><path d="M1 0v10M1 1h7L6 3.5 8 6H1" fill="currentColor" stroke="currentColor" stroke-width="1"/></svg>';
const TRY = [['type', 'web', 'Put the caret on a line, type <code>!</code>, then <code>wed</code>'], ['by', 'web', 'Type <code>!by 20 jan</code> for a deadline'], ['many', 'hire', '⇧↓ over a few lines, then <code>!</code>'], ['turn', 'web', 'Press on a date and drag up or down'], ['lay', 'course', 'Lay out a whole project'], ['take', 'today', 'Take what came due today'], ['drag', 'ahead', 'Move work around the week'], ['flag', 'ahead', 'On the Runway, drag a flag to another day'], ['plant', 'ahead', 'On the Runway, give Hiring a due date'], ['morning', 'today', 'Skip to tomorrow morning']];
const did = new Set();
const tick = (k) => { if (!did.has(k)) { did.add(k); drawTry(); } };

// ── Changes: one undo step each ──
const past = []; let typingAt = 0;
const snap = () => JSON.stringify(S), back = (s) => { const o = JSON.parse(s); Object.assign(S, o); };
function change(fn, typing) {
  if (!typing || Date.now() - typingAt > 1200) { past.push(snap()); if (past.length > 80) past.shift(); }
  typingAt = typing ? Date.now() : 0; fn(); index();
}
function undo() { const s = past.pop(); if (s) { back(s); plan = null; closePick(); draw(); say('Undone'); } }
let noteT; function say(t) { const n = $('#note'); n.textContent = t; n.classList.add('on'); clearTimeout(noteT); noteT = setTimeout(() => n.classList.remove('on'), 2600); }

// ── Dates on a line ──
function chip(x) {
  const r = x.r, g = plan && plan.map.get(r.id); let h = '';
  if (g != null) h += `<span class="dc ghost">${dayName(g)}</span>`;
  if (r.when != null) {
    const late = r.when > byOf(x), full = !isDone(x) && left(x) > 0 && r.when > S.today && over(r.when);
    const t = isDone(x) ? '' : late ? 'After its deadline' : full ? `${dayFull(r.when)} holds ${P(cap(r.when))} and has ${P(load(r.when))} on it` : '';
    h += `<button class="dc ${isDone(x) ? '' : r.when === S.today ? 'today' : r.when < S.today ? 'past' : ''} ${late || full ? 'warn' : ''}" data-chip="when" title="${t || dayFull(r.when)}. Click to change, drag to turn">${r.when < S.today && !isDone(x) ? 'since ' : ''}${dayName(r.when)}${r.time != null ? ' ' + ampm(r.time) : ''}${r.every ? ` <em>↻ ${everyName(r.every).replace('every ', '')}</em>` : ''}${late ? ' <em>after the deadline</em>' : ''}</button>`;
  } else if (r.time != null) h += `<button class="dc" data-chip="when">${ampm(r.time)}</button>`;
  if (r.by != null) { const f = fits(x); h += `<button class="dc by ${!isDone(x) && f.spare < 0 && f.need ? 'warn' : ''}" data-chip="by" title="Done by ${dayFull(r.by)}. Click to change, drag to turn">${FLAG}by ${dayName(r.by)}</button>`; }
  return h;
}
const slack = (f) => { const n = days(S.today, f.start - 1).filter((d) => cap(d) > 0).length; return `${n} ${n === 1 ? 'day' : 'days'} of slack`; };
function verdict(x, btn = true) {
  const f = fits(x); if (isDone(x) || !f.left) return ['ok', 'done'];
  const B = btn && f.need ? ` <button class="d-place" data-lay="${x.r.id}">${f.need > 0 && leaves(x).length > 1 ? 'Lay it out' : 'Find a day'}</button>` : '';
  if (f.late.length) return ['warn', `${f.late.length} after the deadline`, B];
  if (!f.need) return ['ok', 'every step has a day', ''];
  if (f.spare < 0) return ['warn', `${P(-f.spare)} too much by ${dayName(f.by)}`, B];
  if (f.start <= S.today + 1) return ['warn', `start ${dayName(f.start)} to make it`, B];
  return ['', slack(f), B];
}
function answer(x, sch) {
  const r = x.r;
  if (x.q) return `<span class="big">${ask(x, sch)}</span>`;
  if (x.pg.id === 'today') {
    const a = sch.get(r.id); if (!a) return r.done ? '<span class="ok">✓</span>' : '';
    return `${a.gap >= 10 ? `<span class="t">${dur(a.gap)} free before</span>` : a.clash ? `<span class="warn">${dur(a.clash)} late</span>` : ''}<span>${clock(a.t)}</span><b class="${x.rest ? 'ok' : ''}">${dur(a.mins)}</b>`;
  }
  const par = branch(x); let h = '';
  if (r.by != null) { const v = verdict(x); h += `<span class="${v[0]}">${v[1]}</span>${v[2] || ''}`; }
  if (r.done) return h + '<span class="ok">✓</span>';
  if (par) { const all = leaves(x).reduce((a, l) => a + l.size, 0); return h + `<b>${p1(all - left(x))}/${P(all)}</b>`; }
  if (!x.sized) return h;
  if (x.u !== 'p') return h + `<b>${dur(x.size * 25)}</b>`;
  return h + `<span class="dots">${Array.from({ length: Math.min(8, Math.ceil(x.n)) }, (_, i) => `<i class="dot ${i < r.logged ? 'on' : ''}"></i>`).join('')}</span><b>${p1(r.logged)}/${p1(x.n)}</b>`;
}
function ask(x, sch) {
  const q = x.r.text.slice(1).trim().toLowerCase();
  if (q === 'left') return `${dur([...sch.values()].reduce((a, o) => a + o.mins, 0))} · done by ${ampm(sch.end)}`;
  if (/^fits?$/.test(q)) { const b = x.pg.rows.map((r) => X(r.id)).find((y) => y.r.by != null && !isDone(y)); if (!b) return 'give a line a !by first'; const f = fits(b); return f.spare < 0 ? `no, ${P(-f.spare)} too much by ${dayName(f.by)}` : `yes, ${P(f.spare)} to spare by ${dayName(f.by)}`; }
  if (q === 'week') { const ds = days(S.today, S.today + 6); return `${P(ds.reduce((a, d) => a + load(d), 0))} planned, room for ${P(ds.reduce((a, d) => a + free(d), 0))} more`; }
  const d = readDate(q); if (q && d && d.d != null) return `${P(load(d.d))} planned on ${dayName(d.d)}, ${load(d.d) > cap(d.d) ? P(load(d.d) - cap(d.d)) + ' over' : 'room for ' + P(free(d.d))}`;
  return '<span class="t">try ? fits, ? week, ? fri</span>';
}

// ── Drawing ──
function draw(o = {}) {
  index(); const old = new Map($$('[data-fl]').map((e) => [e.dataset.fl, e.getBoundingClientRect()])), y = $('#main').scrollTop, same = $('#main').dataset.v === V.page + V.file, strip = $('.rw'), at = strip && [strip.scrollLeft, strip.scrollTop];
  drawSide(); drawBar(); drawLay();
  const pg = S.pages.find((p) => p.id === V.page);
  $('#main').innerHTML = V.page === 'ahead' ? aheadHTML() : V.file ? fileHTML(pg) : pageHTML(pg);
  $('#main').dataset.v = V.page + V.file; $('#main').scrollTop = same ? y : 0;
  const ns = $('.rw'); if (ns) { if (at && same) [ns.scrollLeft, ns.scrollTop] = at; ns.addEventListener('scroll', edges, { passive: true }); edges(); }
  paintWords();
  if (o.focus) focusRow(o.focus, o.caret);
  if (V.page === 'ahead' && V.cur) { const e = $(`.bk[data-id="${V.cur}"]`); if (e && !o.quiet) { e.focus({ preventScroll: true }); if (ns) e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } }
  if (o.glow) [].concat(o.glow).forEach((id) => { const e = $(`.d-row[data-id="${id}"]`); if (e) e.classList.add('glow'); });
  if (same && !matchMedia('(prefers-reduced-motion: reduce)').matches) $$('[data-fl]').forEach((e) => { const a = old.get(e.dataset.fl); if (!a) return; const b = e.getBoundingClientRect(), dx = a.left - b.left, dy = a.top - b.top; if ((dx || dy) && e.animate) e.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' }); });
}
function drawSide() {
  const nav = (id, name, n = '', hot) => `<button class="d-nav ${V.page === id ? 'on' : ''}" data-go="${id}"><span>${name}</span><i class="${hot ? 'hot' : ''}">${n}</i></button>`, arr = arrivals().length;
  $('#side').innerHTML = `<div class="brand"><span class="mark"></span>dynadoro</div>${nav('today', 'Today', arr ? `${arr} due` : '')}${nav('ahead', 'Ahead')}<hr>` + S.pages.slice(1).map((p) => {
    const xs = p.rows.map((r) => X(r.id)), hot = xs.some((x) => x.r.by != null && !isDone(x) && verdict(x)[0] === 'warn');
    return nav(p.id, p.name, P(xs.filter((x) => !x.parent && !x.q).reduce((a, x) => a + left(x), 0)), hot); }).join('');
}
function drawBar() {
  $('#bar').innerHTML = `<span>Prototype · ${DOW[dow(S.today)]} ${D(S.today).getUTCDate()} Jan</span><button data-do="file" class="${V.file ? 'on' : ''}">As saved</button><button data-do="morning">Next morning</button><button data-do="theme">Light/dark</button><button data-do="reset">Reset</button>`;
}
const drawTry = () => { $('#try').innerHTML = `<h3>Things to try</h3>${TRY.map(([k, g, t]) => `<button data-go="${g}" class="${did.has(k) ? 'did' : ''}"><i></i><span>${t}</span></button>`).join('')}`; };
function drawLay() {
  const el = $('#lay'); el.hidden = !plan; if (!plan) return;
  const n = plan.map.size, ds = [...plan.map.values()], last = Math.max(...ds), kept = [...plan.kept].reduce((a, [, v]) => a + v, 0);
  el.innerHTML = `<div><b>${n ? `${n} ${n === 1 ? 'step' : 'steps'}, ${dayName(Math.min(...ds))} to ${dayName(last)}` : 'No room before the deadline'}</b><span>${plan.no.length ? `<span class="warn">No day has room for ${esc(plan.no.map((l) => `${l.name} (${P(left(l))})`).join(', '))}</span>` : kept ? `Keeps ${P(kept)} free for ${esc([...plan.kept.keys()].slice(0, 2).join(' and '))}${plan.kept.size > 2 ? ' and more' : ''}` : `${plan.by - last ? `${plan.by - last} days to spare` : 'Right up to the deadline'}`}</span></div>
    <div class="seg">${[['soon', 'Soonest'], ['steady', 'Steady'], ['late', 'Latest']].map(([k, t]) => `<button data-pace="${k}" class="${plan.pace === k ? 'on' : ''}">${t}</button>`).join('')}</div>
    <button class="link-btn" data-do="drop">Esc</button><button class="primary small" data-do="keep" ${n ? '' : 'disabled'}>Keep<kbd>↵</kbd></button>`;
}
function rowHTML(x, sch) {
  const r = x.r, sub = r.link && X(r.link);
  return `<div class="d-row ${branch(x) ? 'par' : ''} ${isDone(x) ? 'done' : ''} ${x.q ? 'q' : ''} ${V.sel.includes(r.id) ? 'sel' : ''}" data-id="${r.id}" data-fl="${r.id}" style="--ind:${r.ind}">
    <button class="d-bul" data-do="check" tabindex="-1" title="Check off  ⌘⇧↵" aria-label="Check off"><i></i></button>
    <div>${sub ? `<span class="d-txt" tabindex="0"><span class="d-lnk" data-open="${r.link}">${esc(sub.name)}</span><span class="hl-sep"> - </span><span class="hl-num">${p1(r.size)}p</span></span>` : `<span class="d-txt" contenteditable="plaintext-only" spellcheck="false" role="textbox" aria-label="Line">${esc(r.text)}</span>`}<span class="chips">${chip(x)}</span></div>
    <div class="d-ans">${answer(x, sch)}</div></div>`;
}
function pageHTML(pg) {
  const sch = schedule(), xs = pg.rows.map((r) => X(r.id)), today = pg.id === 'today';
  return `<div class="d-page"><div class="d-h">${V.back && !today ? '<button class="d-back" data-do="back" title="Back to Ahead  ⌘[" aria-label="Back to Ahead">‹</button>' : ''}<h1>${today ? 'Today' : esc(pg.name)}</h1>${today ? '' : pg.by != null ? `<button class="dc by ${verdict(X(pg.id))[0] === 'warn' ? 'warn' : ''}" data-due="${pg.id}">${FLAG}by ${dayName(pg.by)}</button><span class="tv ${verdict(X(pg.id))[0]}">${verdict(X(pg.id))[1]}</span>` : `<button class="dc add" data-due="${pg.id}">${FLAG}Add a due date</button>`}<p>${today ? `${dayFull(S.today)} · ${P(load(S.today))} of ${P(cap(S.today))} spoken for` : `${P(xs.filter((x) => !x.parent && !x.q).reduce((a, x) => a + left(x), 0))} left`}</p></div>
    ${today && S.stale ? `<div class="d-fresh"><span>This is still yesterday’s page. Anything you didn’t finish keeps its place in its project.</span><button class="d-place" data-do="fresh">Start a fresh day</button></div>` : ''}
    <div id="rows">${xs.map((x) => rowHTML(x, sch)).join('')}</div>${today ? arrHTML(sch) : ''}</div>`;
}
function arrHTML(sch) {
  const A = arrivals(); if (!A.length) return did.has('take') ? '<div class="d-arr"><header><span>Nothing else came due today.</span></header></div>' : '';
  const sum = A.reduce((a, { x }) => a + left(x), 0), ownL = todayOwn().reduce((a, x) => a + x.size, 0), linked = S.pages[0].rows.filter((r) => r.link && !r.done).reduce((a, r) => a + r.size, 0), room = cap(S.today) - ownL - linked;
  return `<div class="d-arr"><header><b>Came due</b><span>${P(sum)} of work. ${sum > room ? `<span class="warn">The day has room for ${P(Math.max(0, room))}.</span>` : 'It all fits.'}</span>${A.some(({ x }) => left(x) <= room + 1e-6) ? `<button class="d-place" data-do="takeall">${sum > room ? 'Take what fits' : 'Take all'}</button>` : ''}</header>${A.map(({ x, why }) => `
    <div class="d-g" tabindex="0" data-arr="${x.r.id}" data-fl="a${x.r.id}"><i></i><div>${esc(x.name)}<small>${esc(x.pg.name)}</small></div><div class="d-ans"><span class="rest ${why === 'start' ? 'warn' : ''}">${why === 'since' ? `since ${dayName(own(x))}` : why === 'start' ? `due ${dayName(byOf(x))}, start now` : x.size ? '' : 'a reminder'}</span>
      <span class="acts"><button class="d-place" data-arr-do="take">Take ↵</button><button class="d-place" data-arr-do="tom">Tomorrow →</button><button class="d-place" data-arr-do="soon">First free day S</button></span><b>${x.size ? amt(x) : ''}</b></div></div>`).join('')}</div>`;
}
const fileHTML = (pg) => (pg ? `<div class="d-page"><div class="d-h"><h1>${esc(pg.name)}.md</h1><p>What’s written in the file. Real dates, so it means the same next week and in any other app.</p></div><pre class="d-file">${pg.rows.map((r) => esc(fileLine(r)).replace(/!(by )?[\w:-]+( \w+)?/g, '<mark>$&</mark>')).join('\n')}</pre></div>` : '');
function paintWords() {
  if (!window.Highlight || !CSS.highlights) return;
  const H = { num: [], sep: [], tag: [], q: [], bang: [] }, add = (k, n, a, b) => { const g = document.createRange(); g.setStart(n, a); g.setEnd(n, b); H[k].push(g); };
  $$('.d-txt[contenteditable]').forEach((e) => {
    const n = e.firstChild; if (!n || n.nodeType !== 3) return; const t = n.data, m = t.match(SIZE);
    if (m) { add('sep', n, m.index, m.index + m[0].search(/\d/)); add('num', n, m.index + m[0].search(/\d/), t.length); }
    for (const g of t.matchAll(/#[\w/]+/g)) add('tag', n, g.index, g.index + g[0].length);
    if (pick && pick.inline && pick.ids[0] === e.closest('.d-row').dataset.id) { const a = Math.min(pick.at, t.length); add('bang', n, a, Math.min(t.length, a + 1 + pick.q.length)); }
  });
  for (const k in H) CSS.highlights.set(k, new Highlight(...H[k]));
}
const txtOf = (id) => $(`.d-row[data-id="${id}"] .d-txt`);
function caret() { const s = getSelection(); return s.rangeCount ? s.anchorOffset : 0; }
function focusRow(id, at) {
  const e = txtOf(id); if (!e) return; e.focus({ preventScroll: true });
  const n = e.firstChild; if (n && n.nodeType === 3) getSelection().collapse(n, at == null ? n.data.length : Math.min(at, n.data.length));
  const b = e.getBoundingClientRect(), m = $('#main').getBoundingClientRect(); if (b.top < m.top + 10 || b.bottom > m.bottom - 90) e.scrollIntoView({ block: 'center' });
}
// Only the answers change while you type: the line you're in is never rebuilt under the caret.
function refresh() { const sch = schedule(); $$('.d-row').forEach((e) => { const x = X(e.dataset.id); if (!x) return; $('.d-ans', e).innerHTML = answer(x, sch); $('.chips', e).innerHTML = chip(x); e.classList.toggle('par', branch(x)); e.classList.toggle('q', x.q); }); paintWords(); drawSide(); }

// ── The picker. One thing, three ways in: `!` in a line, a click on a date, `!` with several lines or a block selected. ──
let pick = null; // { ids, inline, at, q, r, grid0, hover }
function openPick(ids, o) { pick = { ids, q: '', ...o }; $('#pick').hidden = false; $('#pick').innerHTML = (o.inline ? '' : '<input spellcheck="false" aria-label="When" placeholder="fri, 8 jan, by 15 jan, every mon">') + '<div id="pkb"></div>'; readPick(); placePick(); if (!o.inline) { $('#pick input').value = pick.q; $('#pick input').focus(); $('#pick input').select(); } }
function closePick(refocus) { if (!pick) return; const p = pick; pick = null; $('#pick').hidden = true; if (refocus && !p.inline) { if (V.page === 'ahead') { const e = $(`.bk[data-id="${p.ids[0]}"]`) || $(`[data-flag="${p.ids[0]}"]`); if (e) e.focus({ preventScroll: true }); } else focusRow(p.ids[0]); } paintWords(); }
function placePick() {
  let b; if (pick.inline) { const e = txtOf(pick.ids[0]), g = document.createRange(), n = e.firstChild; g.setStart(n, Math.min(pick.at, n.data.length)); g.setEnd(n, Math.min(pick.at + 1, n.data.length)); b = g.getBoundingClientRect(); if (!b.height) b = e.getBoundingClientRect(); } else b = pick.anchor;
  const el = $('#pick'), h = el.offsetHeight, w = el.offsetWidth, below = b.bottom + 8 + h < innerHeight - 8;
  el.style.left = Math.max(8, Math.min(innerWidth - w - 8, b.left - 12)) + 'px'; el.style.top = (below ? b.bottom + 8 : Math.max(8, b.top - h - 8)) + 'px';
}
const pickSize = () => pick.ids.reduce((a, id) => a + leaves(X(id)).reduce((s, l) => s + left(l), 0), 0), pickSkip = () => new Set(pick.ids.flatMap((id) => leaves(X(id)).map((l) => l.r.id)));
function readPick() {
  pick.r = readDate(pick.q); if (pick.r && !pick.r.clear && X(pick.ids[0]).page) pick.r = { ...pick.r, kind: 'by', soon: false, every: null, ...(pick.r.soon ? { open: true, d: null } : {}) }; const r = pick.r;
  if (r && r.soon) r.d = soon(pick.ids.length > 1 ? Math.max(...pick.ids.map((id) => left(X(id)))) : pickSize(), pickSkip());
  drawPick();
}
function drawPick() {
  const r = pick.r, d = pick.hover != null ? pick.hover : r && r.d, by = r && r.kind === 'by', skip = pickSkip(), size = pickSize(), x = X(pick.ids[0]), many = pick.ids.length > 1;
  let head = '', sub = '';
  if (!r) { head = 'Not a date yet'; sub = 'Carry on typing, or leave it as text'; }
  else if (r.clear) { head = 'No date'; sub = 'Takes the date off'; }
  else if (many && r.soon && pick.hover == null) { head = 'Each on its first day with room'; sub = `${P(size)} in all`; }
  else if (d == null) { head = by ? 'Done by…' : 'Keep going'; sub = by ? 'A day, like fri or 15 jan' : 'every mon, next fri, in 3 days'; }
  else {
    head = r.timeOnly && pick.hover == null ? `Today at ${ampm(r.time)}` : (r.soon && pick.hover == null ? 'First day with room: ' + DOWL[dow(d)] : dayFull(d)) + (r.time != null ? `, ${ampm(r.time)}` : '');
    if (by) { const f = fits(x, d); sub = !f.need ? inDays(d) : f.spare < 0 ? `<span class="warn">${inDays(d)} · ${P(-f.spare)} more than there’s room for</span>` : `${inDays(d)} · fits, with ${P(f.spare)} to spare`; }
    else if (r.every && pick.hover == null) sub = `${everyName(r.every)} · first ${inDays(d)}`;
    else { const l = load(d, skip), c = cap(d), after = l + size; sub = `${r.soon && pick.hover == null ? dayFull(d).replace(/^\w+ /, '') : inDays(d)} · ${!c ? 'a day off' : after > c + 1e-6 && size ? `<span class="warn">${P(after - c)} over with this</span>` : l ? `${P(l)} on it, room for ${P(c - l)}` : 'nothing on it yet'}`; }
  }
  const mon = S.today - (dow(S.today) + 6) % 7, off = d != null && d > mon + 20 ? Math.floor((d - mon) / 7) * 7 - 7 : 0, g0 = pick.hover != null ? pick.g0 : mon + off; pick.g0 = g0;
  const due = new Set([...IX.values()].filter((y) => y.r.by != null && !isDone(y)).map((y) => y.r.by));
  $('#pkb').innerHTML = `<div class="pk-top"><div><b>${head}</b><span>${many ? `${pick.ids.length} lines · ` : ''}${sub}</span></div><div class="pk-kind" style="flex:none" ${x.page ? 'hidden' : ''}><button data-kind="when" class="${by ? '' : 'on'}" tabindex="-1">Do on</button><button data-kind="by" class="${by ? 'on' : ''}" tabindex="-1">Done by</button></div></div>
    <div class="pk-grid">${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((t) => `<i>${t}</i>`).join('')}${days(g0, g0 + 20).map((n) => {
      const c = cap(n), l = load(n, skip), on = n === d, full = l + (on && !by ? size : 0) > c + 1e-6 && (l || on), W0 = Math.max(c, l + (on && !by ? size : 0), 1);
      return `<button tabindex="-1" data-pd="${n}" class="pk-d ${n < S.today ? 'gone' : ''} ${c ? '' : 'off'} ${l || (on && size) ? 'has' : ''} ${n === S.today ? 'today' : ''} ${on ? 'on' : ''} ${by && d != null && n >= S.today && n < d ? 'in' : ''} ${full ? 'full' : ''}" aria-label="${dayFull(n)}">${D(n).getUTCDate() === 1 ? MON[D(n).getUTCMonth()] : D(n).getUTCDate()}${due.has(n) ? FLAG : ''}<u><s style="width:${l / W0 * 100}%"></s><s style="width:${on && !by ? size / W0 * 100 : 0}%"></s></u></button>`; }).join('')}</div>
    <div class="pk-q">${[['today', 'Today'], ['tomorrow', 'Tomorrow'], ['next week', 'Next week'], ...(pick.ids.some((id) => X(id).r.when != null || X(id).r.by != null || X(id).r.time != null) ? [['none', 'No date']] : [])].map(([q, t]) => `<button tabindex="-1" data-pq="${q}">${t}</button>`).join('')}</div>
    <div class="pk-f"><span><b>↵</b> set</span><span><b>←→↑↓</b> move</span><span><b>⇥</b> ${by ? 'do on' : 'done by'}</span><span><b>esc</b></span></div>`;
}
// The words in the line follow the arrows, so what you see is always what ↵ will do.
function setQ(q) {
  if (pick.inline) { const e = txtOf(pick.ids[0]), t = e.firstChild.data, r = X(pick.ids[0]).r; const nt = t.slice(0, pick.at + 1) + q + t.slice(pick.at + 1 + pick.q.length); pick.q = q; e.firstChild.data = nt; r.text = nt; index(); getSelection().collapse(e.firstChild, pick.at + 1 + q.length); }
  else { pick.q = q; $('#pick input').value = q; }
  pick.hover = null; readPick(); paintWords();
}
const words = (d) => (near(d) === 0 ? 'today' : near(d) > 0 && near(d) < 7 ? DOW[dow(d)].toLowerCase() : `${D(d).getUTCDate()} ${MON[D(d).getUTCMonth()].toLowerCase()}`);
function pickKey(e) {
  const r = pick.r, k = e.key, stop = () => { e.preventDefault(); e.stopPropagation(); };
  if (k === 'Escape') { stop(); return closePick(true); }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (k === 'Enter' && r && (r.d != null || r.clear)) { stop(); return setDate(); }
  if (k === 'Tab' && X(pick.ids[0]).page) return stop();
  if (k === 'Tab') { stop(); return setQ(r && r.kind === 'by' ? pick.q.replace(/^(!|by?\b)\s*/i, '') : 'by ' + (r && r.soon ? '' : pick.q)); }
  const mv = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[k];
  if (mv && r && !e.shiftKey) { stop(); setQ((r.kind === 'by' ? 'by ' : '') + words(Math.max(S.today, (r.d != null ? r.d : S.today) + mv))); }
}
function setDate(dd) {
  const p = pick, r = { ...p.r, ...(dd != null ? { d: dd, soon: false, every: null, timeOnly: false } : {}) }, ids = p.ids;
  change(() => {
    if (p.inline) { const w = X(ids[0]).r; w.text = (w.text.slice(0, p.at).trimEnd() + w.text.slice(p.at + 1 + p.q.length)).trimEnd(); index(); }
    ids.forEach((id) => {
      const w = X(id).r;
      if (X(id).page && !r.clear) w.by = r.d;
      else if (r.clear) { ['when', 'by', 'every', 'time'].forEach((k) => delete w[k]); }
      else if (r.kind === 'by') w.by = r.d;
      else if (r.timeOnly && X(id).pg.id === 'today') w.time = r.time;
      else {
        delete w.every; delete w.time; delete w.when; index();
        w.when = r.soon && ids.length > 1 ? soon(left(X(id))) : r.d; if (r.every) w.every = r.every; if (r.time != null) w.time = r.time;
      }
      index();
    });
  });
  tick(ids.length > 1 ? 'many' : r.kind === 'by' ? 'by' : 'type');
  closePick(); V.sel = []; if (V.page === 'ahead') V.cur = ids[0];
  draw({ focus: V.page !== 'ahead' && !X(ids[0]).page && ids[ids.length - 1], glow: ids });
}

// ── Writing ──
document.addEventListener('input', (e) => {
  if (pick && !pick.inline && e.target.closest('#pick')) { pick.q = e.target.value; pick.hover = null; return readPick(); }
  const t = e.target.closest('.d-txt'); if (!t) return;
  if (t.childNodes.length > 1) { const c = caret(); t.textContent = t.textContent; if (t.firstChild) getSelection().collapse(t.firstChild, Math.min(c, t.firstChild.data.length)); }
  const r = X(t.closest('.d-row').dataset.id).r; change(() => { r.text = t.textContent.replace(/\u00a0/g, ' ').replace(/\n/g, ''); }, true);
  const c = caret(), m = r.text.slice(0, c).match(/(?:^|\s)!([^!]*|![^!]*)$/);
  if (m) { const q = m[1], at = c - q.length - 1; if (readDate(q)) { if (pick && pick.inline && pick.at === at) { pick.q = q; pick.hover = null; readPick(); } else openPick([r.id], { inline: true, at, q }); } else closePick(); } else closePick();
  refresh();
});
const rowsOn = () => $$('#rows .d-row').map((e) => e.dataset.id);
function checkOff(id) {
  const x = X(id), r = x.r, src = r.link ? X(r.link).r : r, was = src.done; let msg = '';
  change(() => {
    if (!was && src.every && src.when != null) { let d = src.when; do d = stepEvery(src.every, d); while (d <= S.today); src.when = d; src.logged = 0; msg = `Done. Back on ${dayFull(d)}`; if (r.link) r.done = true; }
    else { src.done = !was; if (r.link) r.done = !was; const l = linkRow(src.id); if (l) l.done = !was; }
  });
  draw({ glow: id }); if (msg) say(msg);
}
function rowKey(e, t) {
  const id = t.closest('.d-row').dataset.id, x = X(id), r = x.r, pg = x.pg, c = caret(), at = rowsOn().indexOf(id), ids = rowsOn(), mod = e.metaKey || e.ctrlKey, stop = () => e.preventDefault();
  if (mod && e.shiftKey && e.key === 'Enter') { stop(); return checkOff(id); }
  if (e.shiftKey && /^Arrow(Up|Down)$/.test(e.key) && !mod) {
    stop(); if (!V.sel.length) { V.anchor = at; V.head = at; } V.head = Math.max(0, Math.min(ids.length - 1, V.head + (e.key === 'ArrowDown' ? 1 : -1)));
    V.sel = ids.slice(Math.min(V.anchor, V.head), Math.max(V.anchor, V.head) + 1); $$('.d-row').forEach((el) => el.classList.toggle('sel', V.sel.includes(el.dataset.id))); return;
  }
  if (V.sel.length > 1 && e.key === '!') { stop(); const L = V.sel.filter((i) => { const y = X(i); return !y.q && y.r.text && !V.sel.some((p) => y.parent && y.parent.r.id === p); }); return L.length && openPick(L, { anchor: t.getBoundingClientRect() }); }
  if (V.sel.length && !['Shift', 'Meta', 'Alt', 'Control'].includes(e.key)) { V.sel = []; $$('.sel').forEach((el) => el.classList.remove('sel')); }
  if (mod || e.altKey) return;
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { stop(); const n = ids[at + (e.key === 'ArrowDown' ? 1 : -1)]; return n ? focusRow(n, c) : e.key === 'ArrowDown' && $('.d-g') ? $('.d-g').focus() : null; }
  if (r.link) { if (e.key === 'Enter') { stop(); go(X(r.link).pg.id, r.link); } else if (e.key === 'Backspace') { stop(); change(() => { pg.rows.splice(x.i, 1); }); draw({ focus: ids[at - 1] }); } return; }
  if (e.key === 'Enter') { stop(); const nr = row(x.kids.length && c === r.text.length ? r.ind + 1 : r.ind, r.text.slice(c)); change(() => { r.text = r.text.slice(0, c); pg.rows.splice(x.i + 1, 0, nr); }); return draw({ focus: nr.id, caret: 0 }); }
  if (e.key === 'Tab') { stop(); const prev = pg.rows[x.i - 1], d = e.shiftKey ? -1 : 1; if (d > 0 && (!prev || prev.ind < r.ind) || d < 0 && !r.ind) return; change(() => { for (let i = x.i, b = r.ind; i < pg.rows.length && (i === x.i || pg.rows[i].ind > b); i++) pg.rows[i].ind += d; }); return draw({ focus: id, caret: c }); }
  if (e.key === 'Backspace' && !c && getSelection().isCollapsed && at > 0) { stop(); const p = pg.rows[x.i - 1]; if (p.link) return; const n = p.text.length; change(() => { p.text += r.text; ['when', 'by', 'every', 'time'].forEach((k) => { if (p[k] == null && r[k] != null) p[k] = r[k]; }); pg.rows.splice(x.i, 1); }); draw({ focus: p.id, caret: n }); }
}
function go(page, id, back) { closePick(); V.back = !!back; if (V.page !== page) V.sel = []; V.page = page; if (page !== 'ahead') V.cur = null; else V.file = false; draw({ focus: id, glow: id }); }

// ── Today's arrivals: offered, never written in until you take them ──
function take(ids) {
  change(() => ids.forEach((id) => {
    const x = X(id), rows = S.pages[0].rows, size = Math.max(1, Math.ceil(left(x))), mins = size * 30, sch = schedule();
    x.r.when = S.today;
    if (!x.size) return rows.push(row(0, x.name));
    // It goes in the first gap it fits, so a free morning fills before the afternoon does.
    let i = rows.findIndex((r) => r.time != null && sch.get(r.id) && sch.get(r.id).gap >= mins); if (i < 0) { i = rows.length; while (i > 0 && /^\?|^$/.test(rows[i - 1].text)) i--; }
    rows.splice(i, 0, { ...row(0, ''), link: id, size }); index();
  })); tick('take'); draw({ glow: S.pages[0].rows.filter((r) => ids.includes(r.link)).map((r) => r.id) });
}
function arrDo(id, a) {
  if (a === 'take') return take([id]);
  const x = X(id); change(() => { const d = a === 'tom' ? S.today + 1 : (delete x.r.when, index(), Math.max(S.today + 1, soon(left(x)))); x.r.when = d; say(`${x.name}: ${dayFull(d)}`); }); draw(); const g = $('.d-g'); if (g) g.focus();
}

// ── Ahead ──
const block = (x, o = '', st = '') => `<div class="bk ${o} ${plan && plan.map.has(x.r.id) ? 'ghost' : ''}" tabindex="0" data-id="${x.r.id}" data-fl="${x.r.id}" title="${esc(x.name)} · ${esc(x.pg.name)}${x.size ? ` · ${P(left(x))}` : ''}" style="--h:${HUE[x.pg.id]};${st}"><span>${esc(x.name)}</span><em>${x.size ? amt(x) : 'note'}</em></div>`;
const fixed = (x, st = '') => `<div class="bk fix" style="${st}"><span>${esc(x.name)}</span><em>${P(x.size)}</em></div>`;
const dues = (d) => [...IX.values()].filter((x) => x.r.by === d && !isDone(x)).map((x) => `<div class="flag ${verdict(x)[0]}" title="${esc(x.name)}: ${verdict(x, false)[1]}">${FLAG}<span>${esc(x.name)}</span></div>`).join('');
const roomHTML = (d) => `<span class="rm"><span class="${over(d) ? 'warn' : ''}">${cap(d) ? `${p1(load(d))} of ${P(cap(d))}` : `${load(d) ? dur(load(d) * 25) + ' · ' : ''}off`}</span><button data-room="${d}:-1" title="Less room this day">−</button><button data-room="${d}:1" title="More room this day">+</button></span>`;
// The week never hides what slipped: it waits under today until it gets a day.
const slipped = () => items().filter((x) => whenOf(x) != null && whenOf(x) < S.today);
function trayHTML() {
  const un = items().filter((x) => whenOf(x) == null), tops = new Map();
  un.forEach((x) => { let t = x; while (t.r.by == null && t.parent) t = t.parent; if (t.r.by == null && x.pg.by != null) t = X(x.pg.id); const k = t.r.by != null ? t.r.id : x.pg.id; if (!tops.has(k)) tops.set(k, { t: t.r.by != null ? t : null, pg: x.pg, xs: [] }); tops.get(k).xs.push(x); });
  const G = [...tops.values()].sort((a, b) => (a.t ? a.t.r.by : 1e9) - (b.t ? b.t.r.by : 1e9)), sl = slipped();
  const grp = (k, name, hue, v, xs, top) => { const open = V.open.has('t' + k) !== (k === firstK), n = xs.reduce((a, x) => a + left(x), 0); return `<section class="tg ${open ? 'open' : ''}" style="--h:${hue}"><div class="tgh"><button class="tgc" data-tg="${k}" aria-expanded="${open}" aria-label="${esc(name)}, steps">${CHEV}</button><i></i><span><b ${k === 'slip' ? '' : `class="nl" role="link" tabindex="0" data-list="${k}" title="Open ${esc(name)}"`}>${esc(name)}</b><small class="${v ? v[0] : ''}">${v ? v[1] : ''}</small></span><em>${n < 1 ? dur(n * 25) : P(n)}</em></div>${open ? `<div>${xs.map((x) => block(x)).join('')}${top && xs.length > 1 ? `<button class="d-place" data-lay="${top}">Lay it out</button>` : ''}</div>` : ''}</section>`; };
  const firstK = sl.length ? 'slip' : G.length ? (G[0].t ? G[0].t.r.id : G[0].pg.id) : '';
  return `<aside class="tray" data-day="none"><h3>Needs a day</h3><p>Nearest deadline first</p>${sl.length ? grp('slip', 'Slipped', 48, ['', 'their day has passed'], sl) : ''}${G.map((g) => { const v = g.t && verdict(g.t, false); return grp(g.t ? g.t.r.id : g.pg.id, g.t ? g.t.name : g.pg.name, HUE[g.pg.id], g.t ? [v[0], v[0] ? v[1] : `by ${dayName(g.t.r.by)}, ${v[1]}`] : ['', 'no deadline'], g.xs, g.t && g.t.r.id); }).join('')}${!un.length && !sl.length ? '<p>Everything has one.</p>' : ''}</aside>`;
}
function aheadHTML() {
  const mon = S.today - (dow(S.today) + 6) % 7 + V.from * 7, w = V.ahead, tot = days(S.today, S.today + 6);
  const head = `<div class="d-h"><h1>Ahead</h1><p>${P(tot.reduce((a, d) => a + load(d), 0))} on the next seven days, room for ${P(tot.reduce((a, d) => a + free(d), 0))} more</p>${w === 'week' ? `<div class="wknav"><button data-wk="-1" aria-label="Earlier">‹</button><button data-wk="0">${V.from ? 'This week' : D(mon).getUTCDate() + ' to ' + D(mon + 6).getUTCDate() + ' ' + MON[D(mon + 6).getUTCMonth()]}</button><button data-wk="1" aria-label="Later">›</button></div>` : ''}<div class="seg" role="tablist" aria-label="View">${[['days', 'Days'], ['week', 'Week'], ['runway', 'Runway']].map(([k, n]) => `<button role="tab" aria-selected="${w === k}" data-ahead="${k}" class="${w === k ? 'on' : ''}">${n}${V.def === k ? '<i title="Ahead opens here"></i>' : ''}</button>`).join('')}</div></div>${V.def === w ? '' : `<button class="mkdef" data-do="def">Open Ahead here from now on</button>`}`;
  const key = '<p class="key"><b>←→</b> move it a day &nbsp; <b>↑↓</b> next one &nbsp; <b>!</b> pick a date &nbsp; <b>S</b> first day with room &nbsp; <b>⌫</b> no date &nbsp; <b>↵</b> open its line &nbsp; <b>⌘Z</b> undo</p>';
  if (w === 'runway') return head + runway();
  if (w === 'days') return head + `<div class="d-ah">${trayHTML()}<div>${days(S.today, S.today + 20).filter((d) => cap(d) || load(d) || dayItems(d).length || dues(d)).map((d) => { const xs = dayItems(d), f = d === S.today ? todayOwn() : [], l = load(d), c = cap(d); return `<section class="day ${d === S.today ? 'today' : ''} ${xs.length + f.length ? '' : 'empty'}" data-day="${d}"><header><h3>${near(d) < 2 ? dayName(d)[0].toUpperCase() + dayName(d).slice(1) : dayFull(d).replace(/ \w+$/, '')}</h3><div class="lb ${over(d) ? 'full' : ''}"><i style="width:${Math.min(100, c ? l / c * 100 : l ? 100 : 0)}%"></i></div>${roomHTML(d)}${dues(d)}</header><div class="in">${f.map((x) => fixed(x)).join('')}${xs.map((x) => block(x)).join('')}</div></section>`; }).join('')}</div></div>` + key;
  const U = 44, ds = days(mon, mon + 6), wide = (d) => cap(d) || dayItems(d).length || dow(d) % 6;
  return head + `<div class="d-ah">${trayHTML()}<div class="wk" style="--u:${U}px;grid-template-columns:${ds.map((d) => (wide(d) ? 'minmax(0,1fr)' : '46px')).join(' ')}">${ds.map((d) => { let sum = 0; const c = cap(d), bl = (x, f) => { const n = f ? x.size : left(x); sum += n; const st = `height:${Math.max(24, n * U - 4)}px`; return f ? fixed(x, st) : block(x, over(d) && sum > c + 1e-6 && n ? 'over' : '', st); };
    return `<section class="col ${d === S.today ? 'today' : ''} ${d < S.today ? 'gone' : ''}" data-day="${d}"><header><b>${DOW[dow(d)]} ${D(d).getUTCDate()}</b>${c || load(d) ? roomHTML(d) : '<span class="rm">off</span>'}${dues(d)}</header><div class="well">${c ? `<div class="slot" style="height:${c * U}px" data-l="${free(d) ? `${P(free(d))} free` : ''}"></div>` : ''}${d === S.today ? todayOwn().map((x) => bl(x, true)).join('') : ''}${dayItems(d).map((x) => bl(x)).join('')}</div></section>`; }).join('')}</div></div>` + key;
}
const CHEV = '<svg viewBox="0 0 8 8" width="8" height="8" aria-hidden="true"><path d="M2 .8L6 4 2 7.2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const NM = 252;
// Deadlines past the right edge leave a small flag there, and "Today" shows once today has scrolled away.
function edges() {
  const w = $('.rw'); if (!w) return; const b = w.getBoundingClientRect(); w.classList.toggle('moved', w.scrollLeft > 20);
  $$('.far', w).forEach((e) => { const f = $(`[data-flag="${e.dataset.far}"]`, w); e.classList.toggle('on', !!f && !(drag && drag.flag) && f.getBoundingClientRect().left > b.right - 24); });
}
function slide(x) { const w = $('.rw'); if (w) w.scrollTo({ left: Math.max(0, x), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }
function openList(k) { const x = X(k); go(x.pg.id, x.page ? null : k, true); }
function runway() {
  const far = Math.max(83, ...[...IX.values()].filter((x) => x.r.by != null).map((x) => x.r.by - S.today + 14)), ds = days(S.today, S.today + far), we = (d) => (dow(d) % 6 ? '' : 'we'), last = ds[far];
  const cols = ds.map((d) => (cap(d) || dayItems(d).length ? '31px' : '13px')).join(' ');
  const roots = S.pages.slice(1).flatMap((p) => { const xs = p.rows.map((r) => X(r.id)).filter((x) => !x.parent && !x.q && !isDone(x)), due = xs.filter((x) => x.r.by != null), rest = xs.filter((x) => x.r.by == null); return [...due.map((t) => ({ k: t.r.id, t, pg: p, name: t.name, xs: leaves(t) })), ...(rest.length ? [{ k: p.id, pg: p, t: p.by != null ? X(p.id) : null, name: p.name, xs: rest.flatMap(leaves) }] : [])]; }).sort((a, b) => (a.t ? a.t.r.by : 1e9) - (b.t ? b.t.r.by : 1e9));
  const max = Math.max(S.perDay + 1, ...ds.map((d) => load(d))), tip = (x) => `${x.name}${x.size ? ', ' + amt(x) : ''}`;
  const bar = (x, live) => { const h = live ? '' : 'dead'; return `<div class="bk ${h} ${plan && plan.map.has(x.r.id) ? 'ghost' : ''} ${whenOf(x) > byOf(x) ? 'late' : ''}" ${live ? `tabindex="0" data-id="${x.r.id}" data-fl="${x.r.id}"` : ''} data-tip="${esc(tip(x))}" aria-label="${esc(tip(x))}" style="height:${Math.max(6, Math.min(5, left(x)) * 7)}px"></div>`; };
  const row = (g) => {
    const f = g.t && fits(g.t), v = g.t && verdict(g.t, false), warn = v && v[0] === 'warn', open = V.open.has(g.k), xs = g.xs.filter((x) => !isDone(x)), by = f && Math.min(f.by, last), un = f && f.need > 0, drg = drag && drag.flag === g.k;
    const lane = (cells, over) => `<div class="lane" style="grid-template-columns:${cols}">${over}${ds.map((d, i) => `<div class="c ${we(d)}" data-day="${d}" style="grid-column:${i + 1}">${cells(d)}</div>`).join('')}</div>`, col = (d) => d - S.today + 1;
    const marks = f ? `${un && f.start > S.today ? `<i class="air" style="grid-column:1/${col(Math.min(f.start, last + 1))}"></i>` : ''}${un && f.start <= last ? `<i class="must" style="grid-column:${col(f.start)}/${col(by) + 1}"></i>` : ''}` : '';
    return `<div class="rr ${open ? 'open' : ''} ${warn ? 'hot' : ''}" style="--h:${HUE[g.pg.id]}"><div class="nm"><button class="tgc" data-row="${g.k}" aria-expanded="${open}" aria-label="${esc(g.name)}, steps">${CHEV}</button><span class="rn"><b class="nl" role="link" tabindex="0" data-list="${g.k}" title="Open ${esc(g.name)}">${esc(g.name)}</b><small class="${v ? v[0] : ''}">${v ? v[1] : `${P(xs.reduce((a, x) => a + left(x), 0))} left`}</small></span>${!f ? `<button class="d-place" data-due="${g.k}">Set a due date</button>` : ''}${un ? `<button class="d-place" data-lay="${g.k}">${xs.length > 1 ? 'Lay it out' : 'Find a day'}</button>` : ''}</div>
      ${lane((d) => `${xs.filter((x) => whenOf(x) === d).map((x) => bar(x, !open)).join('')}${f && f.by === d ? `<button class="fl ${drg ? 'on' : ''}" data-flag="${g.k}" aria-label="${esc(g.name)}, due ${dayFull(d)}. Arrow keys move it">${FLAG}<span>${drg ? `${DOW[dow(d)]} ${D(d).getUTCDate()}, ${v[1]}` : D(d).getUTCDate()}</span></button>` : ''}${!f ? `<button class="plant" tabindex="-1" data-plant="${g.k}:${d}" aria-label="${esc(g.name)} due ${dayFull(d)}"><u></u>${FLAG}<span>due ${dayName(d)}</span></button>` : ''}`, marks + (f ? `<button class="far" data-far="${g.k}" tabindex="-1">${FLAG}${dayName(f.by)} ›</button>` : ''))}</div>`
      + (open ? xs.map((x) => { const w = whenOf(x); return `<div class="rr sub" style="--h:${HUE[g.pg.id]}"><div class="nm"><span>${esc(x.name)}</span><em>${x.size ? amt(x) : ''}</em><small>${w == null ? 'no day' : w < S.today ? 'since ' + dayName(w) : ''}</small></div>${lane((d) => (w === d ? bar(x, true) : `<button class="put" tabindex="-1" data-put="${x.r.id}:${d}" aria-label="${esc(x.name)} on ${dayFull(d)}"></button>`), '')}</div>`; }).join('') : '');
  };
  const due = roots.filter((g) => g.t), none = roots.filter((g) => !g.t);
  const loadBar = (d) => { const own = d === S.today ? todayOwn().reduce((a, x) => a + x.size, 0) : 0, by = new Map(); dayItems(d).forEach((x) => by.set(x.pg.id, (by.get(x.pg.id) || 0) + left(x))); const seg = (n, c) => `<s style="height:${n / max * 100}%;background:${c}"></s>`; return (own ? seg(own, 'var(--faint)') : '') + [...by].map(([k, n]) => seg(n, `hsl(${HUE[k]} 50% 58%)`)).join(''); };
  return `<div class="rw"><div class="rr rtop"><div class="nm"><span>Each day, against what it holds</span><button class="d-place tod" data-do="now" title="T">‹ Today</button></div><div class="lane" style="grid-template-columns:${cols}">${ds.map((d) => `<div class="hd ${we(d)} ${d === S.today ? 'today' : ''} ${over(d) ? 'full' : ''}" title="${dayFull(d)}: ${cap(d) ? `${p1(load(d))} of ${P(cap(d))}` : 'day off'}"><div class="ld">${loadBar(d)}${cap(d) ? `<u style="bottom:${cap(d) / max * 100}%"></u>` : ''}</div>${we(d) && !dayItems(d).length ? '<b>&nbsp;</b>' : `<b>${D(d).getUTCDate() === 1 ? MON[D(d).getUTCMonth()] : D(d).getUTCDate()}</b><small>${d === S.today ? 'today' : DOW[dow(d)][0]}</small>`}</div>`).join('')}</div></div>
    ${due.map(row).join('')}${none.length ? `<h4>No deadline</h4>${none.map(row).join('')}` : ''}</div>
    <p class="key rk"><span><i class="k1"></i>has a day</span><span><i class="k2"></i>slack</span><span><i class="k3"></i>start here at the latest</span><span>${FLAG}due, drag to move</span></p>`;
}
function moveTo(id, d) { const x = X(id); if (plan && plan.map.has(id)) { if (d != null) plan.map.set(id, d); } else change(() => { if (d == null) delete x.r.when; else x.r.when = d; }); V.cur = id; tick('drag'); draw(); }
function blockKey(e, el) {
  const id = el.dataset.id, x = X(id), all = $$('.bk[data-id]'), i = all.indexOf(el), stop = () => e.preventDefault(); if (e.metaKey || e.ctrlKey) return;
  const d = whenOf(x);
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { stop(); const n = all[i + (e.key === 'ArrowDown' ? 1 : -1)]; if (n) { V.cur = n.dataset.id; n.focus(); } }
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { stop(); const s = e.key === 'ArrowRight' ? 1 : -1; let n = d == null || d < S.today ? S.today : d + s; while (!cap(n) && n > S.today && !e.shiftKey) n += s; moveTo(id, Math.max(S.today, n)); }
  else if (e.key === '!') { stop(); openPick([id], { anchor: el.getBoundingClientRect() }); }
  else if (e.key === 's' || e.key === 'S') { stop(); moveTo(id, soon(left(x), new Set([id]))); }
  else if (e.key === 'Backspace') { stop(); moveTo(id, null); }
  else if (e.key === 'Enter' && !plan) { stop(); go(x.pg.id, id); }
}

// ── Pointer: a date turns like a dial, a block moves like a card ──
let drag = null;
document.addEventListener('pointerdown', (e) => {
  if (pick && !e.target.closest('#pick')) closePick();
  if (e.target.closest('[data-plant]')) return;
  const fl = e.target.closest('[data-flag]'); if (fl && e.button === 0) { e.preventDefault(); drag = { flag: fl.dataset.flag, x: e.clientX, before: snap() }; fl.focus(); return; }
  const c = e.target.closest('[data-chip]'), b = e.target.closest('.bk[data-id]');
  if (c && e.button === 0) { e.preventDefault(); const id = c.closest('.d-row').dataset.id, r = X(id).r, k = c.dataset.chip; drag = { chip: k, id, y: e.clientY, v0: k === 'when' && r.when == null ? r.time : r[k], time: k === 'when' && r.when == null, el: c, before: snap() }; }
  else if (b && e.button === 0) drag = { bk: b, id: b.dataset.id, x: e.clientX, y: e.clientY };
});
document.addEventListener('pointermove', (e) => {
  if (!drag) return; drag.px = e.clientX; drag.py = e.clientY; pull();
  if (drag.flag) {
    if (!drag.on && Math.abs(e.clientX - drag.x) < 4) return; const was = drag.on; drag.on = true;
    const L = $$('.rr.rtop .hd'), px = Math.max(e.clientX, $('.rw').getBoundingClientRect().left + NM + 2), i = L.findIndex((h) => px < h.getBoundingClientRect().right), d = S.today + (i < 0 ? L.length - 1 : i), r = X(drag.flag).r; if (was && r.by === d) return; r.by = d; return draw({ quiet: true });
  }
  if (drag.chip) {
    const n = Math.round((drag.y - e.clientY) / 16); if (!drag.on && !n) return; drag.on = true; const r = X(drag.id).r, v = drag.time ? Math.max(540, drag.v0 + n * 15) : Math.max(S.today, drag.v0 + n);
    if (v === drag.v) return; drag.v = v; if (drag.time) r.time = v; else r[drag.chip] = v; index(); refresh(); const el = $(`.d-row[data-id="${drag.id}"] [data-chip="${drag.chip}"]`); if (el) el.classList.add('turn');
  } else {
    if (!drag.fly) { if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return; const b = drag.bk.getBoundingClientRect(); drag.fly = drag.bk.cloneNode(true); drag.fly.removeAttribute('data-id'); drag.fly.removeAttribute('data-fl'); drag.fly.classList.add('fly'); drag.fly.style.width = Math.max(120, b.width) + 'px'; drag.fly.style.height = Math.max(26, b.height) + 'px'; drag.dx = Math.min(60, drag.x - b.left); drag.dy = drag.y - b.top; document.body.append(drag.fly); drag.bk.classList.add('lift'); }
    drag.fly.style.left = e.clientX - drag.dx + 'px'; drag.fly.style.top = e.clientY - drag.dy + 'px';
    const o = document.elementFromPoint(e.clientX, e.clientY), t = o && o.closest('[data-day]'); $$('.drop').forEach((x) => x !== t && x.classList.remove('drop')); if (t) t.classList.add('drop'); drag.to = t;
  }
});
let pullT = null;
function pull() {
  if (pullT) return;
  pullT = setInterval(() => {
    const w = $('.rw'); if (!drag || !w || !(drag.on || drag.fly)) { if (!drag) { clearInterval(pullT); pullT = null; } return; }
    const b = w.getBoundingClientRect(), v = drag.px > b.right - 36 ? 1 : drag.px < b.left + NM + 30 && w.scrollLeft ? -1 : 0; if (!v) return;
    w.scrollLeft += v * 14; if (drag.flag) document.dispatchEvent(new PointerEvent('pointermove', { clientX: drag.px, clientY: drag.py }));
  }, 30);
}
function endDrag(ok) {
  const g = drag; drag = null; if (!g) return;
  if (g.flag) { if (g.on) { if (ok) { past.push(g.before); tick('flag'); } else back(g.before); draw({ quiet: true }); } const e = $(`[data-flag="${g.flag}"]`); if (e) { e.focus({ preventScroll: true }); if (!g.on && ok) openPick([g.flag], { anchor: e.getBoundingClientRect(), q: 'by ' + words(X(g.flag).r.by) }); } return; }
  if (g.chip) {
    if (g.on) { if (ok) { past.push(g.before); tick('turn'); } else back(g.before); draw({ focus: g.id, glow: g.id }); }
    else if (ok) { const r = X(g.id).r, v = r[g.chip]; openPick([g.id], { anchor: g.el.getBoundingClientRect(), q: g.time ? ampm(r.time) : v < S.today ? '' : (g.chip === 'by' ? 'by ' : '') + words(v) }); }
  } else if (g.fly) { g.fly.remove(); g.bk.classList.remove('lift'); $$('.drop').forEach((x) => x.classList.remove('drop')); if (ok && g.to) moveTo(g.id, g.to.dataset.day === 'none' ? null : +g.to.dataset.day); }
  else { V.cur = g.id; g.bk.focus(); }
}
document.addEventListener('pointerup', () => endDrag(true)); document.addEventListener('pointercancel', () => endDrag(false));
document.addEventListener('pointerover', (e) => { const c = pick && e.target.closest('[data-pd]'); if (c && pick.hover !== +c.dataset.pd) { pick.hover = +c.dataset.pd; drawPick(); } });
document.addEventListener('mousedown', (e) => { if (e.target.closest('#pick') && !e.target.closest('input')) e.preventDefault(); });

// ── Everything else ──
function keep() { const m = [...plan.map], root = plan.root; plan = null; change(() => m.forEach(([id, d]) => { X(id).r.when = d; })); tick('lay'); draw({ glow: m.map(([i]) => i) }); say(`${m.length} ${m.length === 1 ? 'step has' : 'steps have'} a day now`); }
function startLay(id) { closePick(); if (document.activeElement) document.activeElement.blur(); layOut(X(id), 'steady'); draw({ quiet: true }); }
function morning() { change(() => { S.today++; while (!cap(S.today)) S.today++; S.stale = true; }); plan = null; tick('morning'); V.from = 0; go('today'); }
const ACTS = {
  now: () => slide(0), back: () => go('ahead'),
  def: () => { V.def = V.ahead; draw({ quiet: true }); say('Ahead opens here now. It’s in Settings too.'); },
  file: () => { V.file = !V.file; if (V.page === 'ahead') V.page = 'web'; draw(); }, morning, keep, drop: () => { plan = null; draw(); }, reset: () => { seed(); plan = null; past.length = 0; did.clear(); V.sel = []; drawTry(); draw(); },
  theme: () => { const h = document.documentElement; h.dataset.theme = h.dataset.theme === 'light' ? 'dark' : 'light'; },
  fresh: () => { change(() => { S.pages[0].rows = S.pages[0].rows.filter((r) => !r.link && !r.done); S.stale = false; }); draw(); },
  takeall: () => { const A = arrivals(); let room = cap(S.today) - todayOwn().reduce((a, x) => a + x.size, 0) - S.pages[0].rows.filter((r) => r.link && !r.done).reduce((a, r) => a + r.size, 0); const ids = []; [...A].sort((a, b) => byOf(a.x) - byOf(b.x)).forEach(({ x }) => { if (left(x) <= room + 1e-6) { room -= left(x); ids.push(x.r.id); } }); if (!ids.length) return say('The day is full. Move something, or take one anyway.'); take(ids); },
};
document.addEventListener('click', (e) => {
  const q = (s) => e.target.closest(s); let b;
  if ((b = q('[data-pd]'))) { const d = +b.dataset.pd; if (!pick.r) pick.r = { kind: 'when' }; return setDate(d); }
  if ((b = q('[data-pq]'))) { const r = readDate(b.dataset.pq); if (pick.r && pick.r.kind === 'by' && !r.clear) r.kind = 'by'; pick.r = r; return setDate(); }
  if ((b = q('[data-kind]'))) { if ((pick.r && pick.r.kind === 'by') !== (b.dataset.kind === 'by')) setQ(b.dataset.kind === 'by' ? 'by ' + (pick.r && pick.r.soon ? '' : pick.q) : pick.q.replace(/^(!|by?\b)\s*/i, '')); return; }
  if ((b = q('[data-lay]'))) return startLay(b.dataset.lay);
  if ((b = q('[data-pace]'))) { layOut(X(plan.root), b.dataset.pace); return draw({ quiet: true }); }
  if ((b = q('[data-open]'))) return go(X(b.dataset.open).pg.id, b.dataset.open);
  if ((b = q('[data-go]'))) { if (b.dataset.go === 'ahead') V.ahead = b.closest('#try') ? (/Runway/.test(b.innerHTML) ? 'runway' : 'week') : V.def; return go(b.dataset.go); }
  if ((b = q('[data-ahead]'))) { V.ahead = b.dataset.ahead; return go('ahead'); }
  if ((b = q('[data-tg]'))) { const k = 't' + b.dataset.tg; if (!V.open.delete(k)) V.open.add(k); draw({ quiet: true }); const n = $(`[data-tg="${b.dataset.tg}"]`); return n && n.focus(); }
  if ((b = q('[data-row]'))) { const k = b.dataset.row; if (!V.open.delete(k)) V.open.add(k); draw({ quiet: true }); return $(`[data-row="${k}"]`).focus(); }
  if ((b = q('[data-list]'))) return openList(b.dataset.list);
  if ((b = q('[data-due]'))) { const by = X(b.dataset.due).r.by; return openPick([b.dataset.due], { anchor: b.getBoundingClientRect(), q: by != null ? 'by ' + words(by) : '' }); }
  if ((b = q('[data-plant]'))) { const [k, d] = b.dataset.plant.split(':'); change(() => { X(k).r.by = +d; }); draw({ quiet: true }); const f = $(`[data-flag="${k}"]`); if (f) f.focus({ preventScroll: true }); tick('plant'); return say(`${X(k).name} is due ${dayFull(+d)}`); }
  if ((b = q('[data-far]'))) { const f = $(`[data-flag="${b.dataset.far}"]`), w = $('.rw'); return slide(w.scrollLeft + f.getBoundingClientRect().left - w.getBoundingClientRect().left - NM - (w.clientWidth - NM) * .6); }
  if ((b = q('[data-put]'))) { const [id, d] = b.dataset.put.split(':'); return moveTo(id, +d); }
  if ((b = q('[data-wk]'))) { V.from = b.dataset.wk === '0' ? 0 : Math.max(0, V.from + +b.dataset.wk); return draw({ quiet: true }); }
  if ((b = q('[data-room]'))) { const [d, n] = b.dataset.room.split(':').map(Number); change(() => { S.room[d] = Math.max(0, cap(d) + n); }); return draw({ quiet: true }); }
  if ((b = q('[data-arr-do]'))) return arrDo(b.closest('.d-g').dataset.arr, b.dataset.arrDo);
  if ((b = q('.d-g'))) return b.focus();
  if ((b = q('[data-do]'))) { if (b.dataset.do === 'check') return checkOff(b.closest('.d-row').dataset.id); return ACTS[b.dataset.do](); }
  if ((b = q('.d-row')) && !q('.d-txt') && !q('.d-ans')) focusRow(b.dataset.id);
});
document.addEventListener('dblclick', (e) => { const b = e.target.closest('.bk[data-id]'); if (b && !plan) go(X(b.dataset.id).pg.id, b.dataset.id); });
document.addEventListener('keydown', (e) => {
  if (drag && e.key === 'Escape') return endDrag(false);
  if ((e.metaKey || e.ctrlKey) && e.key === 'z' && !e.target.closest('#pick')) { e.preventDefault(); return undo(); }
  if (pick) { pickKey(e); if (e.defaultPrevented) return; if (!pick || !pick.inline) return; }
  if (plan) { if (e.key === 'Enter' && plan.map.size) { e.preventDefault(); return keep(); } if (e.key === 'Escape') { e.preventDefault(); return ACTS.drop(); } const ps = ['soon', 'steady', 'late'], i = ps.indexOf(plan.pace); if (/^Arrow(Left|Right)$/.test(e.key) && !e.target.closest('.bk')) { e.preventDefault(); const n = ps[i + (e.key === 'ArrowRight' ? 1 : -1)]; if (n) { layOut(X(plan.root), n); draw({ quiet: true }); } return; } }
  if ((e.metaKey || e.ctrlKey) && e.key === '[' && V.back) { e.preventDefault(); return go('ahead'); }
  if (e.key === 'Enter' && e.target.closest('[data-list]')) { e.preventDefault(); return openList(e.target.closest('[data-list]').dataset.list); }
  if (V.page === 'ahead' && /^t$/i.test(e.key) && !e.metaKey && !e.ctrlKey && !e.target.closest('input')) { e.preventDefault(); return slide(0); }
  let t; if ((t = e.target.closest('.d-txt'))) return rowKey(e, t);
  if (V.page === 'ahead' && /^[123]$/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.target.closest('input')) { V.ahead = ['days', 'week', 'runway'][e.key - 1]; return go('ahead'); }
  if ((t = e.target.closest('[data-flag]')) && /^Arrow(Left|Right)$/.test(e.key)) { e.preventDefault(); const k = t.dataset.flag, r = X(k).r; change(() => { r.by = Math.max(S.today, r.by + (e.key === 'ArrowRight' ? 1 : -1)); }); tick('flag'); draw({ quiet: true }); const n = $(`[data-flag="${k}"]`); return n && n.focus(); }
  if ((t = e.target.closest('.bk[data-id]'))) return blockKey(e, t);
  if ((t = e.target.closest('.d-g')) && e.target === t) {
    const id = t.dataset.arr, L = $$('.d-g'), i = L.indexOf(t);
    if (e.key === 'Enter') { e.preventDefault(); take([id]); const g = $('.d-g'); if (g) g.focus(); } else if (e.key === 'ArrowRight') { e.preventDefault(); arrDo(id, 'tom'); } else if (/^s$/i.test(e.key)) { e.preventDefault(); arrDo(id, 'soon'); } else if (e.key === 'ArrowDown' && L[i + 1]) { e.preventDefault(); L[i + 1].focus(); } else if (e.key === 'ArrowUp') { e.preventDefault(); if (i) L[i - 1].focus(); else focusRow(rowsOn().pop()); }
  }
});
addEventListener('resize', () => pick && placePick());
seed(); if (url.get('page')) V.page = url.get('page'); if (url.get('ahead')) V.page = 'ahead';
drawTry(); draw();
// Direct links to a moment: ?show=pick (a date being typed), ?show=by (a deadline), ?show=lay (a project laid out)
const SHOW = url.get('show'), named = (t) => [...IX.values()].find((x) => x.name === t);
if (SHOW === 'pick' || SHOW === 'by') {
  const x = named(SHOW === 'by' ? 'Kickoff deck' : 'Pricing table'), q = SHOW === 'by' ? 'by 15 jan' : 'wed'; V.page = x.pg.id; draw();
  const e = txtOf(x.r.id), at = x.r.text.length + 1; x.r.text += ' !' + q; e.textContent = x.r.text; index(); focusRow(x.r.id); openPick([x.r.id], { inline: true, at, q }); paintWords();
} else if (SHOW === 'open') { V.ahead = 'runway'; V.page = 'ahead'; V.open.add(named('Launch the site').r.id); draw(); }
else if (SHOW === 'lay') startLay(named('Launch the site').r.id);
if (url.get('scroll') && $('.rw')) { $('.rw').scrollLeft = +url.get('scroll'); edges(); }
