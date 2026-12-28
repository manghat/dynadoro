// The front page's own small script. The live pages (demo.js, built from demo.ts) are fetched only when one is near.
(() => {
  const $ = (s) => document.querySelector(s), root = document.documentElement;

  // ─── What this device is: a phone sees its own steps, a keyboard its own keys ───
  const ua = navigator.userAgent, ios = /iP(hone|ad|od)/.test(ua) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1), android = /Android/.test(ua);
  if (ios || android) root.dataset.os = ios ? 'ios' : 'android';
  else if (!/Mac/.test(navigator.platform)) {
    for (const k of document.querySelectorAll('#keylist kbd')) k.textContent = k.textContent.replace(/^(⇧?)⌘(.+)$/, (_, s, x) => `Ctrl+${s ? 'Shift+' : ''}${x === '↵' ? 'Enter' : x}`);
  }

  // ─── The headline is a running line: two minutes, about what this page takes to read ───
  const line = $('.hero .line'), pill = $('#pill');
  if (line) {
    const t0 = performance.now(), all = 120;
    const beat = () => {
      const s = Math.max(0, Math.ceil(all - (performance.now() - t0) / 1000));
      pill.textContent = s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '✓';
      line.style.setProperty('--p', 1 - s / all); line.classList.toggle('did', !s);
      if (s) setTimeout(beat, 1000);
    };
    beat();
  }

  // ─── The live pages ───
  const pages = document.querySelectorAll('[data-page]');
  if (pages.length && 'IntersectionObserver' in window) {
    const near = new IntersectionObserver((xs) => {
      if (!xs.some((x) => x.isIntersecting)) return;
      near.disconnect();
      // Without it the pages are still there to read, only not answered.
      import('/demo.js').catch(() => {});
    }, { rootMargin: '200px' });
    const watch = () => pages.forEach((p) => near.observe(p));
    if (document.readyState === 'complete') watch(); else addEventListener('load', watch, { once: true });
  }

  // ─── Sounds: the app's own files, fetched when played ───
  let audio = null, on = null;
  const quiet = () => { audio?.pause(); on?.setAttribute('aria-pressed', 'false'); on = null; };
  for (const b of document.querySelectorAll('[data-snd]')) {
    b.setAttribute('aria-pressed', 'false'); b.setAttribute('aria-label', `Play ${b.parentElement.firstElementChild.textContent}, ${b.textContent.toLowerCase()}`);
    b.addEventListener('click', () => {
      const again = on === b; quiet(); if (again) return;
      audio = new Audio(`/app/sounds/${b.dataset.snd}.m4a`); audio.volume = .8; on = b; b.setAttribute('aria-pressed', 'true');
      audio.addEventListener('ended', () => { if (on === b) quiet(); }); audio.play().catch(quiet);
    });
  }

  // ─── Copy ───
  const copy = $('#copy');
  if (copy && navigator.clipboard) {
    copy.hidden = false;
    copy.addEventListener('click', () => navigator.clipboard.writeText($('#cmd').textContent).then(() => { copy.textContent = 'Copied'; setTimeout(() => { copy.textContent = 'Copy'; }, 1600); }, () => {}));
  }
})();
