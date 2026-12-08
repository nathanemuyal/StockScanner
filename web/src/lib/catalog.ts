import { collection, doc, getDocs, getDoc, getDocFromCache, getDocsFromCache, query, where, writeBatch, serverTimestamp } from "firebase/firestore";
import { db } from "../firebase";
import type { CatalogChunk, Product, SettingsConfig } from "../types";

export const CHUNK_SIZE = 400;

export interface Catalog {
  version: number;
  list: Product[];
  byBarcode: Map<string, Product>;
  bySku: Map<string, Product>;
}

export function indexCatalog(list: Product[], version = 0): Catalog {
  const byBarcode = new Map<string, Product>();
  const bySku = new Map<string, Product>();
  for (const p of list) {
    bySku.set(p.sku, p);
    byBarcode.set(p.barcode, p);
  }
  return { version, list, byBarcode, bySku };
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

let cache: Catalog | null = null;

/** Load all chunks of the current catalog version; cached in memory per version. */
export async function loadCatalog(force = false): Promise<Catalog> {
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
