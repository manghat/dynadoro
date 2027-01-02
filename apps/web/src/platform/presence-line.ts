import { Merge } from "@dynadoro/sync/merge";

const COLORS = ["#2563eb", "#0d9488", "#9333ea", "#db2777", "#4f46e5", "#0891b2"] as const;

export function colorFor(personId: string): string {
  let h = 2166136261;
  for (let i = 0; i < personId.length; i++) h = Math.imul(h ^ personId.charCodeAt(i), 16777619);
  return COLORS[(h >>> 0) % COLORS.length]!;
}

/** Locate the line a peer is on even while texts differ briefly, or -1 if the line was deleted. */
export function resolvePeerLine(docText: string, peerLine: number, peerWords: string): number {
  if (peerLine < 0) return -1;
  const lines = docText.split("\n");
  const trimmed = peerWords.trim();
  if (peerLine < lines.length) {
    const at = lines[peerLine]!.trim();
    if (!trimmed && !at) return peerLine;
    if (trimmed && at === trimmed) return peerLine;
  }
  if (!trimmed) return -1;
  let best = -1, bestDist = Infinity;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]!.trim() === trimmed) {
      const d = Math.abs(i - peerLine);
      if (d < bestDist) { best = i; bestDist = d; }
    }
  }
  if (best >= 0) return best;
  for (let i = 0; i < lines.length; i++) {
    const s = Merge.score(trimmed, lines[i]!.trim());
    if (s >= 2) {
      const d = Math.abs(i - peerLine);
      if (d < bestDist) { best = i; bestDist = d; }
    }
  }
  return best;
}
