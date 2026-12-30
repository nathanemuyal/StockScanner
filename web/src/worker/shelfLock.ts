import { useCallback, useEffect, useRef, useState } from "react";
import { deleteDoc, doc, onSnapshot, runTransaction, serverTimestamp, updateDoc, type Timestamp } from "firebase/firestore";
import { db } from "../firebase";
import { isQuotaError } from "../lib/quota";

/**
 * One person per shelf: whoever is on a shelf holds shelfLocks/{shelf}; nobody else can count there until they leave.
 * A lock left behind (phone closed mid-shelf) expires after LOCK_MS without a count; firestore.rules uses the same time.
 * Offline the lock cannot be checked: counting goes on, and the shelf is locked as soon as the connection is back.
 */
export interface ShelfLock { location: string; uid: string; userName: string; at?: Timestamp | null }

export const LOCK_MS = 30 * 60_000;
const TOUCH_MS = 5 * 60_000;
const ANSWER_MS = 6_000;

export const lockRef = (location: string) => doc(db, "shelfLocks", location.replace(/\//g, "_"));
export const lockExpired = (l: ShelfLock, now = Date.now()) => !!l.at && now - l.at.toMillis() > LOCK_MS;

/** Take the shelf. Returns who holds it when someone else does, null when it is now mine. */
async function acquire(location: string, uid: string, userName: string): Promise<string | null> {
  return runTransaction(db, async (tx) => {
    const ref = lockRef(location);
    const s = await tx.get(ref);
    const cur = s.exists() ? (s.data() as ShelfLock) : null;
    if (cur && cur.uid !== uid && !lockExpired(cur)) return cur.userName || "עובד אחר";
    tx.set(ref, { location, uid, userName, at: serverTimestamp() });
    return null;
  });
}

export type LockState =
  | { kind: "none" | "checking" | "held" | "offline" | "quota" | "released" }
  | { kind: "taken"; by: string };

export function useShelfLock(location: string | null, uid: string, userName: string) {
  const [state, setState] = useState<LockState>({ kind: "none" });
  const [attempt, setAttempt] = useState(0);
  const checked = useRef<string | null>(null); // the shelf the current state is about
  const touchedAt = useRef(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [retry]);

  useEffect(() => {
    if (!location) { checked.current = null; setState({ kind: "none" }); return; }
    // a re-check of the same shelf (connection back) keeps the screen as it is, with whatever is being typed
    if (checked.current !== location) { checked.current = location; setState({ kind: "checking" }); }
    if (!navigator.onLine) { setState({ kind: "offline" }); return; }

    let stopped = false;
    let unsub = () => {};
    const slow = window.setTimeout(() => setState((s) => (s.kind === "checking" ? { kind: "offline" } : s)), ANSWER_MS);
    acquire(location, uid, userName).then((by) => {
      if (stopped) return;
      touchedAt.current = Date.now();
      setState(by === null ? { kind: "held" } : { kind: "taken", by });
      unsub = onSnapshot(lockRef(location), (s) => {
        if (s.metadata.fromCache || s.metadata.hasPendingWrites) return;
        const l = s.exists() ? (s.data() as ShelfLock) : null;
        if (l) setState(l.uid === uid ? { kind: "held" } : { kind: "taken", by: l.userName || "עובד אחר" });
        else if (by === null) setState({ kind: "released" }); // an admin freed the shelf
        else retry(); // the one who held it left: it is my turn
      }, () => undefined);
    }).catch((e) => { if (!stopped) setState((s) => (s.kind === "held" ? s : { kind: isQuotaError(e) ? "quota" : "offline" })); })
      .finally(() => clearTimeout(slow));
    return () => { stopped = true; clearTimeout(slow); unsub(); };
  }, [location, uid, userName, attempt, retry]);

  // no answer from the server though the phone thinks it is online: try again now and then
  useEffect(() => {
    if (state.kind !== "offline" && state.kind !== "quota") return;
    const t = window.setInterval(() => { if (navigator.onLine) retry(); }, state.kind === "quota" ? 5 * 60_000 : 30_000);
    return () => clearInterval(t);
  }, [state.kind, retry]);

  /** After a count: keep the lock alive (at most one write every few minutes). */
  const touch = () => {
    if (!location || state.kind !== "held" || Date.now() - touchedAt.current < TOUCH_MS) return;
    touchedAt.current = Date.now();
    updateDoc(lockRef(location), { at: serverTimestamp() }).catch(() => undefined);
  };
  /** Leaving the shelf. Only my own lock: one held by someone else stays. */
  const release = () => { if (location && state.kind === "held") deleteDoc(lockRef(location)).catch(() => undefined); };
  /** Admin: free a shelf someone else holds, and take it. */
  const free = async () => { if (location) { await deleteDoc(lockRef(location)); retry(); } };

  return { state, retry, touch, release, free };
}
