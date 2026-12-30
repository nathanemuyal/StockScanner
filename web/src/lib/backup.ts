import { collection, doc, getDocsFromServer, runTransaction, serverTimestamp, Timestamp } from "firebase/firestore";
import { auth, db } from "../firebase";

/**
 * Full backup to a file. The free Firebase plan has no backups of its own, so the owner's computer keeps them: by hand,
 * before a reset, and once a day while the panel is open there (`AutoBackup`). Read only from the server: what this
 * device holds may be a part, and a partial backup that looks whole is worse than an error.
 */
const COLLECTIONS = ["counts", "unknownItems", "barcodeAliases", "extraProducts", "areas", "users"] as const;
type Name = (typeof COLLECTIONS)[number];
/** Workers are in the file for the record only: they join again by QR. */
export const RESTORED = ["counts", "unknownItems", "barcodeAliases", "extraProducts", "areas"] as const;
type Restored = (typeof RESTORED)[number];
type Data = Record<string, unknown>;
export interface Backup { format: "stockscanner-backup"; version: 1; at: string; collections: Record<Name, Record<string, Data>> }

const isTime = (v: unknown): v is { __time: [number, number] } => !!v && typeof v === "object" && Array.isArray((v as { __time?: unknown }).__time);
/** Timestamps survive JSON as { __time: [seconds, nanoseconds] }. */
export function pack(v: unknown): unknown {
  if (v instanceof Timestamp) return { __time: [v.seconds, v.nanoseconds] };
  if (Array.isArray(v)) return v.map(pack);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, pack(x)]));
  return v;
}
export function unpack(v: unknown): unknown {
  if (isTime(v)) return new Timestamp(v.__time[0], v.__time[1]);
  if (Array.isArray(v)) return v.map(unpack);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, unpack(x)]));
  return v;
}

export async function readBackup(): Promise<Backup> {
  const snaps = await Promise.all(COLLECTIONS.map((c) => getDocsFromServer(collection(db, c))));
  const collections = Object.fromEntries(COLLECTIONS.map((c, i) => [c, Object.fromEntries(snaps[i].docs.map((d) => {
    const { joinToken: _, ...data } = d.data(); // the join link does not belong in a file
    return [d.id, pack(data) as Data];
  }))])) as Backup["collections"];
  return { format: "stockscanner-backup", version: 1, at: new Date().toISOString(), collections };
}

const LAST = "lastBackup";
export interface LastBackup { at: number; counts: number; unknown: number }
export function lastBackup(): LastBackup | null {
  try { return JSON.parse(localStorage.getItem(LAST) ?? "null"); } catch { return null; }
}

/** Reads everything and saves it as a file on this device. */
export async function downloadBackup(): Promise<LastBackup> {
  const b = await readBackup();
  const url = URL.createObjectURL(new Blob([JSON.stringify(b)], { type: "application/json" }));
  const d = new Date(), two = (n: number) => String(n).padStart(2, "0");
  const a = Object.assign(document.createElement("a"), { href: url,
    download: `גיבוי_ספירה_${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}_${two(d.getHours())}${two(d.getMinutes())}.json` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  const last = { at: d.getTime(), counts: Object.keys(b.collections.counts).length, unknown: Object.keys(b.collections.unknownItems).length };
  try { localStorage.setItem(LAST, JSON.stringify(last)); } catch { /* storage unavailable */ }
  window.dispatchEvent(new Event("backup-done"));
  return last;
}

export function parseBackup(text: string): Backup {
  let b: Partial<Backup> | null = null;
  try { b = JSON.parse(text); } catch { /* not JSON */ }
  if (b?.format !== "stockscanner-backup" || !b.collections) throw new Error("זה לא קובץ גיבוי של האפליקציה");
  if (b.version !== 1) throw new Error("קובץ הגיבוי נוצר בגרסה חדשה יותר של האפליקציה");
  return b as Backup;
}

export type Missing = Record<Restored, string[]>;
/** What the file has and the server does not. */
export async function findMissing(b: Backup): Promise<Missing> {
  const snaps = await Promise.all(RESTORED.map((c) => getDocsFromServer(collection(db, c))));
  return Object.fromEntries(RESTORED.map((c, i) => {
    const there = new Set(snaps[i].docs.map((d) => d.id));
    // only a מקט added by hand can be created outside the import (rules)
    return [c, Object.entries(b.collections[c] ?? {}).filter(([id, d]) => !there.has(id) && (c !== "extraProducts" || d.manual === true)).map(([id]) => id)];
  })) as Missing;
}

/** Puts the missing ones back. Each is looked at again as it is written: whatever exists by then is never replaced. */
export async function restore(b: Backup, missing: Missing, onProgress: (done: number, total: number) => void): Promise<number> {
  const total = RESTORED.reduce((n, c) => n + missing[c].length, 0);
  let done = 0, written = 0;
  for (const c of RESTORED) {
    const size = c === "unknownItems" ? 30 : 200; // their photos: a commit is limited to 10 MB
    for (let i = 0; i < missing[c].length; i += size) {
      const ids = missing[c].slice(i, i + size);
      written += await runTransaction(db, async (tx) => {
        const snaps = await Promise.all(ids.map((id) => tx.get(doc(db, c, id))));
        const gone = snaps.filter((s) => !s.exists());
        for (const s of gone) {
          const data = unpack(b.collections[c][s.id]) as Data;
          // the phones ask only for links and מקטים newer than those they know
          if (c === "barcodeAliases" || c === "extraProducts") data.createdAt = serverTimestamp();
          if (c === "extraProducts") data.createdBy = auth.currentUser?.uid ?? "";
          if (c === "areas") data.assignedUid = null; // the worker may have another area by now
          tx.set(s.ref, data);
        }
        return gone.length;
      });
      onProgress(done += ids.length, total);
    }
  }
  return written;
}
