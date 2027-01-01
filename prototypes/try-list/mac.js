// The Mac app's page. What was done is read off its saved state, so web/ isn't touched; the real thing is told (report, section 5).
(() => {
  const $ = (s) => document.querySelector(s), as = window.__as, el = document.createElement('div'); el.className = 'try';
  $('#side .side-foot').before(el);
  let S = null, was = null, page = '', typed = 0, dialed = false, jumped = false;
  const empty = () => { const d = S && S.docs.find((x) => x.id === S.current); return d && !d.text.trim(); };
  const say = (t) => { let n = $('#note'); if (!n) { n = document.createElement('div'); n.id = 'note'; n.className = 'toast'; document.body.append(n); } n.innerHTML = '<div class="note-in"><span></span></div>'; n.querySelector('span').textContent = t; n.classList.add('on'); setTimeout(() => n.classList.remove('on'), 3200); };
  const sized = (d) => d.text.split('\n').filter((x) => /\S\s+[-–:]\s+\d/.test(x)).length, plans = (s) => s.docs.filter((d) => d.kind === 'plan'), projects = (s) => s.docs.filter((d) => d.kind === 'project');
  const nested = (s) => projects(s).reduce((n, d) => n + d.text.split('\n').filter((x, i, a) => /^\s+\S.*\s[-–:]\s+\d/.test(x) || (/^\s+$/.test(x) && i && a[i - 1].trim())).length, 0);
  const sum = (o) => Object.values(o || {}).reduce((a, b) => a + b, 0), links = (s) => plans(s).reduce((n, d) => n + d.text.split('[[').length - 1, 0);
  const T = makeTry({ el, say,
    busy: () => !!(S && S.run && /running|paused/.test(S.run.phase)) || Date.now() - typed < 1200 || (empty() && as !== 'folders'),
    go(k, list) {
      const kind = list === 'day' ? 'plan' : list === 'project' ? 'project' : '';
      const cur = S.docs.find((d) => d.id === S.current), to = kind && cur.kind !== kind ? S.docs.find((d) => d.kind === kind) : null;
      if (kind && cur.kind !== kind && !to) { const b = $('#sideHead [data-side=new]'); tryGlow(b); return say(`There’s no ${kind} yet. Make one with +`); }
      if (to) $(`#sideTree .sr[data-n="${to.id}"]`)?.click();
      setTimeout(() => {
        const row = (e) => e && (e.closest('.ans-row') || e);
        const at = { write: () => $('#ledger .lg-mirror .ln:last-child'), start: () => $('#docSum .ds-go'), done: () => $('#ledger .ans-row.now') || $('#docSum .ds-go'), turn: () => $('#ledger .hl-num'), split: () => $('#ledger .a-split'), dot: () => $('#ledger .dot'), plan: () => row($('#ledger .a-for')), open: () => $('#ledger .lg-bul'), jump: () => $('.side-jump'), folder: () => $('#sideHead [data-side=new]'), into: () => $('#sideTree .sr.folder') || $('#sideTree .sr'), pin: () => $('#sidePins') }[k];
        if (kind) $('#ledger .lg-mirror').focus({ preventScroll: true });
        if (k === 'panel') return say('The window closes, and ⌃⌥Space brings your page back from anywhere.');
        tryGlow(at && at());
      }, 120);
    } });
  window.__try = T;
  function moment() { // a page was opened
    const d = S.docs.find((x) => x.id === S.current); T.leave(); if (!d) return;
    if (as === 'new' || as === 'project') T.visit(d.kind === 'project' ? 'project' : T.did.size || T.open ? '' : 'day');
  }
  addEventListener('kept', (e) => {
    was = S; S = JSON.parse(e.detail);
    if (!was) { page = S.current; if (as === 'new') T.visit('day'); if (as === 'update') T.offer('folders'); return; }
    const a = was, s = S, old = (d) => a.docs.find((x) => x.id === d.id);
    if (plans(s).some((d) => old(d) && sized(d) > sized(old(d))) && links(s) === links(a)) { const n = ++pend; (function soon() { setTimeout(() => (n !== pend ? 0 : Date.now() - typed < 1200 ? soon() : T.tick('write')), 300); })(); }
    if (s.run && (!a.run || a.run.startedAt !== s.run.startedAt)) T.tick('start');
    if (s.wins.n > ((a.wins || {}).n || 0)) T.tick('done');
    if (dialed && s.docs.some((d) => old(d) && old(d).text !== d.text)) { dialed = false; T.tick('turn'); }
    if (nested(s) > nested(a)) T.tick('split');
    if (!s.run && projects(s).some((d) => old(d) && sum(d.progress) > sum(old(d).progress))) T.tick('dot');
    if (links(s) > links(a)) T.tick('plan');
    if (s.docs.some((d) => d.zoom && old(d) && !old(d).zoom)) T.tick('open');
    if (jumped && s.current !== a.current) { jumped = false; T.tick('jump'); }
    if ((s.folders || []).length > (a.folders || []).length) T.tick('folder');
    if (s.docs.some((d) => d.dir && old(d) && old(d).dir !== d.dir)) T.tick('into');
    if (s.settings.pins && s.settings.pins.some((p) => !(a.settings.pins || plans(a).map((d) => d.id)).includes(p))) T.tick('pin');
    if (as === 'folders' && s.docs.length >= 8 && a.docs.length < 8) T.visit('folders');
    if (s.current !== page) { page = s.current; moment(); }
  });
  let pend = 0;
  document.addEventListener('beforeinput', () => { typed = Date.now(); }, true);
  document.addEventListener('input', (e) => { typed = Date.now(); if (e.target.id === 'sideJump' && e.target.value) jumped = true; }, true);
  new MutationObserver(() => { if (document.body.classList.contains('lg-dialing')) dialed = true; }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  // ⌃⌥Space belongs to the installed app, so this page sees the two keys and then loses the window, or sees Space.
  let held = 0; addEventListener('keydown', (e) => { if (e.ctrlKey && e.altKey) { held = Date.now(); if (e.code === 'Space') T.tick('panel'); } }, true);
  addEventListener('blur', () => { if (Date.now() - held < 1500) T.tick('panel'); });
  // The way back, at the top of the "?" guide.
  new MutationObserver(() => { const h = $('#guidePanel .g-head'); if (!h || h.querySelector('.try-back')) return; const b = document.createElement('button'); b.className = 'try-back'; b.textContent = 'Things to try'; b.onclick = () => T.ask(as === 'folders' || as === 'update' ? 'folders' : S.docs.find((d) => d.id === S.current).kind === 'plan' ? 'day' : 'project'); h.querySelector('span').after(b); }).observe($('#guidePanel'), { childList: true, subtree: true });
  if (as === 'project') setTimeout(() => $('#sideTree .sr:nth-child(2)')?.click(), 300);
  tryBar({ new: 'New person', project: 'First project', folders: 'Folders', update: 'Updating' }[as], {
    new: 'The first launch. Do the things on the left. Then go to <b>Launch</b>: its own list only comes once this one is finished or put away. ✕ puts a list away, and the <b>?</b> by the title brings it back.',
    project: 'The first visit to a project. Your browser may keep ⇧⌘T for itself: then use the calendar button that shows when you point at a step.',
    folders: 'Seven pages, and no list. Make an eighth with <b>+</b> beside Pages, and the list comes. In some browsers ⌥⌘N is taken: + makes folders too.',
    update: 'Someone with many pages has just updated. They get one line, once. Open it, or put it away.' }[as]);
})();
