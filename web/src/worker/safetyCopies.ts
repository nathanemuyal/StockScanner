import { useEffect, useState } from "react";
import { deleteDoc, doc, getDocFromServer, serverTimestamp, setDoc, Timestamp, waitForPendingWrites, type DocumentReference } from "firebase/firestore";
import { db } from "../firebase";

/**
 * A second copy on the phone of every count and request to the admin, until the server is known to have it.
 *
 * Firestore keeps unsent writes by itself, also when the app is closed. But a write the server refuses (the worker's
 * area was changed or they were blocked before it was sent) is dropped from the phone, and after a restart nobody even
 * hears about it. The copy stays, and `SafetyNotice` lets the worker send it again or save it to a file. Nothing is
 * sent again by itself: a count missing on the server may have been deleted there on purpose.
 */
export interface Copy {
  /** document path, e.g. counts/A-1__1001__729... */
  path: string;
  uid: string;
  /** when it was saved on the phone */
  at: number;
  /** the document without its timestamps */
  data: Record<string, unknown>;
  createdAt: number | null;
  /** the server does not have it and will not get it by itself */
  refused?: boolean;
}

const copies = new Map<string, Copy>();
/** saved since the app was opened: their own setDoc reports the result */
const live = new Set<string>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((f) => f());

// ---- storage: IndexedDB, since the photos do not fit in localStorage. Without it the copies live as long as the page.
const STORE = "copies";
const opened: Promise<IDBDatabase | null> = new Promise((resolve) => {
  try {
    const r = indexedDB.open("stockscanner-safety", 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: "path" });
    r.onsuccess = () => resolve(r.result);
    r.onerror = r.onblocked = () => resolve(null);
  } catch { resolve(null); }
});
const store = async (f: (s: IDBObjectStore) => void) => {
  try { const d = await opened; if (d) f(d.transaction(STORE, "readwrite").objectStore(STORE)); } catch { /* storage full or unavailable */ }
};
const loaded: Promise<void> = opened.then((d) => new Promise<void>((resolve) => {
  if (!d) return resolve();
  const r = d.transaction(STORE).objectStore(STORE).getAll();
  r.onsuccess = () => { for (const c of r.result as Copy[]) if (!copies.has(c.path)) copies.set(c.path, c); changed(); resolve(); };
  r.onerror = () => resolve();
}));
const keep = (c: Copy) => { copies.set(c.path, c); void store((s) => s.put(c)); changed(); };
const drop = (path: string) => { copies.delete(path); void store((s) => s.delete(path)); changed(); };

/** Ask the browser not to clear this site's data when the phone runs out of space. */
let asked = false;
const askPersistent = () => { if (!asked) { asked = true; navigator.storage?.persist?.().catch(() => undefined); } };

function send(c: Copy): Promise<void> {
  live.add(c.path);
  keep(c);
  const data = { ...c.data, createdAt: c.createdAt === null ? serverTimestamp() : Timestamp.fromMillis(c.createdAt),
    ...(c.path.startsWith("counts/") ? { updatedAt: serverTimestamp() } : {}) };
  // a later save of the same row has its own copy by then
  return setDoc(doc(db, c.path), data).then(() => { if (copies.get(c.path) === c) drop(c.path); },
    (e) => { if (copies.get(c.path) === c) keep({ ...c, refused: true }); throw e; });
}

/** setDoc for a count or an unknown item, with a copy. Resolves only when the server has it: do not wait for it. */
export function safeSet(ref: DocumentReference, doc: Record<string, unknown> & { uid: string }): Promise<void> {
  askPersistent();
  const { createdAt, updatedAt: _, ...data } = doc;
  return send({ path: ref.path, uid: doc.uid, at: Date.now(), data, createdAt: createdAt instanceof Timestamp ? createdAt.toMillis() : null });
}

/** The worker deleted the row: its copy goes too. */
export function safeDelete(ref: DocumentReference): Promise<void> {
  drop(ref.path);
  return deleteDoc(ref);
}

const code = (e: unknown) => (e as { code?: string }).code;

/** Does the server have this copy, or something newer in its place? Throws when there is no answer. */
async function onServer(c: Copy): Promise<boolean> {
  try {
    const s = await getDocFromServer(doc(db, c.path));
    if (!s.exists()) return false;
    if (!c.path.startsWith("counts/")) return true;
    const d = s.data();
    const same = d.uid === c.uid && d.quantity === c.data.quantity && d.quantityType === c.data.quantityType;
    return same || (d.updatedAt as Timestamp | undefined ?? Timestamp.fromMillis(0)).toMillis() > c.at; // the last count wins
  } catch (e) {
    if (code(e) === "permission-denied") return false; // a missing request of a worker, or a blocked worker
    throw e;
  }
}

/** Copies left from before the app was opened: once Firestore has sent what it still had, look what arrived. */
let checking = false;
export async function checkCopies(uid: string): Promise<void> {
  await loaded;
  const left = () => [...copies.values()].filter((c) => c.uid === uid && !live.has(c.path) && !c.refused);
  if (checking || !left().length) return;
  checking = true;
  try {
    await waitForPendingWrites(db);
    for (const c of left()) {
      const there = await onServer(c);
      if (copies.get(c.path) !== c) continue; // counted again meanwhile
      if (there) drop(c.path); else keep({ ...c, refused: true });
    }
  } catch { /* no answer now: later */ } finally { checking = false; }
}

/** Send the refused ones again, under the worker's area of now. Throws when the server gives no answer or refuses again. */
export async function sendAgain(uid: string, areaId: string | null): Promise<void> {
  for (const c of [...copies.values()].filter((x) => x.uid === uid && x.refused)) {
    if (await onServer(c)) { drop(c.path); continue; }
    await send({ ...c, refused: false, data: { ...c.data, areaId } });
  }
}
export const forgetRefused = (uid: string) => [...copies.values()].filter((c) => c.uid === uid && c.refused).forEach((c) => drop(c.path));

export function useCopies(uid: string): Copy[] {
  const pick = () => [...copies.values()].filter((c) => c.uid === uid);
  const [rows, setRows] = useState(pick);
  useEffect(() => {
    const f = () => setRows(pick());
    listeners.add(f); f();
    return () => { listeners.delete(f); };
  }, [uid]); // eslint-disable-line react-hooks/exhaustive-deps
  return rows;
}

/** The copies as a file Excel opens (every cell quoted; codes as text so zeros and long numbers survive). */
export function copiesCsv(rows: Copy[]): string {
  const cell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const text = (v: unknown) => (v ? cell(`="${String(v).replace(/"/g, '""')}"`) : cell(""));
  const head = ["סוג", "מיקום", "מקט", "ברקוד", "תאור", "כמות", "סוג כמות", "תכולת אריזה", "מספר אריזות", "יחידות בודדות", "עובד", "נספר"];
  return "\uFEFF" + [head.map(cell).join(","), ...rows.map(({ path, at, data: d }) => [
    cell(path.startsWith("counts/") ? "ספירה" : "לא מוכר"), text(d.location), text(d.sku), text(d.barcode), cell(d.description), cell(d.quantity),
    cell(d.quantityType), cell(d.packageContent), cell(d.packageCount), cell(d.looseUnits), cell(d.userName), cell(new Date(at).toLocaleString("he-IL")),
  ].join(","))].join("\r\n");
}
