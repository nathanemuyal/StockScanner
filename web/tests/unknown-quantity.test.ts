import { describe, expect, it } from "vitest";
import { addQuantity, unitsQuantity, unknownQuantity, type CountQuantity } from "../src/lib/counts";

const packs = (packageContent: number, packageCount: number, looseUnits = 0): CountQuantity => ({
  quantityType: looseUnits ? "מעורב" : "אריזות", packageContent, packageCount, looseUnits, quantity: packageContent * packageCount + looseUnits,
});

describe("quantity of a request sent to the admin", () => {
  it("keeps the breakdown; an item of an older version is plain units", () => {
    expect(unknownQuantity(packs(6, 4, 3))).toEqual(packs(6, 4, 3));
    expect(unknownQuantity({ quantity: 7 })).toEqual(unitsQuantity(7));
  });
  it("adds to an existing row without losing units", () => {
    expect(addQuantity(unitsQuantity(2), unitsQuantity(3))).toEqual(unitsQuantity(5));
    expect(addQuantity(packs(6, 4), packs(6, 1))).toEqual(packs(6, 5));
    expect(addQuantity(unitsQuantity(2), packs(6, 4, 3))).toEqual(packs(6, 4, 5));
    expect(addQuantity(packs(6, 4), packs(10, 2))).toEqual(packs(6, 4, 20));
  });
});
