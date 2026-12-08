import * as XLSX from "xlsx";
import type { CountDoc, ParseError, Product, UnknownItem } from "../types";

export const H = {
  sku: "מקט",
  barcode: "ברקוד",
  description: "תאור",
  location: "מיקום",
} as const;

export const EXPORT_COLUMNS = [
  "מיקום",
  "סוג כמות",
  "תכולת אריזה",
  "כמות אריזות",
  "יחידות בודדות",
  "כמות יחידות",
  "נספר בתאריך",
  'נספר ע"י',
] as const;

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
  return { products, errors };
}

function fmtDate(ts: unknown): string {
  const d = ts && typeof (ts as { toDate?: unknown }).toDate === "function"
    ? (ts as { toDate: () => Date }).toDate()
    : ts instanceof Date ? ts : null;
  if (!d) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/**
 * Export workbook: original columns (+extras) followed by count columns.
 * Product counted at N locations -> N rows; uncounted products unchanged.
 */
export function buildExportWorkbook(products: Product[], counts: CountDoc[], unknown: UnknownItem[] = []): ArrayBuffer {
  const bySku = new Map<string, CountDoc[]>();
  for (const c of counts) {
    const l = bySku.get(c.sku);
    if (l) l.push(c); else bySku.set(c.sku, [c]);
  }
  const exportSet = new Set<string>(EXPORT_COLUMNS);
  const extraKeys: string[] = [];
  const seen = new Set<string>();
  for (const p of products) {
    for (const k of Object.keys(p.extra)) {
      if (!seen.has(k) && !exportSet.has(k)) { seen.add(k); extraKeys.push(k); }
    }
  }
  const header = [H.sku, H.barcode, H.description, ...extraKeys, ...EXPORT_COLUMNS];
  const rows: string[][] = [header];
  const known = new Set(products.map((p) => p.sku));

  const base = (p: Pick<Product, "sku" | "barcode" | "description"> & { extra?: Record<string, string> }) =>
    [p.sku, p.barcode, p.description, ...extraKeys.map((k) => p.extra?.[k] ?? "")];

  for (const p of products) {
    const cs = bySku.get(p.sku);
    if (!cs || cs.length === 0) {
      rows.push([...base(p), p.location, "", "", "", "", "", "", ""]);
      continue;
    }
    for (const c of [...cs].sort((a, b) => a.location.localeCompare(b.location))) rows.push(countRow(base(p), c));
  }
  // counted SKUs not present in the catalog
  for (const c of counts) {
    if (!known.has(c.sku)) rows.push(countRow(base({ sku: c.sku, barcode: c.barcode, description: c.description }), c));
  }

  const ws = XLSX.utils.aoa_to_sheet(rows);
  // force text cells for sku/barcode so Excel keeps leading zeros
  const range = XLSX.utils.decode_range(ws["!ref"]!);
  const numericCols = new Set(
    [EXPORT_COLUMNS[2], EXPORT_COLUMNS[3], EXPORT_COLUMNS[4], EXPORT_COLUMNS[5]].map((h) => header.indexOf(h)),
  );
  for (let r = 1; r <= range.e.r; r++) {
    for (let c = 0; c <= range.e.c; c++) {
      const cl = ws[XLSX.utils.encode_cell({ r, c })];
      if (!cl) continue;
      if (numericCols.has(c) && cl.v !== "" && !isNaN(Number(cl.v))) { cl.t = "n"; cl.v = Number(cl.v); delete cl.w; }
      else { cl.t = "s"; cl.v = String(cl.v); }
    }
  }
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(wb, ws, "ספירה");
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
  return XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
}

function countRow(base: string[], c: CountDoc): string[] {
  return [
    ...base,
    c.location,
    c.quantityType,
    String(c.packageContent ?? 0),
    String(c.packageCount ?? 0),
    String(c.looseUnits ?? 0),
    String(c.quantity ?? 0),
    fmtDate(c.updatedAt),
    c.userName ?? "",
  ];
}
