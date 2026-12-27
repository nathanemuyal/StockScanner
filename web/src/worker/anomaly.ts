import { collection, doc, serverTimestamp, setDoc, writeBatch } from "firebase/firestore";
import { db } from "../firebase";
import type { UserDoc } from "../types";
import { streakAlertId, type SaveCheck } from "../lib/anomalies";

/**
 * Tell the admins about an unusual shelf, after the count itself was saved (separately: a refused alert must never
 * lose a count). The hold is written on the worker's own user doc, which this phone already listens to, so it shows
 * at once, offline too, and survives a reload; only an admin can take it off (firestore.rules).
 */
export function reportAnomalies(me: UserDoc, location: string, c: SaveCheck): Promise<unknown> {
  const base = { uid: me.uid, userName: me.name, location, skus: c.skus, status: "open", createdAt: serverTimestamp() };
  const jobs: Promise<unknown>[] = [];
  if (c.streak) {
    const day = new Date().toLocaleDateString("en-CA");
    const shelves = c.streak.slice(0, 20).map(({ location: l, skus }) => ({ location: l, skus }));
    // refused when this run was already reported (the id exists): nothing to do then
    jobs.push(setDoc(doc(db, "alerts", streakAlertId(me.uid, c.streak, day)), { ...base, type: "streak", shelves, inRow: c.streak.length })
      .catch(() => undefined));
  }
  if (c.hold) {
    const ref = doc(collection(db, "alerts"));
    const b = writeBatch(db);
    b.set(ref, { ...base, type: "shelf" });
    b.update(doc(db, "users", me.uid), { hold: { alertId: ref.id, location, at: serverTimestamp() } });
    jobs.push(b.commit());
  }
  return Promise.all(jobs);
}
