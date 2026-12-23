import { describe, expect, it } from "vitest";
import { finishedLocations, locationAccess, normLocation } from "../src/worker/logic";

describe("finished-location lock", () => {
  const mine = [{ location: "A-1" }, { location: "A-1" }, { location: "b-2" }, { location: "C-3" }];
  it("every location with my counts is finished, except the active one", () => {
    expect([...finishedLocations(mine, "C-3")].sort()).toEqual(["A-1", "B-2"]);
    expect(finishedLocations(mine, null).size).toBe(3);
  });
  it("a finished location typed by hand is locked, even in other case/spacing", () => {
    const f = finishedLocations(mine, null);
    expect(locationAccess("A-1", f, false)).toBe("locked");
    expect(locationAccess(" a-1 ", f, false)).toBe("locked");
    expect(locationAccess("B-2", f, false)).toBe("locked");
  });
  it("scanning its QR lets the worker back in, to count again", () => {
    expect(locationAccess("A-1", finishedLocations(mine, null), true)).toBe("revisit");
  });
  it("a new location is open either way", () => {
    const f = finishedLocations(mine, null);
    expect(locationAccess("D-4", f, false)).toBe("open");
    expect(locationAccess("D-4", f, true)).toBe("open");
  });
  it("normLocation", () => expect(normLocation(" x-1 ")).toBe("X-1"));
});
