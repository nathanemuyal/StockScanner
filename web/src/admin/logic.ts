import type { Area, CountDoc, Product, UserDoc } from "../types";
import type { Catalog } from "../lib/catalog";
import { findCatalogCode } from "../lib/codeMatch";

export type CountRow = CountDoc & { id: string };

const ALPHABET = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

/** Random URL-safe token (default 24 chars) from crypto.getRandomValues, no modulo bias. */
export function generateJoinToken(len = 24, rnd: (a: Uint8Array) => Uint8Array = (a) => crypto.getRandomValues(a)): string {
  let out = "";
  const limit = 256 - (256 % ALPHABET.length);
  while (out.length < len) {
    for (const b of rnd(new Uint8Array(len))) {
      if (b < limit && out.length < len) out += ALPHABET[b % ALPHABET.length];
    }
  }
  return out;
}

export function parsePrefixes(s: string): string[] {
  return s.split(",").map((x) => x.trim()).filter(Boolean);
}

/** pending first, then approved, then blocked; by name inside each group */
export function sortUsers(users: UserDoc[]): UserDoc[] {
  const rank = { pending: 0, approved: 1, blocked: 2 } as const;
  return [...users].sort((a, b) => rank[a.status] - rank[b.status] || a.name.localeCompare(b.name, "he"));
}

export interface Stats {
  lines: number;
  /** distinct SKUs counted overall */
  skus: number;
  byArea: { key: string; label: string; lines: number; skus: number }[];
  byWorker: { key: string; label: string; lines: number; skus: number }[];
}

export function distinctSkus(counts: Pick<CountDoc, "sku">[]): number {
  return new Set(counts.map((c) => c.sku)).size;
}

export function computeStats(counts: CountDoc[], areas: Pick<Area, "id" | "name">[]): Stats {
  const area = new Map<string, { lines: number; set: Set<string> }>();
  const worker = new Map<string, { label: string; lines: number; set: Set<string> }>();
  for (const c of counts) {
    const ak = c.areaId ?? "";
    const a = area.get(ak) ?? { lines: 0, set: new Set<string>() };
    a.lines++; a.set.add(c.sku); area.set(ak, a);
    const w = worker.get(c.uid) ?? { label: c.userName, lines: 0, set: new Set<string>() };
    w.lines++; w.set.add(c.sku); worker.set(c.uid, w);
  }
  const name = (id: string) => areas.find((x) => x.id === id)?.name ?? (id ? "אזור שנמחק" : "ללא אזור");
  const byArea = [...area].map(([key, v]) => ({ key, label: name(key), lines: v.lines, skus: v.set.size })).sort((a, b) => b.skus - a.skus);
  const byWorker = [...worker].map(([key, v]) => ({ key, label: v.label, lines: v.lines, skus: v.set.size })).sort((a, b) => b.skus - a.skus);
  return { lines: counts.length, skus: distinctSkus(counts), byArea, byWorker };
}

/** Catalog products whose SKU has no count yet. */
export function uncountedProducts<T extends { sku: string }>(catalog: T[], counts: Pick<CountDoc, "sku">[]): T[] {
  const done = new Set(counts.map((c) => c.sku));
  const seen = new Set<string>();
  return catalog.filter((p) => !done.has(p.sku) && !seen.has(p.sku) && !!seen.add(p.sku));
}

export function lastCounts<T extends { updatedAt?: { toMillis(): number } | null }>(counts: T[], n = 20): T[] {
  return [...counts].sort((a, b) => (b.updatedAt?.toMillis() ?? 0) - (a.updatedAt?.toMillis() ?? 0)).slice(0, n);
}

export function searchCounts<T extends CountDoc>(counts: T[], q: string): T[] {
  const s = q.trim().toLowerCase();
  if (!s) return counts;
  return counts.filter((c) => [c.sku, c.barcode, c.description, c.location, c.userName].some((v) => (v ?? "").toLowerCase().includes(s)));
}

/** One worker's counts, optionally narrowed to a shelf (exact location) and/or a product (sku, barcode or description text). */
export function workerCountsFilter<T extends CountDoc>(counts: T[], uid: string, location: string, product: string): T[] {
  const s = product.trim().toLowerCase();
  return counts.filter((c) => c.uid === uid && (!location || c.location === location)
    && (!s || [c.sku, c.barcode, c.description].some((v) => (v ?? "").toLowerCase().includes(s))));
}

export function fmtTime(t?: { toDate(): Date } | null): string {
  return t ? t.toDate().toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" }) : "—";
}

export interface ManualSkuInput { sku: string; description: string; location: string; barcodes: string }
export type ManualSkuResult = { ok: true; product: Product } | { ok: false; error: string };

/** Barcodes typed in one field, separated by commas, spaces or new lines; duplicates dropped, order kept. */
export function parseBarcodeList(s: string): string[] {
  return [...new Set(s.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean))];
}

/**
 * Check a מקט the owner adds by hand (a product missing from the Excel) against the loaded catalog. The same fields
 * as an Excel row: מקט (required, kept as text), תאור, מיקום, and barcodes (the first = the primary ברקוד, the rest
 * like rows of the "ברקודים כפולים" sheet). A מקט that already exists, or a barcode that already belongs to another
 * מקט (also in another spelling of the same code), is refused.
 */
export function validateManualSku(cat: Catalog, input: ManualSkuInput): ManualSkuResult {
  const sku = input.sku.trim();
  if (!sku) return { ok: false, error: "יש להזין מקט" };
  if (sku.includes("/")) return { ok: false, error: "המקט לא יכול להכיל את התו /" };
  if (sku.length > 100) return { ok: false, error: "המקט ארוך מדי" };
  if (cat.bySku.has(sku)) return { ok: false, error: `המקט ${sku} כבר קיים בקטלוג` };
  const codes = parseBarcodeList(input.barcodes);
  for (const b of codes) {
    if (b.length > 100) return { ok: false, error: `הברקוד ${b} ארוך מדי` };
    const hit = findCatalogCode(cat, b);
    const owner = hit ? cat.byBarcode.get(hit) : undefined;
    if (owner) return { ok: false, error: `הברקוד ${b} כבר משויך למקט ${owner.sku}` };
    if (cat.info.has(b)) return { ok: false, error: `הברקוד ${b} כבר רשום בקטלוג` };
  }
  const [primary = "", ...rest] = codes;
  const product: Product = {
    sku, barcode: primary, description: input.description.trim(), location: input.location.trim(), extra: {}, manual: true,
  };
  if (rest.length) product.barcodes = rest.map((barcode, seq) => ({ barcode, role: "בודד" as const, content: 0, seq }));
  return { ok: true, product };
}
