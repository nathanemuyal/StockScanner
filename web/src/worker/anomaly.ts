import { doc, serverTimestamp, setDoc } from "firebase/firestore";
import { db } from "../firebase";
import type { UserDoc } from "../types";
import { shelfAlertId, streakAlertId, type SaveCheck } from "../lib/anomalies";

/**
 * Tell the admins about an unusual shelf, after the count itself was saved (separately: a refused alert must never
 * lose a count). Information only: the worker goes on, with or without a connection. The ids are fixed, and the rules
 * refuse a second write of the same one, so nothing is reported twice.
 */
export function reportAnomalies(me: UserDoc, location: string, c: SaveCheck): Promise<unknown> {
  const base = { uid: me.uid, userName: me.name, location, skus: c.skus, status: "open", createdAt: serverTimestamp() };
  const day = new Date().toLocaleDateString("en-CA");
  const jobs: Promise<unknown>[] = [];
  if (c.streak) {
    const shelves = c.streak.slice(0, 20).map(({ location: l, skus }) => ({ location: l, skus }));
    jobs.push(setDoc(doc(db, "alerts", streakAlertId(me.uid, c.streak, day)), { ...base, type: "streak", shelves, inRow: c.streak.length }));
  }
  if (c.over) jobs.push(setDoc(doc(db, "alerts", shelfAlertId(me.uid, location, day)), { ...base, type: "shelf" }));
  return Promise.allSettled(jobs);
}
