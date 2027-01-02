import { Merge } from "@dynadoro/sync/merge";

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
