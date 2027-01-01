// Folders: a path for each page, and every folder in order. The same rules as `tidyFolders` in web/sync/merge.js
// (docs/ARCHITECTURE.md "Folders"); test/folders.test.ts holds the two together.
export interface Folders { /** Every folder in order: "Clients", "Clients/Northwind". */ list: string[]; /** Page id → its folder. Not here: the top level. */ at: Record<string, string> }

// oxlint-disable-next-line no-control-regex -- a folder's name can't have them
const okDir = (p: unknown): string => (typeof p === "string" ? p.normalize("NFC").split("/").filter((x) => x && x[0] !== "." && !/[\u0000-\u001f\u007f]/.test(x)).slice(0, 12).join("/") : "");
/** Safe paths only, every parent listed, and one spelling for names that differ only by case. Tidying twice changes nothing. */
export function tidyFolders(f: { list?: unknown; at?: unknown } | null | undefined): Folders {
  const seen = new Map<string, string>(), list: string[] = [], at: Record<string, string> = {};
  const add = (p: unknown) => okDir(p).split("/").filter(Boolean).reduce((up, x) => {
    const path = up ? `${up}/${x}` : x, k = path.toLowerCase();
    if (!seen.has(k)) { seen.set(k, path); list.push(path); }
    return seen.get(k)!;
  }, "");
  ((f?.list as unknown[]) || []).forEach(add);
  const from = (f?.at || {}) as Record<string, unknown>;
  Object.keys(from).sort().forEach((id) => { const p = add(from[id]); if (p) at[id] = p; });
  return { list, at };
}
