import { collection, deleteDoc, doc, getCountFromServer, getDocs, getDoc, setDoc, getDocFromCache, getDocsFromCache, getDocsFromServer, onSnapshot, query, where, writeBatch, serverTimestamp, type Query, type QueryDocumentSnapshot, Timestamp } from "firebase/firestore";
import { db } from "../firebase";
import type { ExtraProductDoc } from "../types";
import { findCatalogCode } from "./codeMatch";
import type { BarcodeInfo, CatalogChunk, Product, SecondaryChunk, SettingsConfig } from "../types";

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
  /** barcode -> מקט of the admin links in effect, the changed barcodes of the Excel included */
  aliases: Map<string, string>;
  /** what an admin link took the place of: cancelling the link brings it back */
  replaced: Map<string, Replaced>;
}

/** `primary`: the products whose own barcode this was, [as in the Excel, the copy without it that is used meanwhile] */
interface Replaced { row: BarcodeRow; primary: [Product, Product][] }

/** An admin link: barcode, מקט, and whether it also beats the Excel (the owner changed the מקט of a barcode in it). */
export type Alias = [barcode: string, sku: string, over?: boolean];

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
  return { version, list, byBarcode, bySku, info, barcodeRows: rows, aliases: new Map(), replaced: new Map() };
}

/** main: the catalog itself. secondary: a second Excel that only fills in מקטים missing from the main one. */
export type CatalogKind = "main" | "secondary";
const versionField = (kind: CatalogKind) => (kind === "main" ? "version" : "secondaryVersion");

/**
 * Admin: write chunks with version = old+1 under NEW doc ids, then bump config/settings, then delete the old chunks.
 * The chunks in use are never overwritten: an upload cut in the middle leaves the current catalog whole.
 * Writes are batched (<= 3 chunk docs per batch to stay under the 10MiB batch limit).
 * The two catalogs have separate versions; uploading one never touches the other.
 */
export async function uploadCatalog(
  products: Product[],
  fileName: string,
  onProgress?: (done: number, total: number) => void,
  kind: CatalogKind = "main",
): Promise<{ version: number; chunks: number }> {
  const settingsRef = doc(db, "config", "settings");
  const snap = await getDoc(settingsRef);
  const old = snap.exists() ? (snap.data() as Partial<SettingsConfig>) : {};
  const oldVersion = (kind === "main" ? old.catalogVersion : old.secondaryVersion) ?? 0;
  const version = oldVersion + 1;
  const field = versionField(kind);

  const chunks: (CatalogChunk | SecondaryChunk)[] = [];
  for (let i = 0; i < products.length; i += CHUNK_SIZE) {
    const part = { idx: i / CHUNK_SIZE, products: products.slice(i, i + CHUNK_SIZE) };
    chunks.push(kind === "main" ? { ...part, version } : { ...part, secondaryVersion: version });
  }

  // leftovers of an earlier upload that was cut before the switch: they carry the version we are about to use
  await deleteChunks(query(collection(db, "catalog"), where(field, ">", oldVersion)));

  const PER_BATCH = 3;
  for (let i = 0; i < chunks.length; i += PER_BATCH) {
    const batch = writeBatch(db);
    for (const c of chunks.slice(i, i + PER_BATCH)) batch.set(doc(db, "catalog", `${kind === "main" ? "v" : "s"}${version}_${c.idx}`), c);
    await batch.commit();
    onProgress?.(Math.min(i + PER_BATCH, chunks.length), chunks.length);
  }

  const update: Partial<Record<keyof SettingsConfig, unknown>> = kind === "main"
    ? { catalogVersion: version, catalogChunks: chunks.length, catalogFileName: fileName, catalogUploadedAt: serverTimestamp() }
    : { secondaryVersion: version, secondaryChunks: chunks.length, secondaryFileName: fileName, secondaryUploadedAt: serverTimestamp() };
  await setDoc(settingsRef, update, { merge: true });

  // the new catalog is live already; old chunks that could not be deleted now go with the next upload
  await deleteChunks(query(collection(db, "catalog"), where(field, "<", version))).catch(() => undefined);
  return { version, chunks: chunks.length };
}

/** Owner: stop using the secondary catalog (counts already made for its מקטים are kept). */
export async function removeSecondaryCatalog(): Promise<void> {
  await uploadCatalog([], "", undefined, "secondary");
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
/** Written with an empty sku, the doc is a cancelled link: it stays, so that open devices learn of it like of a new one. */
export const aliasData = (barcode: string, sku: string, over = false) =>
  ({ barcode, sku, ...(over ? { over } : {}), createdAt: serverTimestamp() });

/** Puts products in place of others everywhere in the (already copied) catalog. */
function swapProducts(cat: Catalog, pairs: [Product, Product][]) {
  if (!pairs.length) return;
  const to = new Map(pairs);
  cat.list.forEach((p, i) => { const n = to.get(p); if (n) cat.list[i] = n; });
  for (const m of [cat.bySku, cat.byBarcode]) m.forEach((p, k) => { const n = to.get(p); if (n) m.set(k, n); });
}

/** Gives a barcode that has an owner to another מקט of the catalog (an unknown מקט, or the same one, changes nothing). */
function replaceOwner(cat: Catalog, barcode: string, sku: string) {
  const i = cat.barcodeRows.findIndex((r) => r.barcode === barcode);
  if (i < 0 || !cat.bySku.has(sku) || cat.barcodeRows[i].sku === sku) return;
  const row = cat.barcodeRows[i];
  // counting by מקט uses the product's own barcode: the previous owner must not go on using this one
  const primary = cat.list.filter((p) => p.sku === row.sku && p.barcode === barcode).map((p): [Product, Product] => [p, { ...p, barcode: "" }]);
  swapProducts(cat, primary);
  cat.replaced.set(barcode, { row, primary });
  cat.barcodeRows[i] = { ...row, sku };
  cat.byBarcode.set(barcode, cat.bySku.get(sku)!);
  cat.aliases.set(barcode, sku);
}

/**
 * Additions on top of the main catalog. aliases = [barcode, sku] in creation order. Order of precedence, for a מקט and
 * for a barcode: links the owner put over the Excel, main Excel, manual מקטים, other admin links, and last the secondary catalog, which only fills gaps: a מקט
 * that exists already is not taken from it at all, and a barcode that already belongs to a מקט never moves.
 */
export function applyOverlay(base: Catalog, aliases: Alias[], extras: Product[], secondary: Product[] = []): Catalog {
  if (aliases.length === 0 && extras.length === 0 && secondary.length === 0) return base;
  const fresh = extras.filter((e) => !base.bySku.has(e.sku));
  const list = [...base.list, ...fresh];
  const bySku = new Map(base.bySku);
  const byBarcode = new Map(base.byBarcode);
  const info = new Map(base.info);
  const barcodeRows = [...base.barcodeRows];
  const linked = new Map(base.aliases);
  const result: Catalog = { version: base.version, list, byBarcode, bySku, info, barcodeRows, aliases: linked, replaced: new Map(base.replaced) };
  const add = (barcode: string, sku: string, role: BarcodeInfo["role"] = "בודד", content = 0) => {
    if (!barcode || info.has(barcode)) return;
    info.set(barcode, { barcode, role, content });
    const p = bySku.get(sku);
    if (p) byBarcode.set(barcode, p);
    barcodeRows.push({ barcode, sku, role, content });
  };
  for (const e of fresh) {
    bySku.set(e.sku, e);
    add(e.barcode, e.sku);
    for (const b of e.barcodes ?? []) add(b.barcode, e.sku);
  }
  const missing = secondary.filter((p) => !bySku.has(p.sku)).map((p): Product => ({ ...p, secondary: true }));
  // before the links: a link may point to a מקט of the secondary catalog
  for (const p of missing) if (!bySku.has(p.sku)) bySku.set(p.sku, p);
  for (const [barcode, sku, over] of aliases) {
    if (over && info.has(barcode)) { replaceOwner(result, barcode, sku); continue; }
    if (barcode && !info.has(barcode)) linked.set(barcode, sku);
    add(barcode, sku);
  }
  if (missing.length) {
    // the same code in another spelling (UPC-A / EAN-13, lost zeros) is taken too; a copy, as the lookup is indexed once per object
    const before: Catalog = { ...result, byBarcode: new Map(byBarcode) };
    const taken = (barcode: string, sku: string) => {
      // a מקט can be scanned or typed as a code, and a barcode is looked up first: it must not take over another מקט
      if (barcode !== sku && bySku.has(barcode)) return true;
      const hit = findCatalogCode(before, barcode);
      return !!hit && before.byBarcode.get(hit)?.sku !== sku;
    };
    for (const r of indexCatalog(missing).barcodeRows) if (linked.has(r.barcode) && !result.replaced.has(r.barcode)) result.replaced.set(r.barcode, { row: r, primary: [] });
    for (const r of indexCatalog(missing).barcodeRows) if (!taken(r.barcode, r.sku)) add(r.barcode, r.sku, r.role, r.content);
    for (const p of missing) {
      // counting by מקט uses the primary barcode: it must not be one that belongs to another מקט
      if (p.barcode && (taken(p.barcode, p.sku) || (info.has(p.barcode) && byBarcode.get(p.barcode)?.sku !== p.sku))) p.barcode = "";
      list.push(p);
    }
  }
  return result;
}

/** The catalog without an admin link. A barcode the link took from the Excel goes back to its מקט there. */
export function unlinkBarcode(cat: Catalog, barcode: string): Catalog {
  if (!cat.aliases.has(barcode)) return cat;
  const without = <V,>(m: Map<string, V>) => { const c = new Map(m); c.delete(barcode); return c; };
  const was = cat.replaced.get(barcode);
  const next: Catalog = { ...cat, list: [...cat.list], bySku: new Map(cat.bySku), byBarcode: without(cat.byBarcode), info: without(cat.info),
    aliases: without(cat.aliases), replaced: without(cat.replaced),
    barcodeRows: was ? cat.barcodeRows.map((r) => (r.barcode === barcode ? was.row : r)) : cat.barcodeRows.filter((r) => r.barcode !== barcode) };
  if (was) {
    swapProducts(next, was.primary.map(([own, copy]) => [copy, own]));
    next.info.set(barcode, { barcode, role: was.row.role, content: was.row.content });
    const owner = next.bySku.get(was.row.sku);
    if (owner) next.byBarcode.set(barcode, owner);
  }
  return next;
}

/** Admin additions read so far, by doc id: a refresh asks the server only for newer ones instead of re-reading them all. */
const overlayDocs: Record<"barcodeAliases" | "extraProducts", Map<string, QueryDocumentSnapshot>> = {
  barcodeAliases: new Map(), extraProducts: new Map(),
};

/** Server time of the newest addition read so far. */
const newest = (docs: Map<string, QueryDocumentSnapshot>) => [...docs.values()]
  .map((d) => d.data().createdAt as Timestamp | null | undefined)
  .reduce<Timestamp | null>((m, t) => (typeof t?.toMillis === "function" && (!m || t.toMillis() > m.toMillis()) ? t : m), null);

/**
 * Up to when the server's answer is known in full, per collection. Kept on the device for the next start. It must not be
 * taken from the cached docs: one written on this device can be newer than a change of another admin not yet seen here.
 */
const readUpTo: Record<keyof typeof overlayDocs, Timestamp | null> = { barcodeAliases: null, extraProducts: null };
const upToKey = (name: string) => `overlayReadUpTo:${name}`;
function savedUpTo(name: string): Timestamp | null {
  try { const x = JSON.parse(localStorage.getItem(upToKey(name)) ?? "null"); return x ? new Timestamp(x.s, x.n) : null; } catch { return null; }
}

/**
 * All the admin additions of one kind. What this device already holds is not read from the server again: only docs
 * changed since the last answer are, and then one count of the whole collection (one read) tells whether anything is
 * missing or was deleted. If the numbers differ everything is read. Without an answer: what this device holds.
 */
async function readOverlay(name: keyof typeof overlayDocs, onlyNew: boolean): Promise<void> {
  const known = overlayDocs[name];
  const ref = collection(db, name);
  const changed = async (since: Timestamp) => (await getDocsFromServer(query(ref, where("createdAt", ">", since)))).docs;
  const done = () => {
    const t = readUpTo[name] = newest(known);
    try { if (t) localStorage.setItem(upToKey(name), JSON.stringify({ s: t.seconds, n: t.nanoseconds })); } catch { /* storage unavailable */ }
  };

  const seen = readUpTo[name];
  if (onlyNew && seen) {
    try { for (const d of await changed(seen)) known.set(d.id, d); done(); } catch { /* no answer: as before */ }
    return;
  }
  let docs = (await getDocsFromCache(ref).then((s) => s.docs, () => [])) as QueryDocumentSnapshot[];
  let answered = false;
  try {
    const since = docs.length ? savedUpTo(name) : null;
    let complete = false;
    if (since) {
      const m = new Map(docs.map((d) => [d.id, d]));
      for (const d of await changed(since)) m.set(d.id, d);
      docs = [...m.values()];
      complete = (await getCountFromServer(ref)).data().count === m.size;
    }
    if (!complete) docs = (await getDocsFromServer(ref)).docs;
    answered = true;
  } catch { /* no answer from the server */ }
  known.clear();
  for (const d of docs) known.set(d.id, d);
  if (answered) done();
}

async function loadOverlay(onlyNew = false): Promise<{ aliases: Alias[]; extras: Product[] }> {
  await Promise.all([readOverlay("barcodeAliases", onlyNew), readOverlay("extraProducts", onlyNew)]);
  return overlay();
}

/** The admin additions read so far. */
function overlay(): { aliases: Alias[]; extras: Product[] } {
  const a = [...overlayDocs.barcodeAliases.values()], e = [...overlayDocs.extraProducts.values()];
  const ts = (d: (typeof a)[number]) => (d.data() as { createdAt?: { toMillis(): number } }).createdAt?.toMillis?.() ?? Infinity;
  const aliases = a.sort((x, y) => ts(x) - ts(y))
    .flatMap((d) => { const x = d.data() as { sku?: string; barcode?: string; over?: boolean }; return x.sku ? [[x.barcode ?? d.id, x.sku, x.over === true] as Alias] : []; });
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
let secondaryCache: { version: number; products: Product[] } = { version: 0, products: [] };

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
  const { base, secondary } = await loadBaseCatalog(force);
  const { aliases, extras } = await loadOverlay();
  return applyOverlay(base, aliases, extras, secondary);
}

/** After a scan that found nothing: pick up what the admin added since the last load (a couple of reads, not all of it). */
export async function refreshCatalog(): Promise<Catalog> {
  const { base, secondary } = await loadBaseCatalog(false);
  const { aliases, extras } = await loadOverlay(true);
  return applyOverlay(base, aliases, extras, secondary);
}

/**
 * Links made, changed or cancelled after the catalog was loaded (call it after loadCatalog), so that a phone already
 * counting does not go on with an old link. Only docs newer than the ones already read are listened to.
 */
export function watchAliases(onChange: (c: Catalog) => void): () => void {
  const known = overlayDocs.barcodeAliases;
  const ref = collection(db, "barcodeAliases");
  const last = readUpTo.barcodeAliases;
  return onSnapshot(last ? query(ref, where("createdAt", ">", last)) : ref, (s) => {
    // a write of this device not yet confirmed is already in its own catalog
    const docs = s.docChanges().filter((c) => c.type !== "removed" && !c.doc.metadata.hasPendingWrites).map((c) => c.doc);
    if (!docs.length || !cache) return;
    for (const d of docs) known.set(d.id, d);
    const { aliases, extras } = overlay();
    onChange(applyOverlay(cache, aliases, extras, secondaryCache.products));
  }, () => undefined);
}

async function loadBaseCatalog(force: boolean, retry = true): Promise<{ base: Catalog; secondary: Product[] }> {
  const settingsRef = doc(db, "config", "settings");
  // server unreachable -> fall back to the persisted local cache
  const snap = await getDoc(settingsRef).catch(() => getDocFromCache(settingsRef));
  const s = (snap.exists() ? snap.data() : {}) as Partial<SettingsConfig>;
  const version = s.catalogVersion ?? 0;
  const secondaryVersion = s.secondaryChunks ? s.secondaryVersion ?? 0 : 0;
  const [main, second] = await Promise.all([
    !force && cache && cache.version === version ? cache : version === 0 ? indexCatalog([], 0)
      : readChunks("main", version, s.catalogChunks).then((l) => l && indexCatalog(l, version)),
    !force && secondaryCache.version === secondaryVersion ? secondaryCache.products : secondaryVersion === 0 ? []
      : readChunks("secondary", secondaryVersion, s.secondaryChunks),
  ]);
  // Never count against part of a catalog. The version may have been replaced between the two reads: look once more.
  if (!main || !second) {
    if (retry) return loadBaseCatalog(force, false);
    throw new Error("catalog incomplete");
  }
  cache = main;
  secondaryCache = { version: secondaryVersion, products: second };
  return { base: main, secondary: second };
}

/** All products of one catalog version, or null when some of its chunks are missing. */
async function readChunks(kind: CatalogKind, version: number, expected: number | undefined): Promise<Product[] | null> {
  const q = query(collection(db, "catalog"), where(versionField(kind), "==", version));
  const res = await getDocs(q).catch(() => getDocsFromCache(q));
  const chunks = res.docs.map((d) => d.data() as CatalogChunk | SecondaryChunk).sort((a, b) => a.idx - b.idx);
  if (expected !== undefined && chunks.length !== expected) return null;
  return chunks.flatMap((c) => c.products);
}

export type DefineResult =
  | { ok: true; product: Product; catalog: Catalog; /** save the link as one that beats the Excel */ over: boolean }
  | { ok: false; error: string };

/**
 * Admin met a barcode that is not in the catalog while counting: tie it to an existing מקט on the spot
 * (barcodeAliases). New מקטים are never created — only מקטים of the uploaded catalog are allowed.
 * `relink` (owner, after a confirmation): the barcode already belongs to a מקט, by a link or in the Excel, and moves.
 * Returns the catalog as it will look once the alias doc is written.
 */
export function defineBarcode(cat: Catalog, barcode: string, sku: string, relink = false): DefineResult {
  const s = sku.trim();
  if (!s) return { ok: false, error: "יש להזין מקט" };
  const owner = cat.byBarcode.get(barcode);
  if (owner && (!relink || owner.sku === s)) return { ok: false, error: `הברקוד כבר משויך למקט ${owner.sku}` };
  const product = cat.bySku.get(s);
  if (!product) return { ok: false, error: `המקט ${s} לא קיים בקטלוג` };
  const free = unlinkBarcode(cat, barcode);
  const catalog = applyOverlay(free, [[barcode, s, relink]], []);
  return { ok: true, product: catalog.bySku.get(s)!, catalog, over: relink && free.info.has(barcode) };
}
