import { collection, doc, getDocs, getDoc, getDocFromCache, getDocsFromCache, query, where, writeBatch, serverTimestamp } from "firebase/firestore";
import { db } from "../firebase";
import type { ExtraProductDoc } from "../types";
import type { BarcodeInfo, CatalogChunk, Product, SettingsConfig } from "../types";

export const CHUNK_SIZE = 400;

/** One row of Android's barcodes table: a barcode, its sku and what a scan of it means. */
export interface BarcodeRow extends BarcodeInfo { sku: string }

export interface Catalog {
  version: number;
  list: Product[];
  byBarcode: Map<string, Product>;
  bySku: Map<string, Product>;
  /** barcode -> packaging meaning (role/content); plain products are בודד/0 */
  info: Map<string, BarcodeInfo>;
  /** Android barcodes table in id order: sheet rows, then primary codes, then admin aliases */
  barcodeRows: BarcodeRow[];
}

export function indexCatalog(list: Product[], version = 0): Catalog {
  const byBarcode = new Map<string, Product>();
  const bySku = new Map<string, Product>();
  const info = new Map<string, BarcodeInfo>();
  const rows: BarcodeRow[] = [];
  // the barcodes sheet first (it states ownership outright), primary codes only fill gaps (insert IGNORE)
  const sheet: BarcodeRow[] = [];
  for (const p of list) {
    if (!bySku.has(p.sku)) bySku.set(p.sku, p); // first row of a sku, like Android lookupFor
    for (const b of p.barcodes ?? []) sheet.push({ ...b, sku: p.sku });
  }
  sheet.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  const add = (r: BarcodeRow) => {
    if (!r.barcode || info.has(r.barcode)) return;
    const owner = bySku.get(r.sku);
    info.set(r.barcode, { barcode: r.barcode, role: r.role, content: r.content });
    if (owner) byBarcode.set(r.barcode, owner);
    rows.push(r);
  };
  for (const r of sheet) add(r);
  for (const p of list) if (p.barcode) add({ barcode: p.barcode, sku: p.sku, role: "בודד", content: 0 });
  return { version, list, byBarcode, bySku, info, barcodeRows: rows };
}

/**
 * Admin: write chunks with version = old+1, then bump config/settings, then delete stale chunks.
 * Writes are batched (<= 3 chunk docs per batch to stay under the 10MiB batch limit).
 */
export async function uploadCatalog(
  products: Product[],
  fileName: string,
  onProgress?: (done: number, total: number) => void,
): Promise<{ version: number; chunks: number }> {
  const settingsRef = doc(db, "config", "settings");
  const snap = await getDoc(settingsRef);
  const old = snap.exists() ? (snap.data() as Partial<SettingsConfig>) : {};
  const oldVersion = old.catalogVersion ?? 0;
  const oldChunks = old.catalogChunks ?? 0;
  const version = oldVersion + 1;

  const chunks: CatalogChunk[] = [];
  for (let i = 0; i < products.length; i += CHUNK_SIZE) {
    chunks.push({ idx: i / CHUNK_SIZE, version, products: products.slice(i, i + CHUNK_SIZE) });
  }

  const PER_BATCH = 3;
  for (let i = 0; i < chunks.length; i += PER_BATCH) {
    const batch = writeBatch(db);
    for (const c of chunks.slice(i, i + PER_BATCH)) batch.set(doc(db, "catalog", String(c.idx)), c);
    await batch.commit();
    onProgress?.(Math.min(i + PER_BATCH, chunks.length), chunks.length);
  }

  await writeBatch(db)
    .set(
      settingsRef,
      {
        catalogVersion: version,
        catalogChunks: chunks.length,
        catalogFileName: fileName,
        catalogUploadedAt: serverTimestamp(),
      },
      { merge: true },
    )
    .commit();

  if (oldChunks > chunks.length) {
    const del = writeBatch(db);
    for (let i = chunks.length; i < oldChunks; i++) del.delete(doc(db, "catalog", String(i)));
    await del.commit();
  }
  return { version, chunks: chunks.length };
}

/** Admin-managed additions on top of the chunked catalog (not versioned). aliases = [barcode, sku] in creation order. */
export function applyOverlay(base: Catalog, aliases: [string, string][], extras: Product[]): Catalog {
  if (aliases.length === 0 && extras.length === 0) return base;
  const fresh = extras.filter((e) => !base.bySku.has(e.sku));
  const list = [...base.list, ...fresh];
  const bySku = new Map(base.bySku);
  const byBarcode = new Map(base.byBarcode);
  const info = new Map(base.info);
  const barcodeRows = [...base.barcodeRows];
  const add = (barcode: string, sku: string) => {
    if (!barcode || info.has(barcode)) return;
    info.set(barcode, { barcode, role: "בודד", content: 0 });
    const p = bySku.get(sku);
    if (p) byBarcode.set(barcode, p);
    barcodeRows.push({ barcode, sku, role: "בודד", content: 0 });
  };
  for (const e of fresh) { bySku.set(e.sku, e); add(e.barcode, e.sku); }
  for (const [barcode, sku] of aliases) add(barcode, sku);
  return { version: base.version, list, byBarcode, bySku, info, barcodeRows };
}

async function loadOverlay(): Promise<{ aliases: [string, string][]; extras: Product[] }> {
  const read = async (name: string) => {
    const ref = collection(db, name);
    try { return (await getDocs(ref)).docs; } catch { try { return (await getDocsFromCache(ref)).docs; } catch { return []; } }
  };
  const [a, e] = await Promise.all([read("barcodeAliases"), read("extraProducts")]);
  const ts = (d: (typeof a)[number]) => (d.data() as { createdAt?: { toMillis(): number } }).createdAt?.toMillis?.() ?? Infinity;
  const aliases: [string, string][] = [...a].sort((x, y) => ts(x) - ts(y))
    .flatMap((d) => { const sku = (d.data() as { sku?: string }).sku; return sku ? [[d.id, sku] as [string, string]] : []; });
  const extras = e.map((d) => {
    const x = d.data() as Partial<ExtraProductDoc>;
    return { sku: x.sku ?? d.id, barcode: x.barcode ?? "", description: x.description ?? "", location: x.location ?? "", extra: x.extra ?? {} } as Product;
  });
  return { aliases, extras };
}

let cache: Catalog | null = null;

/** Load all chunks of the current catalog version; cached in memory per version. */
export async function loadCatalog(force = false): Promise<Catalog> {
  const base = await loadBaseCatalog(force);
  const { aliases, extras } = await loadOverlay();
  return applyOverlay(base, aliases, extras);
}

async function loadBaseCatalog(force: boolean): Promise<Catalog> {
  const settingsRef = doc(db, "config", "settings");
  // server unreachable -> fall back to the persisted local cache
  const snap = await getDoc(settingsRef).catch(() => getDocFromCache(settingsRef));
  const s = (snap.exists() ? snap.data() : {}) as Partial<SettingsConfig>;
  const version = s.catalogVersion ?? 0;
  if (!force && cache && cache.version === version) return cache;
  if (version === 0) {
    cache = indexCatalog([], 0);
    return cache;
  }
  const q = query(collection(db, "catalog"), where("version", "==", version));
  const res = await getDocs(q).catch(() => getDocsFromCache(q));
  const chunks = res.docs.map((d) => d.data() as CatalogChunk).sort((a, b) => a.idx - b.idx);
  cache = indexCatalog(chunks.flatMap((c) => c.products), version);
  return cache;
}

export type DefineResult =
  | { ok: true; kind: "link" | "new"; product: Product; catalog: Catalog }
  | { ok: false; error: string };

/**
 * Admin met a barcode that is not in the catalog while counting: tie it to a מקט on the spot.
 * An existing מקט gets the barcode as an alias; a new one becomes an extra product with this barcode.
 * Returns the catalog as it will look once the matching barcodeAliases / extraProducts doc is written.
 */
export function defineBarcode(cat: Catalog, barcode: string, sku: string, description: string): DefineResult {
  const s = sku.trim();
  if (!s) return { ok: false, error: "יש להזין מקט" };
  if (s.includes("/")) return { ok: false, error: "מקט לא יכול להכיל /" };
  const owner = cat.byBarcode.get(barcode);
  if (owner) return { ok: false, error: `הברקוד כבר משויך למקט ${owner.sku}` };
  const existing = cat.bySku.get(s);
  if (existing) return { ok: true, kind: "link", product: existing, catalog: applyOverlay(cat, [[barcode, s]], []) };
  const product: Product = { sku: s, barcode, description: description.trim(), location: "", extra: {} };
  return { ok: true, kind: "new", product, catalog: applyOverlay(cat, [], [product]) };
}
