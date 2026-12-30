import { useEffect, useState } from "react";
import {
  collection, deleteField, doc, limit, onSnapshot, orderBy, query, runTransaction, serverTimestamp, where, type Transaction,
} from "firebase/firestore";
import { auth, db } from "../firebase";
import type { AlertDoc, CountDoc, UserDoc } from "../types";
import type { CountRow } from "./logic";

export type AlertRow = AlertDoc & { id: string };

/** Open alerts, the over-full shelves first, then the longest waiting. */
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

/** Closes an alert once, so two admins never decide differently. `more` adds what else is written with it. */
const close = (id: string, fields: Partial<AlertDoc>, more?: (tx: Transaction) => void) => runTransaction(db, async (tx) => {
  const ref = doc(db, "alerts", id);
  const cur = await tx.get(ref);
  if (!cur.exists() || cur.data().status !== "open") throw new Error(HANDLED);
  const uid = cur.data().uid as string;
  const user = cur.data().type === "shelf" ? await tx.get(doc(db, "users", uid)) : null;
  tx.update(ref, { ...fields, status: "done", resolvedAt: serverTimestamp(), resolvedBy: auth.currentUser?.uid ?? "" });
  // a worker stopped by an older version of the app
  if (user?.exists() && (user.data() as UserDoc).hold?.alertId === id) tx.update(user.ref, { hold: deleteField() });
  more?.(tx);
});

/** "I saw it". */
export const acknowledge = (a: AlertRow) => close(a.id, a.type === "shelf" ? { countAction: "keep" } : {});

/** Deletes the rows the admin was shown (what the worker counted since then stays) and keeps a record on the alert. */
export const deleteShelfCount = (a: AlertRow, rows: CountRow[]) => close(a.id, {
  countAction: "delete",
  deleted: rows.map(({ sku, barcode, description, quantity }) => ({ sku, barcode, description, quantity })),
}, (tx) => rows.forEach((r) => tx.delete(doc(db, "counts", r.id))));
