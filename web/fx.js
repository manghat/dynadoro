// Lines that come alive (docs/PRODUCT.md). Some words do something while their line runs: coffee steams, a walk leaves
// footprints. It's a thing people find by themselves, so nothing in the app, the site or the release notes mentions it.
//
// This file is only the words and the drawings. When and how often they're drawn is in app.js ("Lines that come alive"),
// so the whole look can be redrawn here without touching the app.
//
// A drawing is (c, g, p, t, e, dt, m):
//   c   the canvas, in CSS pixels
//   g   where things are: x0/x1 the text's left and right edge, end the last x before the answer column, top/mid/bot of
//       the line, w the full width. There's `g.over` px of air above the line to rise into.
//       `g.left` is how many seconds are left.
//   p   how far the block has come, 0 to 1. Things that grow or travel follow this, so they're true to the time.
//   t   seconds it has been moving. e: energy, 1 when it's lively, fading to 0 at rest. Whatever only loops (steam, rain)
//       must fade out with e, because at rest the line is redrawn about once a second.
//   m   the drawing's own memory for this run (particles)
(() => {
  'use strict';
  const TAU = Math.PI * 2, clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  // The same "random" number for the same n, so a garden keeps its shape between frames.
  const rnd = (n) => { const x = Math.sin(n * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x); };
  const dot = (c, x, y, r) => { c.beginPath(); c.arc(x, y, Math.max(0, r), 0, TAU); c.fill(); };
  const oval = (c, x, y, a, b, rot = 0) => { c.beginPath(); c.ellipse(x, y, Math.max(0, a), Math.max(0, b), rot, 0, TAU); c.fill(); };
  const line = (c, ...p) => { c.beginPath(); c.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) c.lineTo(p[i], p[i + 1]); c.stroke(); };
  const at = (c, x, y, rot, fn) => { c.save(); c.translate(x, y); c.rotate(rot); fn(); c.restore(); };
  // The free space between the words and the answers. Short on a narrow window; then drawings run behind the words.
  const room = (g) => (g.end - g.x1 > 120 ? [g.x1 + 22, g.end - 14] : [g.x0, g.end - 8]);
  // Theme colours, read from styles.css when a line starts (light and dark both work).
  let k = {};
  const ink = (name, a = 1) => { c0.globalAlpha = a * base; return k[name]; };
  let c0 = null, base = 1;
  const fill = (name, a) => { c0.fillStyle = ink(name, a); }, stroke = (name, a, w) => { c0.strokeStyle = ink(name, a); if (w) c0.lineWidth = w; };

  // Prints along the line, up to where the block has come. The newest are the darkest.
  const trail = (print, gap) => (c, g, p) => {
    const w = g.end - 16, n = Math.floor((p * w) / gap);
    for (let i = 0; i <= n; i++) {
      const x = 10 + i * gap, y = g.mid + (i % 2 ? 1 : -1) * g.h * 0.2 + Math.sin(i * 0.5) * 3;
      fill('rest', Math.max(0.12, 0.8 - (n - i) * 0.055));
      at(c, x, y, Math.cos(i * 0.5) * 0.2, () => print(c));
    }
  };

  const ART = {
    // Off the words themselves, thinner as the cup cools.
    steam(c, g, p, t, e) {
      c.lineCap = 'round';
      for (let i = 0; i < 5; i++) {
        const x0 = g.x0 + 6 + (i * Math.min(90, g.x1 - g.x0 - 12)) / 4, ph = (t * 0.3 + i * 0.37) % 1, len = g.h * 0.7;
        const X = (v) => x0 + Math.sin(v * 5 + t * 1.4 + i * 2) * (2 + v * 5);
        for (let j = 0; j < 12; j++) {
          const u = j / 12, y = g.mid - g.h * 0.28 - ph * g.h * 0.5 - u * len;
          stroke('text', Math.sin(u * Math.PI) * Math.sin(ph * Math.PI) * 0.55 * (1 - p * 0.7) * e, 1.5 + u * 3.5);
          line(c, X(u), y, X(u + 1 / 12), y - len / 12);
        }
      }
    },
    feet: trail((c) => { oval(c, 2, 0, 5, 3); oval(c, -5.5, 0, 2.5, 2.3); }, 22),
    paws: trail((c) => { oval(c, -1, 0, 3.2, 3.6); for (let i = 0; i < 4; i++) { const a = -0.95 + i * 0.63; dot(c, 0.5 + Math.cos(a) * 5.4, Math.sin(a) * 5.4, 1.45); } }, 24),
    rain(c, g, p, t, e) {
      c.lineCap = 'round';
      for (let i = 0; i < 70; i++) {
        const v = 0.8 + rnd(i) * 0.6, n = t * v + rnd(i + 99), q = n % 1, x = rnd(i + 7 + Math.floor(n) * 13) * g.w, y = g.top + q * g.h;
        if (q < 0.88) { stroke('cool', (0.16 + rnd(i) * 0.32) * e, 1.3); line(c, x, y, x - 1.2, Math.min(g.bot, y + 7)); }
        else { stroke('cool', (1 - q) * 4 * e, 1); c.beginPath(); c.ellipse(x, g.bot - 2, (q - 0.88) * 55, (q - 0.88) * 12, 0, 0, TAU); c.stroke(); }
      }
    },
    // Two voices, taking turns.
    voices(c, g, p, t, e) {
      const [a, b] = room(g), you = Math.sin(t * 1.1) > 0;
      for (let x = a, i = 0; x < b; x += 6, i++) {
        const env = Math.sin(((x - a) / (b - a)) * Math.PI);
        const v = Math.abs(Math.sin(i * 0.7 + t * 9) * Math.sin(i * 0.23 - t * 4)) * g.h * 0.36 * env * (0.35 + 0.65 * Math.abs(Math.sin(t * 2.6))) * e + 1.2;
        fill(you ? 'warm' : 'cool', 0.65 * e); c.fillRect(x, g.mid - v, 2.4, v * 2);
      }
    },
    // Grows with the block; the flowers open in its last stretch.
    garden(c, g, p, t, e) {
      const [a, b] = room(g), n = Math.max(6, Math.round((b - a) / 20)); c.lineCap = 'round';
      for (let i = 0; i < n; i++) {
        const x = a + (i * (b - a)) / (n - 1) + rnd(i) * 10 - 5, s = clamp(0.2 + p * 1.5 - rnd(i + 3) * 0.6); if (!s) continue;
        const H = g.h * (0.26 + rnd(i + 5) * 0.52) * s, X = x + Math.sin(t * 1.3 + i) * 2.5 * s * e, Y = g.bot - 1 - H;
        stroke('leaf', 0.8, 1.7); c.beginPath(); c.moveTo(x, g.bot - 1); c.quadraticCurveTo(x, g.bot - H * 0.6, X, Y); c.stroke();
        fill('leaf', 0.8); for (const d of [-1, 1]) oval(c, x + d * 4 * s, g.bot - H * (d > 0 ? 0.5 : 0.66), 4.5 * s, 2 * s, d * -0.5);
        const f = clamp((p - 0.6 - rnd(i + 8) * 0.25) * 7);
        if (f && i % 2) { fill(['warm', 'gold', 'pink'][i % 3], 0.95); for (let j = 0; j < 5; j++) dot(c, X + Math.cos(j * 1.257) * 3 * f, Y + Math.sin(j * 1.257) * 3 * f, 2.2 * f); fill('text', 0.9); dot(c, X, Y, 1.6 * f); }
      }
    },
    // Rides the edge of the fill, then lifts off the page.
    rocket(c, g, p, t, e, dt, m) {
      const up = clamp(1 - g.left / 4), x = 16 + p * (g.w - 32), y = g.mid - up * up * (g.over + g.h * 0.6), a = -up * 0.9, sh = p < 0.05 ? Math.sin(t * 60) * 1.2 * e : 0;
      m.q = m.q || [];
      if (e > 0.05) for (let i = 0; i < 3; i++) m.q.push({ x: x - 15 * Math.cos(a), y: y - 15 * Math.sin(a), vx: -40 - Math.random() * 60, vy: (Math.random() - 0.5) * 26, l: 1 });
      m.q = m.q.filter((s) => (s.l -= dt * 1.6) > 0);
      m.q.forEach((s) => { s.x += s.vx * dt; s.y += s.vy * dt; fill(s.l > 0.6 ? 'gold' : 'warm', s.l * 0.5 * e); dot(c, s.x, s.y, 1.6 + (1 - s.l) * 5); });
      at(c, x, y + sh, a, () => {
        c.scale(0.8, 0.8);
        fill('warm', 1); c.beginPath(); c.moveTo(-14, -6); c.lineTo(-20, -13); c.lineTo(-5, -7); c.lineTo(-5, 7); c.lineTo(-20, 13); c.lineTo(-14, 6); c.fill();
        fill('paper', 1); c.beginPath(); c.moveTo(-15, -7); c.quadraticCurveTo(8, -11, 21, 0); c.quadraticCurveTo(8, 11, -15, 7); c.closePath(); c.fill();
        fill('cool', 1); dot(c, 4, 0, 3.6);
      });
    },
    // A line of handwriting that writes itself as the block goes.
    pen(c, g, p, t, e) {
      const [a, b] = room(g), X = a + (b - a) * p, Y = (x) => g.mid + g.h * 0.12 + Math.sin(x * 0.31) * g.h * 0.13 * (0.5 + 0.5 * Math.sin(x * 0.053)) + Math.sin(x * 0.11) * 2;
      const gap = (x) => Math.sin(x * 0.035 + 1) > 0.86; // between words
      stroke('text', 0.34, 1.4); c.lineCap = 'round'; c.beginPath(); let on = false;
      for (let x = a; x <= X; x += 1.5) { if (gap(x)) { on = false; continue; } if (on) c.lineTo(x, Y(x)); else c.moveTo(x, Y(x)); on = true; }
      c.stroke();
      at(c, X, Y(X) + Math.sin(t * 14) * 0.8 * e, -0.95, () => { fill('gold', 0.95); c.fillRect(4, -2, 14, 4); fill('text', 0.8); c.beginPath(); c.moveTo(0, 0); c.lineTo(4, -2); c.lineTo(4, 2); c.fill(); });
    },
    bubbles(c, g, p, t, e) {
      for (let i = 0; i < 26; i++) {
        const v = 0.16 + rnd(i) * 0.16, n = t * v + rnd(i + 40), q = n % 1, x = rnd(i + Math.floor(n) * 17) * g.w + Math.sin(t * 2 + i) * 4, y = g.bot - q * (g.h + g.over * 0.5), r = 2 + rnd(i + 5) * 5;
        const a = Math.sin(q * Math.PI) * 0.6 * e; stroke('cool', a, 1); c.beginPath(); c.arc(x, y, r, 0, TAU); c.stroke(); fill('text', a * 0.8); dot(c, x - r * 0.35, y - r * 0.35, r * 0.18);
      }
    },
    // The tide comes in with the block.
    sea(c, g, p, t, e) {
      for (let j = 0; j < 3; j++) {
        fill('cool', 0.1 + j * 0.04); c.beginPath(); c.moveTo(0, g.bot);
        for (let x = 0; x <= g.w; x += 6) c.lineTo(x, g.bot - g.h * (0.1 + p * 0.5) + j * 4 + Math.sin(x * 0.03 + t * (0.9 + j * 0.3) + j * 2) * 3);
        c.lineTo(g.w, g.bot); c.fill();
      }
    },
    // The stars come out one by one; now and then one falls.
    stars(c, g, p, t, e) {
      const n = 60; for (let i = 0; i < n * clamp(0.15 + p); i++) { fill(i % 7 ? 'text' : 'gold', (0.25 + rnd(i) * 0.45) * (1 - e * 0.5 * (0.5 + 0.5 * Math.sin(t * (1 + rnd(i) * 2) + i)))); dot(c, rnd(i + 3) * g.w, g.top + 4 + rnd(i + 9) * (g.h - 8), 0.6 + rnd(i + 4) * 0.8); }
      const q = (t % 7) / 0.7; if (q < 1) { const x = g.w * (0.3 + 0.5 * rnd(Math.floor(t / 7))) + q * 90, y = g.top + 3 + q * g.h * 0.6; stroke('text', (1 - q) * 0.8 * e, 1.2); line(c, x, y, x - 22, y - 6); }
    },
    // One slow breath, in and out.
    breath(c, g, p, t, e) {
      const [a, b] = room(g), x = (a + b) / 2, r = 0.5 - 0.5 * Math.cos((t * TAU) / 9);
      for (let i = 3; i > 0; i--) { fill('rest', 0.1 + 0.05 * (3 - i)); oval(c, x, g.mid, (g.h * 0.16 + r * e * g.h * 0.24) * i * 0.62, (g.h * 0.16 + r * e * g.h * 0.24) * i * 0.62); }
    },
    // A heartbeat, drawn as far as you've come. It's quicker in the middle.
    pulse(c, g, p, t, e) {
      const [a, b] = room(g), X = a + (b - a) * p, per = 74;
      const Y = (x) => { const u = ((x - a) % per) / per; const s = u < 0.42 ? 0 : u < 0.48 ? -(u - 0.42) / 0.06 * 0.2 : u < 0.53 ? 1 - Math.abs(u - 0.505) / 0.025 : u < 0.58 ? -0.35 * (1 - Math.abs(u - 0.555) / 0.025) : 0; return g.mid - s * g.h * 0.36; };
      stroke('warm', 0.6, 1.5); c.lineJoin = 'round'; c.beginPath(); c.moveTo(a, Y(a)); for (let x = a; x <= X; x += 1) c.lineTo(x, Y(x)); c.stroke();
      const beat = Math.pow(Math.abs(Math.sin(t * 3.4)), 8) * e; fill('warm', 0.95); dot(c, X, Y(X), 2.4 + beat * 2.4);
    },
    // Little brackets rain down, as in that film.
    code(c, g, p, t, e) {
      const ch = '{}[]()<>;=/*01'; c.font = `500 ${Math.round(g.h * 0.28)}px ui-monospace, Menlo, monospace`; c.textAlign = 'center';
      const [a, b] = room(g), n = Math.floor((b - a) / 15);
      for (let i = 0; i < n; i++) for (let j = 0; j < 3; j++) { const v = 0.35 + rnd(i) * 0.5, q = (t * v + rnd(i + 20) + j * 0.2) % 1.2; if (q > 1) continue; fill('rest', Math.sin(q * Math.PI) * (0.6 - j * 0.17) * e); c.fillText(ch[Math.floor(rnd(i * 9 + j + Math.floor(t * 3)) * ch.length)], a + i * 15 + 7, g.top + q * g.h + 3); }
    },
    notes(c, g, p, t, e) {
      const [a, b] = room(g); c.textAlign = 'center';
      for (let i = 0; i < 9; i++) { const n = t * 0.2 + i / 9, q = n % 1, x = a + (b - a) * rnd(i + Math.floor(n) * 5) + Math.sin(t * 2 + i) * 5; c.font = `${Math.round(g.h * (0.36 + rnd(i) * 0.18))}px "Apple Symbols", system-ui, sans-serif`; fill(['warm', 'gold', 'rest', 'cool'][i % 4], Math.sin(q * Math.PI) * 0.85 * e); c.fillText('♪♫♩'[i % 3], x, g.bot - q * (g.h + g.over * 0.6)); }
    },
    // A coin for every bit of time, stacking up.
    coins(c, g, p, t, e) {
      const [a, b] = room(g), per = 5, n = Math.floor((b - a) / 26) * per * p;
      for (let i = 0; i < n; i++) {
        const s = Math.floor(i / per), j = i % per, last = n - i < 1, drop = last ? (1 - (n % 1 || 1)) * g.h * 0.5 : 0, y = g.bot - 5 - j * 4 - drop;
        fill('gold', 0.95); oval(c, a + 12 + s * 26, y, 9, 3.4); stroke('paperInk', 0.35, 1); c.beginPath(); c.ellipse(a + 12 + s * 26, y, 9, 3.4, 0, 0, TAU); c.stroke();
      }
    },
    // Letters leave, one after another.
    post(c, g, p, t, e) {
      const [a, b] = room(g);
      for (let i = 0; i < 4; i++) {
        const q = (t * 0.17 + i / 4) % 1, x = a + (b - a) * q * q, y = g.mid + Math.sin(q * 9 + i) * g.h * 0.12;
        at(c, x, y, Math.sin(q * 9 + i) * 0.12 - 0.08, () => { const o = Math.sin(q * Math.PI) * 0.9 * e; fill('paper', o); c.fillRect(-8, -5.5, 16, 11); stroke('paperInk', o * 0.6, 1); c.strokeRect(-8, -5.5, 16, 11); line(c, -8, -5.5, 0, 1, 8, -5.5); });
      }
    },
    // Dabs of colour until the line is a painting.
    paint(c, g, p, t, e) {
      const [a, b] = room(g), n = Math.floor((b - a) / 9), cols = ['warm', 'gold', 'rest', 'cool', 'pink'];
      for (let i = 0; i < n * p; i++) { fill(cols[Math.floor(rnd(i) * 5)], 0.34); oval(c, a + (i / n) * (b - a), g.mid + (rnd(i + 5) - 0.5) * g.h * 0.5, 8 + rnd(i + 2) * 9, 3 + rnd(i + 6) * 3, (rnd(i + 1) - 0.5) * 1.4); }
      at(c, a + p * (b - a) + 3, g.mid + Math.sin(t * 5) * g.h * 0.14 * e, -0.8, () => { fill('warm', 1); oval(c, 3, 0, 4.5, 2.6); fill('gold', 1); c.fillRect(7, -1.3, 15, 2.6); });
    },
    // Balloons go up through the line and out of the top.
    party(c, g, p, t, e) {
      const cols = ['warm', 'gold', 'rest', 'cool', 'pink'];
      for (let i = 0; i < 9; i++) { const n = t * (0.1 + rnd(i) * 0.07) + rnd(i + 30), q = n % 1, x = g.x1 + (g.end - g.x1) * rnd(i + Math.floor(n) * 3) + Math.sin(t + i) * 5, y = g.bot + 14 - q * (g.h + g.over + 24); fill(cols[i % 5], 0.85 * e); oval(c, x, y, 6, 7.5); stroke(cols[i % 5], 0.4 * e, 1); c.beginPath(); c.moveTo(x, y + 7.5); c.quadraticCurveTo(x + Math.sin(t * 2 + i) * 4, y + 14, x, y + 20); c.stroke(); }
    },
    // It snows, and it settles.
    snow(c, g, p, t, e) {
      for (let i = 0; i < 60; i++) { const n = t * (0.1 + rnd(i) * 0.1) + rnd(i + 50), q = n % 1, x = rnd(i + Math.floor(n) * 11) * g.w + Math.sin(t + i) * 6; fill('snow', 0.7 * Math.min(1, (1 - q) * 6) * e); dot(c, x, g.top + q * g.h, 0.9 + rnd(i + 2) * 1.2); }
      fill('snow', 0.5); c.beginPath(); c.moveTo(0, g.bot); for (let x = 0; x <= g.w; x += 8) c.lineTo(x, g.bot - p * g.h * (0.16 + 0.07 * Math.sin(x * 0.021) + 0.04 * Math.sin(x * 0.07))); c.lineTo(g.w, g.bot); c.fill();
    },
    // Burns down as the block does.
    fire(c, g, p, t, e) {
      const [a, b] = room(g), n = Math.floor((b - a) / 9);
      for (const [name, s, o] of [['warm', 1, 0.42], ['gold', 0.6, 0.6]]) for (let i = 0; i < n; i++) { const x = a + i * 9 + 4, H = g.h * (0.16 + rnd(i) * 0.36) * s * (1 - p * 0.65) * (1 + 0.4 * e * Math.sin(t * (6 + rnd(i) * 5) + i * 2)); fill(name, o); c.beginPath(); c.moveTo(x - 6 * s, g.bot); c.quadraticCurveTo(x - 5 * s, g.bot - H * 0.5, x + Math.sin(t * 5 + i) * 2 * e, g.bot - H); c.quadraticCurveTo(x + 5 * s, g.bot - H * 0.5, x + 6 * s, g.bot); c.fill(); }
      for (let i = 0; i < 12; i++) { const q = (t * 0.35 + rnd(i)) % 1; fill('gold', (1 - q) * 0.8 * e); dot(c, a + (b - a) * rnd(i + 3) + Math.sin(t * 3 + i) * 5, g.bot - 6 - q * (g.h + g.over * 0.6), 1.1); }
    },
    // A paper plane, and where it has been.
    plane(c, g, p, t, e) {
      const x = 14 + p * (g.w - 28), Y = (v) => g.mid + Math.sin(v * 0.022) * g.h * 0.24, y = Y(x) + Math.sin(t * 2) * 1.5 * e;
      stroke('text', 0.3, 1.2); c.setLineDash([2, 6]); c.beginPath(); c.moveTo(8, Y(8)); for (let v = 8; v < x - 12; v += 4) c.lineTo(v, Y(v)); c.stroke(); c.setLineDash([]);
      at(c, x, y, Math.atan(Math.cos(x * 0.022) * g.h * 0.24 * 0.022) - 0.06, () => { fill('paper', 1); c.beginPath(); c.moveTo(13, 0); c.lineTo(-10, -8); c.lineTo(-5, 0); c.fill(); fill('paper', 0.7); c.beginPath(); c.moveTo(13, 0); c.lineTo(-10, 7); c.lineTo(-5, 0); c.fill(); });
    },
    // Pages turn over and drift.
    pages(c, g, p, t, e) {
      const [a, b] = room(g);
      for (let i = 0; i < 6; i++) { const q = (t * 0.12 + i / 6) % 1, x = a + (b - a) * q, y = g.mid + Math.sin(q * 7 + i * 2) * g.h * 0.2, f = Math.cos(t * 1.8 + i * 1.3); at(c, x, y, Math.sin(t + i) * 0.3, () => { const o = Math.sin(q * Math.PI) * 0.85 * e; fill('paper', o); c.fillRect(-6 * Math.abs(f), -8, 12 * Math.abs(f), 16); stroke('paperInk', o * 0.35, 1); if (Math.abs(f) > 0.4) for (let j = -4; j <= 4; j += 4) line(c, -4 * Math.abs(f), j, 4 * Math.abs(f), j); }); }
    },
  };

  // Words to drawings, the first that fits wins, so the more particular come first. Whole words (and their usual
  // endings), so "recall" isn't a call and "planet" isn't a plant.
  const W = (s) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${s})(?![\\p{L}\\p{N}])`, 'iu');
  const WORDS = [
    ['party', W('birthday|bday|party|celebrat\\w*|anniversary|balloons?|cake')],
    ['rocket', W('launch\\w*|ship|ships|shipping|deploy\\w*|releas\\w*|go live|rockets?|product hunt')],
    ['paws', W('dogs?|pupp(?:y|ies)|cats?|kittens?|vet')],
    ['snow', W('snow\\w*|christmas|xmas|ski|skiing|sledd?ing|gift wrapping|wrap gifts|wrap presents|winter')],
    ['steam', W('coffee|tea|chai|matcha|espresso|latte|cappuccino|cocoa|hot chocolate|kettle|soup|ramen|noodles')],
    ['garden', W('plants?|planting|garden\\w*|flowers?|water the \\w+|weeding|seeds?|repot\\w*|allotment|spring')],
    ['bubbles', W('clean\\w*|tidy\\w*|dish(?:es)?|wash\\w*|laundry|showers?|bath|mop\\w*|chores|housework')],
    ['sea', W('swim\\w*|beach|sea|ocean|surf\\w*|sail\\w*|pool|fishing|kayak\\w*|boat')],
    ['fire', W('cook\\w*|bak(?:e|ing)|roast\\w*|grill\\w*|bbq|barbecue|dinner|fire|campfire|camping|candles?|pizza')],
    ['pulse', W('gym|work ?outs?|runs?|running|jog\\w*|cardio|exercise|squats?|push ?ups?|plank\\w*|hiit|cycl(?:e|ing)|bike|weights|lift(?:ing)?|tennis|football|basketball')],
    ['breath', W('meditat\\w*|breath\\w*|yoga|mindful\\w*|pray\\w*|relax\\w*|breather|stretch\\w*|pause|therapy')],
    ['feet', W('walk\\w*|hik(?:e|ing)|stroll\\w*|errands?|steps|wander\\w*|school run|shopping|groceries')],
    ['rain', W('naps?|rest|lie down|rain\\w*|umbrella|siesta')],
    ['stars', W('sleep\\w*|bed ?time|night|stars?|dream\\w*|wind down|evening|astronomy|recharge')],
    ['plane', W('flights?|fly(?:ing)?|travel\\w*|trips?|airport|holidays?|vacation|pack(?:ing)?|passports?|visa')],
    ['notes', W('music|piano|guitar|violin|drums?|sing\\w*|songs?|practi[cs]e scales|playlist|band|choir|dance|dancing')],
    ['voices', W('calls?|calling|phone|meetings?|stand-?up|1:1|one on one|interviews?|podcasts?|zoom|catch ?up|sync|talk|chat|demo|webinar')],
    ['post', W('e-?mails?|inbox|mail|letters?|repl(?:y|ies)|slack|messages?|newsletters?|outreach|post')],
    ['coins', W('tax(?:es)?|invoic\\w*|budget\\w*|bills?|money|financ\\w*|accounts|accounting|bookkeeping|expenses?|payroll|pricing|bank\\w*|savings')],
    ['code', W('cod(?:e|ing)|debug\\w*|refactor\\w*|bugs?|program\\w*|api|backend|frontend|scripts?|tests|github|pull requests?|pr|prs|mvp')],
    ['paint', W('paint\\w*|draw\\w*|sketch\\w*|design\\w*|illustrat\\w*|figma|logo|colou?rs?|art|wireframes?|moodboard')],
    ['pages', W('read\\w*|books?|stud(?:y|ying)|chapters?|research\\w*|papers?|revis(?:e|ion)|homework|exam|library|course|learn\\w*')],
    ['pen', W('writ(?:e|ing)|drafts?|essays?|blog\\w*|journal\\w*|proposals?|copy|notes|outline|story|novel|poems?|report|thesis|script|speech')],
  ];

  window.LineFX = {
    names: Object.keys(ART),
    // The drawing for a line's words, or null: most lines are just lines.
    find(text) { const w = WORDS.find(([, re]) => re.test(text || '')); return w ? w[0] : null; },
    // Colours for the theme the page is in now. The names above are all a drawing knows.
    theme(css, light) {
      const v = (n) => css.getPropertyValue(n).trim();
      k = { warm: v('--t-danger'), gold: v('--t-accent'), rest: v('--t-rest'), cool: v('--t-link'), text: v('--t-ink'), pink: light ? '#d2699a' : '#f6a6c8', leaf: light ? '#4b9a5e' : '#62be78', paper: light ? '#efe1c9' : '#f4ecdf', paperInk: '#5a4632', snow: light ? '#a9bccb' : '#eef4fa' };
    },
    draw(name, c, g, p, t, e, dt, m, alpha = 1) {
      const f = ART[name]; if (!f) return;
      c0 = c; base = alpha; c.save(); f(c, g, 0.03 + 0.97 * clamp(p), t, clamp(e), dt, m); // a little to see from the first second c.restore();
    },
  };
})();
