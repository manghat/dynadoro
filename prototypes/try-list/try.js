// How a list behaves, the same for every experience (report, section 4). The page it's on says what happened:
//   visit(list)  its moment came: it opens, unless another list is open. During a run or mid-sentence it waits.
//   tick(item)   something was done, however it was done. Counts before the list shows, too.
//   offer(list)  the one line someone updating sees.   ask(list)  brought back from "?".
function makeTry({ el, phone, busy = () => false, go = () => {}, say = () => {}, skip = () => false, onShut = () => {} }) {
  const lists = finalLists(), did = new Set(), away = new Set(); let open = null, offered = null, due = null;
  const wordsOf = (i) => (phone ? i.phone : i.words);
  const itemsOf = (l) => l.items.filter((i) => !i.off && wordsOf(i) && !skip(i)), left = (l) => itemsOf(l).filter((i) => !did.has(i.id)).length, by = (id) => lists.find((l) => l.id === id);
  function draw() {
    const l = open || offered; el.hidden = !l; el.classList.toggle('offer', !open && !!offered); if (!l) { el.innerHTML = ''; return; }
    const x = '<button class="try-x" data-x title="Put away" aria-label="Put away">✕</button>';
    el.innerHTML = open
      ? `<div class="try-h"><span>${tryHTML(l.title)}</span>${x}</div>${itemsOf(l).map((i) => `<button class="try-i${did.has(i.id) ? ' did' : ''}" data-k="${i.id}" aria-label="${did.has(i.id) ? 'Done: ' : ''}${wordsOf(i).replace(/[`{}"]/g, '')}"><i></i><span>${tryHTML(wordsOf(i))}</span></button>`).join('')}`
      : `<div class="try-h"><span class="try-say">${tryHTML(l.offer)} <button data-see>Things to try</button></span>${x}</div>`;
  }
  function look() {
    if (!due || busy()) return; const l = due; due = null;
    if (left(l) >= Math.min(2, itemsOf(l).length)) { open = l; offered = null; draw(); } // with one left, it has nothing much to teach
  }
  const shut = () => open && !left(open); // finished: still shown until something else, or the next launch
  setInterval(look, 300);
  el.addEventListener('pointerdown', (e) => e.preventDefault()); el.addEventListener('mousedown', (e) => e.preventDefault()); // the caret stays where it was
  el.addEventListener('click', (e) => {
    if (e.target.closest('[data-see]')) { open = offered; offered = null; away.delete(open.id); return draw(); }
    if (e.target.closest('[data-x]')) { const l = open || offered, was = !!open; away.add(l.id); open = offered = null; draw(); if (was) say(phone ? 'It’s under “How this works” if you want it back.' : 'It’s under ? if you want it back.'); return onShut(l.id); }
    const b = e.target.closest('[data-k]'); if (b) go(b.dataset.k, open.id);
  });
  draw();
  return {
    visit(id) { const l = by(id); due = !l || away.has(id) || (open && !shut()) || (open && open.id === id) ? null : l; look(); },
    leave() { due = null; },
    offer(id) { if (!open && !away.has(id)) { offered = by(id); draw(); } },
    ask(id) { const l = by(id); if (!left(l)) itemsOf(l).forEach((i) => did.delete(i.id)); away.delete(id); due = null; open = l; offered = null; draw(); },
    tick(k) { if (did.has(k)) return; did.add(k); draw(); if (open && !left(open) && itemsOf(open).some((i) => i.id === k)) onShut(open.id); },
    draw, get open() { return open && open.id; }, did,
  };
}
// Point at the place for a moment.
function tryGlow(t) { if (!t) return; t.scrollIntoView({ block: 'nearest' }); t.classList.remove('try-glow'); void t.offsetWidth; t.classList.add('try-glow'); setTimeout(() => t.classList.remove('try-glow'), 1500); }
// The prototype's own bar: which experience, and what to do in it.
function tryBar(on, hint) {
  const P = [['New person', './'], ['First project', './?as=project'], ['Folders', './?as=folders'], ['Updating', './?as=update'], ['Phone', 'phone.html'], ['Dates', 'dates.html'], ['Ahead', 'dates.html?as=ahead'], ['Lists', 'lists.html']];
  const here = location.pathname.replace(/[^/]*$/, ''), b = document.createElement('div'); b.className = 'tb';
  b.innerHTML = `${hint ? `<p>${hint}</p>` : ''}<nav aria-label="Prototype">${P.map(([n, h]) => `<a href="${here}${h.replace('./', '')}"${n === on ? ' aria-current="page"' : ''}>${n}</a>`).join('')}<button data-again>Start over</button><button data-hint aria-label="Show or hide the note">▾</button></nav>`;
  b.addEventListener('click', (e) => { if (e.target.closest('[data-again]')) location.reload(); if (e.target.closest('[data-hint]')) b.classList.toggle('small'); });
  if (innerWidth < 500) b.classList.add('small');
  document.body.append(b);
}
