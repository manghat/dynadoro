// The merge rules on their own, for what doesn't need the engine: it's most of this package.
// @ts-ignore: plain script, typed below
import * as file from "../../../web/sync/merge.js";

type Json = Record<string, unknown>;
export interface MergeApi {
  stable(v: unknown): string; same(a: unknown, b: unknown): boolean;
  score(a: string, b: string): number;
  followLine(from: string, to: string, line: number): number;
  mergeText(base: string, mine: string, theirs: string): string;
  mergeMap(base: Json | undefined, mine: Json | undefined, theirs: Json | undefined): Json;
  mergeVault(base: Json | null, mine: Json, theirs: Json | null): Json;
  tidyFolders(f: unknown): { list: string[]; at: Record<string, string> };
  cleanPeople(raw: unknown): Record<string, { name?: string; updatedAt: number; removed?: true; bells?: Record<string, unknown> }>;
  mergePeople(mine: unknown, theirs: unknown, now?: number): Record<string, { name?: string; updatedAt: number; removed?: true; bells?: Record<string, unknown> }>;
}
// The files export through `module.exports` where there is one (bundlers, tests) and a global where there isn't.
export const from = <T>(file: unknown, name: string): T => {
  const api = (file as { default?: T }).default ?? (globalThis as unknown as Record<string, T | undefined>)[name];
  if (!api) throw new Error(`${name} didn't load`);
  return api;
};
export const Merge: MergeApi = from<MergeApi>(file, "DynaMerge");
