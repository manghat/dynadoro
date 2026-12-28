// Draws the installed app's icons into public/icons: `tools/solo node apps/web/src/platform/make-icons.mjs`.
// The mark is mac/make-icon.swift's: a glowing ring, three quarters full.
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const out = fileURLToPath(new URL("../../public/icons/", import.meta.url));
const defs = `<defs><linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#29211c"/><stop offset="1" stop-color="#0e0d0b"/></linearGradient>
<radialGradient id="g"><stop stop-color="#ff7557" stop-opacity=".38"/><stop offset="1" stop-color="#ff7557" stop-opacity="0"/></radialGradient>
<linearGradient id="r" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#ffb35c"/><stop offset="1" stop-color="#ff7557"/></linearGradient>
<filter id="s" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="20"/></filter></defs>`;
const arc = (c) => `<path d="M512 262A250 250 0 1 1 262 512" fill="none" stroke="${c}" stroke-width="46" stroke-linecap="round"/>`;
const mark = `<circle cx="512" cy="512" r="380" fill="url(#g)"/><circle cx="512" cy="512" r="250" fill="none" stroke="#fff" stroke-opacity=".07" stroke-width="46"/><g filter="url(#s)" opacity=".8">${arc("#ff7557")}</g>${arc("url(#r)")}<circle cx="512" cy="512" r="34" fill="#f5ede6"/>`;
const flat = `${arc("#fff")}<circle cx="512" cy="512" r="38" fill="#fff"/>`;
const tile = `<rect x="64" y="64" width="896" height="896" rx="210" fill="url(#b)"/>`, glyph = (d) => `<g fill="none" stroke="url(#r)" stroke-width="72" stroke-linecap="round" stroke-linejoin="round">${d}</g>`;
const at = (k, x) => `<g transform="translate(512 512) scale(${k}) translate(-512 -512)">${x}</g>`;
const icons = {
  "icon-192": [192, tile + at(1.12, mark)], "icon-512": [512, tile + at(1.12, mark)],
  // Phones cut these to their own shape: full bleed, the ring inside the middle four fifths.
  "maskable-512": [512, `<rect width="1024" height="1024" fill="url(#b)"/>${at(1.1, mark)}`],
  "apple-180": [180, `<rect width="1024" height="1024" fill="url(#b)"/>${at(1.28, mark)}`],
  "mono-512": [512, at(1.3, flat)], badge: [96, at(1.75, flat)],
  "new-96": [96, tile + glyph('<path d="M512 320v384M320 512h384"/>')], "start-96": [96, tile + glyph('<path d="M424 330l270 182-270 182z" fill="url(#r)"/>')],
};
mkdirSync(out, { recursive: true });
const browser = await chromium.launch(), page = await browser.newPage();
for (const [name, [size, body]] of Object.entries(icons)) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>body{margin:0}svg{display:block}</style><svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1024 1024">${defs}${body}</svg>`);
  writeFileSync(`${out}${name}.png`, await page.screenshot({ omitBackground: true }));
}
// One sheet to look at, when asked.
if (process.argv[2]) {
  await page.setViewportSize({ width: 1000, height: 260 });
  await page.setContent(`<body style="margin:0;background:#667;display:flex;gap:12px;padding:16px">${Object.entries(icons).map(([, [, b]], i) => `<svg style="${i === 2 ? "clip-path:circle(50%)" : ""}" width="110" height="110" viewBox="0 0 1024 1024">${defs}${b}</svg>`).join("")}`);
  await page.screenshot({ path: process.argv[2] });
}
await browser.close();
