import { describe, expect, it } from "vitest";
import { findSkus, shelfContents, shelfList, skuSummary } from "../src/admin/lookup";
import { indexCatalog } from "../src/lib/catalog";
import type { CountDoc, Product } from "../src/types";

const c = (o: Partial<CountDoc>): CountDoc => ({
  sku: "1", barcode: "b", description: "d", location: "A-1", areaId: null, uid: "u1", userName: "דני",
  quantityType: "יחידות", packageContent: 0, packageCount: 0, looseUnits: 0, quantity: 1, ...o,
});
const p = (sku: string, barcode: string, description: string): Product => ({ sku, barcode, description, location: "", extra: {} });

const counts = [
  c({ location: "A-10", sku: "100", barcode: "7290001", description: "שמפו", quantity: 5 }),
  c({ location: "A-1", sku: "100", barcode: "7290001", description: "שמפו", quantity: 3 }),
  c({ location: "A-1", sku: "100", barcode: "7290099", description: "שמפו", quantity: 24, quantityType: "אריזות", packageContent: 12, packageCount: 2 }),
  c({ location: "A-1", sku: "200", barcode: "7290002", description: "מרכך", quantity: 7 }),
  c({ location: "A-2", sku: "200", barcode: "7290002", description: "מרכך", quantity: 1 }),
];

describe("shelfList", () => {
  it("lists shelves in natural order with distinct SKUs and units", () => {
    expect(shelfList(counts)).toEqual([
      { location: "A-1", skus: 2, units: 34 },
      { location: "A-2", skus: 1, units: 1 },
      { location: "A-10", skus: 1, units: 5 },
    ]);
  });
});

describe("shelfContents", () => {
  it("matches the shelf name exactly (A-1 is not A-10) and sums barcodes of one SKU", () => {
    const r = shelfContents(counts, "A-1");
    expect(r.skus).toBe(2);
    expect(r.units).toBe(34);
    expect(r.items.find((x) => x.sku === "100")).toMatchObject({ units: 27 });
    expect(r.items.find((x) => x.sku === "100")!.lines).toHaveLength(2);
  });
  it("is empty for an unknown shelf", () => expect(shelfContents(counts, "Z-9")).toMatchObject({ skus: 0, units: 0 }));
});

describe("skuSummary", () => {
  it("totals one SKU across shelves with a per-shelf breakdown", () => {
    const r = skuSummary(counts, "100");
    expect(r.units).toBe(32);
    expect(r.locations.map((l) => [l.location, l.units])).toEqual([["A-1", 27], ["A-10", 5]]);
  });
  it("is zero for an uncounted SKU", () => expect(skuSummary(counts, "999")).toMatchObject({ units: 0, locations: [] }));
});

describe("findSkus", () => {
  const cat = indexCatalog([p("100", "7290001", "שמפו"), p("200", "7290002", "מרכך"), p("300", "7290003", "שמפו ילדים")]);
  it("an exact barcode gives its SKU", () => expect(findSkus("7290002", counts, cat).map((h) => h.sku)).toEqual(["200"]));
  it("an exact מקט gives that SKU", () => expect(findSkus("300", counts, cat)).toEqual([{ sku: "300", description: "שמפו ילדים", counted: false }]));
  it("a barcode seen only in counts (package barcode) resolves too", () => expect(findSkus("7290099", counts, cat).map((h) => h.sku)).toEqual(["100"]));
  it("text matches descriptions, counted SKUs first", () => expect(findSkus("שמפו", counts, cat).map((h) => h.sku)).toEqual(["100", "300"]));
  it("works without a catalog", () => expect(findSkus("מרכך", counts, null).map((h) => h.sku)).toEqual(["200"]));
  it("empty query gives nothing", () => expect(findSkus("  ", counts, cat)).toEqual([]));
});
