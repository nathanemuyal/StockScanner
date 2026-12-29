/**
 * Matching a scanned code against the catalog. The same printed barcode can reach us in several spellings:
 *  - a symbology prefix left by another scanner ("]C1", "]E0") or a leading FNC1/GS (ML Kit, GS1 codes);
 *  - UPC-A as 12 digits or as the 13-digit EAN with a leading 0; UPC-E as 8 digits or expanded to 12;
 *  - leading zeros lost when Excel stored the code as a number.
 * These are the SAME bars, so they are matched as equal (GS1 rule: a GTIN is compared as 14 digits). A code that is
 * merely close to a catalog code is never matched, and never guessed at either: an unknown code goes to the
 * unknown-barcode flow (worker: sent to the admin; admin: linked to a מקט by hand).
 */
import { expandUpcE, hasValidGtinCheckDigit } from "./scanPipeline";
import type { Catalog } from "./catalog";
import type { Product } from "../types";

/** Drop an AIM symbology identifier ("]C1", "]E0", "]d2", "]Q3"...) and leading FNC1/GS characters. */
export function stripPrefix(code: string): string {
  return code.trim().replace(/^\][A-Za-z][0-9A-Za-z]/, "").replace(/^\u001D+/, "");
}

/** Every spelling-independent key of a code: the stripped text, and its GTIN-14 form(s) when it is a valid GTIN. */
export function codeKeys(code: string): string[] {
  const s = stripPrefix(code);
  if (!s) return [];
  const keys = [s];
  if (/^\d{6,14}$/.test(s)) {
    const g = s.padStart(14, "0");
    if (hasValidGtinCheckDigit(g)) keys.push("#" + g);
    // 8 digits starting with 0/1 can also be a UPC-E: its expansion is the UPC-A it stands for
    if (/^[01]\d{7}$/.test(s)) {
      const e = expandUpcE(s);
      if (hasValidGtinCheckDigit(e)) keys.push("#" + e.padStart(14, "0"));
    }
  }
  return keys;
}

const indexes = new WeakMap<Catalog, Map<string, string>>();

/** key -> the catalog's own spelling of the code (first one wins, like the catalog's own insert order). */
function keyIndex(catalog: Catalog): Map<string, string> {
  let idx = indexes.get(catalog);
  if (idx) return idx;
  idx = new Map();
  const codes = [...catalog.byBarcode.keys()];
  for (const c of codes) idx.set(c, c); // exact spellings first
  for (const c of codes) for (const k of codeKeys(c)) if (!idx.has(k)) idx.set(k, c);
  indexes.set(catalog, idx);
  return idx;
}

/** The catalog barcode a scan stands for (exact, or the same code in another spelling), or null. */
export function findCatalogCode(catalog: Catalog, scanned: string): string | null {
  if (catalog.byBarcode.has(scanned)) return scanned;
  const idx = keyIndex(catalog);
  for (const k of codeKeys(scanned)) {
    const hit = idx.get(k);
    if (hit) return hit;
  }
  return null;
}

export interface ProductHit { product: Product; barcode: string }

/** The product a scanned or typed code stands for: a barcode (in the catalog's own spelling), else a מקט. */
export function findProduct(catalog: Catalog, code: string): ProductHit | null {
  const barcode = findCatalogCode(catalog, code);
  const product = barcode ? catalog.byBarcode.get(barcode) : undefined;
  if (barcode && product) return { product, barcode };
  const bySku = catalog.bySku.get(code);
  return bySku ? { product: bySku, barcode: bySku.barcode } : null;
}
