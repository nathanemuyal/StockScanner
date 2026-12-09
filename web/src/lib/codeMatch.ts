/**
 * Matching a scanned code against the catalog. The same printed barcode can reach us in several spellings:
 *  - a symbology prefix left by another scanner ("]C1", "]E0") or a leading FNC1/GS (ML Kit, GS1 codes);
 *  - UPC-A as 12 digits or as the 13-digit EAN with a leading 0; UPC-E as 8 digits or expanded to 12;
 *  - leading zeros lost when Excel stored the code as a number.
 * These are the SAME bars, so they are matched as equal (GS1 rule: a GTIN is compared as 14 digits). A code that is
 * merely close to a catalog code is never matched: it is reported as "near" so the UI asks for a rescan.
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

/**
 * Same length and at most `maxSubs` characters different (two also covers a swap of neighbours). A checksum catches
 * every single-digit EAN error, so the misreads that survive it differ in two or more digits.
 */
export function isNearCode(a: string, b: string, maxSubs = 2): boolean {
  if (a.length !== b.length || a === b) return false;
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i] && ++n > maxSubs) return false;
  return true;
}

/**
 * Catalog codes that a misread of them could produce `scanned` (one or two characters off, or two neighbours swapped).
 * Only meaningful for a code that is NOT in the catalog. Never use the result to replace the scan.
 */
export function nearCatalogCodes(catalog: Catalog, scanned: string, limit = 3): { code: string; product: Product }[] {
  const s = stripPrefix(scanned);
  if (s.length < 6) return [];
  const out: { code: string; product: Product }[] = [];
  for (const [code, product] of catalog.byBarcode) {
    const c = stripPrefix(code);
    if (isNearCode(s, c)) {
      out.push({ code, product });
      if (out.length >= limit) break;
    }
  }
  return out;
}
