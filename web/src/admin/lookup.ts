import { normLocation } from "../lib/counts";
import type { CountDoc, Product } from "../types";

/** Natural order for shelf names: A-2 before A-10. */
export const byShelf = (a: string, b: string) => a.localeCompare(b, "he", { numeric: true, sensitivity: "base" });

export interface ShelfInfo { location: string; skus: number; units: number }

/** Every shelf that has counts, with distinct SKUs and total units, in natural order. */
export function shelfList(counts: CountDoc[]): ShelfInfo[] {
  const m = new Map<string, { skus: Set<string>; units: number }>();
  for (const c of counts) {
    const loc = normLocation(c.location); // older rows may hold another spelling of the same shelf
    const s = m.get(loc) ?? { skus: new Set<string>(), units: 0 };
    s.skus.add(c.sku); s.units += c.quantity || 0; m.set(loc, s);
  }
  return [...m].map(([location, s]) => ({ location, skus: s.skus.size, units: s.units })).sort((a, b) => byShelf(a.location, b.location));
}

export interface SkuOnShelf<T extends CountDoc> { sku: string; description: string; units: number; lines: T[] }

/** What is on one shelf (any case), one entry per SKU (several barcodes of a SKU are summed). */
export function shelfContents<T extends CountDoc>(counts: T[], location: string) {
  const m = new Map<string, SkuOnShelf<T>>();
  for (const c of counts) {
    if (normLocation(c.location) !== normLocation(location)) continue;
    const e = m.get(c.sku) ?? { sku: c.sku, description: c.description, units: 0, lines: [] };
    e.units += c.quantity || 0; e.lines.push(c); if (!e.description) e.description = c.description;
    m.set(c.sku, e);
  }
  const items = [...m.values()].sort((a, b) => (a.description || a.sku).localeCompare(b.description || b.sku, "he"));
  return { items, skus: items.length, units: items.reduce((s, x) => s + x.units, 0) };
}

export interface SkuAtShelf<T extends CountDoc> { location: string; units: number; lines: T[] }

/** Total of one SKU across all shelves, with the per-shelf breakdown. */
export function skuSummary<T extends CountDoc>(counts: T[], sku: string) {
  const m = new Map<string, SkuAtShelf<T>>();
  let description = "";
  for (const c of counts) {
    if (c.sku !== sku) continue;
    if (!description) description = c.description;
    const loc = normLocation(c.location);
    const e = m.get(loc) ?? { location: loc, units: 0, lines: [] };
    e.units += c.quantity || 0; e.lines.push(c); m.set(loc, e);
  }
  const locations = [...m.values()].sort((a, b) => byShelf(a.location, b.location));
  return { description, locations, units: locations.reduce((s, x) => s + x.units, 0) };
}

export interface SkuHit { sku: string; description: string; counted: boolean }

/**
 * Resolve what the admin typed or scanned to SKUs.
 * An exact barcode or מקט gives that one SKU; otherwise SKUs whose מקט/description/barcode contains the text.
 */
export function findSkus(
  q: string,
  counts: CountDoc[],
  catalog: { list: Product[]; byBarcode: Map<string, Product>; bySku: Map<string, Product> } | null,
  limit = 30,
): SkuHit[] {
  const s = q.trim();
  if (!s) return [];
  const counted = new Map<string, string>();
  for (const c of counts) if (!counted.has(c.sku) || !counted.get(c.sku)) counted.set(c.sku, c.description);
  const hit = (sku: string): SkuHit => ({ sku, description: catalog?.bySku.get(sku)?.description || counted.get(sku) || "", counted: counted.has(sku) });

  const exact = catalog?.byBarcode.get(s)?.sku ?? catalog?.bySku.get(s)?.sku
    ?? counts.find((c) => c.barcode === s || c.sku === s)?.sku;
  if (exact) return [hit(exact)];

  const low = s.toLowerCase();
  const has = (v?: string) => (v ?? "").toLowerCase().includes(low);
  const out = new Map<string, SkuHit>();
  for (const c of counts) if (has(c.sku) || has(c.description) || has(c.barcode)) out.set(c.sku, hit(c.sku));
  for (const p of catalog?.list ?? []) if (!out.has(p.sku) && (has(p.sku) || has(p.description) || has(p.barcode))) out.set(p.sku, hit(p.sku));
  return [...out.values()]
    .sort((a, b) => Number(b.counted) - Number(a.counted) || (a.description || a.sku).localeCompare(b.description || b.sku, "he"))
    .slice(0, limit);
}
