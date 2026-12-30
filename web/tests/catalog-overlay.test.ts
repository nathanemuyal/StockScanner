import { describe, expect, it } from "vitest";
import { applyOverlay, defineBarcode, indexCatalog, unlinkBarcode } from "../src/lib/catalog";
import { findProduct } from "../src/lib/codeMatch";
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

describe("changing an admin link", () => {
  const base = applyOverlay(indexCatalog([p("0003", "111"), p("2", "222")]), [["999", "2"]], []);
  it("moves or cancels an admin link", () => {
    const moved = defineBarcode(base, "999", "0003", true);
    expect(moved.ok && moved.catalog.byBarcode.get("999")?.sku).toBe("0003");
    expect(moved.ok && moved.catalog.barcodeRows.filter((r) => r.barcode === "999")).toMatchObject([{ sku: "0003" }]);
    const off = unlinkBarcode(base, "999");
    expect([off.byBarcode.has("999"), off.info.has("999"), off.aliases.has("999")]).toEqual([false, false, false]);
    expect(off.barcodeRows.some((r) => r.barcode === "999")).toBe(false);
    expect(base.byBarcode.get("999")?.sku).toBe("2"); // not mutated
    expect(defineBarcode(off, "999", "0003").ok).toBe(true);
  });
  it("a barcode of the Excel moves only when asked to, and cancelling brings back what the Excel says", () => {
    expect(unlinkBarcode(base, "111")).toBe(base);
    expect(defineBarcode(base, "111", "2").ok).toBe(false);
    expect(defineBarcode(base, "111", "0003", true).ok).toBe(false); // already there
    const r = defineBarcode(base, "111", "2", true);
    if (!r.ok) throw new Error(r.error);
    expect(r.over).toBe(true);
    expect(r.catalog.byBarcode.get("111")?.sku).toBe("2");
    expect(r.catalog.barcodeRows.filter((x) => x.barcode === "111")).toMatchObject([{ sku: "2" }]);
    expect(r.catalog.bySku.get("0003")?.barcode).toBe(""); // counting the old מקט must not use it
    expect(r.catalog.list.find((x) => x.sku === "0003")?.barcode).toBe("");
    expect(base.bySku.get("0003")?.barcode).toBe("111"); // not mutated
    const off = unlinkBarcode(r.catalog, "111");
    expect([off.byBarcode.get("111")?.sku, off.bySku.get("0003")?.barcode, off.aliases.has("111")]).toEqual(["0003", "111", false]);
    expect(off.barcodeRows).toEqual(base.barcodeRows);
  });
  it("a load gives the same: the link beats the Excel only when saved so, and not with a מקט that is gone", () => {
    const excel = indexCatalog([p("0003", "111"), p("2", "222")]);
    expect(applyOverlay(excel, [["111", "2", true]], []).byBarcode.get("111")?.sku).toBe("2");
    expect(applyOverlay(excel, [["111", "2"]], []).byBarcode.get("111")?.sku).toBe("0003");
    const gone = applyOverlay(excel, [["111", "77", true]], []);
    expect([gone.byBarcode.get("111")?.sku, gone.aliases.has("111")]).toEqual(["0003", false]);
  });
  it("a carton barcode keeps its content; one of the secondary catalog moves and comes back too", () => {
    const c = applyOverlay(indexCatalog([{ ...p("1", "10"), barcodes: [{ barcode: "11", role: "אריזה", content: 12, seq: 0 }] }, p("2", "20")]), [["11", "2", true]], []);
    expect([c.byBarcode.get("11")?.sku, c.info.get("11")?.content]).toEqual(["2", 12]);
    const second = applyOverlay(indexCatalog([p("2", "20")]), [["500", "2"]], [], [p("50", "500")]);
    expect(second.byBarcode.get("500")?.sku).toBe("2");
    expect(unlinkBarcode(second, "500").byBarcode.get("500")?.sku).toBe("50");
  });
  it("a link not in the Excel is changed only when asked to", () => {
    expect(defineBarcode(base, "999", "0003").ok).toBe(false); // only when asked to change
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

describe("defineBarcode (admin ties an unknown scan to a catalog מקט)", () => {
  const base = indexCatalog([p("0003", "111", "חלב"), p("2", "222")]);

  it("catalog מקט: the barcode becomes an alias of that product", () => {
    const r = defineBarcode(base, "999", " 0003 ");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.product.description).toBe("חלב");
    expect(r.catalog.byBarcode.get("999")?.sku).toBe("0003");
    expect(r.catalog.list).toHaveLength(2);
    expect(base.byBarcode.has("999")).toBe(false);
  });
  it("never creates a new מקט", () => {
    const r = defineBarcode(base, "999", "55");
    expect(r).toEqual({ ok: false, error: "המקט 55 לא קיים בקטלוג" });
  });
  it("rejects an empty מקט and a barcode that already has an owner", () => {
    expect(defineBarcode(base, "999", "  ").ok).toBe(false);
    expect(defineBarcode(base, "111", "2")).toMatchObject({ ok: false });
  });
});

describe("manual מקטים (owner adds a product missing from the Excel)", () => {
  const base = indexCatalog([p("0003", "111", "חלב"), p("2", "222")]);
  const manual: Product = { ...p("0099", "555", "ידני"), manual: true, barcodes: [{ barcode: "556", role: "בודד", content: 0, seq: 0 }] };

  it("found by its primary and extra barcodes and by מקט, like an imported one", () => {
    const c = applyOverlay(base, [], [manual]);
    expect(c.byBarcode.get("555")?.sku).toBe("0099");
    expect(c.byBarcode.get("556")?.sku).toBe("0099");
    expect(c.bySku.get("0099")?.manual).toBe(true);
    expect(c.barcodeRows.filter((r) => r.sku === "0099").map((r) => r.barcode)).toEqual(["555", "556"]);
  });
  it("an unknown barcode can be linked to it (alias) like to any catalog מקט", () => {
    const r = defineBarcode(applyOverlay(base, [], [manual]), "777", "0099");
    expect(r.ok && r.catalog.byBarcode.get("777")?.sku).toBe("0099");
  });
  it("a re-imported Excel keeps it; when the Excel has the same מקט, the Excel row wins", () => {
    const reimport = indexCatalog([p("2", "222")], 2);
    expect(applyOverlay(reimport, [], [manual]).bySku.get("0099")?.description).toBe("ידני");
    const withIt = indexCatalog([p("0099", "900", "מהאקסל")], 3);
    const c = applyOverlay(withIt, [], [manual]);
    expect(c.bySku.get("0099")?.description).toBe("מהאקסל");
    expect(c.bySku.get("0099")?.manual).toBeUndefined();
    expect(c.list).toHaveLength(1);
  });
});

describe("secondary catalog (fills in מקטים missing from the main one)", () => {
  const base = indexCatalog([p("0003", "111", "חלב"), p("2", "12345678905")]);

  it("adds only missing מקטים; an existing one keeps the main data and gets nothing from the secondary", () => {
    const c = applyOverlay(base, [], [], [p("0003", "333", "אחר"), p("0050", "500", "חדש")]);
    expect(c.list.map((x) => x.sku)).toEqual(["0003", "2", "0050"]);
    expect(c.bySku.get("0003")?.description).toBe("חלב");
    expect(c.byBarcode.has("333")).toBe(false);
    expect(c.byBarcode.get("500")).toMatchObject({ sku: "0050", secondary: true });
    expect(base.list).toHaveLength(2);
  });
  it("a barcode of the main catalog never moves, also in another spelling", () => {
    const c = applyOverlay(base, [], [], [p("50", "111"), p("51", "012345678905")]);
    expect(c.byBarcode.get("111")?.sku).toBe("0003");
    expect(findProduct(c, "012345678905")?.product.sku).toBe("2");
    expect([c.bySku.get("50")?.barcode, c.bySku.get("51")?.barcode]).toEqual(["", ""]);
  });
  it("a barcode that is the מקט of another product does not take it over", () => {
    const c = applyOverlay(base, [], [], [p("50", "0003")]);
    expect(findProduct(c, "0003")?.product.description).toBe("חלב");
    expect(findProduct(c, "50")).toMatchObject({ product: { sku: "50" }, barcode: "" });
  });
  it("keeps package barcodes with their role and content", () => {
    const c = applyOverlay(base, [], [], [{ ...p("50", "500"), barcodes: [{ barcode: "501", role: "אריזה", content: 12, seq: 0 }] }]);
    expect(c.byBarcode.get("501")?.sku).toBe("50");
    expect(c.info.get("501")).toMatchObject({ role: "אריזה", content: 12 });
    expect(c.barcodeRows).toContainEqual({ barcode: "501", sku: "50", role: "אריזה", content: 12 });
  });
  it("manual מקטים and admin links come before it, and a link may point to it", () => {
    const c = applyOverlay(base, [["500", "2"], ["900", "50"]], [{ ...p("60", "600", "ידני"), manual: true }], [p("50", "500"), p("60", "601")]);
    expect(c.byBarcode.get("500")?.sku).toBe("2");
    expect(c.byBarcode.get("900")?.sku).toBe("50");
    expect(c.bySku.get("60")?.description).toBe("ידני");
    expect(c.byBarcode.has("601")).toBe(false);
  });
});
