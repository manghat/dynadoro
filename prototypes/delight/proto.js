// Five delight prototypes. Throwaway: nothing here ships as is.
(() => {
'use strict';
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), lerp = (a, b, t) => a + (b - a) * t;
const REDUCE = matchMedia('(prefers-reduced-motion: reduce)').matches;
const dur = (m) => { m = Math.round(m); const h = Math.floor(m / 60), r = m % 60; return h ? (r ? `${h}h ${r}m` : `${h}h`) : `${r}m`; };
const clock = (s) => { s = Math.max(0, Math.ceil(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const at = (min) => { const h = Math.floor(min / 60) % 24, m = Math.round(min % 60); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`; };

// ─── Parser (a cut-down copy of web/app.js) ───
const BREAK = /\b(break|rest|lunch|dinner|coffee|tea|walk|nap|stretch)\b/i;
const LINE = /^(.*?\S)\s+[-–—:]\s*(\d+(?:\.\d+)?)\s*(h|m)?\w*\s*$/i;
const parse = (text) => text.split('\n').map((raw) => { const m = raw.match(LINE); return m && { name: m[1].trim(), n: m[2], u: m[3] || '', min: m[2] * (/h/i.test(m[3] || '') ? 60 : 1), brk: BREAK.test(m[1]) }; }).filter((x) => x && x.min > 0);

// ─── Sound ───
let AC, muted = false;
const ac = () => { AC = AC || new AudioContext(); if (AC.state === 'suspended') AC.resume(); return AC; };
function blip(f0, f1, len, vol = .12, type = 'sine') { if (muted) return; const a = ac(), o = a.createOscillator(), g = a.createGain(), t = a.currentTime; o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + len); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.0001, t + len); o.connect(g).connect(a.destination); o.start(); o.stop(t + len); }
function noise(len, freq, vol = .15, q = 1) { if (muted) return; const a = ac(), b = a.createBuffer(1, a.sampleRate * len, a.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length); const s = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain(); s.buffer = b; f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q; g.gain.value = vol; s.connect(f).connect(g).connect(a.destination); s.start(); }
let loop = null;
function play(name, vol = .5, looping) { if (muted) return; const a = new Audio(`../../web/sounds/${name}.m4a`); a.volume = vol; a.loop = !!looping; a.play().catch(() => {}); if (looping) { hush(); loop = a; } }
function hush() { if (loop) loop.pause(); loop = null; }
$('#mute').onclick = () => { muted = !muted; if (muted) hush(); $('#mute').textContent = muted ? 'Sound off' : 'Sound on'; $('#mute').setAttribute('aria-pressed', muted); };

// ─── A small running ledger (4 and 5) ───
class Ledger {
  constructor(el, text, o = {}) { this.el = el; this.o = o; this.i = -1; this.set(text); }
  set(text) {
    this.stop(); this.L = parse(text); let t = 600;
    this.el.innerHTML = this.L.map((l, i) => { const s = t; t += l.min; return `<div class="ln${l.brk ? ' brk' : ''}" data-i="${i}" ${this.o.pick ? 'role="button" tabindex="0"' : ''}><div class="band"></div><span class="tx"><span class="nm">${esc(l.name)}</span> - <span class="num">${esc(l.n + l.u)}</span></span><span class="tm">${at(s)}</span><span class="du">${dur(l.min)}</span></div>`; }).join('');
    this.rows = $$('.ln', this.el);
  }
  stop() { if (this.i >= 0 && this.rows[this.i]) { this.rows[this.i].classList.remove('now'); $('.du', this.rows[this.i]).textContent = dur(this.L[this.i].min); if (this.o.leave) this.o.leave(this); } this.i = -1; }
  start(i) { this.stop(); this.rows.forEach((r, k) => r.classList.toggle('done', k < i)); if (i >= this.L.length) { play('bowl-done'); if (this.o.end) this.o.end(); return; } this.i = i; this.t = 0; this.rows[i].classList.add('now'); play(this.L[i].brk ? 'bowl-break' : 'bowl-focus', .35); if (this.o.enter) this.o.enter(this); }
  tick(dt) { if (this.i < 0) return; const l = this.L[this.i], total = this.o.secs || l.min; this.t += dt; const p = clamp(this.t / total, 0, 1), r = this.rows[this.i]; r.style.setProperty('--p', p * 100 + '%'); $('.du', r).textContent = clock(l.min * 60 * (1 - p)); if (this.o.frame) this.o.frame(this, p, dt); if (p >= 1) this.start(this.i + 1); }
}

// ═══ 1 · The face ═══
const DOC = 'You have a shop people travel for, and a website they leave. We would like to fix that in six weeks, with one small team and no surprises. We start by standing in the shop for a day, writing down every question a customer asks. Those questions become the pages. Nothing else gets a page. By week three you will be clicking through something real, on your own phone, with your own photographs.';
const pal = $('#pal'), win = $('#win'), desk = $('#desk');
pal.innerHTML = `<svg viewBox="0 0 72 76" aria-hidden="true"><defs><linearGradient id="pg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffc06e"/><stop offset="1" stop-color="#ff7657"/></linearGradient><linearGradient id="pb" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8ff0cc"/><stop offset="1" stop-color="#43bfae"/></linearGradient></defs>
<text class="z" x="52" y="14" font-size="13" font-weight="700" fill="#fff">z</text><text class="z" x="58" y="6" font-size="10" font-weight="700" fill="#fff">z</text>
<g id="legs" stroke="#e85f42" stroke-width="6" stroke-linecap="round"><line id="l1" x1="26" y1="64" x2="26" y2="73"/><line id="l2" x1="46" y1="64" x2="46" y2="73"/></g>
<g id="arms" stroke="#f0704f" stroke-width="6" stroke-linecap="round"><line id="a1" x1="12" y1="50" x2="7" y2="58"/><line id="a2" x1="60" y1="50" x2="65" y2="58"/></g>
<path id="body" d="M9 58C9 32 17 16 36 16s27 16 27 42c0 7-3 9-9 9H18c-6 0-9-2-9-9Z" fill="url(#pg)"/>
<path d="M19 33c3-7 8-10 14-11" stroke="#fff" stroke-opacity=".45" stroke-width="3" stroke-linecap="round" fill="none"/>
<g id="eyes" fill="#2a1209"><ellipse id="e1" cx="27" cy="41" rx="3.4" ry="4.6"/><ellipse id="e2" cx="45" cy="41" rx="3.4" ry="4.6"/></g>
<g id="brows" stroke="#2a1209" stroke-width="2.4" stroke-linecap="round"><line x1="22" y1="33" x2="30" y2="35"/><line x1="50" y1="33" x2="42" y2="35"/></g>
<path id="mouth" stroke="#2a1209" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
<path id="sweat" d="M58 26c4 6 5 8 5 10a4.5 4.5 0 0 1-9 0c0-2 1-4 4-10Z" fill="#a9dcff"/></svg>`;
const MOUTH = { smile: 'M30 50q6 6 12 0', flat: 'M32 52h8', wobble: 'M29 53q3.500-4 7 0t7 0', open: 'M28 49h16q-1 11-8 11t-8-11Z', o: 'M34 52a2 2.500 0 1 0 4 0a2 2.500 0 1 0-4 0' };
const F = { mode: 'home', p: 0, wx: 250, wy: 158, ox: 385, x: 0, y: 0, sc: .3, sq: 0, sv: 0, lean: 0, lv: 0, hop: null, t: 0, blink: 2, lx: 0, ly: 0, mx: -999, my: 0, hold: 0 };
const homePos = () => { const a = $('#home').getBoundingClientRect(), d = desk.getBoundingClientRect(); return { x: a.left - d.left + a.width / 2, y: a.bottom - d.top + 1, s: .3 }; };
const perch = () => ({ x: F.wx + F.ox, y: F.wy + 1, s: 1 });
const away = () => F.mode !== 'home';
function hop(mode) { F.mode = mode; F.hop = { from: { x: F.x, y: F.y, s: F.sc }, t: 0 }; blip(mode === 'home' ? 340 : 480, mode === 'home' ? 760 : 240, .22, .13); }
function land() { F.sv = -7; noise(.07, 260, .5); }
function startFace() { F.p = 0; if (F.mode === 'home') { hop('focus'); play('kalimba-focus', .4); } else { F.mode = 'focus'; F.sv = 5; } }
function cheer() { if (!away() || F.mode === 'break') return; F.mode = 'cheer'; F.hold = 2.4; play('kalimba-win', .5); }
$('#fStart').onclick = startFace; $('#fDone').onclick = cheer;
$('#fHome').onclick = pal.onclick = () => { if (away()) hop('home'); else startFace(); };
$('#fScrub').oninput = (e) => { if (F.mode === 'home') hop('focus'); else if (F.mode !== 'focus') F.mode = 'focus'; F.p = e.target.value / 1000; };
desk.addEventListener('pointermove', (e) => { const d = desk.getBoundingClientRect(); F.mx = e.clientX - d.left; F.my = e.clientY - d.top; });
$('#wbar').addEventListener('pointerdown', (e) => {
  const b = $('#wbar'), sx = e.clientX - F.wx, sy = e.clientY - F.wy; b.setPointerCapture(e.pointerId);
  const mv = (v) => { const nx = clamp(v.clientX - sx, -60, desk.clientWidth - 440), ny = clamp(v.clientY - sy, 104, 330); F.lv -= (nx - F.wx) * .9; F.sv += (ny - F.wy) * .06; F.wx = nx; F.wy = ny; };
  const up = () => { b.removeEventListener('pointermove', mv); b.removeEventListener('pointerup', up); b.removeEventListener('pointercancel', up); };
  b.addEventListener('pointermove', mv); b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
});
const set = (id, o) => { const e = document.getElementById(id); for (const k in o) e.setAttribute(k, o[k]); };
function faceFrame(dt) {
  F.t += dt;
  if (F.mode === 'focus' && !F.hop) { F.p += dt / 40; if (F.p >= 1) { F.p = 1; cheer(); } }
  if (F.mode === 'cheer' && (F.hold -= dt) <= 0) { F.mode = 'break'; F.hold = 12; play('kalimba-break', .3); }
  if (F.mode === 'break' && (F.hold -= dt) <= 0) startFace();
  const T = away() ? perch() : homePos();
  if (F.hop) { F.hop.t += REDUCE ? 1 : dt / .62; const k = clamp(F.hop.t, 0, 1), a = F.hop.from; F.x = lerp(a.x, T.x, k); F.y = lerp(a.y, T.y, k * k * (away() ? 1 : 0) + k * (away() ? 0 : 1)) - Math.sin(k * Math.PI) * (away() ? 0 : 60); F.sc = lerp(a.s, T.s, Math.min(1, k * 1.3)); F.lean = Math.sin(k * Math.PI) * (away() ? -14 : 14); if (k >= 1) { F.hop = null; land(); } }
  else { F.x = T.x; F.y = T.y; F.sc = T.s; }
  F.sv += (-F.sq * 260 - F.sv * 13) * dt; F.sq = clamp(F.sq + F.sv * dt, -.35, .35);
  if (!F.hop) { F.lv += (-F.lean * 120 - F.lv * 9) * dt; F.lean = clamp(F.lean + F.lv * dt, -32, 32); }
  const p = F.p, foc = F.mode === 'focus', hot = foc && p > .6 && p < .88, near = foc && p >= .88, deep = foc && p > .25 && p <= .6, sl = F.mode === 'break', ch = F.mode === 'cheer';
  if (ch && Math.floor(F.t * 3) !== Math.floor((F.t - dt) * 3)) F.sv = 4.5;
  const jump = ch && !REDUCE ? Math.abs(Math.sin(F.t * 9)) * 20 : 0, br = Math.sin(F.t * (sl ? 1.6 : 2.4)) * (sl ? .035 : .012);
  pal.style.transform = `translate(${F.x}px,${F.y - jump}px) rotate(${F.lean + (sl ? 7 : 0)}deg) scale(${F.sc * (1 - F.sq * .7 - br)},${F.sc * (1 + F.sq + br)})`;
  pal.classList.toggle('sleep', sl);
  // Eyes: on the work, unless the pointer comes close.
  const dx = F.mx - F.x, dy = F.my - (F.y - 30), close = Math.hypot(dx, dy) < 130, tx = close ? clamp(dx / 18, -4, 4) : foc ? -2.5 + Math.sin(F.t * 1.3) * (deep ? 2 : .6) : 0, ty = close ? clamp(dy / 18, -3, 3) : foc ? 2.5 : 0;
  F.lx += (tx - F.lx) * Math.min(1, dt * 10); F.ly += (ty - F.ly) * Math.min(1, dt * 10);
  if ((F.blink -= dt) < -.12) F.blink = 2 + Math.random() * 3.5;
  const shut = sl || F.blink < 0, ry = shut ? .8 : ch ? 1.1 : near ? 5.6 : deep || hot ? 3.4 : 4.6;
  for (const [id, x] of [['e1', 27], ['e2', 45]]) set(id, { cx: x + F.lx, cy: 41 + F.ly, ry, rx: ch || sl ? 4.2 : 3.4 });
  set('brows', { opacity: hot || deep ? 1 : 0, transform: `translate(${F.lx} ${F.ly - (hot ? 0 : 1)})` });
  set('mouth', { d: MOUTH[ch ? 'open' : sl ? 'o' : hot ? 'wobble' : deep ? 'flat' : 'smile'], fill: ch ? '#2a1209' : 'none', transform: `translate(${F.lx * .6} ${F.ly * .6})` });
  set('sweat', { opacity: hot ? 1 : 0, transform: `translate(0 ${hot ? (F.t * 9) % 14 : 0})` }); set('body', { fill: sl ? 'url(#pb)' : 'url(#pg)' });
  set('legs', { opacity: away() ? 1 : 0, stroke: sl ? '#37a897' : '#e85f42' }); set('arms', { opacity: away() ? 1 : 0, stroke: sl ? '#3fb5a4' : '#f0704f' });
  const sw = foc && !deep && !hot ? Math.sin(F.t * 3) * 3 : 0; set('l1', { x2: 26 + sw }); set('l2', { x2: 46 - sw });
  set('a1', ch ? { x2: 3, y2: 34 } : { x2: 7, y2: 58 }); set('a2', ch ? { x2: 69, y2: 34 } : { x2: 65, y2: 58 });
  win.style.transform = `translate(${F.wx}px,${F.wy}px)`; $('#home').classList.toggle('empty', away());
  $('#mbT').textContent = sl ? clock(300 * F.hold / 12) : clock(1500 * (1 - p)); if (document.activeElement !== $('#fScrub') || foc) $('#fScrub').value = p * 1000;
  $('#typed').textContent = DOC.slice(0, Math.floor(60 + (DOC.length - 60) * p));
  $('#mood').textContent = F.mode === 'home' ? 'at home in the menu bar' : ch ? 'you did it' : sl ? 'on a break' : near ? 'nearly there' : hot ? 'pushing' : deep ? 'deep in it' : 'fresh';
}

// ═══ 2 · The receipt ═══
const DAY = [['Work on proposal', 45, 37], ['Break', 10, 10, 1], ['Review designs', 30, 30], ['Email', 20, 26], ['Lunch', 40, 40, 1], ['Write launch post', 50, 41]];
$('#doneList').innerHTML = '<br>' + DAY.map(([n, a, b, k]) => `<div class="ln done${k ? ' brk' : ''}"><span class="tx">✓ ${n} - ${a}</span>${b < a ? `<span class="early">${a - b}m early</span>` : b > a ? `<span class="early num">${b - a}m over</span>` : ''}<span class="du">${dur(b)}</span></div>`).join('');
const rc = $('#rc'), feed = $('#feed'), RW = 310; let RH = 0; const R = { state: 'idle', x: 0, y: 0, rot: 0, rv: 0, vx: 0 };
function drawReceipt() {
  const M = '"JetBrains Mono", monospace', S = 3, c = rc.getContext('2d'), P = 26; RH = 332 + DAY.length * 25 + 74; rc.width = RW * S; rc.height = RH * S; rc.style.height = RH + 'px'; c.scale(S, S);
  c.beginPath(); c.moveTo(0, 6); for (let x = 0; x < RW; x += 10) { c.lineTo(x + 5, 0); c.lineTo(x + 10, 6); } c.lineTo(RW, RH - 6); for (let x = RW; x > 0; x -= 10) { c.lineTo(x - 5, RH); c.lineTo(x - 10, RH - 6); } c.closePath();
  const g = c.createLinearGradient(0, 0, RW, 0); g.addColorStop(0, '#efe9dd'); g.addColorStop(.12, '#fcf9f2'); g.addColorStop(.9, '#fcf9f2'); g.addColorStop(1, '#ece5d7'); c.fillStyle = g; c.fill();
  const tx = (s, x, y, z = 13, w = 450, al = 'left', col = '#2a241e') => { c.font = `${w} ${z}px ${M}`; c.textAlign = al; c.fillStyle = col; c.fillText(s, x, y); };
  const rule = (y) => { c.strokeStyle = '#2a241e88'; c.setLineDash([4, 4]); c.beginPath(); c.moveTo(P, y); c.lineTo(RW - P, y); c.stroke(); c.setLineDash([]); };
  let y = 52; tx('DYNADORO', RW / 2, y, 23, 750, 'center'); y += 22; tx('one day, itemised', RW / 2, y, 12, 450, 'center', '#7f7468'); y += 30; tx('Wed 23 Dec', P, y, 12); tx('9:58 am to 1:02 pm', RW - P, y, 12, 450, 'right'); y += 16; rule(y); y += 26;
  const pl = DAY.reduce((a, d) => a + d[1], 0), tk = DAY.reduce((a, d) => a + d[2], 0), fo = DAY.reduce((a, d) => a + (d[3] ? 0 : d[2]), 0), won = DAY.reduce((a, d) => a + Math.max(0, d[1] - d[2]), 0);
  DAY.forEach(([n, a, b]) => { tx(n, P, y, 13); if (a !== b) { tx(String(a), 238, y, 12, 450, 'right', '#a3978a'); c.fillStyle = '#a3978a'; c.fillRect(222, y - 4.500, 17, 1); } tx(dur(b), RW - P, y, 13, 600, 'right'); y += 25; });
  rule(y - 8); y += 18; tx('Planned', P, y); tx(dur(pl), RW - P, y, 13, 450, 'right'); y += 22; tx('Took', P, y); tx(dur(tk), RW - P, y, 13, 450, 'right'); y += 22; tx('Focus', P, y); tx(dur(fo), RW - P, y, 13, 450, 'right'); y += 34;
  tx('TIME WON', P, y, 19, 750); tx(`${won} min`, RW - P, y, 19, 750, 'right'); y += 22; rule(y); y += 20;
  // The barcode is the day: dark bars are focus, gaps are breaks.
  let x = P; const k = (RW - 2 * P) / tk; DAY.forEach(([, , b, brk], i) => { const w = b * k; if (!brk) for (let q = 0, z = i; q < w - 1; z++) { const bw = 1 + (z * 7) % 4; c.fillStyle = '#2a241e'; c.fillRect(x + q, y, Math.min(bw, w - q), 48); q += bw + 1.500 + (z * 5) % 3; } x += w; });
  y += 70; tx('Thank you for your time', RW / 2, y, 12.500, 500, 'center'); y += 19; tx('dynadoro.app', RW / 2, y, 12, 450, 'center', '#7f7468');
}
const placeR = () => { rc.style.transform = `translate(${R.x}px,${R.y}px) rotate(${R.rot}deg)`; };
$('#rPrint').onclick = async () => {
  if (R.state === 'printing') return; await document.fonts.load('500 13px "JetBrains Mono"'); drawReceipt(); ac();
  Object.assign(R, { state: 'printing', x: 0, y: -RH, rot: 0, rv: 0 }); feed.classList.remove('free'); rc.style.visibility = 'visible'; placeR(); $('#rCopy').disabled = $('#rSave').disabled = true; $('#rNote').textContent = '';
  const step = 14, tickR = () => { if (R.state !== 'printing') return; R.y = Math.min(0, R.y + step); placeR(); noise(.055, 1700 + Math.random() * 900, .3, 2); if (R.y < 0) setTimeout(tickR, 48 + Math.random() * 34 + (Math.random() < .12 ? 130 : 0)); else { R.state = 'hang'; R.rv = 16; $('#rCopy').disabled = $('#rSave').disabled = false; $('#rNote').textContent = 'Pull it down to tear it off.'; } }; tickR();
};
rc.addEventListener('pointerdown', (e) => {
  if (R.state !== 'hang' && R.state !== 'free') return; e.preventDefault(); rc.setPointerCapture(e.pointerId); const sx = e.clientX, sy = e.clientY, ox = R.x, oy = R.y; R.drag = true;
  const mv = (v) => { const dx = v.clientX - sx, dy = v.clientY - sy; if (R.state === 'hang') { R.y = clamp(dy * .25, 0, 14); R.rot = clamp(-dx * .04, -5, 5); if (dy > 46) { R.state = 'free'; feed.classList.add('free'); noise(.24, 3200, .55, .7); $('#rNote').textContent = 'Yours. Copy it and paste it anywhere.'; } } if (R.state === 'free') { const nx = ox + dx; R.rv += (nx - R.x) * -1.2; R.x = nx; R.y = oy + dy; } };
  const up = () => { R.drag = false; if (R.state === 'hang') { R.y = 0; } ['pointermove', 'pointerup', 'pointercancel'].forEach((n, i) => rc.removeEventListener(n, i ? up : mv)); };
  rc.addEventListener('pointermove', mv); rc.addEventListener('pointerup', up); rc.addEventListener('pointercancel', up);
});
function receiptFrame(dt) { if (R.state !== 'hang' && R.state !== 'free') return; const rest = R.state === 'free' ? -2.5 : 0; if (R.state === 'hang' && R.drag) return placeR(); R.rv += (-(R.rot - rest) * 60 - R.rv * 4) * dt; R.rot = clamp(R.rot + R.rv * dt, -24, 24); placeR(); }
const blob = () => new Promise((r) => rc.toBlob(r, 'image/png'));
$('#rCopy').onclick = async () => { try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob() })]); $('#rNote').textContent = 'Copied. Paste it into a message or a post.'; } catch { $('#rNote').textContent = 'This browser would not copy it. Save PNG works.'; } };
$('#rSave').onclick = async () => { const a = document.createElement('a'); a.href = URL.createObjectURL(await blob()); a.download = 'my-day.png'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); };

// ═══ 3 · Grab a number ═══
const G = parse('Work on proposal - 45\nCoffee - 10\nReview designs - 30\nCall Maya - 20\nLunch - 40\nWrite launch post - 60\nInbox - 15'), ROW = 34, VAL = Array.from({ length: 36 }, (_, i) => (i + 1) * 5);
$('#grab').innerHTML = G.map((l, i) => `<div class="ln${l.brk ? ' brk' : ''}"><span class="tx">${l.name} - <span class="wheel" data-i="${i}" tabindex="0" role="spinbutton" aria-label="${l.name}, minutes" aria-valuemin="5" aria-valuemax="180"><span class="vp"></span></span></span><span class="tm"></span><span class="du"></span></div>`).join('') + '<div class="ln q"><span class="tx">? finish</span><span class="du" id="fin"></span></div>';
$('#shape').innerHTML = G.map((l) => `<i class="${l.brk ? 'b' : ''}"></i>`).join('');
const roll = (el, s, up) => { if (el.textContent === s) return; const first = !el.textContent; el.textContent = s; if (first) return; el.style.setProperty('--from', up ? '9px' : '-9px'); el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); };
let gLast = 0;
function ripple(from) {
  let t = 9 * 60 + 30; const total = G.reduce((a, l) => a + l.min, 0), up = total >= gLast; gLast = total;
  $$('#grab .ln:not(.q)').forEach((r, i) => { const s = at(t); t += G[i].min; const go = () => { roll($('.tm', r), s, up); roll($('.du', r), dur(G[i].min), up); }; clearTimeout(r._t); if (i <= from || from < 0) go(); else r._t = setTimeout(go, (i - from) * 32); $('#shape').children[i].style.flexGrow = G[i].min; });
  const f = $('#fin'), s = at(t); clearTimeout(f._t); f._t = setTimeout(() => roll(f, s, up), from < 0 ? 0 : (G.length - from) * 32);
}
function drawWheel(w, pos) { const c = Math.round(pos); $('.vp', w).innerHTML = [-2, -1, 0, 1, 2].map((k) => { const v = VAL[c + k]; if (!v) return ''; const o = c + k - pos; return `<b style="transform:translateY(${o * ROW}px) scale(${1 - Math.min(.3, Math.abs(o) * .16)});opacity:${1 - Math.min(.8, Math.abs(o) * .5)}">${v}</b>`; }).join(''); w.setAttribute('aria-valuenow', VAL[c]); }
$$('.wheel').forEach((w) => {
  const i = +w.dataset.i; let pos = VAL.indexOf(G[i].min), raf = 0;
  const go = (np) => { const a = Math.round(pos); pos = clamp(np, 0, VAL.length - 1); const b = Math.round(pos); drawWheel(w, pos); if (a !== b) { G[i].min = VAL[b]; blip(1500 + b * 22, 900, .028, .16, 'triangle'); ripple(i); } };
  const settle = (to) => { cancelAnimationFrame(raf); const f = () => { const d = to - pos; if (Math.abs(d) < .01) { go(to); w.classList.remove('held'); return; } go(pos + d * .22); raf = requestAnimationFrame(f); }; f(); };
  drawWheel(w, pos);
  w.addEventListener('pointerdown', (e) => { e.preventDefault(); w.focus({ preventScroll: true }); cancelAnimationFrame(raf); w.setPointerCapture(e.pointerId); w.classList.add('held'); ac(); let y = e.clientY, v = 0, lt = e.timeStamp;
    const mv = (m) => { const d = (y - m.clientY) / 20, t = Math.max(1, m.timeStamp - lt); v = lerp(v, d / t, .5); y = m.clientY; lt = m.timeStamp; go(pos + d); };
    const up = (u) => { ['pointermove', 'pointerup', 'pointercancel'].forEach((n, k) => w.removeEventListener(n, k ? up : mv)); if (u.timeStamp - lt > 80) v = 0; settle(clamp(Math.round(pos + v * 130), 0, VAL.length - 1)); };
    w.addEventListener('pointermove', mv); w.addEventListener('pointerup', up); w.addEventListener('pointercancel', up); });
  w.addEventListener('keydown', (e) => { const d = { ArrowUp: 1, ArrowDown: -1 }[e.key]; if (d) { e.preventDefault(); settle(clamp(Math.round(pos) + d, 0, VAL.length - 1)); } });
});
ripple(-1);

// ═══ 4 · A plan in a link ═══
const EX = { Dinner: 'Lemon pasta\nBoil the water - 8\nZest and juice lemons - 5\nCook the pasta - 9\nToss with butter and cheese - 3\nRest and pour wine - 2', Workout: 'Twenty minute strength\nWarm up - 3\nSquats - 4\nRest - 1\nPush ups - 4\nRest - 1\nPlank and rows - 4\nStretch - 3', Meeting: 'Monday standup\nWins from last week - 5\nWhat is stuck - 10\nDecide the launch date - 10\nWho does what - 5', Study: 'Exam evening\nPast paper - 45\nBreak - 10\nMark it honestly - 20\nWeakest topic - 40' };
const b64 = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const pipe = async (u8, s) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(s)).arrayBuffer());
const pack = async (t) => b64(await pipe(new TextEncoder().encode(t), new CompressionStream('deflate-raw')));
const unpack = async (s) => new TextDecoder().decode(await pipe(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)), new DecompressionStream('deflate-raw')));
const lt = $('#ltext'), titleOf = (t) => (t.split('\n').find((l) => l.trim() && !LINE.test(l)) || 'A plan').trim();
let sent = '', sentUrl = ''; const OL = new Ledger($('#olist'), '', { end: () => { $('#ostart').textContent = 'Start again'; } });
async function refreshLink() { const t = lt.value, code = await pack(t); if (t !== lt.value) return; $('#lReal').href = `#p=${code}`; $('#lNote').textContent = `${code.length + 17} characters. The whole page is in the link, so there's nothing to upload.`; return code; }
$('#ex').innerHTML = Object.keys(EX).map((k) => `<button>${k}</button>`).join(''); $('#ex').onclick = (e) => { if (EX[e.target.textContent]) { lt.value = EX[e.target.textContent]; refreshLink(); } };
lt.oninput = refreshLink; lt.value = EX.Dinner; refreshLink();
const bars = (L) => L.map((l) => `<i class="${l.brk ? 'b' : ''}" style="flex:${l.min}"></i>`).join('');
$('#lCopy').onclick = async () => {
  const t = lt.value, code = await pack(t), L = parse(t), tot = L.reduce((a, l) => a + l.min, 0); sent = t; sentUrl = `dynadoro.app/#p=${code}`;
  try { await navigator.clipboard.writeText(`${location.origin}${location.pathname}#p=${code}`); $('#lNote').textContent = 'Copied. Paste it in a new tab and it opens there too.'; } catch {}
  $('#open').hidden = true; $('#chat').hidden = false; OL.stop(); const b = $('#bubble');
  b.innerHTML = `<span class="art"><b>${esc(titleOf(t))}</b><span class="bars">${bars(L)}</span></span><small>${dur(tot)} · ${esc(sentUrl)}</small>`; b.hidden = false; b.style.visibility = 'hidden';
  const a = lt.getBoundingClientRect(), z = b.getBoundingClientRect(), g = document.createElement('div'); g.className = 'ghost'; document.body.append(g); blip(300, 900, .3, .1);
  const at4 = (r, h) => ({ left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: (h || r.height) + 'px' });
  await g.animate([{ ...at4(a), opacity: .3 }, { left: a.left + 'px', top: a.top + a.height / 2 - 22 + 'px', width: a.width + 'px', height: '44px', opacity: 1, offset: .4 }, { ...at4(z), opacity: 1 }], { duration: REDUCE ? 1 : 780, easing: 'cubic-bezier(.5,0,.2,1)' }).finished;
  g.remove(); b.style.visibility = ''; b.animate([{ transform: 'scale(.94)' }, { transform: 'scale(1.03)' }, { transform: 'none' }], 260); blip(700, 1100, .09, .12);
};
function openPlan(t, url) { const L = parse(t); $('#chat').hidden = true; $('#open').hidden = false; $('#ourl').textContent = url; $('#otitle').textContent = titleOf(t); const now = new Date(); $('#okind').textContent = `${dur(L.reduce((a, l) => a + l.min, 0))} · start now, done by ${at(now.getHours() * 60 + now.getMinutes() + L.reduce((a, l) => a + l.min, 0))}`; OL.set(t); OL.rows.forEach((r, i) => { r.classList.add('unroll'); r.style.animationDelay = 120 + i * 60 + 'ms'; }); $('#ostart').textContent = 'Start'; }
$('#bubble').onclick = () => openPlan(sent, sentUrl); $('#oback').onclick = () => { OL.stop(); $('#open').hidden = true; $('#chat').hidden = false; }; $('#ostart').onclick = () => OL.start(0);

// ═══ 5 · Lines that come alive ═══
const rnd = (n) => { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); };
const FX = {
  coffee(c, w, h, p, t, S) { // steam off the word itself, thinner as the cup cools
    c.lineCap = 'round'; for (let i = 0; i < 5; i++) { const x0 = S.x + 8 + i * (S.w - 16) / 4, ph = (t * .32 + i * .37) % 1, len = 34; for (let k = 0; k < 14; k++) { const u = k / 14, y = S.mid - 12 - ph * 34 - u * len, x = (v) => x0 + Math.sin(v * 5 + t * 1.4 + i * 2) * (3 + v * 6); c.strokeStyle = `rgba(255,244,228,${Math.sin(u * Math.PI) * Math.sin(ph * Math.PI) * .6 * (1 - p * .75)})`; c.lineWidth = 2 + u * 4; c.beginPath(); c.moveTo(x(u), y); c.lineTo(x(u + 1 / 14), y - len / 14); c.stroke(); } } },
  walk(c, w, h, p, t, S) { const gap = 24, n = Math.floor(p * (w - 30) / gap); for (let i = 0; i <= n; i++) { const x = 18 + i * gap, y = S.mid + (i % 2 ? 11 : -11) + Math.sin(i * .5) * 5, a = Math.max(.1, .75 - (n - i) * .06); c.save(); c.translate(x, y); c.rotate(Math.cos(i * .5) * .2); c.fillStyle = `rgba(79,216,170,${a})`; c.beginPath(); c.ellipse(2, 0, 6, 3.6, 0, 0, 7); c.fill(); c.beginPath(); c.ellipse(-7, 0, 3, 2.8, 0, 0, 7); c.fill(); c.restore(); } },
  nap(c, w, h, p, t, S) { c.lineCap = 'round'; c.lineWidth = 1.4; for (let i = 0; i < 80; i++) { const v = .8 + rnd(i) * .6, q = (t * v + rnd(i + 99)) % 1, x = rnd(i + 7 + Math.floor(t * v + rnd(i + 99)) * 13) * w, y = S.top + q * (S.bot - S.top); if (q < .9) { c.strokeStyle = `rgba(120,190,255,${.16 + rnd(i) * .34})`; c.beginPath(); c.moveTo(x, y); c.lineTo(x - 1.500, y + 9); c.stroke(); } else { c.strokeStyle = `rgba(150,205,255,${(1 - q) * 5})`; c.beginPath(); c.ellipse(x, S.bot - 3, (q - .9) * 70, (q - .9) * 16, 0, 0, 7); c.stroke(); } } },
  call(c, w, h, p, t, S) { const you = Math.sin(t * 1.1) > 0; for (let x = S.end + 24, i = 0; x < w - 170; x += 7, i++) { const e = Math.sin(clamp((x - S.end) / (w - 170 - S.end), 0, 1) * Math.PI), a = Math.abs(Math.sin(i * .7 + t * 9) * Math.sin(i * .23 - t * 4)) * 18 * e * (.35 + .65 * Math.abs(Math.sin(t * 2.6))) + 1.5; c.fillStyle = you ? 'rgba(255,150,95,.75)' : 'rgba(110,190,255,.75)'; c.beginPath(); c.roundRect(x, S.mid - a, 3, a * 2, 1.5); c.fill(); } },
  plants(c, w, h, p, t, S) { c.lineCap = 'round'; for (let i = 0; i < 30; i++) { const x = S.end + 24 + i * (w - 200 - S.end) / 29 + rnd(i) * 10 - 5, g = clamp(p * 1.7 - rnd(i + 3) * .6, 0, 1); if (!g) continue; const H = (16 + rnd(i + 5) * 34) * g, sw = Math.sin(t * 1.3 + i) * 3 * g, tx = x + sw, ty = S.bot - H; c.strokeStyle = 'rgba(96,190,120,.75)'; c.lineWidth = 2; c.beginPath(); c.moveTo(x, S.bot); c.quadraticCurveTo(x, S.bot - H * .6, tx, ty); c.stroke(); c.fillStyle = 'rgba(110,205,130,.75)'; for (const s of [-1, 1]) { c.beginPath(); c.ellipse(x + s * 5 * g + sw * .4, S.bot - H * (s > 0 ? .5 : .66), 5.5 * g, 2.6 * g, s * -.5, 0, 7); c.fill(); } const b = clamp((p - .6 - rnd(i + 8) * .25) * 7, 0, 1); if (b && i % 2) { c.fillStyle = ['#ff8f6b', '#ffc46b', '#f6a6c8'][i % 3]; for (let k = 0; k < 5; k++) { c.beginPath(); c.arc(tx + Math.cos(k * 1.257) * 3.6 * b, ty + Math.sin(k * 1.257) * 3.6 * b, 2.8 * b, 0, 7); c.fill(); } c.fillStyle = '#fff4d8'; c.beginPath(); c.arc(tx, ty, 2 * b, 0, 7); c.fill(); } } },
  launch(c, w, h, p, t, S, dt) { // rides the edge of the fill, then lifts off the page
    const lift = clamp((p - .82) / .18, 0, 1), x = 20 + p * (w - 40), y = S.mid - lift * lift * 100, a = -lift * .9, sh = p < .12 ? Math.sin(t * 60) * 1.4 : 0; S.ps = S.ps || []; for (let k = 0; k < 3; k++) S.ps.push({ x: x - 20 * Math.cos(a), y: y - 20 * Math.sin(a), vx: -50 - Math.random() * 80, vy: (Math.random() - .5) * 34, l: 1 });
    S.ps = S.ps.filter((q) => (q.l -= dt * 1.5) > 0); S.ps.forEach((q) => { q.x += q.vx * dt; q.y += q.vy * dt; c.fillStyle = `rgba(255,${120 + q.l * 110 | 0},${60 + q.l * 60 | 0},${q.l * .5})`; c.beginPath(); c.arc(q.x, q.y, 2 + (1 - q.l) * 6, 0, 7); c.fill(); });
    c.save(); c.translate(x, y + sh); c.rotate(a); c.fillStyle = '#ff7657'; c.beginPath(); c.moveTo(-14, -6); c.lineTo(-20, -13); c.lineTo(-5, -7); c.lineTo(-5, 7); c.lineTo(-20, 13); c.lineTo(-14, 6); c.fill(); c.fillStyle = '#f7efe4'; c.beginPath(); c.moveTo(-15, -7); c.quadraticCurveTo(8, -11, 21, 0); c.quadraticCurveTo(8, 11, -15, 7); c.closePath(); c.fill(); c.fillStyle = '#3f6d96'; c.beginPath(); c.arc(4, 0, 3.6, 0, 7); c.fill(); c.restore(); },
};
const fxOf = (n) => /coffee|tea/i.test(n) ? 'coffee' : /walk/i.test(n) ? 'walk' : /nap/i.test(n) ? 'nap' : /call/i.test(n) ? 'call' : /plant|garden/i.test(n) ? 'plants' : /launch|ship/i.test(n) ? 'launch' : '';
const AL = new Ledger($('#alive'), 'Coffee - 10\nCall mom - 20\nWalk to the park - 30\nWater the plants - 15\nNap - 20\nLaunch the website - 45', {
  secs: 11, pick: true,
  enter(L) { const r = L.rows[L.i], n = fxOf(L.L[L.i].name); if (!n) return; const c = document.createElement('canvas'); c.className = 'fx'; r.append(c); const a = r.getBoundingClientRect(), m = $('.nm', r).getBoundingClientRect(), e = $('.tx .num', r).getBoundingClientRect(), d = devicePixelRatio || 1; c.width = c.clientWidth * d; c.height = c.clientHeight * d; const g = c.getContext('2d'); g.scale(d, d); L.fx = { n, c, g, S: { x: m.left - a.left, w: m.width, end: e.right - a.left, top: 46, bot: 44 + a.height - 3, mid: 44 + a.height / 2 } }; if (n === 'nap') play('amb-rain', .35, true); },
  leave(L) { hush(); if (L.fx) { const c = L.fx.c; c.animate([{ opacity: 1 }, { opacity: 0 }], 500).onfinish = () => c.remove(); L.fx = null; } },
  frame(L, p, dt) { const f = L.fx; if (!f) return; const w = f.c.clientWidth, h = f.c.clientHeight; f.g.clearRect(0, 0, w, h); f.g.save(); f.g.globalAlpha = Math.min(1, L.t * 2); FX[f.n](f.g, w, h, p, REDUCE ? 1 : L.t, f.S, dt); f.g.restore(); },
});
$('#alive').addEventListener('click', (e) => { const r = e.target.closest('.ln'); if (r) AL.start(+r.dataset.i); });
$('#alive').addEventListener('keydown', (e) => { const r = e.target.closest('.ln'); if (r && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); AL.start(+r.dataset.i); } });

// ─── Tabs and the frame loop ───
const T = [['The face', 'Press Start and it hops down onto the window you are working in. Drag the window by its title bar, bring the pointer close, or slide through the block. A 25 minute block takes 40 seconds here.'], ['The receipt', 'A finished day prints as a slip of paper. Print it, then pull it down to tear it off.'], ['Grab a number', 'Drag any number up or down, or flick it. Everything after it moves along.'], ['A plan in a link', 'Copy the page as a link, then click it in the chat to see what your friend sees. Edit the text first if you like; the link is real.'], ['Lines that come alive', 'Some words do something while their line runs. In the app nobody would be told.']];
$('#tabs').innerHTML = T.map((t, i) => `<button data-t="${i + 1}">${i + 1} · ${t[0]}</button>`).join('');
let cur = 0;
function show(n) { if (n === cur) return; cur = n; AL.stop(); OL.stop(); hush(); $$('.stage').forEach((s) => s.classList.toggle('on', +s.dataset.s === n)); $$('#tabs button').forEach((b) => b.setAttribute('aria-pressed', +b.dataset.t === n)); $('#title').textContent = T[n - 1][0]; $('#hint').textContent = T[n - 1][1]; scrollTo(0, 0); if (n === 5) AL.start(0); }
$('#tabs').onclick = (e) => { const n = +e.target.dataset.t; if (n) { history.replaceState(null, '', '#' + n); show(n); } };
addEventListener('keydown', (e) => { if (/^[1-5]$/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey && !e.target.closest('textarea,input')) { history.replaceState(null, '', '#' + e.key); show(+e.key); } });
async function route() { const h = location.hash; if (h.startsWith('#p=')) { show(4); try { const t = await unpack(h.slice(3)); lt.value = t; refreshLink(); openPlan(t, 'dynadoro.app/' + h); } catch { $('#lNote').textContent = "That link doesn't open. It may have been cut short."; } } else show(clamp(+h.slice(1) || 1, 1, 5)); }
addEventListener('hashchange', route); route();
let last = performance.now();
(function frame(now) { const dt = Math.min(.05, Math.max(0, (now - last) / 1000)); last = now; if (cur === 1) faceFrame(dt); if (cur === 2) receiptFrame(dt); if (cur === 4) OL.tick(dt); if (cur === 5) AL.tick(dt); requestAnimationFrame(frame); })(last);
})();
