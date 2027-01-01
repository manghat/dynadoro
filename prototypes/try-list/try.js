// Throwaway. Ticks are read off the app's saved state, which is enough to try the feel; the real thing would be
// told at the moments listed in docs/handoff/30-try-list.REPORT.md.
(() => {
  const LISTS = {
    day: ['Things to try', 'Today', [
      ['write', 'Write something you’ll do today, like <code>Reply to Sam - 10</code>'],
      ['start', 'With the caret on it, press <kbd>⌘↵</kbd> to start'],
      ['done', 'Check it off before its time is up: <kbd>⌘D</kbd>'],
      ['turn', 'Press on a number and drag up or down'],
      ['panel', 'Close this window, then press <kbd>⌃⌥Space</kbd>'],
    ]],
    project: ['Things to try in a project', 'Launch', [
      ['split', 'Give a step more than 4, like <code>Build - 5</code>, then click <code>split</code>'],
      ['dot', 'Click a dot to log a pomodoro'],
      ['plan', 'Plan a step for today: <kbd>⇧⌘T</kbd>'],
      ['open', 'Click the bullet beside a line to open it. <kbd>⌘[</kbd> comes back'],
    ]],
  };
  const q = window.__q, did = new Set(q.did.split(',')), el = document.createElement('div'); el.className = 'try';
  document.querySelector('#side .side-foot').before(el);
  if (q.theme) setTimeout(() => { document.documentElement.dataset.theme = q.theme; }, 300);
  let show = q.show, first = null, wasNum = '';
  const go = (name) => [...document.querySelectorAll('#sideTree .sr')].find((r) => r.textContent.includes(name))?.click();
  function draw() {
    if (show === 'offer') { el.innerHTML = '<div class="try-say">New: folders for your pages. <button data-see>Things to try</button></div><div class="try-h" style="display:none"></div>'; return; }
    const l = LISTS[show]; if (!l) { el.remove(); return; }
    el.innerHTML = `<div class="try-h"><span>${l[0]}</span><button data-x title="Put away" aria-label="Put away">✕</button></div>${l[2].map(([k, t]) => `<button class="try-i${did.has(k) ? ' did' : ''}" data-k="${k}"><i></i><span>${t}</span></button>`).join('')}`;
  }
  const tick = (k) => { if (!did.has(k)) { did.add(k); draw(); } };
  el.addEventListener('mousedown', (e) => e.preventDefault()); // the caret stays on your line
  el.addEventListener('click', (e) => {
    if (e.target.closest('[data-x]')) { show = ''; draw(); } else if (e.target.closest('[data-see]')) { show = 'project'; draw(); }
    else if (e.target.closest('[data-k]')) go(LISTS[show][1]);
  });
  const nums = (d) => d.text.split('\n').filter((x) => / - \d/.test(x));
  addEventListener('kept', (e) => {
    const s = JSON.parse(e.detail), plan = s.docs.find((d) => d.kind === 'plan'), proj = s.docs.find((d) => d.kind === 'project');
    if (!first) { first = { n: nums(plan).length, text: proj.text, plan: plan.text }; return; }
    if (nums(plan).length > first.n) tick('write');
    if (s.run) tick('start');
    if (s.wins.n) tick('done');
    if (document.body.classList.contains('lg-dialing')) tick('turn');
    if (/\n\s{2,}.* - \d/.test(proj.text) && proj.text !== first.text) tick('split');
    if (Object.values(proj.progress).some(Boolean)) tick('dot');
    if (s.docs.some((d) => d.kind === 'plan' && d.text.includes('[['))) tick('plan');
    if (proj.zoom) tick('open');
  });
  addEventListener('keydown', (e) => { if (e.ctrlKey && e.altKey && e.code === 'Space') tick('panel'); });
  draw(); if (show === 'project') setTimeout(() => go('Launch'), 200);
})();
