import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { parseCatalogExcel } from "../src/lib/excel";

function sheetBuf(aoa: unknown[][], mutate?: (ws: XLSX.WorkSheet) => void): ArrayBuffer {
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  mutate?.(ws);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "S");
  return XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
}

describe("parseCatalogExcel", () => {
  it("parses columns, trims headers, keeps extras", () => {
    const buf = sheetBuf([
      [" מקט ", "ברקוד ", "תאור", "מיקום", "יצרן"],
      ["00123", "7290000000017", "חלב", "A-01", "תנובה"],
      ["B5", "123", "", "", ""],
    ]);
    const { products, errors } = parseCatalogExcel(buf);
    expect(errors).toEqual([]);
    expect(products).toHaveLength(2);
    expect(products[0]).toEqual({
      sku: "00123", barcode: "7290000000017", description: "חלב", location: "A-01", extra: { יצרן: "תנובה" },
    });
  });

  it("keeps numeric cells without exponent and formatted leading zeros", () => {
    const buf = sheetBuf([["מקט", "ברקוד"], [123, 7290000000017]], (ws) => {
      ws["A2"].z = "00000";
    });
    const { products } = parseCatalogExcel(buf);
    expect(products[0].sku).toBe("00123");
    expect(products[0].barcode).toBe("7290000000017");
  });

  it("reports missing columns and bad rows, skips blanks", () => {
    expect(parseCatalogExcel(sheetBuf([["מקט", "תאור"], ["1", "x"]])).errors[0].message).toContain("ברקוד");
    const r = parseCatalogExcel(sheetBuf([["מקט", "ברקוד"], ["1", ""], [], ["", "5"], ["2", "6"]]));
    expect(r.products.map((p) => p.sku)).toEqual(["2"]);
    expect(r.errors).toHaveLength(2);
  });
});
