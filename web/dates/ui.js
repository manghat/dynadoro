// Dates on screen: the picker, what came due, and Ahead (Days, Week, Runway). docs/PRODUCT.md, "Dates". Plain DOM, used by
// the Mac app and the web app as it is; the thinking is in core.js. Everything a person wrote goes through esc().
(function (root) {
  'use strict';
  const D = typeof module === 'object' && module.exports ? require('./core.js') : root.DynaDates;
  const { DOW, DOWL, MON, P, p1, mins, many, iso, dow, days, ampm, dayFull } = D, EPS = 1e-6;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const FLAG = '<svg class="dd-flag" viewBox="0 0 9 10" aria-hidden="true"><path d="M1 0v10M1 1h7L6 3.5 8 6H1" fill="currentColor" stroke="currentColor" stroke-width="1"/></svg>';
  const CHEV = '<svg viewBox="0 0 8 8" width="8" height="8" aria-hidden="true"><path d="M2 .8L6 4 2 7.2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const VIEWS = [['days', 'Days'], ['week', 'Week'], ['runway', 'Runway']], PACES = ['soon', 'steady', 'late'];
  const dayNum = (d) => D.date(d).getUTCDate(), dayMon = (d) => MON[D.date(d).getUTCMonth()], calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const cap1 = (s) => s[0].toUpperCase() + s.slice(1);

  // E: the engine (DynaDates.make). host: { settings(), set(patch), say(text), docs(), write([{ doc, text, meta }]), open(doc, line, key),
  //   plan(docId, line): a step onto today's list, true when it went; check(docId, line) }
  function make(E, host) {
    const V = { view: null, open: new Set(), from: 0, cur: null }; let el = null, arrEl = null, arrFor = '', pick = null, drag = null, lastAhead = '', lastArr = '';
    const $ = (s, r = el) => (r ? r.querySelector(s) : null), $$ = (s, r = el) => (r ? [...r.querySelectorAll(s)] : []);
    const T = () => E.T, left = (x) => E.left(x), amt = (x) => (x.mins ? mins(x.size * host.pomo()) : P(x.size)), leftAmt = (x) => (x.mins ? mins(left(x) * host.pomo()) : P(left(x)));
    const near = (d) => d - T(), view = () => V.view || (VIEWS.some(([k]) => k === host.settings().aheadView) ? host.settings().aheadView : 'runway');
    // Each project keeps its colour: it goes by when the page was made, so a new one never changes the others.
    const hues = new Map(); let hueSig = '';
    const hue = (doc) => { const ds = host.docs().filter((d) => d.kind === 'project'), sig = ds.map((d) => d.id).join(); if (sig !== hueSig) { hueSig = sig; hues.clear(); [...ds].sort((a, b) => (a.created || 0) - (b.created || 0) || (a.id < b.id ? -1 : 1)).forEach((d, i) => hues.set(d.id, Math.round(18 + i * 137.508) % 360)); } return hues.get(doc.id) ?? 48; };

    // ─── Changes: one step each, and ⌘Z takes back the last ones made here ───
    const past = [];
    const shot = () => ({ docs: new Map(host.docs().map((d) => [d.id, [d.text, (d.meta || []).join('\n')]])), room: JSON.stringify(host.settings().roomOn || {}) });
    function change(fn) {
      const a = shot(); fn(); const b = shot(), docs = [...b.docs].filter(([id, v]) => !a.docs.has(id) || a.docs.get(id)[0] !== v[0] || a.docs.get(id)[1] !== v[1]).map(([id, v]) => ({ id, was: a.docs.get(id) || null, now: v }));
      if (docs.length || a.room !== b.room) { past.push({ docs, room: a.room !== b.room ? [a.room, b.room] : null }); if (past.length > 80) past.shift(); }
      E.index();
    }
    function undo() {
      const u = past.pop(); if (!u) return false;
      const by = new Map(host.docs().map((d) => [d.id, d]));
      if (u.docs.some((x) => { const d = by.get(x.id); return !d || d.text !== x.now[0] || (d.meta || []).join('\n') !== x.now[1]; })) { past.length = 0; host.say('That page has changed since, so it can’t be undone here.'); return true; }
      if (u.room) host.set({ roomOn: JSON.parse(u.room[0]) });
      // A page made by the change (the first Today) stays, empty.
      host.write(u.docs.map((x) => ({ doc: by.get(x.id), text: x.was ? x.was[0] : '', meta: x.was && x.was[1] ? x.was[1].split('\n') : [] })));
      E.drop(); closePick(); draw(); host.say('Undone'); return true;
    }
    const write = (list) => { const e = E.rewrite(list); if (e.length) host.write(e); E.index(); };

    // ─── The picker. One thing, three ways in: `!` in a line, a click on a date, `!` on several lines or a block. ───
    // pick: { ids, q, r, hover, grid0, anchor, back, inline }. `inline`: the editor's side of a date being typed in a line:
    // { rect(), type(q): puts the words after the `!`, set(dates): takes the words off and writes these dates }.
    const pop = document.createElement('div'); pop.className = 'dd dd-pick'; pop.hidden = true; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Pick a date');
    const lay = document.createElement('div'); lay.className = 'dd dd-lay'; lay.hidden = true; lay.setAttribute('role', 'group'); lay.setAttribute('aria-label', 'Lay it out'); document.body.append(pop, lay);
    const one = () => E.X(pick.ids[0]);
    function openPick(ids, o = {}) {
      E.index(); ids = ids.filter((id) => E.X(id)); if (!ids.length) return false;
      pick = { ids, q: '', hover: null, back: document.activeElement, ...o }; pop.hidden = false;
      pop.innerHTML = `${o.inline ? '' : '<input class="dd-in" spellcheck="false" autocomplete="off" autocapitalize="off" aria-label="When" placeholder="fri, 8 jan, by 15 jan, every mon">'}<div class="dd-body"></div>`;
      readPick(); placePick(); if (!o.inline) { const i = $('input', pop); i.value = pick.q; i.focus({ preventScroll: true }); i.select(); }
      return true;
    }
    function closePick(refocus) {
      if (!pick) return; const p = pick; pick = null; pop.hidden = true; pop.innerHTML = '';
      if (refocus && !p.inline) { const b = focusOf(p.ids[0]) || (p.back && p.back.isConnected ? p.back : null); if (b) b.focus({ preventScroll: true }); }
    }
    const focusOf = (id) => (el ? $(`.bk[data-id="${id}"]`) || $(`[data-flag="${id}"]`) || $(`[data-due="${id}"]`) : null);
    function placePick() {
      const b = pick.inline ? pick.inline.rect() : pick.anchor; if (!b) return;
      const h = pop.offsetHeight, w = pop.offsetWidth, vh = (window.visualViewport ? visualViewport.height : innerHeight), below = b.bottom + 8 + h < vh - 8;
      pop.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, b.left - 12))}px`; pop.style.top = `${below ? b.bottom + 8 : Math.max(8, b.top - h - 8)}px`;
    }
    const leavesOf = () => pick.ids.flatMap((id) => E.leaves(E.X(id))), pickSize = () => leavesOf().reduce((s, l) => s + left(l), 0), pickSkip = () => new Set(leavesOf().map((l) => l.id));
    function readPick() {
      if (pick.ids.some((id) => !E.X(id))) return closePick();
      let r = E.read(pick.q); if (r && !r.clear && one().whole) r = { ...r, kind: 'by', every: null, time: null, soon: false, ...(r.soon || r.timeOnly ? { open: true, d: null } : {}) };
      if (r && r.soon) r.d = E.soon(pick.ids.length > 1 ? Math.max(...pick.ids.map((id) => left(E.X(id)))) : pickSize(), pickSkip());
      pick.r = r; drawPick();
    }
    const overWord = (t) => `<span class="warn">${t}</span>`;
    function drawPick() {
      const r = pick.r, d = pick.hover != null ? pick.hover : r && r.d, by = !!r && r.kind === 'by', skip = pickSkip(), size = pickSize(), x = one(), lots = pick.ids.length > 1, here = pick.hover == null, t = T();
      let head, sub;
      if (!r) { head = 'Not a date yet'; sub = 'Carry on typing, or leave it as text'; }
      else if (r.clear) { head = 'No date'; sub = 'Takes the date off'; }
      else if (lots && r.soon && here) { head = 'Each on its first day with room'; sub = `${P(size)} in all`; }
      else if (d == null) { head = by ? 'Done by…' : 'Keep going'; sub = by ? 'A day, like fri or 15 jan' : 'every mon, next fri, in 3 days'; }
      else {
        head = r.timeOnly && here ? `Today at ${ampm(r.time)}` : `${r.soon && here ? `First day with room: ${DOWL[dow(d)]}` : dayFull(d)}${r.time ? `, ${ampm(r.time)}` : ''}`;
        if (by) { const f = E.fits(x, d); sub = !f.need ? E.inDays(d) : f.spare < -EPS ? overWord(`${E.inDays(d)}, ${D.about(-f.spare)} more than there’s room for`) : `${E.inDays(d)}, fits with ${D.about(f.spare)} to spare`; }
        else if (r.every && here) sub = `every ${esc(r.every)}, first ${E.inDays(d)}`;
        else { const l = E.load(d, skip), c = E.cap(d), after = l + size; sub = `${r.soon && here ? dayFull(d).replace(/^\w+ /, '') : E.inDays(d)}, ${!c ? 'a day off' : after > c + EPS && size ? overWord(`${P(after - c)} over with this`) : l ? `${P(l)} on it, room for ${P(c - l)}` : 'nothing on it yet'}`; }
      }
      const mon = t - ((dow(t) + 6) % 7), off = d != null && d > mon + 20 ? Math.floor((d - mon) / 7) * 7 - 7 : 0, g0 = !here ? pick.grid0 : mon + off; pick.grid0 = g0;
      const due = new Set(E.all().filter((y) => y.by != null && !E.isDone(y)).map((y) => y.by)), took = E.X(pick.ids[0]), dated = pick.ids.some((id) => { const y = E.X(id); return y.when != null || y.by != null || y.time || y.every; });
      $('.dd-body', pop).innerHTML = `<div class="pk-top"><div aria-live="polite"><b>${head}</b><span>${lots ? `${pick.ids.length} lines, ` : ''}${sub}</span></div>${took.whole ? '' : `<div class="pk-kind"><button type="button" data-kind="when" aria-pressed="${!by}" tabindex="-1">Do on</button><button type="button" data-kind="by" aria-pressed="${by}" tabindex="-1">Done by</button></div>`}</div>
        <div class="pk-grid">${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((w) => `<i>${w}</i>`).join('')}${days(g0, g0 + 20).map((n) => {
          const c = E.cap(n), l = E.load(n, skip), on = n === d, mine = on && !by ? size : 0, full = l + mine > c + EPS && (l || on), w = Math.max(c, l + mine, 1);
          return `<button type="button" tabindex="-1" data-pd="${n}" class="pk-d${n < t ? ' gone' : ''}${c ? '' : ' off'}${l || mine ? ' has' : ''}${n === t ? ' today' : ''}${on ? ' on' : ''}${by && d != null && n >= t && n < d ? ' in' : ''}${full ? ' full' : ''}" aria-label="${dayFull(n)}">${dayNum(n) === 1 ? dayMon(n) : dayNum(n)}${due.has(n) ? FLAG : ''}<u><s style="width:${l / w * 100}%"></s><s style="width:${mine / w * 100}%"></s></u></button>`; }).join('')}</div>
        <div class="pk-q"><button type="button" data-step="-1" tabindex="-1" aria-label="Earlier"${g0 <= mon ? ' disabled' : ''}>‹</button>${[['today', 'Today'], ['tomorrow', 'Tomorrow'], ['next week', 'Next week'], ...(dated ? [['none', 'No date']] : [])].map(([q, s]) => `<button type="button" tabindex="-1" data-pq="${q}">${s}</button>`).join('')}<button type="button" data-step="1" tabindex="-1" aria-label="Later">›</button></div>
        <div class="pk-f"><span><b>↵</b> set</span><span><b>←→↑↓</b> move</span>${took.whole ? '' : `<span><b>⇥</b> ${by ? 'do on' : 'done by'}</span>`}<span><b>esc</b></span></div>`;
      // A month or more ahead: the weeks say which month they're in.
    }
    // The words follow the arrows, so what you see is always what ↵ will do.
    function setQ(q) { pick.q = q; pick.hover = null; if (pick.inline) pick.inline.type(q); else $('input', pop).value = q; if (pick) readPick(); }
    function swapKind() { const r = pick.r, by = !!r && r.kind === 'by'; setQ(by ? pick.q.replace(/^\s*(?:!|by?\b|due\b)\s*/i, '') : `by ${r && r.soon ? '' : pick.q}`); }
    function setDate(dd) {
      const p = pick, x0 = one(), r = { ...(p.r || { kind: 'when' }), ...(dd != null ? { d: dd, soon: false, every: null, timeOnly: false, clear: false, open: false } : {}) };
      if (x0.whole && !r.clear) r.kind = 'by'; if (r.d == null && !r.clear) return;
      const setFor = (x) => (r.clear ? { when: null, by: null, time: null, every: null } : r.kind === 'by' ? { by: r.d }
        : r.timeOnly && x.page.today ? { time: r.time } : { when: r.soon && p.ids.length > 1 ? E.soon(left(x), new Set([x.id])) : r.d, every: r.every || null, time: r.time || null });
      if (p.inline) { const s = setFor(x0); closePick(); p.inline.set(Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v != null && (k === 'when' || k === 'by') ? iso(v) : v]))); return; }
      change(() => p.ids.forEach((id) => { const x = E.X(id); if (x) write([{ id, set: setFor(x) }]); }));
      closePick(true); V.cur = p.ids[0]; draw(); const b = focusOf(p.ids[0]); if (b) b.focus({ preventScroll: true }); if (p.done) p.done();
    }
    // True when the key was the picker's.
    function pickKey(e) {
      const r = pick.r, k = e.key;
      if (k === 'Escape') { closePick(true); return true; }
      if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return false;
      if (k === 'Enter') { if (r && (r.d != null || r.clear)) { setDate(pick.hover); return true; } if (pick.inline) closePick(); return !pick; }
      if (k === 'Tab') { if (!one().whole) swapKind(); return true; }
      const mv = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[k];
      if (mv && r && !e.shiftKey) { setQ((r.kind === 'by' && !one().whole ? 'by ' : '') + E.typed(Math.max(T(), (r.d != null ? r.d : T()) + mv))); return true; }
      return false;
    }
    pop.addEventListener('input', (e) => { if (pick && e.target.tagName === 'INPUT') { pick.q = e.target.value; pick.hover = null; readPick(); } });
    pop.addEventListener('mousedown', (e) => { if (e.target.tagName !== 'INPUT') e.preventDefault(); });
    pop.addEventListener('pointerover', (e) => { const c = e.pointerType === 'mouse' && pick && e.target.closest('[data-pd]'); if (c && pick.hover !== +c.dataset.pd) { pick.hover = +c.dataset.pd; drawPick(); } });
    pop.addEventListener('pointerleave', () => { if (pick && pick.hover != null) { pick.hover = null; drawPick(); } });
    pop.addEventListener('click', (e) => {
      const q = (s) => e.target.closest(s); let b; e.stopPropagation(); if (!pick) return;
      if ((b = q('[data-pd]'))) return setDate(+b.dataset.pd);
      if ((b = q('[data-pq]'))) { const r = E.read(b.dataset.pq); if (pick.r && pick.r.kind === 'by' && !r.clear) r.kind = 'by'; pick.r = r; pick.hover = null; return setDate(); }
      if ((b = q('[data-step]'))) { const to = Math.max(T(), (pick.hover ?? (pick.r && pick.r.d) ?? T()) + 21 * +b.dataset.step); return setQ((pick.r && pick.r.kind === 'by' && !one().whole ? 'by ' : '') + E.typed(to)); }
      if ((b = q('[data-kind]')) && (!!pick.r && pick.r.kind === 'by') !== (b.dataset.kind === 'by')) swapKind();
    });

    // ─── Lay it out: dashed days on offer until you keep them ───
    function startLay(id) { closePick(); if (!E.layOut(id, 'steady')) return; if (document.activeElement) document.activeElement.blur(); draw(); const k = $('.keep', lay); if (k) k.focus({ preventScroll: true }); }
    function keep() {
      const m = [...E.plan.map]; E.drop(); change(() => write(m.map(([id, d]) => ({ id, set: { when: d } })))); draw();
      host.say(`${many(m.length, 'step')} ${m.length === 1 ? 'has' : 'have'} a day now`, 'Undo', undo);
    }
    const dropLay = () => { E.drop(); draw(); };
    let laid = null;
    function drawLay() {
      if (laid !== E.plan) { laid = E.plan; if (host.laid) host.laid(); }
      const p = E.plan; lay.hidden = !p; if (!p) { lay.innerHTML = ''; return; }
      const n = p.map.size, ds = [...p.map.values()], last = Math.max(...ds), kept = [...p.kept].reduce((a, [, v]) => a + v, 0), name = (d) => E.name(d);
      const note = p.no.length ? overWord(`No day has room for ${esc(p.no.slice(0, 3).map((id) => `${E.X(id).name} (${leftAmt(E.X(id))})`).join(', '))}${p.no.length > 3 ? ` and ${p.no.length - 3} more` : ''}`)
        : kept ? `Keeps ${P(kept)} free for ${esc([...p.kept.keys()].slice(0, 2).join(' and '))}${p.kept.size > 2 ? ' and more' : ''}` : !p.firm ? 'There’s no deadline, so it starts with the next two weeks' : p.by - last > 0 ? `${many(p.by - last, 'day')} to spare` : 'Right up to the deadline';
      lay.innerHTML = `<div><b>${n ? `${many(n, 'step')}, ${name(Math.min(...ds))}${last > Math.min(...ds) ? ` to ${name(last)}` : ''}` : 'No room before the deadline'}</b><span>${note}</span></div>
        <div class="dd-seg" role="group" aria-label="Pace">${[['soon', 'Soonest'], ['steady', 'Steady'], ['late', 'Latest']].map(([k, s]) => `<button type="button" data-pace="${k}" aria-pressed="${p.pace === k}">${s}</button>`).join('')}</div>
        <button type="button" class="dd-quiet" data-do="drop">Cancel <kbd>esc</kbd></button><button type="button" class="dd-go keep" data-do="keep"${n ? '' : ' disabled'}>Keep <kbd>↵</kbd></button>`;
    }
    const pace = (k) => { E.layOut(E.plan.root, k); draw(); const b = $('.keep', lay); if (b) b.focus({ preventScroll: true }); };
    lay.addEventListener('mousedown', (e) => e.preventDefault());
    lay.addEventListener('click', (e) => { e.stopPropagation(); const b = e.target.closest('button'); if (!b || !E.plan) return; if (b.dataset.pace) pace(b.dataset.pace); else if (b.dataset.do === 'keep') keep(); else dropLay(); });

    // ─── Today: what came due, under the plan. Offered, never written in until you take it. ───
    const reminder = (x) => !x.step;
    function arrHTML() {
      const A = E.arrivals(); if (!A.length) return '';
      const sum = A.reduce((a, { x }) => a + left(x), 0), room = E.roomToday(), some = A.some(({ x }) => !reminder(x) && left(x) <= room + EPS), t = T();
      return `<section class="dd-arr" aria-label="Came due"><header><b>Came due</b><span>${sum ? `${P(sum)} of work. ${sum > room + EPS ? overWord(room > EPS ? `The day has room for ${P(room)}.` : 'The day is full.') : 'It all fits.'}` : ''}</span>${some ? `<button type="button" class="dd-pill" data-do="takeall">${sum > room + EPS ? 'Take what fits' : 'Take all'}</button>` : ''}</header>${A.map(({ x, why }) => `
        <div class="dd-g" tabindex="0" role="group" aria-label="${esc(x.name)}, ${esc(x.doc.name)}" data-arr="${x.id}"><i></i><span class="nm">${esc(x.name)}<small>${esc(x.doc.name)}</small></span><span class="why${why === 'start' || why === 'past' ? ' warn' : ''}">${why === 'since' ? `since ${E.name(E.own(x))}` : why === 'start' ? `due ${E.name(E.byOf(x))}, start now` : why === 'past' ? `was due ${E.name(E.byOf(x))}` : reminder(x) ? 'a reminder' : x.time ? ampm(x.time) : ''}</span>
          <span class="acts"><button type="button" class="dd-pill" data-arr-do="take">${reminder(x) ? 'Done' : 'Take'} <kbd>↵</kbd></button><button type="button" class="dd-pill" data-arr-do="tom">Tomorrow <kbd>→</kbd></button><button type="button" class="dd-pill" data-arr-do="soon">First free day <kbd>S</kbd></button></span><b class="sz">${reminder(x) ? '' : leftAmt(x)}</b></div>`).join('')}</section>`;
    }
    function drawArr() {
      if (!arrEl) return; const h = arrFor ? arrHTML() : ''; if (h === lastArr) return; lastArr = h;
      const k = keyOf(arrEl), i = k ? $$('.dd-g', arrEl).findIndex((g) => g.contains(document.activeElement)) : -1; arrEl.innerHTML = h;
      if (i >= 0) { const g = $$('.dd-g', arrEl); const n = $(`[data-arr="${k[1]}"]`, arrEl) || g[Math.min(i, g.length - 1)]; if (n) n.focus({ preventScroll: true }); }
    }
    function take(ids) {
      let n = 0; change(() => ids.forEach((id) => {
        const x = E.X(id); if (!x) return; if (reminder(x)) { host.check(x.doc.id, x.line); n++; return; }
        const had = x.when != null && x.when < T(); if (!host.plan(x.doc.id, x.line)) return; n++;
        E.index(); const y = E.at(x.doc.id, x.line); if (had && y && y.key === x.key && y.when < T()) write([{ id: y.id, set: { when: T() } }]);
      })); draw(); return n;
    }
    function arrDo(id, a) {
      const x = E.X(id); if (!x) return; if (a === 'take') return take([id]);
      const d = a === 'tom' ? T() + 1 : Math.max(T() + 1, E.soon(left(x), new Set([id]))), to = d > T() ? d : T() + 1, name = x.name;
      change(() => write([{ id, set: { when: to } }])); draw(); host.say(`${name}: ${dayFull(to)}`, 'Undo', undo);
    }
    function takeAll() {
      let room = E.roomToday(); const ids = [];
      E.arrivals().filter(({ x }) => !reminder(x)).sort((a, b) => E.byOf(a.x) - E.byOf(b.x)).forEach(({ x }) => { if (left(x) <= room + EPS) { room -= left(x); ids.push(x.id); } });
      if (!ids.length) return host.say('The day is full. Move something, or take one anyway.'); take(ids);
    }
    function arrKey(e, g) {
      const id = g.dataset.arr, L = $$('.dd-g', arrEl), i = L.indexOf(g), k = e.key;
      if (k === 'Enter') arrDo(id, 'take'); else if (k === 'ArrowRight') arrDo(id, 'tom'); else if (/^s$/i.test(k)) arrDo(id, 'soon');
      else if (k === 'ArrowDown' && L[i + 1]) L[i + 1].focus(); else if (k === 'ArrowUp' && i) L[i - 1].focus(); else if (k === 'ArrowUp' && host.up) host.up(); else return false;
      return true;
    }

    // ─── Ahead ───
    const U = 44, kd = (x) => `data-id="${x.id}"`, tip = (x) => `${x.name}, ${x.doc.name}${reminder(x) ? '' : `, ${leftAmt(x)}`}`;
    const ghost = (x) => (E.plan && E.plan.map.has(x.id) ? ' ghost' : ''), dayWord = (x) => { const w = E.whenOf(x); return w == null ? 'no day' : dayFull(w); };
    const block = (x, cls = '', st = '') => `<div class="bk${cls}${ghost(x)}" tabindex="0" role="button" ${kd(x)} title="${esc(tip(x))}" aria-label="${esc(`${tip(x)}, ${dayWord(x)}`)}" style="--h:${hue(x.doc)};${st}"><span>${esc(x.name)}</span><em>${reminder(x) ? 'note' : leftAmt(x)}</em></div>`;
    const fixed = (x, st = '') => `<div class="bk fix" style="${st}" title="On today’s plan"><span>${esc(x.name)}</span><em>${amt(x)}</em></div>`;
    const dues = (d) => E.all().filter((x) => x.by === d && !E.isDone(x)).map((x) => { const v = E.verdict(x); return `<div class="flag ${v.tone}" title="${esc(x.name)}: ${esc(v.text)}">${FLAG}<span>${esc(x.name)}</span></div>`; }).join('');
    const roomHTML = (d) => `<span class="rm"><span class="${E.over(d) ? 'warn' : ''}">${E.cap(d) ? `${p1(E.load(d))} of ${P(E.cap(d))}` : `${E.load(d) ? `${P(E.load(d))}, ` : ''}off`}</span><button type="button" data-room="${d}:-1" title="Less room this day" aria-label="Less room on ${dayFull(d)}">−</button><button type="button" data-room="${d}:1" title="More room this day" aria-label="More room on ${dayFull(d)}">+</button></span>`;
    function trayHTML() {
      const t = T(), L = E.items().filter((x) => x.onToday == null), on = host.onPlan ? host.onPlan() : () => false, un = L.filter((x) => E.whenOf(x) == null && !on(x)), slip = L.filter((x) => E.whenOf(x) != null && E.whenOf(x) < t), G = [];
      const byK = new Map(); E.groups().forEach((g) => g.xs.forEach((x) => byK.set(x.id, g)));
      const mine = new Map(); un.forEach((x) => { const g = byK.get(x.id); if (!g) return; if (!mine.has(g)) { mine.set(g, []); G.push(g); } mine.get(g).push(x); });
      G.sort((a, b) => (a.t ? a.t.by : 1e9) - (b.t ? b.t.by : 1e9)); const first = slip.length ? 'slip' : G.length ? G[0].k : '';
      const grp = (k, name, h, v, xs, top) => {
        const open = V.open.has(`t${k}`) !== (k === first), n = xs.reduce((a, x) => a + left(x), 0);
        return `<section class="tg" style="--h:${h}"><div class="tgh"><button type="button" class="tgc" data-tg="${k}" aria-expanded="${open}" aria-label="${esc(name)}, steps">${CHEV}</button><i></i><span>${k === 'slip' ? `<b>${esc(name)}</b>` : `<button type="button" class="nl" data-list="${k}" title="Open ${esc(name)}">${esc(name)}</button>`}<small class="${v[0]}">${esc(v[1])}</small></span><em>${n ? P(n) : ''}</em></div>${open ? `<div>${xs.map((x) => block(x)).join('')}${top && xs.length > 1 ? `<button type="button" class="dd-pill" data-lay="${top}">Lay it out</button>` : ''}</div>` : ''}</section>`; };
      return `<aside class="dd-tray" data-day="none" aria-label="Needs a day"><h3>Needs a day</h3><p>${un.length || slip.length ? 'Nearest deadline first' : 'Everything has one.'}</p>${slip.length ? grp('slip', 'Slipped', 48, ['', 'their day has passed'], slip) : ''}${G.map((g) => { const v = g.t && E.verdict(g.t); return grp(g.k, g.name, hue(g.doc), v ? [v.tone, v.tone === 'warn' ? v.text : `by ${E.name(g.t.by)}, ${v.text}`] : ['', 'no deadline'], mine.get(g), g.k); }).join('')}</aside>`;
    }
    function headHTML(w) {
      const t = T(), seven = days(t, t + 6), mon = t - ((dow(t) + 6) % 7) + V.from * 7, def = host.settings().aheadView || 'runway';
      return `<header class="dd-h"><h1>Ahead</h1><p>${D.about(seven.reduce((a, d) => a + E.load(d), 0))} on the next seven days, room for ${D.about(seven.reduce((a, d) => a + E.free(d), 0))} more</p>${w === 'week' ? `<div class="wknav"><button type="button" data-wk="-1" aria-label="Earlier"${V.from ? '' : ' disabled'}>‹</button><button type="button" data-wk="0">${V.from ? `${dayNum(mon)} ${dayMon(mon)} to ${dayNum(mon + 6)} ${dayMon(mon + 6)}` : 'This week'}</button><button type="button" data-wk="1" aria-label="Later">›</button></div>` : ''}<div class="dd-seg" role="group" aria-label="View">${VIEWS.map(([k, n], i) => `<button type="button" aria-pressed="${w === k}" data-ahead="${k}" title="${n}  ${i + 1}">${n}</button>`).join('')}</div></header>${def === w ? '' : `<button type="button" class="mkdef" data-do="def">Open Ahead here from now on</button>`}`;
    }
    const KEYS = '<p class="dd-key"><span><b>←→</b> move it a day</span><span><b>↑↓</b> next one</span><span><b>!</b> pick a date</span><span><b>S</b> first day with room</span><span><b>⌫</b> no date</span><span><b>↵</b> open its line</span><span><b>⌘Z</b> undo</span></p>';
    // The plans that aren't a day (Someday, and any you made): what's on them, and somewhere to drop a step.
    const plansHTML = () => { const L = host.plans ? host.plans() : []; return L.length ? `<div class="dd-plans" role="group" aria-label="Plans"><span>Not on a day</span>${L.map((p) => `<button type="button" class="dd-plan" data-plan="${p.i}" title="Open ${esc(p.name)}, or drop a step on it">${esc(p.name)}${p.mins ? `<em>${mins(p.mins)}</em>` : ''}</button>`).join('')}</div>` : ''; };
    function aheadHTML() {
      const w = view(), t = T(), head = headHTML(w) + plansHTML();
      if (!E.groups().length && !E.items().length) return `${head}<p class="dd-none">Nothing to lay out yet. Write a project with a few steps, then come back to see which days it fits.</p>`;
      if (w === 'runway') return head + runway();
      if (w === 'days') return `${head}<div class="dd-ah">${trayHTML()}<div>${days(t, t + 20).filter((d) => E.cap(d) || E.load(d) || E.dayItems(d).length || dues(d)).map((d) => {
        const xs = E.dayItems(d), f = d === t ? E.todayOwn() : [], l = E.load(d), c = E.cap(d);
        return `<section class="dy${d === t ? ' today' : ''}${xs.length + f.length ? '' : ' empty'}" data-day="${d}"><header><h3>${near(d) < 2 ? cap1(E.name(d)) : dayFull(d).replace(/ \w+$/, '')}</h3><div class="lb${E.over(d) ? ' full' : ''}"><i style="width:${Math.min(100, c ? l / c * 100 : l ? 100 : 0)}%"></i></div>${roomHTML(d)}${dues(d)}</header><div class="in">${f.map((x) => fixed(x)).join('')}${xs.map((x) => block(x)).join('')}</div></section>`; }).join('')}</div></div>${KEYS}`;
      const mon = t - ((dow(t) + 6) % 7) + V.from * 7, ds = days(mon, mon + 6), wide = (d) => E.cap(d) || E.dayItems(d).length || dow(d) % 6;
      return `${head}<div class="dd-ah">${trayHTML()}<div class="wk" style="--u:${U}px;grid-template-columns:${ds.map((d) => (wide(d) ? 'minmax(96px,1fr)' : '46px')).join(' ')}">${ds.map((d) => {
        let sum = 0; const c = E.cap(d), bl = (x, f) => { const n = f ? x.size : E.onDay(x); sum += n; const st = `height:${Math.max(24, n * U - 4)}px`; return f ? fixed(x, st) : block(x, E.over(d) && sum > c + EPS && n ? ' over' : '', st); };
        return `<section class="col${d === t ? ' today' : ''}${d < t ? ' gone' : ''}" data-day="${d}"><header><b>${DOW[dow(d)]} ${dayNum(d)}</b>${c || E.load(d) ? roomHTML(d) : `<span class="rm"><span>off</span><button type="button" data-room="${d}:1" title="Work this day" aria-label="Work on ${dayFull(d)}">+</button></span>`}${dues(d)}</header><div class="well">${c ? `<div class="slot" style="height:${c * U}px" data-l="${d >= t && E.free(d) >= .5 ? `${P(E.free(d))} free` : ''}"></div>` : ''}${d === t ? E.todayOwn().map((x) => bl(x, true)).join('') : ''}${E.dayItems(d).map((x) => bl(x)).join('')}</div></section>`; }).join('')}</div></div>${KEYS}`;
    }
    // One line per deadline. Slack is thin, the stretch you can't give away is solid, the flag is the end.
    function runway() {
      const t = T(), G = E.groups(), far = Math.max(83, ...E.all().filter((x) => x.by != null && !E.isDone(x)).map((x) => Math.min(364, x.by - t + 14))), ds = days(t, t + far), last = ds[far], col = (d) => Math.max(0, d - t) + 1;
      const cols = ds.map((d) => (E.cap(d) || E.dayItems(d).length ? '31px' : '13px')).join(' '), max = Math.max((+host.settings().dayRoom || 5) + 1, ...ds.map((d) => E.load(d))), we = (d) => (dow(d) % 6 ? '' : ' we');
      const bar = (x, live) => `<div class="bk${live ? '' : ' dead'}${ghost(x)}${E.whenOf(x) > E.byOf(x) ? ' late' : ''}" ${live ? `tabindex="0" role="button" ${kd(x)} data-tip="${esc(x.name)}${reminder(x) ? '' : `, ${leftAmt(x)}`}" aria-label="${esc(`${tip(x)}, ${dayWord(x)}`)}"` : ''} style="height:${Math.max(6, Math.min(5, left(x)) * 7)}px"></div>`;
      const row = (g) => {
        const f = g.t && E.fits(g.t), v = g.t && E.verdict(g.t), warn = v && v.tone === 'warn', open = V.open.has(g.k), by = f && Math.min(f.by, last), un = f && f.need > EPS && f.by >= t, held = drag && drag.flag === g.k, at = new Map(); g.xs.forEach((x) => { const w = E.whenOf(x); if (w != null) { if (!at.has(w)) at.set(w, []); at.get(w).push(x); } });
        const lane = (cells, over) => `<div class="lane" style="grid-template-columns:${cols}">${over}${ds.map((d, i) => `<div class="c${we(d)}" data-day="${d}" style="grid-column:${i + 1}">${cells(d)}</div>`).join('')}</div>`, flagAt = f ? Math.max(t, f.by) : null;
        const marks = un ? `${f.start > t ? `<i class="air" style="grid-column:1/${col(Math.min(f.start, last + 1))}"></i>` : ''}${f.start <= last ? `<i class="must" style="grid-column:${col(f.start)}/${col(by) + 1}"></i>` : ''}` : '', lays = g.xs.filter((x) => E.whenOf(x) == null && left(x) > 0);
        return `<div class="rr${warn ? ' hot' : ''}" style="--h:${hue(g.doc)}"><div class="nm"><button type="button" class="tgc" data-row="${g.k}" aria-expanded="${open}" aria-label="${esc(g.name)}, steps">${CHEV}</button><span class="rn"><button type="button" class="nl" data-list="${g.k}" title="Open ${esc(g.name)}">${esc(g.name)}</button><small class="${v ? v.tone : ''}">${v ? esc(v.text) : `${P(g.xs.reduce((a, x) => a + left(x), 0))} left`}</small></span>${!f ? `<button type="button" class="dd-pill" data-due="${g.k}">Set a due date</button>` : lays.length && f.by >= t ? `<button type="button" class="dd-pill" data-lay="${g.k}">${lays.length > 1 ? 'Lay it out' : 'Find a day'}</button>` : ''}</div>
          ${lane((d) => `${(at.get(d) || []).map((x) => bar(x, !open)).join('')}${flagAt === d ? `<button type="button" class="fl${held ? ' on' : ''}" data-flag="${g.k}" aria-label="${esc(g.name)}, due ${dayFull(f.by)}. Arrow keys move it">${FLAG}<span>${held ? `${DOW[dow(d)]} ${dayNum(d)}, ${esc(v.text)}` : f.by < t ? E.name(f.by) : dayNum(d)}</span></button>` : ''}${!f ? `<button type="button" class="plant" tabindex="-1" data-plant="${g.k}:${d}" aria-label="${esc(g.name)} due ${dayFull(d)}"><u></u>${FLAG}<span>due ${E.name(d)}</span></button>` : ''}`, marks + (f ? `<button type="button" class="far" data-far="${g.k}" tabindex="-1">${FLAG}${E.name(f.by)} ›</button>` : ''))}</div>${
          open ? g.xs.map((x) => { const w = E.whenOf(x); return `<div class="rr sub" style="--h:${hue(g.doc)}"><div class="nm"><span>${esc(x.name)}</span><em>${reminder(x) ? '' : leftAmt(x)}</em><small>${w == null ? 'no day' : w < t ? `since ${E.name(w)}` : ''}</small></div>${lane((d) => (w === d ? bar(x, true) : `<button type="button" class="put" tabindex="-1" data-put="${x.id}:${d}" aria-label="${esc(x.name)} on ${dayFull(d)}"></button>`), '')}</div>`; }).join('') : ''}`;
      };
      const loadBar = (d) => { const mine = d === t ? E.todayOwn().reduce((a, x) => a + x.size, 0) : 0, by = new Map(), seg = (n, c) => `<s style="height:${n / max * 100}%;${c}"></s>`; E.dayItems(d).forEach((x) => by.set(x.doc, (by.get(x.doc) || 0) + E.onDay(x))); return (mine ? seg(mine, '') : '') + [...by].map(([doc, n]) => seg(n, `--h:${hue(doc)};background:hsl(var(--h) 50% 58%)`)).join(''); };
      const due = G.filter((g) => g.t), none = G.filter((g) => !g.t);
      return `<div class="rw" tabindex="-1"><div class="rr rtop"><div class="nm"><span>Each day, against what it holds</span><button type="button" class="dd-pill tod" data-do="now" title="Back to today  T">‹ Today</button></div><div class="lane" style="grid-template-columns:${cols}">${ds.map((d) => `<div class="hd${we(d)}${d === t ? ' today' : ''}${E.over(d) ? ' full' : ''}" data-hd="${d}" title="${dayFull(d)}: ${E.cap(d) ? `${p1(E.load(d))} of ${P(E.cap(d))}` : 'day off'}"><div class="ld">${loadBar(d)}${E.cap(d) ? `<u style="bottom:${E.cap(d) / max * 100}%"></u>` : ''}</div>${we(d) && !E.dayItems(d).length && !E.cap(d) ? '<b>&nbsp;</b>' : `<b>${dayNum(d) === 1 && d !== t ? dayMon(d) : dayNum(d)}</b><small>${d === t ? 'today' : DOW[dow(d)][0]}</small>`}</div>`).join('')}</div></div>
        ${due.map(row).join('')}${none.length ? `<h4>No deadline</h4>${none.map(row).join('')}` : ''}</div>
        <p class="dd-key rk"><span><i class="k1"></i>has a day</span><span><i class="k2"></i>slack</span><span><i class="k3"></i>start here at the latest</span><span>${FLAG}due, drag to move</span></p>`;
    }
    // Deadlines past the right edge leave a small flag there, and "Today" shows once today has scrolled away.
    const nmW = () => { const n = $('.rw .nm'); return n ? n.offsetWidth : 252; };
    function edges() {
      const w = $('.rw'); if (!w) return; const b = w.getBoundingClientRect(); w.classList.toggle('moved', w.scrollLeft > 20);
      $$('.far', w).forEach((e) => { const f = $(`[data-flag="${e.dataset.far}"]`, w); e.classList.toggle('on', !!f && !(drag && drag.flag) && f.getBoundingClientRect().left > b.right - 24); });
    }
    const slide = (x) => { const w = $('.rw'); if (w) w.scrollTo({ left: Math.max(0, x), behavior: calm() ? 'auto' : 'smooth' }); };

    // ─── Drawing. What had the focus gets it back, blocks glide to where they went. ───
    const MARKS = ['data-id', 'data-flag', 'data-arr', 'data-list', 'data-row', 'data-tg', 'data-ahead', 'data-lay', 'data-due', 'data-room', 'data-wk', 'data-do', 'data-plan'];
    function keyOf(box) { const a = document.activeElement; if (!a || !box || !box.contains(a)) return null; for (let n = a; n && n !== box; n = n.parentElement) for (const m of MARKS) if (n.hasAttribute(m)) return [m, n.getAttribute(m)]; return null; }
    function drawAhead() {
      if (!el) return; const h = aheadHTML(); if (h === lastAhead) return;
      const k = keyOf(el), strip = $('.rw'), at = strip && [strip.scrollLeft, strip.scrollTop], was = new Map($$('.bk[data-id]').map((b) => [b.dataset.id, b.getBoundingClientRect()]));
      const had = lastAhead; lastAhead = h; el.innerHTML = h; el.dataset.view = view();
      const w = $('.rw'); if (w) { if (at) [w.scrollLeft, w.scrollTop] = at; w.addEventListener('scroll', edges, { passive: true }); edges(); }
      const f = (k && $(`[${k[0]}="${CSS.escape(k[1])}"]`)) || null; if (f) { f.focus({ preventScroll: true }); if (w && k[0] === 'data-id') f.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
      if (had && !calm()) $$('.bk[data-id]').forEach((b) => { const a = was.get(b.dataset.id); if (!a || !b.animate) return; const n = b.getBoundingClientRect(), dx = a.left - n.left, dy = a.top - n.top; if (dx || dy) b.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }], { duration: 240, easing: 'cubic-bezier(.2,.8,.2,1)' }); });
    }
    // Something changed: draw what's on screen again. Cheap when nothing did.
    function draw() { if (drag && drag.fly) return; E.index(); drawAhead(); drawArr(); drawLay(); if (pick && !pick.inline) readPick(); }

    function moveTo(id, d) {
      V.cur = id; if (E.plan && E.plan.map.has(id)) { if (d != null) E.move(id, d); return draw(); }
      change(() => write([{ id, set: { when: d } }])); draw(); const b = $(`.bk[data-id="${id}"]`); if (b) b.focus({ preventScroll: true });
    }
    // Onto a plan: it gives up its day, and one ⌘Z brings both back.
    function toPlan(id, i) {
      const x = E.X(id); if (!x || (E.plan && E.plan.map.has(id))) return draw(); const { doc, line, key, when } = x;
      // A line already on a plan moves, so its day goes first (and comes back if it can't move).
      if (doc.kind === 'plan') { change(() => { const day = (d) => write([{ id, set: { when: d } }]); if (when != null) day(null); if (!host.toPlan(doc.id, line, i) && when != null) day(when); }); return draw(); }
      change(() => { if (!host.toPlan(doc.id, line, i)) return; E.index(); const y = E.at(doc.id, line); if (!y || y.key !== key) return; const own = y.slot && E.at(...y.slot), L = [y, own].filter((z) => z && z.when != null); /* its own day, and one on its line in the list */ if (L.length) write(L.map((z) => ({ id: z.id, set: { when: null } }))); }); draw();
    }
    const setDue = (id, d) => { change(() => write([{ id, set: { by: d } }])); draw(); const f = $(`[data-flag="${id}"]`); if (f) f.focus({ preventScroll: true }); };
    const openList = (k) => { const x = E.X(k); if (x) host.open(x.doc, x.whole ? null : x.line, x.key); };
    function blockKey(e, b) {
      const id = b.dataset.id, x = E.X(id), all = $$('.bk[data-id]'), i = all.indexOf(b), k = e.key; if (!x) return false; const d = E.whenOf(x), t = T();
      if (k === 'ArrowUp' || k === 'ArrowDown') { const n = all[i + (k === 'ArrowDown' ? 1 : -1)]; if (n) { V.cur = n.dataset.id; n.focus(); } return true; }
      if (k === 'ArrowLeft' || k === 'ArrowRight') { const s = k === 'ArrowRight' ? 1 : -1; let n = d == null || d < t ? t : d + s; if (days(t, t + 30).some((y) => E.cap(y) > 0)) while (!E.cap(n) && n > t && !e.shiftKey) n += s; moveTo(id, Math.max(t, n)); return true; }
      if (k === '!') return openPick([id], { anchor: b.getBoundingClientRect() });
      if (/^s$/i.test(k)) { moveTo(id, E.soon(left(x), new Set([id]))); return true; }
      if (k === 'Backspace' || k === 'Delete') { moveTo(id, null); return true; }
      if (k === 'Enter' && !E.plan) { openList(id); return true; }
      return false;
    }
    // Every key goes through here first (the app's own handlers come after). True when it was ours.
    function key(e) {
      if (drag && e.key === 'Escape') { endDrag(false); return true; }
      if (pick) { if (pickKey(e)) return true; if (!pick || !pick.inline) return false; return false; }
      const a = e.target && e.target.closest ? e.target : document.body, mod = e.metaKey || e.ctrlKey, ours = (el && (el.contains(a) || a === document.body)) || (arrEl && arrEl.contains(a)) || lay.contains(a);
      const text = a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable;
      if (E.plan && !mod) {
        if (e.key === 'Escape') { dropLay(); return true; }
        if (!text && e.key === 'Enter' && !a.closest('[data-pace],[data-do="drop"]')) { if (E.plan.map.size) keep(); return true; }
        if (!text && /^Arrow(Left|Right)$/.test(e.key) && !a.closest('.bk')) { const n = PACES[PACES.indexOf(E.plan.pace) + (e.key === 'ArrowRight' ? 1 : -1)]; if (n) pace(n); return true; }
      }
      if (!ours || text) return false;
      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z') return undo();
      if (mod || e.altKey) return false;
      let t; if (arrEl && (t = a.closest('.dd-g')) && a === t) return arrKey(e, t);
      if (!el) return false;
      if ((t = a.closest('[data-flag]'))) {
        const x = E.X(t.dataset.flag), s = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
        if (s && x) { setDue(x.id, Math.max(T(), x.by + s)); return true; }
        if ((e.key === 'Backspace' || e.key === 'Delete') && x) { change(() => write([{ id: x.id, set: { by: null } }])); draw(); return true; }
        if (e.key === '!' && x) return openPick([x.id], { anchor: t.getBoundingClientRect(), q: dueQ(x) });
      }
      if ((t = a.closest('.bk[data-id]')) && blockKey(e, t)) return true;
      if (/^t$/i.test(e.key) && view() === 'runway') { slide(0); return true; }
      if (/^[123]$/.test(e.key)) { V.view = VIEWS[e.key - 1][0]; draw(); return true; }
      if (/^Arrow/.test(e.key) && (a === document.body || a === el)) { const b = $(`.bk[data-id="${V.cur}"]`) || $('.bk[data-id]'); if (b) { b.focus(); return true; } }
      return false;
    }
    const dueQ = (x) => (x.by == null ? '' : (x.whole ? '' : 'by ') + E.typed(x.by));

    // ─── Pointer: a flag slides, a block moves like a card ───
    let pullT = null;
    function pull() {
      if (pullT) return; pullT = setInterval(() => {
        const w = $('.rw'); if (!drag) { clearInterval(pullT); pullT = null; return; } if (!w || !(drag.on || drag.fly)) return;
        const b = w.getBoundingClientRect(), v = drag.px > b.right - 36 ? 1 : drag.px < b.left + nmW() + 30 && w.scrollLeft ? -1 : 0; if (!v) return;
        w.scrollLeft += v * 14; if (drag.flag) dragFlag();
      }, 30);
    }
    function dragFlag() {
      const L = $$('.rtop .hd'), w = $('.rw'); if (!L.length) return; const px = Math.max(drag.px, w.getBoundingClientRect().left + nmW() + 2), i = L.findIndex((h) => px < h.getBoundingClientRect().right), d = T() + (i < 0 ? L.length - 1 : i);
      if (drag.on && drag.d === d) return; drag.on = true; drag.d = d; write([{ id: drag.flag, set: { by: d } }]); drawAhead();
    }
    function onDown(e) {
      if (e.button !== 0 || e.target.closest('[data-plant]')) return; const f = e.target.closest('[data-flag]'), b = e.target.closest('.bk[data-id]');
      if (f) { e.preventDefault(); drag = { flag: f.dataset.flag, x: e.clientX, y: e.clientY, before: shot(), was: E.X(f.dataset.flag).by }; f.focus({ preventScroll: true }); }
      else if (b) { if (e.pointerType !== 'mouse') { const sx = e.clientX, sy = e.clientY; clearTimeout(onDown.t); onDown.t = setTimeout(() => { drag = { bk: b, id: b.dataset.id, x: sx, y: sy, touch: true }; lift({ clientX: sx, clientY: sy }); }, 260); onDown.at = [sx, sy]; return; } drag = { bk: b, id: b.dataset.id, x: e.clientX, y: e.clientY }; }
    }
    function lift(e) {
      const b = drag.bk.getBoundingClientRect(); drag.fly = drag.bk.cloneNode(true); ['data-id', 'tabindex'].forEach((a) => drag.fly.removeAttribute(a)); drag.fly.classList.add('fly'); const box = document.createElement('div'); box.className = 'dd dd-fly'; box.append(drag.fly); drag.box = box;
      drag.fly.innerHTML = `<span>${esc(E.X(drag.id).name)}</span>`; Object.assign(drag.fly.style, { width: `${Math.max(120, b.width)}px`, height: `${Math.max(26, Math.min(160, b.height))}px` }); drag.dx = Math.min(60, drag.x - b.left); drag.dy = Math.min(40, drag.y - b.top); document.body.append(box); drag.bk.classList.add('lift'); drag.fly.style.left = `${e.clientX - drag.dx}px`; drag.fly.style.top = `${e.clientY - drag.dy}px`;
    }
    function onMove(e) {
      if (!drag) { if (onDown.at && Math.hypot(e.clientX - onDown.at[0], e.clientY - onDown.at[1]) > 8) { clearTimeout(onDown.t); onDown.at = null; } return; }
      drag.px = e.clientX; drag.py = e.clientY; pull();
      if (drag.flag) { if (!drag.on && Math.abs(e.clientX - drag.x) < 4) return; return dragFlag(); }
      if (!drag.fly) { if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return; lift(e); }
      drag.fly.style.left = `${e.clientX - drag.dx}px`; drag.fly.style.top = `${e.clientY - drag.dy}px`;
      const o = document.elementFromPoint(e.clientX, e.clientY), t = o && el && el.contains(o) ? o.closest('[data-day],[data-plan]') : null; $$('.drop').forEach((x) => x !== t && x.classList.remove('drop')); if (t) t.classList.add('drop'); drag.to = t;
    }
    function endDrag(ok) {
      clearTimeout(onDown.t); onDown.at = null; const g = drag; drag = null; if (!g) return;
      if (g.flag) {
        if (g.on) { const d = g.d; write([{ id: g.flag, set: { by: g.was } }]); if (ok && d !== g.was) change(() => write([{ id: g.flag, set: { by: d } }])); draw(); }
        const f = $(`[data-flag="${g.flag}"]`); if (f) { f.focus({ preventScroll: true }); if (!g.on && ok) openPick([g.flag], { anchor: f.getBoundingClientRect(), q: dueQ(E.X(g.flag)) }); }
      } else if (g.fly) { g.box.remove(); g.bk.classList.remove('lift'); $$('.drop').forEach((x) => x.classList.remove('drop')); if (ok && g.to && g.to.dataset.plan) toPlan(g.id, +g.to.dataset.plan); else if (ok && g.to) { const d = g.to.dataset.day === 'none' ? null : +g.to.dataset.day; if (d == null || d >= T()) moveTo(g.id, d); } else draw(); g.bk._moved = true; }
      else { V.cur = g.id; if (g.bk.isConnected) g.bk.focus({ preventScroll: true }); }
    }
    addEventListener('pointermove', onMove); addEventListener('pointerup', () => endDrag(true)); addEventListener('pointercancel', () => endDrag(false));
    addEventListener('touchmove', (e) => { if (drag && drag.touch) e.preventDefault(); }, { passive: false });
    addEventListener('pointerdown', (e) => { if (pick && !pop.contains(e.target)) closePick(); }, true);
    addEventListener('resize', () => { if (pick) placePick(); edges(); });

    function onClick(e) {
      const q = (s) => e.target.closest(s); let b;
      if ((b = q('[data-lay]'))) startLay(b.dataset.lay);
      else if ((b = q('[data-ahead]'))) { V.view = b.dataset.ahead; draw(); }
      else if ((b = q('[data-plan]'))) host.openPlan(+b.dataset.plan);
      else if ((b = q('[data-tg]'))) { const k = `t${b.dataset.tg}`; if (!V.open.delete(k)) V.open.add(k); draw(); }
      else if ((b = q('[data-row]'))) { if (!V.open.delete(b.dataset.row)) V.open.add(b.dataset.row); draw(); }
      else if ((b = q('[data-list]'))) openList(b.dataset.list);
      else if ((b = q('[data-due]'))) openPick([b.dataset.due], { anchor: b.getBoundingClientRect(), q: E.X(b.dataset.due).whole ? dueQ(E.X(b.dataset.due)) : 'by ' });
      else if ((b = q('[data-plant]'))) { const i = b.dataset.plant.lastIndexOf(':'), k = b.dataset.plant.slice(0, i), d = +b.dataset.plant.slice(i + 1); setDue(k, d); host.say(`${E.X(k).name} is due ${dayFull(d)}`, 'Undo', undo); }
      else if ((b = q('[data-far]'))) { const f = $(`[data-flag="${b.dataset.far}"]`), w = $('.rw'); slide(w.scrollLeft + f.getBoundingClientRect().left - w.getBoundingClientRect().left - nmW() - (w.clientWidth - nmW()) * .6); }
      else if ((b = q('[data-put]'))) { const [id, d] = b.dataset.put.split(':'); moveTo(id, +d); }
      else if ((b = q('[data-wk]'))) { V.from = b.dataset.wk === '0' ? 0 : Math.max(0, V.from + +b.dataset.wk); draw(); }
      else if ((b = q('[data-room]'))) { const [d, n] = b.dataset.room.split(':').map(Number); change(() => { const on = { ...(host.settings().roomOn || {}) }, was = E.cap(d), to = Math.max(0, was + n); for (const k of Object.keys(on)) if (k < iso(T())) delete on[k]; on[iso(d)] = to; host.set({ roomOn: on }); }); draw(); }
      else if ((b = q('[data-arr-do]'))) arrDo(b.closest('.dd-g').dataset.arr, b.dataset.arrDo);
      else if ((b = q('.dd-g'))) b.focus();
      else if ((b = q('[data-do]'))) { const k = b.dataset.do; if (k === 'now') slide(0); else if (k === 'takeall') takeAll(); else if (k === 'def') { host.set({ aheadView: view() }); draw(); host.say('Ahead opens here now. It’s in Settings too.'); } }
      else return; e.stopPropagation();
    }
    const onDbl = (e) => { const b = e.target.closest('.bk[data-id]'); if (b && !E.plan) openList(b.dataset.id); };
    // On a touch screen a tap on a block opens the picker: there's no keyboard to press `!` on.
    const onTap = (e) => { const b = e.pointerType && e.pointerType !== 'mouse' && e.target.closest('.bk[data-id]'); if (!b) return; if (b._moved) { b._moved = false; return; } openPick([b.dataset.id], { anchor: b.getBoundingClientRect() }); };
    return {
      E, draw, key, undo, startLay, open: openPick, close: closePick, isOpen: () => !!pick, drop: dropLay,
      /** Shows Ahead in `box`, or nowhere (null). */
      ahead(box) {
        if (box === el) return; if (el) { el.removeEventListener('click', onClick); el.removeEventListener('pointerdown', onDown); el.removeEventListener('dblclick', onDbl); el.removeEventListener('click', onTap); el.innerHTML = ''; closePick(); if (E.plan) E.drop(); }
        el = box; lastAhead = ''; if (!el) return drawLay(); el.classList.add('dd', 'dd-ahead'); el.addEventListener('click', onClick); el.addEventListener('click', onTap); el.addEventListener('pointerdown', onDown); el.addEventListener('dblclick', onDbl); draw();
      },
      /** What came due, in `box`, while `on`. */
      arrivals(box, on) {
        if (box !== arrEl) { if (arrEl) arrEl.removeEventListener('click', onClick); arrEl = box; lastArr = ''; if (box) { box.classList.add('dd'); box.addEventListener('click', onClick); } }
        arrFor = on ? 'on' : ''; if (arrEl) { E.index(); drawArr(); }
      },
      focusArrivals: () => { const g = $('.dd-g', arrEl); if (g) g.focus(); return !!g; },
      // A date being typed in a line. `id`: the line, as the engine has it without the words being typed.
      typing(id, q, inline) { if (pick && pick.inline && pick.ids[0] === id) { pick.inline = inline; if (pick.q !== q) { pick.q = q; pick.hover = null; readPick(); } placePick(); } else openPick([id], { inline, q }); },
      inline: () => !!(pick && pick.inline), dueQ, FLAG,
    };
  }
  const api = { make };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.DynaDatesUI = api;
})(typeof self !== 'undefined' ? self : globalThis);
