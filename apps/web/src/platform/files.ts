// Pages out as Markdown files, and in. Several go out as one .zip: a browser stops a page that saves twenty files.
import type { Core, Doc } from "@dynadoro/core";

const EXT = /\.(md|markdown|txt)$/i;
/** Names that work on every system, and differ even where capitals don't count. */
export function fileNames(docs: Doc[]): Map<string, string> {
  const taken = new Set<string>(), out = new Map<string, string>();
  for (const d of docs) {
    // oxlint-disable-next-line no-control-regex -- taking control characters out is the point
    const stem = (d.name || (d.kind === "plan" ? "Plan" : "Project")).replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").replace(/^[. ]+|[. ]+$/g, "").slice(0, 60) || "Page";
    let name = `${stem}.md`;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${stem} ${n}.md`;
    taken.add(name.toLowerCase()); out.set(d.id, name);
  }
  return out;
}
const table = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1; return n >>> 0; });
const crc = (u: Uint8Array) => { let c = ~0; for (const b of u) c = (c >>> 8) ^ table[(c ^ b) & 255]!; return ~c >>> 0; };
/** A plain .zip, nothing compressed: pages are small. */
export function zip(files: { name: string; text: string }[], at = new Date()): Uint8Array {
  const enc = new TextEncoder(), parts: Uint8Array[] = [], index: Uint8Array[] = []; let offset = 0;
  const time = (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1), date = ((at.getFullYear() - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate();
  const record = (sizes: [number, number][]) => { const u = new Uint8Array(sizes.reduce((n, [w]) => n + w, 0)), v = new DataView(u.buffer); let i = 0; for (const [w, x] of sizes) { if (w === 4) v.setUint32(i, x, true); else v.setUint16(i, x, true); i += w; } return u; };
  for (const f of files) {
    const name = enc.encode(f.name), data = enc.encode(f.text);
    const same: [number, number][] = [[2, 20], [2, 0x800], [2, 0], [2, time], [2, date], [4, crc(data)], [4, data.length], [4, data.length], [2, name.length], [2, 0]];
    parts.push(record([[4, 0x04034b50], ...same]), name, data);
    index.push(record([[4, 0x02014b50], [2, 20], ...same, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]]), name);
    offset += 30 + name.length + data.length;
  }
  const size = index.reduce((n, u) => n + u.length, 0), all = [...parts, ...index, record([[4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, offset], [2, 0]])];
  const out = new Uint8Array(all.reduce((n, u) => n + u.length, 0)); let i = 0; for (const u of all) { out.set(u, i); i += u.length; }
  return out;
}
function download(name: string, blob: Blob) {
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
export function exportPages(core: Core, docId?: string): void {
  const names = fileNames(core.state.docs), docs = core.state.docs.filter((d) => !docId || d.id === docId);
  const files = docs.map((d) => ({ name: names.get(d.id)!, text: core.toMarkdown(d) }));
  if (files.length === 1) download(files[0]!.name, new Blob([files[0]!.text], { type: "text/markdown;charset=utf-8" }));
  else if (files.length) download("Dynadoro.zip", new Blob([zip(files) as BlobPart], { type: "application/zip" }));
}
export async function importFiles(core: Core, files: File[]): Promise<string[]> {
  const ids: string[] = [];
  for (const f of files.filter((x) => EXT.test(x.name))) {
    const p = core.fromMarkdown(await f.text(), f.name), made = core.dispatch({ do: "newDoc", kind: p.kind ?? "plan", name: p.name ?? "", text: p.text ?? "" });
    if (!made.docId) continue;
    // What the file says about progress, folds and unknown front matter comes with it; its id only if it's free.
    core.replace((s) => { const d = s.docs.find((x) => x.id === made.docId); if (d) { const { id: _id, file: _file, ...rest } = p; Object.assign(d, rest); } }, "sync");
    ids.push(made.docId);
  }
  return ids;
}
