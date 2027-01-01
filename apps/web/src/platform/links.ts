// A page as a link: the whole page is packed after the `#`, which browsers never send to a server. Same format as the
// Mac app (web/app.js "A page as a link"), both ways.
import type { Core, Doc, Kind } from "@dynadoro/core";

export const SHARE_AT = "https://dynadoro.app/app/", MAX = 200_000;
const b64 = (u: Uint8Array) => { let s = ""; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
/** Reads to the end, giving up past MAX bytes: a link can claim to unpack to anything. */
async function drain(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const rd = stream.getReader(), out: Uint8Array[] = []; let n = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; n += value.length; if (n > MAX) { void rd.cancel(); throw new Error("too long"); } out.push(value); }
  const all = new Uint8Array(n); let i = 0; for (const x of out) { all.set(x, i); i += x.length; }
  return all;
}
const through = (u: Uint8Array, t: CompressionStream | DecompressionStream) => drain(new Blob([u as BlobPart]).stream().pipeThrough(t as unknown as ReadableWritablePair<Uint8Array, Uint8Array>));

const DONE = /^(?:✓|✔|\[x\])\s*/i, BOX = /^[-*+]\s+\[( |x|X)\](?=\s|$)\s*/;
/** What you send is the plan, not your day: ticks come off, so it starts from the top. */
export function shareText(core: Core, d: Doc): string {
  const L = core.lines(d);
  return d.text.split("\n").map((raw, i) => {
    if (L[i]?.type === "code") return raw;
    const m = /^([ \t]*)([\s\S]*)$/.exec(raw)!, body = m[2]!;
    return m[1]! + (BOX.test(body) ? body.replace(/\[[xX]\]/, "[ ]") : body.replace(DONE, ""));
  }).join("\n");
}
/** `line`: only that line and what's under it. */
export async function packPage(core: Core, page: Doc, line: number | null = null): Promise<string> {
  const d = line == null ? page : { ...page, ...core.branchPage(page, line)! };
  const raw = new TextEncoder().encode(JSON.stringify([d.kind === "plan" ? "plan" : "project", d.name || "", shareText(core, d)]));
  if (raw.length > MAX) throw new Error("too long");
  return typeof CompressionStream === "function" ? "1" + b64(await through(raw, new CompressionStream("deflate-raw"))) : "0" + b64(raw);
}
export interface Shared { kind: Kind; name: string; text: string }
// oxlint-disable-next-line no-control-regex -- taking control characters out is the point
export const cleanText = (s: string) => s.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
export async function unpackPage(code: string): Promise<Shared> {
  if (!/^[01][\w-]+$/.test(code) || code.length > MAX * 1.4) throw new Error("not a page");
  let u: Uint8Array = unb64(code.slice(1));
  if (code[0] === "1") u = await through(u, new DecompressionStream("deflate-raw"));
  const [kind, name, text] = JSON.parse(new TextDecoder().decode(u)) as unknown[];
  if (typeof text !== "string" || typeof name !== "string") throw new Error("not a page");
  return { kind: kind === "project" ? "project" : "plan", name: cleanText(name).replace(/\n/g, " ").slice(0, 60), text: cleanText(text) };
}

/** Safari only lets a tap write to the clipboard if the write starts right away, so it's handed a promise. */
export async function copyText(text: string | Promise<string>): Promise<void> {
  try {
    await navigator.clipboard.write([new ClipboardItem({ "text/plain": Promise.resolve(text).then((t) => new Blob([t], { type: "text/plain" })) })]);
    return;
  } catch { /* an older browser, or a page without https */ }
  const t = await text;
  try { await navigator.clipboard.writeText(t); return; } catch { /* the old way, then */ }
  const was = document.activeElement as HTMLElement | null, f = document.createElement("textarea");
  f.value = t; f.readOnly = true; f.style.cssText = "position:fixed;top:0;left:0;opacity:0;pointer-events:none";
  document.body.append(f); f.select(); const ok = document.execCommand("copy"); f.remove(); was?.focus({ preventScroll: true });
  if (!ok) throw new Error("no clipboard");
}
