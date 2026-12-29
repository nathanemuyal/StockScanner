/** Matching a scan to the catalog: the same code in another spelling matches, a close code never does. */
import { describe, expect, it } from "vitest";
import { codeKeys, findCatalogCode, findProduct, stripPrefix } from "../src/lib/codeMatch";
import { indexCatalog } from "../src/lib/catalog";
import type { Product } from "../src/types";

describe("catalog match", () => {
  const p = (sku: string, barcode: string): Product => ({ sku, barcode, description: `d${sku}`, location: "", extra: {} });
  const cat = indexCatalog([
    p("1", "036000291452"), p("2", "]C17290018552391"), p("3", "36000291469"), p("4", "01234565"), p("5", "7290001491096"),
    p("6", "I7296015072054"),
  ]);

  it("matches the same code in another spelling and counts it under the catalog's spelling", () => {
    expect(findCatalogCode(cat, "036000291452")).toBe("036000291452");
    expect(findCatalogCode(cat, "0036000291452")).toBe("036000291452"); // UPC-A as EAN-13
    expect(findCatalogCode(cat, "7290018552391")).toBe("]C17290018552391"); // AIM prefix in the catalog
    expect(findCatalogCode(cat, "]E07290001491096")).toBe("7290001491096"); // AIM prefix in the scan
    expect(findCatalogCode(cat, "036000291469")).toBe("36000291469"); // leading zero lost in Excel
    expect(findCatalogCode(cat, "012345000065")).toBe("01234565"); // UPC-E expanded vs printed
    expect(findCatalogCode(cat, "I7296015072054")).toBe("I7296015072054");
  });

  it("finds the product by barcode or by מקט", () => {
    expect(findProduct(cat, "0036000291452")).toMatchObject({ product: { sku: "1" }, barcode: "036000291452" });
    expect(findProduct(cat, "5")).toMatchObject({ product: { sku: "5" }, barcode: "7290001491096" });
    expect(findProduct(cat, "729001491096")).toBeNull();
  });

  it("never matches a different code, even a close one", () => {
    expect(findCatalogCode(cat, "7296015072054")).toBeNull(); // the EAN inside an internal I-code is another code
    expect(findCatalogCode(cat, "8290062491096")).toBeNull();
    expect(findCatalogCode(cat, "729001491096")).toBeNull();
    expect(codeKeys("1234")).toEqual(["1234"]);
    expect(stripPrefix("]C1I7296015094025")).toBe("I7296015094025");
  });

  it("never matches a code that is merely close to a catalog code", () => {
    expect(findCatalogCode(cat, "7290001491036")).toBeNull(); // two digits off
    expect(findCatalogCode(cat, "7290001941096")).toBeNull(); // neighbours swapped
  });
});
