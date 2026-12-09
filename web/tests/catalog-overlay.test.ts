import { describe, expect, it } from "vitest";
import { applyOverlay, defineBarcode, indexCatalog } from "../src/lib/catalog";
import { countId, legacyCountId, unitsQuantity } from "../src/lib/counts";
import type { Product } from "../src/types";

const p = (sku: string, barcode: string, description = sku): Product => ({ sku, barcode, description, location: "", extra: {} });

describe("applyOverlay", () => {
  const base = indexCatalog([p("0003", "111"), p("2", "222")]);

  it("is a no-op without aliases or extras", () => {
    expect(applyOverlay(base, [], [])).toBe(base);
  });
  it("alias resolves a new barcode to an existing product and keeps leading zeros", () => {
    const c = applyOverlay(base, [["999", "0003"]], []);
    expect(c.byBarcode.get("999")?.sku).toBe("0003");
    expect(c.info.get("999")).toMatchObject({ role: "בודד", content: 0 });
    expect(c.barcodeRows.some((r) => r.barcode === "999" && r.sku === "0003")).toBe(true);
  });
  it("first alias wins and existing barcodes are never overridden", () => {
    const c = applyOverlay(base, [["999", "2"], ["999", "0003"], ["111", "2"]], []);
    expect(c.byBarcode.get("999")?.sku).toBe("2");
    expect(c.byBarcode.get("111")?.sku).toBe("0003");
  });
  it("extra products are added; ones whose sku already exists are ignored; base is not mutated", () => {
    const c = applyOverlay(base, [], [p("77", "777", "חדש"), p("2", "888", "dup")]);
    expect(c.list).toHaveLength(3);
    expect(c.bySku.get("77")?.description).toBe("חדש");
    expect(c.byBarcode.get("777")?.sku).toBe("77");
    expect(c.byBarcode.has("888")).toBe(false);
    expect(base.list).toHaveLength(2);
  });
  it("alias pointing to an unknown sku is harmless", () => {
    const c = applyOverlay(base, [["555", "nope"]], []);
    expect(c.byBarcode.has("555")).toBe(false);
  });
});

describe("count ids and quantities", () => {
  it("countId separates barcodes on the same shelf and sku", () => {
    expect(countId("A-1", "5", "b1")).not.toBe(countId("A-1", "5", "b2"));
    expect(countId("A-1", "5", "b1")).toBe(countId("A-1", "5", "b1"));
  });
  it("ids never contain a slash (Firestore path safety)", () => {
    expect(countId("A/1", "5/6", "b/1")).not.toContain("/");
    expect(legacyCountId("A/1", "5")).not.toContain("/");
  });
  it("unitsQuantity builds a plain units quantity", () => {
    expect(unitsQuantity(7)).toMatchObject({ quantity: 7, packageContent: 0, packageCount: 0, looseUnits: 0 });
  });
});

describe("defineBarcode (admin defines a מקט for an unknown scan)", () => {
  const base = indexCatalog([p("0003", "111", "חלב"), p("2", "222")]);

  it("existing מקט: the barcode becomes an alias of that product", () => {
    const r = defineBarcode(base, "999", " 0003 ", "ignored");
    expect(r).toMatchObject({ ok: true, kind: "link" });
    if (!r.ok) return;
    expect(r.product.description).toBe("חלב");
    expect(r.catalog.byBarcode.get("999")?.sku).toBe("0003");
    expect(r.catalog.list).toHaveLength(2);
  });
  it("new מקט: added as a product whose primary barcode is the scanned one", () => {
    const r = defineBarcode(base, "999", "55", " מוצר חדש ");
    expect(r).toMatchObject({ ok: true, kind: "new", product: { sku: "55", barcode: "999", description: "מוצר חדש" } });
    if (!r.ok) return;
    expect(r.catalog.bySku.get("55")?.barcode).toBe("999");
    expect(r.catalog.byBarcode.get("999")?.sku).toBe("55");
    expect(base.bySku.has("55")).toBe(false);
  });
  it("rejects an empty מקט, a / in it, and a barcode that already has an owner", () => {
    expect(defineBarcode(base, "999", "  ", "x").ok).toBe(false);
    expect(defineBarcode(base, "999", "a/b", "x").ok).toBe(false);
    expect(defineBarcode(base, "111", "2", "x")).toMatchObject({ ok: false });
  });
});
