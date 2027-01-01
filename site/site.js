// The site's own small script. The planner on the front page is demo.js, built from demo.ts.
(() => {
  const $ = (s) => document.querySelector(s), $$ = (s) => document.querySelectorAll(s);

  // ─── Parts of the old front page that are now on the install page ───
  const moved = { '#get': '#mac', '#phone': '#iphone', '#install': '#iphone' }[location.hash];
  if (moved && $('.front')) return location.replace(`/install${moved}`);

  // ─── Sounds: the app's own files, fetched when played ───
  let audio = null;
  for (const b of $$('[data-snd]')) b.addEventListener('click', () => { audio?.pause(); audio = new Audio(`/app/sounds/bowl-${b.dataset.snd}.m4a`); audio.volume = .8; audio.play().catch(() => {}); });

  // ─── One square: 25 minutes in 25 seconds, once it's pressed ───
  const one = $('#one');
  if (one) {
    const clock = one.querySelector('b'); let from = null;
    const set = (p) => {
      const s = Math.round(1500 * (1 - p)); one.style.setProperty('--p', p); one.classList.toggle('low', p > .24); one.classList.toggle('high', p > .9);
      clock.textContent = s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : 'Break.';
    };
    const beat = (t) => { from ??= t; const p = Math.min(1, (t - from) / 25000); set(p); if (p < 1) requestAnimationFrame(beat); else from = null; };
    let going = false; one.addEventListener('click', () => { if (going && from != null) return; going = true; from = null; requestAnimationFrame(beat); });
    set(.32);
  }

  // ─── Copy ───
  if (navigator.clipboard) for (const b of $$('[data-copy]')) {
    b.hidden = false;
    b.addEventListener('click', () => navigator.clipboard.writeText(b.previousElementSibling.textContent).then(() => { b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Copy'; }, 1600); }, () => {}));
  }
})();
