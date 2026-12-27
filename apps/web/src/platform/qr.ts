// "Add a device": the recovery key as a QR code, shown on a signed-in device and scanned inside the app on the new one.
// The code is `DYNADORO:KEY:` and the key, not a web address, so a camera app that sees it has nowhere to send it.
// It's always the same length, so this draws one size of code only: version 4 (33 squares), error correction M.
const HEAD = "DYNADORO:KEY:", CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:", N = 33, DATA = 64, EC = 18;

export const keyToCode = (recovery: string): string => HEAD + recovery.replace(/[^0-9A-Z]/gi, "").toUpperCase();
/** The recovery key in what a camera read (or someone pasted), or null when it's something else. */
export function codeToKey(text: string): string | null {
  const t = text.trim().toUpperCase(); if (!t.startsWith(HEAD)) return null;
  const key = t.slice(HEAD.length); return /^[0-9A-Z]{52}$/.test(key) ? key : null;
}

// Error correction: Reed-Solomon over GF(256).
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
const mul = (a: number, b: number) => (a && b ? EXP[LOG[a]! + LOG[b]!]! : 0);
const GEN = (() => { let g = [1]; for (let i = 0; i < EC; i++) { const n = Array<number>(g.length + 1).fill(0); g.forEach((c, j) => { n[j]! ^= c; n[j + 1]! ^= mul(c, EXP[i]!); }); g = n; } return g; })();
function correction(data: number[]): number[] {
  const r = [...data, ...Array<number>(EC).fill(0)];
  for (let i = 0; i < data.length; i++) { const f = r[i]!; if (f) GEN.forEach((c, j) => { r[i + j]! ^= mul(c, f); }); }
  return r.slice(data.length);
}
const MASKS: ((y: number, x: number) => boolean)[] = [
  (y, x) => (y + x) % 2 === 0, (y) => y % 2 === 0, (_y, x) => x % 3 === 0, (y, x) => (y + x) % 3 === 0,
  (y, x) => ((y >> 1) + Math.floor(x / 3)) % 2 === 0, (y, x) => ((y * x) % 2) + ((y * x) % 3) === 0,
  (y, x) => (((y * x) % 2) + ((y * x) % 3)) % 2 === 0, (y, x) => (((y + x) % 2) + ((y * x) % 3)) % 2 === 0,
];

/** Rows of squares, true for dark. */
export function qr(text: string): boolean[][] {
  let bits = ""; const put = (v: number, n: number) => { bits += v.toString(2).padStart(n, "0"); };
  put(2, 4); put(text.length, 9);
  for (let i = 0; i < text.length; i += 2) {
    const a = CHARS.indexOf(text[i]!), b = i + 1 < text.length ? CHARS.indexOf(text[i + 1]!) : -2;
    if (a < 0 || b === -1) throw new Error("not for this kind of code");
    if (b >= 0) put(a * 45 + b, 11); else put(a, 6);
  }
  if (bits.length > DATA * 8) throw new Error("too long");
  bits += "0".repeat(Math.min(4, DATA * 8 - bits.length)); bits += "0".repeat((8 - (bits.length % 8)) % 8);
  const data = (bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2));
  for (let i = 0; data.length < DATA; i++) data.push(i % 2 ? 17 : 236);
  const blocks = [data.slice(0, DATA / 2), data.slice(DATA / 2)], ecs = blocks.map(correction), words: number[] = [];
  for (const set of [blocks, ecs]) for (let i = 0; i < set[0]!.length; i++) for (const b of set) words.push(b[i]!);
  const stream = words.flatMap((w) => Array.from({ length: 8 }, (_, i) => !!((w >> (7 - i)) & 1))).concat(Array<boolean>(7).fill(false));

  const cells = Array.from({ length: N }, () => Array<boolean | null>(N).fill(null));
  const box = (cy: number, cx: number, r: number, on: (d: number) => boolean) => { for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (cells[cy + y]?.[cx + x] !== undefined) cells[cy + y]![cx + x] = on(Math.max(Math.abs(y), Math.abs(x))); };
  for (const [y, x] of [[3, 3], [3, N - 4], [N - 4, 3]] as const) box(y, x, 4, (d) => d !== 2 && d !== 4);
  box(26, 26, 2, (d) => d !== 1);
  for (let i = 8; i < N - 8; i++) { cells[6]![i] = i % 2 === 0; cells[i]![6] = i % 2 === 0; }
  const format = (mask: number, m: (boolean | null)[][]) => {
    let v = mask << 10; for (let i = 14; i >= 10; i--) if ((v >> i) & 1) v ^= 0x537 << (i - 10); // level M is 00
    const f = ((mask << 10) | v) ^ 0x5412, bit = (i: number) => !!((f >> i) & 1);
    for (let i = 0; i < 15; i++) {
      const [y, x] = i < 6 ? [i, 8] : i < 8 ? [i + 1, 8] : i === 8 ? [8, 7] : [8, 14 - i];
      m[y]![x] = bit(i);
      if (i < 8) m[8]![N - 1 - i] = bit(i); else m[N - 15 + i]![8] = bit(i);
    }
    m[N - 8]![8] = true;
  };
  format(0, cells);
  const free = cells.map((r) => r.map((c) => c === null));
  let n = 0;
  for (let right = N - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right--;
    for (let k = 0; k < N; k++) for (const x of [right, right - 1]) { const y = up ? N - 1 - k : k; if (free[y]![x]) cells[y]![x] = stream[n++] ?? false; }
  }
  let best: boolean[][] = [], low = Infinity;
  MASKS.forEach((mask, i) => {
    const m = cells.map((r, y) => r.map((c, x) => (free[y]![x] && mask(y, x) ? !c : !!c)));
    format(i, m);
    const p = penalty(m); if (p < low) { low = p; best = m; }
  });
  return best;
}
function penalty(m: boolean[][]): number {
  let p = 0, dark = 0;
  const lines = [...m, ...m.map((_, x) => m.map((r) => r[x]!))];
  for (const l of lines) {
    const s = l.map((c) => (c ? 1 : 0)).join("");
    for (const run of s.match(/0{5,}|1{5,}/g) ?? []) p += run.length - 2;
    for (let i = 0; i + 11 <= s.length; i++) { const w = s.slice(i, i + 11); if (w === "10111010000" || w === "00001011101") p += 40; }
  }
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { if (m[y]![x]) dark++; if (y && x && m[y]![x] === m[y - 1]![x] && m[y]![x] === m[y]![x - 1] && m[y]![x] === m[y - 1]![x - 1]) p += 3; }
  return p + Math.floor(Math.abs((dark * 100) / (N * N) - 50) / 5) * 10;
}

type Reader = (v: HTMLVideoElement) => Promise<string | null>;
interface Detector { detect(v: HTMLVideoElement | HTMLCanvasElement): Promise<{ rawValue: string }[]> }
/** The browser's own reader, if it really works: some say they can read codes and then never answer. */
async function builtIn(): Promise<Detector | null> {
  const B = (window as { BarcodeDetector?: { new (o: { formats: string[] }): Detector; getSupportedFormats(): Promise<string[]> } }).BarcodeDetector;
  if (!B) return null;
  const tried = (async () => {
    if (!(await B.getSupportedFormats()).includes("qr_code")) return null;
    const d = new B({ formats: ["qr_code"] }), c = document.createElement("canvas"); c.width = c.height = 32; c.getContext("2d")!.fillRect(0, 0, 8, 8);
    await d.detect(c); return d;
  })().catch(() => null);
  return Promise.race([tried, new Promise<null>((ok) => setTimeout(() => ok(null), 1500))]);
}
/** Reads codes from the camera: the browser's reader, or a small library where there isn't one (iPhone). */
export async function createReader(): Promise<Reader> {
  const d = await builtIn();
  if (d) return async (v) => (await d.detect(v).catch(() => []))[0]?.rawValue ?? null;
  const { default: read } = await import("jsqr"), canvas = document.createElement("canvas"), g = canvas.getContext("2d", { willReadFrequently: true })!;
  return async (v) => {
    const k = Math.min(1, 720 / Math.max(v.videoWidth, v.videoHeight, 1)), w = (canvas.width = Math.round(v.videoWidth * k)), h = (canvas.height = Math.round(v.videoHeight * k));
    if (!w || !h) return null;
    g.drawImage(v, 0, 0, w, h);
    return read(g.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: "attemptBoth" })?.data ?? null;
  };
}
