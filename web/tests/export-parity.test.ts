import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import {
  buildLocationsQuantitiesWorkbook, buildMultipleBarcodesWorkbook, buildWorkingFileName, formatCountedAt,
  parseCatalogExcel, sanitizeBaseName,
} from "../src/lib/excel";
import { indexCatalog } from "../src/lib/catalog";
import { countId, legacyCountId } from "../src/lib/counts";
import { normalizeType, totalUnits } from "../src/lib/quantity";
import type { CountDoc, UnknownItem } from "../src/types";

const ts = (ms: number) => ({ toDate: () => new Date(ms), toMillis: () => ms }) as never;
const T0 = new Date(2026, 8, 9, 14, 5, 59).getTime();

function count(o: Partial<CountDoc> & Pick<CountDoc, "sku" | "barcode" | "location" | "quantity">, order: number): CountDoc {
  return {
    description: "תיאור " + o.sku, areaId: null, uid: "u", userName: "דני", quantityType: "יחידות",
    packageContent: 0, packageCount: 0, looseUnits: 0, createdAt: ts(order), updatedAt: ts(T0), ...o,
  };
}

const sheetRows = (buf: ArrayBuffer, name: string) => {
  const wb = XLSX.read(buf, { type: "array" });
  return XLSX.utils.sheet_to_json<string[]>(wb.Sheets[name], { header: 1, raw: true, defval: "" });
};

describe("file names (WorkingFileNamingTest)", () => {
  const d = new Date(2026, 8, 9);
  it("spec examples", () => {
    expect(buildWorkingFileName("שם_הקובץ.xlsx", "locations", d)).toBe("2026-09-09_שם_הקובץ_original_locations_quantities.xlsx");
    expect(buildWorkingFileName("שם_הקובץ.xlsx", "barcodes", d)).toBe("2026-09-09_שם_הקובץ_original_multiple_barcodes.xlsx");
    expect(buildWorkingFileName("inventory", "locations", d)).toBe("2026-09-09_inventory_original_locations_quantities.xlsx");
  });
  it("sanitizes", () => {
    expect(/[\\/:*?"<>|]/.test(sanitizeBaseName('weird:name*with?bad/chars\\<>|".xlsx'))).toBe(false);
    expect(sanitizeBaseName("  spaced   out   name  .xlsx")).toBe("spaced_out_name");
    expect(sanitizeBaseName("****.xlsx")).not.toBe("");
    expect(sanitizeBaseName("")).toBe("excel");
    expect(buildWorkingFileName("א".repeat(500) + ".xlsx", "locations", d).length).toBeLessThan(150);
    expect(buildWorkingFileName("inventory.xlsx", "locations", d)).not.toContain(".xlsx.xlsx");
  });
});

describe("locations file (ExcelWriterRoundTripTest)", () => {
  it("detail sheet: headers, text cells, local minute timestamp", () => {
    const buf = buildLocationsQuantitiesWorkbook([
      count({ sku: "0001234", barcode: "007", location: "A-01", quantity: 36, quantityType: "אריזות", packageContent: 12, packageCount: 3 }, 1),
    ]);
    const rows = sheetRows(buf, "Sheet1");
    expect(rows[0]).toEqual(["מקט", "תאור", "ברקוד", "מיקום", "סוג כמות", "תכולת אריזה", "כמות אריזות", "יחידות בודדות", "כמות יחידות", "נספר בתאריך", "הערה"]);
    expect(rows[1]).toEqual(["0001234", "תיאור 0001234", "007", "A-01", "אריזות", "12", "3", "0", "36", "2026-09-09 14:05", ""]);
    const noted = count({ sku: "1", barcode: "1", location: "A-01", quantity: 1, nameNote: "שמן זית 1 ליטר", nameNoteBy: "רות" }, 1);
    expect(sheetRows(buildLocationsQuantitiesWorkbook([noted]), "Sheet1")[1][10]).toBe("המלצה לשינוי שם: שמן זית 1 ליטר (רות)");
    expect(formatCountedAt(null)).toBe("");
  });

  it("summary totals each sku by location and overall; one shelf two codes", () => {
    const buf = buildLocationsQuantitiesWorkbook([
      count({ sku: "ABC-123", barcode: "111", location: "A-01", quantity: 36, quantityType: "אריזות", packageContent: 12, packageCount: 3 }, 1),
      count({ sku: "ABC-123", barcode: "222", location: "A-01", quantity: 7 }, 2),
      count({ sku: "ABC-123", barcode: "111", location: "B-03", quantity: 15 }, 3),
      count({ sku: "XYZ-9", barcode: "444", location: "A-01", quantity: 5 }, 4),
    ]);
    const s = sheetRows(buf, "סיכום");
    expect(s[0]).toEqual(["מקט", "תאור", "מיקום", "סה״כ יחידות"]);
    expect(s.slice(1).map((r) => [r[0], r[2], r[3]])).toEqual([
      ["ABC-123", "A-01", "43"], ["ABC-123", "B-03", "15"], ["ABC-123", "סה״כ", "58"],
      ["XYZ-9", "A-01", "5"], ["XYZ-9", "סה״כ", "5"],
    ]);
  });

  it("rows opened later still sit with the rest of their sku", () => {
    const buf = buildLocationsQuantitiesWorkbook([
      count({ sku: "ABC-123", barcode: "111", location: "A-01", quantity: 10 }, 0),
      count({ sku: "XYZ-9", barcode: "444", location: "A-01", quantity: 5 }, 1),
      count({ sku: "QRS-5", barcode: "555", location: "A-02", quantity: 8 }, 2),
      count({ sku: "ABC-123", barcode: "222", location: "A-01", quantity: 7 }, 47),
    ]);
    const d = sheetRows(buf, "Sheet1").slice(1);
    expect(d.map((r) => r[0])).toEqual(["ABC-123", "ABC-123", "XYZ-9", "QRS-5"]);
    expect(d.filter((r) => r[0] === "ABC-123").map((r) => r[2])).toEqual(["111", "222"]);
  });

  it("only counted rows are written (no uncounted catalog products); empty export still has headers", () => {
    const buf = buildLocationsQuantitiesWorkbook([]);
    expect(sheetRows(buf, "Sheet1")).toHaveLength(1);
    expect(sheetRows(buf, "סיכום")).toHaveLength(1);
  });

  it("web extras are additional sheets after the Android ones", () => {
    const unk = [{ barcode: "999", description: "x", quantity: 2, location: "A-01", userName: "ד", status: "open" } as UnknownItem];
    const wb = XLSX.read(buildLocationsQuantitiesWorkbook([
      count({ sku: "B", barcode: "2", location: "B-1", quantity: 2 }, 1),
      count({ sku: "A", barcode: "1", location: "A-1", quantity: 3 }, 2),
      count({ sku: "C", barcode: "3", location: "A-1", quantity: 4 }, 3),
    ], unk), { type: "array" });
    expect(wb.SheetNames).toEqual(["Sheet1", "סיכום", "לפי מיקום", "לא מוכרים"]);
    const rows = sheetRows(buildLocationsQuantitiesWorkbook([
      count({ sku: "B", barcode: "2", location: "B-1", quantity: 2 }, 1),
      count({ sku: "A", barcode: "1", location: "A-1", quantity: 3 }, 2),
      count({ sku: "C", barcode: "3", location: "A-1", quantity: 4 }, 3),
    ]), "לפי מיקום");
    expect(rows[0]).toEqual(["מיקום", "מקט", "תאור", "ברקוד", "כמות יחידות", 'נספר ע"י', "נספר בתאריך"]);
    expect(rows.slice(1).map((r) => [r[0], r[1], r[4]])).toEqual([
      ["A-1", "A", 3], ["A-1", "C", 4], ["A-1", "סה״כ", 7], ["B-1", "B", 2], ["B-1", "סה״כ", 2],
    ]);
  });
});

describe("multiple barcodes file + catalog import", () => {
  function catalogBuf(): ArrayBuffer {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ["מקט", "תאור", "ברקוד", "מיקום"], ["ABC-123", "פילטר שמן", "111", "A-01"], ["XYZ-9", "אום", "444", "B-02"],
    ]), "Sheet1");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ["מקט", "תאור", "ברקוד", "תפקיד", "תכולה"],
      ["ABC-123", "", "222", "אריזה", "12"], ["ABC-123", "", "333", "מעורב", "6"],
      ["XYZ-9", "", "555", "לא-תפקיד", "9"], ["XYZ-9", "", "666", "בודד", "4"], ["GONE", "", "777", "בודד", ""],
      ["ABC-123", "", "222", "אריזה", "24"],
    ]), "ברקודים כפולים");
    return XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  }

  it("reads the sheet like ExcelReader (unknown role -> בודד, בודד content 0, last duplicate wins, orphans reported)", () => {
    const { products, errors } = parseCatalogExcel(catalogBuf());
    expect(products[0].barcodes).toEqual([
      { barcode: "222", role: "אריזה", content: 24, seq: 0 }, { barcode: "333", role: "מעורב", content: 6, seq: 1 },
    ]);
    expect(products[1].barcodes).toEqual([
      { barcode: "555", role: "בודד", content: 0, seq: 2 }, { barcode: "666", role: "בודד", content: 0, seq: 3 },
    ]);
    expect(errors).toHaveLength(1);
  });

  it("a second sheet without both headers is ignored", () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["מקט", "ברקוד"], ["1", "2"]]), "A");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["מקט", "סה״כ"], ["1", "5"]]), "סיכום");
    const r = parseCatalogExcel(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
    expect(r.products[0].barcodes).toBeUndefined();
    expect(r.errors).toEqual([]);
  });

  it("index + export: sheet rows, then primary codes; blank content for בודד; scan resolves role", () => {
    const { products } = parseCatalogExcel(catalogBuf());
    const cat = indexCatalog(products);
    expect(cat.byBarcode.get("222")?.sku).toBe("ABC-123");
    expect(cat.info.get("222")).toMatchObject({ role: "אריזה", content: 24 });
    expect(cat.info.get("111")).toMatchObject({ role: "בודד", content: 0 });
    const rows = sheetRows(buildMultipleBarcodesWorkbook(cat.barcodeRows, cat.list), "Sheet1");
    expect(rows[0]).toEqual(["מקט", "תאור", "ברקוד", "תפקיד", "תכולה"]);
    expect(rows.slice(1)).toEqual([
      ["ABC-123", "פילטר שמן", "222", "אריזה", "24"], ["ABC-123", "פילטר שמן", "333", "מעורב", "6"],
      ["XYZ-9", "אום", "555", "בודד", ""], ["XYZ-9", "אום", "666", "בודד", ""],
      ["ABC-123", "פילטר שמן", "111", "בודד", ""], ["XYZ-9", "אום", "444", "בודד", ""],
    ]);
  });
});

describe("quantity types and ids", () => {
  it("Android strings and totals", () => {
    expect(totalUnits({ quantityType: "אריזות", packageContent: 12, packageCount: 3 })).toBe(36);
    expect(totalUnits({ quantityType: "מעורב", packageContent: 12, packageCount: 3, looseUnits: 5 })).toBe(41);
    expect(normalizeType("חבילות")).toBe("אריזות");
    expect(normalizeType("משולב")).toBe("מעורב");
    expect(normalizeType("???")).toBe("יחידות");
  });
  it("count id is per (location, sku, barcode); package and unit codes are separate rows", () => {
    expect(countId("A-01", "S", "111")).not.toBe(countId("A-01", "S", "222"));
    expect(countId("A/1", "S", "1")).toBe("A_1__S__1");
    expect(legacyCountId("A-01", "S")).toBe("A-01__S");
  });
});

describe("units-only counts go to יחידות בודדות", () => {
  it("units: loose = total; packages: 0; mixed: its loose part", () => {
    const buf = buildLocationsQuantitiesWorkbook([
      count({ sku: "U", barcode: "1", location: "A", quantity: 12 }, 1),
      count({ sku: "P", barcode: "2", location: "A", quantity: 24, quantityType: "אריזות", packageContent: 6, packageCount: 4 }, 2),
      count({ sku: "M", barcode: "3", location: "A", quantity: 35, quantityType: "מעורב", packageContent: 10, packageCount: 3, looseUnits: 5 }, 3),
    ]);
    const r = sheetRows(buf, "Sheet1").slice(1).map((x) => x.slice(4, 9));
    expect(r).toEqual([["יחידות", "0", "0", "12", "12"], ["אריזות", "6", "4", "0", "24"], ["מעורב", "10", "3", "5", "35"]]);
  });
});
