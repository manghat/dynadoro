import { expect, test } from "vitest";
import { Merge, Sync } from "../src/index";

test("the shipped sync code loads as it is", () => {
  expect(Merge.mergeText("Write - 20", "✓ Write - 20", "Write - 30")).toBe("✓ Write - 30");
  const key = "A".repeat(43);
  expect(Sync.fromRecovery(Sync.toRecovery(key))).toBe(key);
});
