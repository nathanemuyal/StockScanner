import { useEffect, useState } from "react";
import {
  arrayRemove, arrayUnion, collection, deleteField, doc, getDocs, limit, onSnapshot, orderBy, query, runTransaction, serverTimestamp, where,
} from "firebase/firestore";
import { auth, db } from "../firebase";
import type { AlertDoc, CountDoc, UserDoc } from "../types";
import { lockRef } from "../worker/shelfLock";
import type { CountRow } from "./logic";

export type AlertRow = AlertDoc & { id: string };

/** Open alerts, the ones with a stopped worker first, then the longest waiting. */
export function useOpenAlerts(): AlertRow[] {
  const [rows, setRows] = useState<AlertRow[]>([]);
  useEffect(() => onSnapshot(query(collection(db, "alerts"), where("status", "==", "open")), (s) => setRows(
    s.docs.map((d) => ({ ...(d.data() as AlertDoc), id: d.id })).sort((a, b) =>
      Number(b.type === "shelf") - Number(a.type === "shelf")
      || (a.createdAt?.toMillis() ?? Infinity) - (b.createdAt?.toMillis() ?? Infinity)),
  ), () => undefined), []);
  return rows;
}

export const HISTORY = 200;
/** The latest alerts, open and handled. */
export function useAlertHistory(): AlertRow[] {
  const [rows, setRows] = useState<AlertRow[]>([]);
  useEffect(() => onSnapshot(query(collection(db, "alerts"), orderBy("createdAt", "desc"), limit(HISTORY)),
    (s) => setRows(s.docs.map((d) => ({ ...(d.data() as AlertDoc), id: d.id }))), () => undefined), []);
  return rows;
}

const shelfCounts = (a: AlertDoc) => query(collection(db, "counts"), where("uid", "==", a.uid), where("location", "==", a.location));

/** What the worker counted on the shelf, live. null = still loading. */
export function useShelfCounts(a: AlertRow): CountRow[] | null {
  const [rows, setRows] = useState<CountRow[] | null>(null);
  useEffect(() => onSnapshot(shelfCounts(a), (s) => setRows(s.docs.map((d) => ({ ...(d.data() as CountDoc), id: d.id }))), () => undefined),
    [a.uid, a.location]); // eslint-disable-line react-hooks/exhaustive-deps
  return rows;
}

const HANDLED = "ההתראה כבר טופלה על ידי מנהל אחר";

/** "I saw it": closes an alert that did not stop anyone. */
export async function acknowledge(id: string) {
  await runTransaction(db, async (tx) => {
    const ref = doc(db, "alerts", id);
    const cur = await tx.get(ref);
    if (!cur.exists() || cur.data().status !== "open") throw new Error(HANDLED);
    tx.update(ref, { status: "done", resolvedAt: serverTimestamp(), resolvedBy: auth.currentUser?.uid ?? "" });
  });
}

/**
 * The admin's decision on a stopped worker: what happens to the shelf's count and to the worker. All of it in one
 * transaction and only while the alert is open, so two admins never decide differently on the same shelf.
 */
export async function resolveHold(a: AlertRow, countAction: "keep" | "delete", workerAction: "release" | "block") {
  // while held the worker cannot write (rules), so this list cannot grow before the transaction
  const rows = countAction === "delete" ? (await getDocs(shelfCounts(a))).docs : [];
  await runTransaction(db, async (tx) => {
    const alertRef = doc(db, "alerts", a.id), userRef = doc(db, "users", a.uid);
    const cur = await tx.get(alertRef);
    if (!cur.exists() || cur.data().status !== "open") throw new Error(HANDLED);
    const userSnap = await tx.get(userRef);
    const user = userSnap.exists() ? (userSnap.data() as UserDoc) : null;
    const lock = await tx.get(lockRef(a.location));
    const block = workerAction === "block";
    const areaRef = block && user?.areaId ? doc(db, "areas", user.areaId) : null;
    const area = areaRef ? await tx.get(areaRef) : null;

    const deleted = rows.map((d) => d.data() as CountDoc)
      .map(({ sku, barcode, description, quantity }) => ({ sku, barcode, description, quantity }));
    tx.update(alertRef, {
      status: "done", resolvedAt: serverTimestamp(), resolvedBy: auth.currentUser?.uid ?? "", countAction, workerAction,
      ...(deleted.length ? { deleted } : {}),
    });
    rows.forEach((d) => tx.delete(d.ref));
    if (user) {
      tx.update(userRef, {
        ...(user.hold?.alertId === a.id ? { hold: deleteField() } : {}),
        // an approved shelf does not stop this worker again; a deleted one is checked from the start
        allowedShelves: countAction === "keep" ? arrayUnion(a.location) : arrayRemove(a.location),
        ...(block ? { status: "blocked", areaId: null } : {}),
        // who blocked them first stays: the owner's block is not taken over
        ...(block && user.status !== "blocked" ? { blockedBy: auth.currentUser?.uid ?? "" } : {}),
      });
    }
    if (areaRef && area?.exists() && area.data().assignedUid === a.uid) tx.update(areaRef, { assignedUid: null });
    // a blocked worker will not come back to finish the shelf: open it for others now
    if (block && lock.exists() && lock.data().uid === a.uid) tx.delete(lock.ref);
  });
}
