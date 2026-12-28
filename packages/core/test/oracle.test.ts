import { expect, test } from "vitest";
import { loadOracle } from "./oracle";

test("the shipped app boots headless and answers a page", () => {
  const o = loadOracle();
  const S = o.T.state();
  S.settings.startNext = "auto";
  const doc = S.docs[0];
  doc.text = "Write - 20\nbreak - 5\nEmail - 30\n? finish";
  const rows = o.T.ledgerRows(doc).map((r: { html: string } | undefined) => o.strip(r?.html));
  expect(rows).toHaveLength(4);
  expect(rows[2]).toContain("30m");
  o.T.select(doc.id);
  o.T.restartPlan(doc.id);
  expect(S.run.phase).toBe("running");
  o.setNow(Date.UTC(2026, 11, 1, 9, 21, 0));
  o.T.advance();
  expect(S.run.index).toBe(1);
  o.close();
});
