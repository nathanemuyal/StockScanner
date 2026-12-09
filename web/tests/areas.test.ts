import { describe, expect, it } from "vitest";
import { isAreaTaken, locationInArea, locationInPrefixes } from "../src/lib/areas";

describe("areas", () => {
  it("matches prefixes case-insensitively", () => {
    expect(locationInPrefixes("a-01-02", ["A-", "B-"])).toBe(true);
    expect(locationInPrefixes("C-01", ["A-", "B-"])).toBe(false);
  });
  it("no prefixes means no restriction", () => {
    expect(locationInPrefixes("X", [])).toBe(true);
    expect(locationInArea("X", null)).toBe(true);
    expect(locationInArea("X", { locationPrefixes: ["A"] })).toBe(false);
  });
  it("taken by someone else", () => {
    expect(isAreaTaken({ assignedUid: "u2" }, "u1")).toBe(true);
    expect(isAreaTaken({ assignedUid: "u1" }, "u1")).toBe(false);
    expect(isAreaTaken({ assignedUid: null }, "u1")).toBe(false);
  });
});
