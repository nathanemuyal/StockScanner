import { describe, expect, it } from "vitest";
import { totalUnits } from "../src/lib/quantity";

describe("totalUnits", () => {
  it("units", () => expect(totalUnits({ quantityType: "יחידות", units: 7 })).toBe(7));
  it("packages", () => expect(totalUnits({ quantityType: "חבילות", packageContent: 12, packageCount: 3 })).toBe(36));
  it("mixed", () =>
    expect(totalUnits({ quantityType: "משולב", packageContent: 12, packageCount: 3, looseUnits: 5 })).toBe(41));
  it("ignores junk and negatives", () => {
    expect(totalUnits({ quantityType: "חבילות", packageContent: -2, packageCount: 3 })).toBe(0);
    expect(totalUnits({ quantityType: "יחידות", units: NaN })).toBe(0);
    expect(totalUnits({ quantityType: "משולב", looseUnits: 4 })).toBe(4);
  });
});
