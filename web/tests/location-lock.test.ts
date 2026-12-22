import { describe, expect, it } from "vitest";
import { finishedLocations, locationAccess, normLocation } from "../src/worker/logic";
import { addQuantity, unitsQuantity, type CountQuantity } from "../src/lib/counts";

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
  it("scanning its QR lets the worker back in, add-only", () => {
    expect(locationAccess("A-1", finishedLocations(mine, null), true)).toBe("revisit");
  });
  it("a new location is open either way", () => {
    const f = finishedLocations(mine, null);
    expect(locationAccess("D-4", f, false)).toBe("open");
    expect(locationAccess("D-4", f, true)).toBe("open");
  });
  it("normLocation", () => expect(normLocation(" x-1 ")).toBe("X-1"));
});

const pkg = (content: number, count: number, loose = 0): CountQuantity => ({
  quantityType: loose ? "מעורב" : "אריזות", packageContent: content, packageCount: count, looseUnits: loose,
  quantity: content * count + loose,
});

describe("addQuantity (revisit adds to the hidden earlier count)", () => {
  it("units + units", () => expect(addQuantity(unitsQuantity(5), unitsQuantity(3))).toEqual(unitsQuantity(8)));
  it("packages of the same content keep the breakdown", () => {
    expect(addQuantity(pkg(6, 2), pkg(6, 3))).toEqual(pkg(6, 5));
    expect(addQuantity(pkg(6, 2, 1), pkg(6, 1, 2))).toEqual(pkg(6, 3, 3));
  });
  it("units on top of packages become loose units", () => {
    expect(addQuantity(pkg(6, 2), unitsQuantity(4))).toEqual(pkg(6, 2, 4));
    expect(addQuantity(unitsQuantity(4), pkg(6, 2))).toEqual(pkg(6, 2, 4));
  });
  it("different package contents fall back to plain units", () => {
    expect(addQuantity(pkg(6, 2), pkg(12, 1))).toEqual(unitsQuantity(24));
  });
});
