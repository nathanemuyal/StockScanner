/**
 * PARITY SPEC - the web export mirrors the native Android app (ExcelWriter / ExcelReader /
 * ProductRepository / WorkingFileNaming). Rules mirrored:
 *  1. Two files: `<yyyy-MM-dd>_<base>_original_locations_quantities.xlsx` and
 *     `<yyyy-MM-dd>_<base>_original_multiple_barcodes.xlsx`; base = sanitizeBaseName(original catalog file name)
 *     (extension cut, invalid/control chars and whitespace -> "_", trim "_ .", blank -> "excel", max 80).
 *  2. Detail sheet (first sheet, named "Sheet1" like Android) headers, in order:
 *     מקט, תאור, ברקוד, מיקום, סוג כמות, תכולת אריזה, כמות אריזות, יחידות בודדות, כמות יחידות, נספר בתאריך.
 *     Web only, after them: הערה = the name a worker suggested for the product, blank when none.
 *     יחידות בודדות: for type יחידות it equals כמות יחידות (loose units outside a carton); for מעורב the loose part.
 *     One row per scanned (מקט, מיקום, ברקוד); only counted rows (a log, uncounted catalog products are NOT written).
 *     Rows grouped by מקט, ordered by the sku's first-counted row, then by creation order inside the sku (groupedBySku).
 *     Every cell is text (sku/barcode keep leading zeros); counted-at is local "yyyy-MM-dd HH:mm", blank when unknown.
 *  3. "סיכום" sheet: מקט, תאור, מיקום, סה״כ יחידות - per sku one row per location (sum of units), then a "סה״כ" row.
 *     Skus in first-appearance order, locations in the order counted. Description = first row's.
 *  4. Quantity types: יחידות / אריזות / מעורב (Android TYPE_*), total = content*count (+ loose in מעורב).
 *  5. Barcodes file: single sheet, headers מקט, תאור, ברקוד, תפקיד, תכולה. Android barcodes table order: rows of the
 *     "ברקודים כפולים" sheet, then every product's primary barcode (distinct, insert-IGNORE), then admin-linked aliases.
 *     Description = first product row of the sku; תכולה blank when 0. Roles: בודד / אריזה / מעורב.
 *  6. Reading the catalog: 2nd worksheet counts as "ברקודים כפולים" only when it has both מקט and ברקוד headers;
 *     unknown תפקיד -> בודד; תכולה = int >= 0, forced 0 for בודד; dedup by barcode, last row wins (keeps first position).
 *  7. Web-only extras are ADDITIONAL sheets of the locations file only: "לפי מיקום" and "לא מוכרים".
 */
import * as XLSX from "xlsx";
import type { BarcodeInfo, BarcodeRole, CountDoc, ParseError, Product, UnknownItem } from "../types";
import { normalizeType } from "./quantity";
import type { BarcodeRow } from "./catalog";

export const H = {
  sku: "מקט",
  barcode: "ברקוד",
  description: "תאור",
  location: "מיקום",
} as const;

/** Cell -> string. Numbers never become exponent notation; text keeps leading zeros. */
export function cellToString(cell: XLSX.CellObject | undefined): string {
  if (!cell || cell.v === undefined || cell.v === null) return "";
  if (cell.t === "n" && typeof cell.v === "number") {
    // formatted text such as "00123" (number format 00000) wins when purely digits
    if (typeof cell.w === "string" && /^\d+$/.test(cell.w.trim())) return cell.w.trim();
    return numToPlain(cell.v);
  }
  if (cell.t === "d" || cell.t === "b") return String(cell.w ?? cell.v).trim();
  return String(cell.v).trim();
}

function numToPlain(v: number): string {
  if (Number.isInteger(v)) {
    if (Math.abs(v) < 1e21) return BigInt(v).toString();
    return v.toLocaleString("fullwide", { useGrouping: false });
  }
  let s = String(v);
  if (/e/i.test(s)) s = v.toFixed(20).replace(/0+$/, "").replace(/\.$/, "");
  return s;
}

export function parseCatalogExcel(buf: ArrayBuffer): { products: Product[]; errors: ParseError[] } {
  const errors: ParseError[] = [];
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(buf, { type: "array", cellDates: false });
  } catch {
    return { products: [], errors: [{ row: 0, message: "לא ניתן לקרוא את הקובץ" }] };
  }
  const ws = wb.Sheets[wb.SheetNames[0]];
  if (!ws || !ws["!ref"]) return { products: [], errors: [{ row: 0, message: "הגיליון ריק" }] };

  const range = XLSX.utils.decode_range(ws["!ref"]);
  const cell = (r: number, c: number) => ws[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined;

  const headers: Record<number, string> = {};
  for (let c = range.s.c; c <= range.e.c; c++) {
    const h = cellToString(cell(range.s.r, c));
    if (h) headers[c] = h;
  }
  const colOf = (name: string) => {
    const e = Object.entries(headers).find(([, h]) => h === name);
    return e ? Number(e[0]) : -1;
  };
  const cSku = colOf(H.sku);
  const cBar = colOf(H.barcode);
  const cDesc = colOf(H.description);
  const cLoc = colOf(H.location);
  if (cSku < 0) errors.push({ row: 1, message: `חסרה עמודה "${H.sku}"` });
  if (cBar < 0) errors.push({ row: 1, message: `חסרה עמודה "${H.barcode}"` });
  if (cSku < 0 || cBar < 0) return { products: [], errors };

  const known = new Set<number>([cSku, cBar, cDesc, cLoc]);
  const products: Product[] = [];
  for (let r = range.s.r + 1; r <= range.e.r; r++) {
    const sku = cellToString(cell(r, cSku));
    const barcode = cellToString(cell(r, cBar));
    const description = cDesc >= 0 ? cellToString(cell(r, cDesc)) : "";
    const location = cLoc >= 0 ? cellToString(cell(r, cLoc)) : "";
    const extra: Record<string, string> = {};
    let anyExtra = false;
    for (const [cs, h] of Object.entries(headers)) {
      const c = Number(cs);
      if (known.has(c)) continue;
      const v = cellToString(cell(r, c));
      if (v) anyExtra = true;
      extra[h] = v;
    }
    if (!sku && !barcode && !description && !location && !anyExtra) continue; // blank row
    const rowNum = r + 1;
    if (!sku) { errors.push({ row: rowNum, message: `שורה ${rowNum}: חסר מקט` }); continue; }
    if (!barcode) { errors.push({ row: rowNum, message: `שורה ${rowNum}: חסר ברקוד` }); continue; }
    products.push({ sku, barcode, description, location, extra });
  }
  attachBarcodes(products, parseBarcodesSheet(wb), errors);
  return { products, errors };
}

const ROLES: BarcodeRole[] = ["בודד", "אריזה", "מעורב"];
const COL_ROLE = "תפקיד";
const COL_CONTENT = "תכולה";

/** Kotlin String.toIntOrNull */
function toIntOrNull(s: string): number | null {
  if (!/^[+-]?\d+$/.test(s)) return null;
  const n = Number(s);
  return n >= -2147483648 && n <= 2147483647 ? n : null;
}

/** ExcelReader.parseBarcodeSheet: the 2nd worksheet, only when it has both מקט and ברקוד headers. */
export function parseBarcodesSheet(wb: XLSX.WorkBook): (BarcodeInfo & { sku: string; row: number })[] {
  const ws = wb.Sheets[wb.SheetNames[1]];
  if (!ws || !ws["!ref"]) return [];
  const range = XLSX.utils.decode_range(ws["!ref"]);
  const cell = (r: number, c: number) => ws[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined;
  const col = new Map<string, number>();
  for (let c = range.s.c; c <= range.e.c; c++) { const h = cellToString(cell(range.s.r, c)); if (h) col.set(h, c); }
  const cSku = col.get(H.sku), cBar = col.get(H.barcode), cRole = col.get(COL_ROLE), cContent = col.get(COL_CONTENT);
  if (cSku === undefined || cBar === undefined) return [];
  const byBarcode = new Map<string, BarcodeInfo & { sku: string; row: number }>(); // Map keeps first position, last value
  for (let r = range.s.r + 1; r <= range.e.r; r++) {
    const barcode = cellToString(cell(r, cBar)), sku = cellToString(cell(r, cSku));
    if (!barcode || !sku) continue;
    const roleRaw = cRole === undefined ? "" : cellToString(cell(r, cRole));
    const role: BarcodeRole = (ROLES as string[]).includes(roleRaw) ? (roleRaw as BarcodeRole) : "בודד";
    let content = 0;
    if (role !== "בודד" && cContent !== undefined) {
      const n = toIntOrNull(cellToString(cell(r, cContent)));
      content = n !== null && n >= 0 ? n : 0;
    }
    byBarcode.set(barcode, { barcode, sku, role, content, row: r + 1 });
  }
  return [...byBarcode.values()];
}

/** Attaches sheet barcodes to the first product row of their sku (seq keeps the sheet order). */
function attachBarcodes(products: Product[], rows: ReturnType<typeof parseBarcodesSheet>, errors: ParseError[]) {
  const bySku = new Map<string, Product>();
  for (const p of products) if (!bySku.has(p.sku)) bySku.set(p.sku, p);
  rows.forEach((b, seq) => {
    const p = bySku.get(b.sku);
    if (!p) { errors.push({ row: b.row, message: `ברקוד ${b.barcode} משויך למקט ${b.sku} שאינו בקטלוג - דולג` }); return; }
    (p.barcodes ??= []).push({ barcode: b.barcode, role: b.role, content: b.content, seq });
  });
}

// ---------------------------------------------------------------- export

const PRODUCT_HEADERS = ["מקט", "תאור", "ברקוד", "מיקום", "סוג כמות", "תכולת אריזה", "כמות אריזות", "יחידות בודדות", "כמות יחידות", "נספר בתאריך", "הערה"];
const SUMMARY_HEADERS = ["מקט", "תאור", "מיקום", "סה״כ יחידות"];
const SUMMARY_TOTAL_LABEL = "סה״כ";
const MULTIPLE_BARCODES_HEADERS = ["מקט", "תאור", "ברקוד", "תפקיד", "תכולה"];
export const LOCATIONS_QUANTITIES_SUFFIX = "original_locations_quantities";
export const MULTIPLE_BARCODES_SUFFIX = "original_multiple_barcodes";

/** WorkingFileNaming.sanitizeBaseName */
export function sanitizeBaseName(originalFileName: string): string {
  const dot = originalFileName.lastIndexOf(".");
  const withoutExt = dot >= 0 ? originalFileName.slice(0, dot) : originalFileName;
  const cleaned = withoutExt
    .replace(/[\\/:*?"<>|\x00-\x1F]/g, "_")
    .replace(/\s+/g, "_")
    .replace(/^[_ .]+|[_ .]+$/g, "");
  return (cleaned.trim() === "" ? "excel" : cleaned).slice(0, 80);
}

/** WorkingFileNaming.buildFileName */
export function buildWorkingFileName(originalFileName: string, kind: "locations" | "barcodes", date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const d = `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
  const suffix = kind === "locations" ? LOCATIONS_QUANTITIES_SUFFIX : MULTIPLE_BARCODES_SUFFIX;
  return `${d}_${sanitizeBaseName(originalFileName)}_${suffix}.xlsx`;
}

type TsLike = { toMillis?: () => number; toDate?: () => Date } | null | undefined;
function toDate(ts: unknown): Date | null {
  const t = ts as TsLike;
  if (!t) return null;
  if (typeof t.toDate === "function") return t.toDate();
  if (ts instanceof Date) return ts;
  return null;
}

/** ExcelWriter.formatCountedAt: local "yyyy-MM-dd HH:mm", blank when never counted. */
export function formatCountedAt(ts: unknown): string {
  const d = toDate(ts);
  if (!d) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** A count in Android row terms; order = rowOrder (creation order of the (sku, location, barcode) row). */
interface Row { c: CountDoc; order: number; idx: number }

function toRows(counts: CountDoc[]): Row[] {
  const rows = counts.map((c, idx) => ({ c, idx, order: (toDate(c.createdAt) ?? toDate(c.updatedAt))?.getTime() ?? Number.MAX_SAFE_INTEGER }));
  return rows.sort((a, b) => a.order - b.order || a.idx - b.idx);
}

/** ExcelWriter.groupedBySku: a sku's rows together, skus in first-counted order, rows in counted order. */
function groupedBySku(rows: Row[]): Row[] {
  const first = new Map<string, number>();
  for (const r of rows) first.set(r.c.sku, Math.min(first.get(r.c.sku) ?? Infinity, r.order));
  return [...rows].sort((a, b) => first.get(a.c.sku)! - first.get(b.c.sku)! || a.order - b.order || a.idx - b.idx);
}

function productRows(rows: Row[]): string[][] {
  return rows.map(({ c }) => [
    c.sku, c.description ?? "", c.barcode ?? "", c.location,
    normalizeType(c.quantityType), String(c.packageContent ?? 0), String(c.packageCount ?? 0),
    // units-only counts are loose units by definition: they go to "יחידות בודדות" (mixed keeps its own loose part)
    String(normalizeType(c.quantityType) === "יחידות" ? (c.quantity ?? 0) : (c.looseUnits ?? 0)),
    String(c.quantity ?? 0), formatCountedAt(c.updatedAt),
    c.nameNote ? `המלצה לשינוי שם: ${c.nameNote} (${c.nameNoteBy ?? c.userName})` : "",
  ]);
}

/** ExcelWriter.summaryRows: per sku one row per location, then the sku's total. */
function summaryRows(rows: Row[]): string[][] {
  const bySku = new Map<string, Row[]>();
  for (const r of rows) { const l = bySku.get(r.c.sku); if (l) l.push(r); else bySku.set(r.c.sku, [r]); }
  const out: string[][] = [];
  for (const [sku, skuRows] of bySku) {
    const description = skuRows[0].c.description ?? "";
    const byLoc = new Map<string, number>();
    for (const r of skuRows) byLoc.set(r.c.location, (byLoc.get(r.c.location) ?? 0) + (r.c.quantity ?? 0));
    for (const [loc, total] of byLoc) out.push([sku, description, loc, String(total)]);
    out.push([sku, description, SUMMARY_TOTAL_LABEL, String(skuRows.reduce((a, r) => a + (r.c.quantity ?? 0), 0))]);
  }
  return out;
}

/** Every cell a text cell, like Android's inline strings. */
function textSheet(headers: string[], rows: string[][]): XLSX.WorkSheet {
  const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  for (const k of Object.keys(ws)) {
    if (k.startsWith("!")) continue;
    const cl = ws[k] as XLSX.CellObject;
    cl.t = "s"; cl.v = String(cl.v ?? ""); delete cl.w;
  }
  return ws;
}

function write(wb: XLSX.WorkBook): ArrayBuffer {
  return XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
}

/** Web-only extra: snapshot of every location (sorted by location, then sku), with a total row per location. */
function byLocationSheet(rows: Row[]): XLSX.WorkSheet {
  const sorted = [...rows].sort((a, b) =>
    cmp(a.c.location, b.c.location) || cmp(a.c.sku, b.c.sku) || cmp(a.c.barcode ?? "", b.c.barcode ?? "") || a.order - b.order);
  const aoa: (string | number)[][] = [["מיקום", "מקט", "תאור", "ברקוד", "כמות יחידות", 'נספר ע"י', "נספר בתאריך"]];
  let i = 0;
  while (i < sorted.length) {
    const loc = sorted[i].c.location;
    let total = 0;
    for (; i < sorted.length && sorted[i].c.location === loc; i++) {
      const c = sorted[i].c;
      total += c.quantity ?? 0;
      aoa.push([loc, c.sku, c.description ?? "", c.barcode ?? "", c.quantity ?? 0, c.userName ?? "", formatCountedAt(c.updatedAt)]);
    }
    aoa.push([loc, SUMMARY_TOTAL_LABEL, "", "", total, "", ""]);
  }
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  for (let r = 1; r < aoa.length; r++) for (const c of [0, 1, 3, 5, 6]) {
    const cl = ws[XLSX.utils.encode_cell({ r, c })];
    if (cl) { cl.t = "s"; cl.v = String(cl.v); delete cl.w; }
  }
  return ws;
}
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The locations/quantities file: Android detail sheet + "סיכום" (identical), then the web-only
 * "לפי מיקום" (all locations snapshot) and "לא מוכרים" (open unknown items, when any).
 */
export function buildLocationsQuantitiesWorkbook(counts: CountDoc[], unknown: UnknownItem[] = []): ArrayBuffer {
  const ordered = groupedBySku(toRows(counts));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, textSheet(PRODUCT_HEADERS, productRows(ordered)), "Sheet1");
  XLSX.utils.book_append_sheet(wb, textSheet(SUMMARY_HEADERS, summaryRows(ordered)), "סיכום");
  XLSX.utils.book_append_sheet(wb, byLocationSheet(ordered), "לפי מיקום");
  const open = unknown.filter((u) => u.status === "open");
  if (open.length > 0) {
    const uRows: (string | number)[][] = [["ברקוד", "תיאור", "כמות", "מיקום", "עובד"]];
    for (const u of open) uRows.push([String(u.barcode), u.description ?? "", u.quantity ?? 0, u.location ?? "", u.userName ?? ""]);
    const uws = XLSX.utils.aoa_to_sheet(uRows);
    for (let r = 1; r < uRows.length; r++) {
      const cl = uws[XLSX.utils.encode_cell({ r, c: 0 })];
      if (cl) { cl.t = "s"; cl.v = String(cl.v); delete cl.w; }
    }
    XLSX.utils.book_append_sheet(wb, uws, "לא מוכרים");
  }
  return write(wb);
}

/** ExcelWriter.writeMultipleBarcodesToStream. `products` only supplies the description (first row of each sku). */
export function buildMultipleBarcodesWorkbook(barcodes: BarcodeRow[], products: Pick<Product, "sku" | "description">[]): ArrayBuffer {
  const desc = new Map<string, string>();
  for (const p of products) if (!desc.has(p.sku)) desc.set(p.sku, p.description ?? "");
  const rows = barcodes.map((b) => [b.sku, desc.get(b.sku) ?? "", b.barcode, b.role, b.content > 0 ? String(b.content) : ""]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, textSheet(MULTIPLE_BARCODES_HEADERS, rows), "Sheet1");
  return write(wb);
}

