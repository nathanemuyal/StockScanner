import { collection, deleteDoc, doc, getDocs, getDoc, setDoc, getDocFromCache, getDocsFromCache, query, where, writeBatch, serverTimestamp, type Query, type QueryDocumentSnapshot, type Timestamp } from "firebase/firestore";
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
 * Admin: write chunks with version = old+1 under NEW doc ids, then bump config/settings, then delete the old chunks.
 * The chunks in use are never overwritten: an upload cut in the middle leaves the current catalog whole.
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
  const version = oldVersion + 1;

  const chunks: CatalogChunk[] = [];
  for (let i = 0; i < products.length; i += CHUNK_SIZE) {
    chunks.push({ idx: i / CHUNK_SIZE, version, products: products.slice(i, i + CHUNK_SIZE) });
  }

  // leftovers of an earlier upload that was cut before the switch: they carry the version we are about to use
  await deleteChunks(query(collection(db, "catalog"), where("version", ">", oldVersion)));

  const PER_BATCH = 3;
  for (let i = 0; i < chunks.length; i += PER_BATCH) {
    const batch = writeBatch(db);
    for (const c of chunks.slice(i, i + PER_BATCH)) batch.set(doc(db, "catalog", `v${version}_${c.idx}`), c);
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

  // the new catalog is live already; old chunks that could not be deleted now go with the next upload
  await deleteChunks(query(collection(db, "catalog"), where("version", "<", version))).catch(() => undefined);
  return { version, chunks: chunks.length };
}

async function deleteChunks(q: Query): Promise<void> {
  const { docs } = await getDocs(q);
  for (let i = 0; i < docs.length; i += 400) {
    const del = writeBatch(db);
    docs.slice(i, i + 400).forEach((d) => del.delete(d.ref));
    await del.commit();
  }
}

/**
 * barcodeAliases doc for a barcode. A doc id cannot contain "/" (a QR holding a link), so such a code is encoded in
 * the id; the barcode itself is stored in the doc.
 */
export const aliasId = (barcode: string) => (barcode.includes("/") ? encodeURIComponent(barcode) : barcode);
export const aliasRef = (barcode: string) => doc(db, "barcodeAliases", aliasId(barcode));
export const aliasData = (barcode: string, sku: string) => ({ barcode, sku, createdAt: serverTimestamp() });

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
  for (const e of fresh) {
    bySku.set(e.sku, e);
    add(e.barcode, e.sku);
    for (const b of e.barcodes ?? []) add(b.barcode, e.sku);
  }
  for (const [barcode, sku] of aliases) add(barcode, sku);
  return { version: base.version, list, byBarcode, bySku, info, barcodeRows };
}

/** Admin additions read so far, by doc id: a refresh asks the server only for newer ones instead of re-reading them all. */
const overlayDocs: Record<"barcodeAliases" | "extraProducts", Map<string, QueryDocumentSnapshot>> = {
  barcodeAliases: new Map(), extraProducts: new Map(),
};

async function readOverlay(name: keyof typeof overlayDocs, onlyNew: boolean): Promise<QueryDocumentSnapshot[]> {
  const known = overlayDocs[name];
  const ref = collection(db, name);
  const last = onlyNew
    ? [...known.values()].map((d) => d.data().createdAt as Timestamp | null | undefined)
      .reduce<Timestamp | null>((m, t) => (typeof t?.toMillis === "function" && (!m || t.toMillis() > m.toMillis()) ? t : m), null)
    : null;
  const q = last ? query(ref, where("createdAt", ">", last)) : ref;
  const docs = await getDocs(q).catch(() => getDocsFromCache(q)).then((s) => s.docs, () => []);
  if (!last) known.clear();
  for (const d of docs) known.set(d.id, d);
  return [...known.values()];
}

async function loadOverlay(onlyNew = false): Promise<{ aliases: [string, string][]; extras: Product[] }> {
  const [a, e] = await Promise.all([readOverlay("barcodeAliases", onlyNew), readOverlay("extraProducts", onlyNew)]);
  const ts = (d: (typeof a)[number]) => (d.data() as { createdAt?: { toMillis(): number } }).createdAt?.toMillis?.() ?? Infinity;
  const aliases: [string, string][] = [...a].sort((x, y) => ts(x) - ts(y))
    .flatMap((d) => { const x = d.data() as { sku?: string; barcode?: string }; return x.sku ? [[x.barcode ?? d.id, x.sku] as [string, string]] : []; });
  const extras = e.map((d) => {
    const x = d.data() as Partial<ExtraProductDoc>;
    const p: Product = { sku: x.sku ?? d.id, barcode: x.barcode ?? "", description: x.description ?? "", location: x.location ?? "", extra: x.extra ?? {} };
    if (x.barcodes?.length) p.barcodes = x.barcodes;
    if (x.manual) p.manual = true;
    return p;
  });
  return { aliases, extras };
}

let cache: Catalog | null = null;

/**
 * Owner: add a מקט missing from the Excel by hand (validate it first with `validateManualSku`). It lives in
 * extraProducts, next to the chunked catalog, so re-importing the Excel keeps it; the rules allow only creating a new
 * doc (never overwriting) and only by the owner.
 */
export async function addManualProduct(p: Product, uid: string): Promise<void> {
  const data: Record<string, unknown> = {
    sku: p.sku, barcode: p.barcode, description: p.description, location: p.location, extra: {},
    manual: true, createdBy: uid, createdAt: serverTimestamp(),
  };
  if (p.barcodes?.length) data.barcodes = p.barcodes;
  await setDoc(doc(db, "extraProducts", p.sku), data);
}

/** Owner: remove a מקט added by hand (counts already made for it are kept). */
export async function deleteManualProduct(sku: string): Promise<void> {
  await deleteDoc(doc(db, "extraProducts", sku));
}

/** Load all chunks of the current catalog version; cached in memory per version. */
export async function loadCatalog(force = false): Promise<Catalog> {
  const base = await loadBaseCatalog(force);
  const { aliases, extras } = await loadOverlay();
  return applyOverlay(base, aliases, extras);
}

/** After a scan that found nothing: pick up what the admin added since the last load (a couple of reads, not all of it). */
export async function refreshCatalog(): Promise<Catalog> {
  const base = await loadBaseCatalog(false);
  const { aliases, extras } = await loadOverlay(true);
  return applyOverlay(base, aliases, extras);
}

async function loadBaseCatalog(force: boolean, retry = true): Promise<Catalog> {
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
  // Never count against part of a catalog. The version may have been replaced between the two reads: look once more.
  if (s.catalogChunks !== undefined && chunks.length !== s.catalogChunks) {
    if (retry) return loadBaseCatalog(force, false);
    throw new Error("catalog incomplete");
  }
  cache = indexCatalog(chunks.flatMap((c) => c.products), version);
  return cache;
}

export type DefineResult =
  | { ok: true; product: Product; catalog: Catalog }
  | { ok: false; error: string };

/**
 * Admin met a barcode that is not in the catalog while counting: tie it to an existing מקט on the spot
 * (barcodeAliases). New מקטים are never created — only מקטים of the uploaded catalog are allowed.
 * Returns the catalog as it will look once the alias doc is written.
 */
export function defineBarcode(cat: Catalog, barcode: string, sku: string): DefineResult {
  const s = sku.trim();
  if (!s) return { ok: false, error: "יש להזין מקט" };
  const owner = cat.byBarcode.get(barcode);
  if (owner) return { ok: false, error: `הברקוד כבר משויך למקט ${owner.sku}` };
  const product = cat.bySku.get(s);
  if (!product) return { ok: false, error: `המקט ${s} לא קיים בקטלוג` };
  return { ok: true, product, catalog: applyOverlay(cat, [[barcode, s]], []) };
}
