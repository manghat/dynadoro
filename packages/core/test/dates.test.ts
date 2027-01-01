// Dates at the end of a line: read, kept out of its name, and left alone by everything that changes its size.
import { describe, expect, it } from "vitest";
import { cutDates, onSize, readDates, taskMatch, writeDates, writeUnits } from "../src/text";

describe("dates", () => {
  it("come off the end of a line, in any order", () => {
    expect(cutDates("Copy - 2 !2027-01-15 !by 2027-02-01")).toEqual(["Copy - 2", " !2027-01-15 !by 2027-02-01"]);
    expect(readDates(" !by 2027-02-01 !14:00 !every 2 weeks !2027-01-15")).toEqual({ by: "2027-02-01", time: "14:00", every: "2 weeks", when: "2027-01-15" });
  });
  it("are only dates at the end, after a space, and on days that exist", () => {
    for (const s of ["Ship it!", "wow !soon", "a !2027-01-15 b", "x !2027-02-30", "x !25:00", "!2027-01-15", "a!2027-01-15", "every fri"]) expect(cutDates(s)).toEqual([s, ""]);
  });
  it("write back as they were read", () => {
    const d = { when: "2027-01-15", time: "09:30", every: "fri", by: "2027-02-01" };
    expect(readDates(writeDates(d))).toEqual(d);
  });
  it("leave the size readable, and survive changes to it", () => {
    expect(taskMatch("Copy - 2p !2027-01-15")!.slice(1, 4)).toEqual(["Copy", "2", "p"]);
    expect(taskMatch("Copy !2027-01-15")).toBeNull();
    expect(onSize("Copy - 2 !2027-01-15", (s) => s.replace(/2$/, "3"))).toBe("Copy - 3 !2027-01-15");
    expect(writeUnits("Copy - 2 !by 2027-01-15", "project", "plan")).toBe("Copy - 2p !by 2027-01-15");
  });
});
