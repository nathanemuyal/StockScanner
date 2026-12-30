import { useEffect, useState } from "react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { db } from "../firebase";
import { useCopies } from "./safetyCopies";

const SETTLE_MS = 3000;
const unsentKey = (uid: string) => `unsentCounts:${uid}`;
/** Did this phone still have unsent counts when it was last counting? After a block the server refuses them silently. */
export const hadUnsent = (uid: string) => { try { return localStorage.getItem(unsentKey(uid)) === "1"; } catch { return false; } };

/** Shows how many of this worker's counts and requests to the admin are saved locally but not yet acknowledged by the server. */
export default function PendingWrites({ uid }: { uid: string }) {
  const [n, setN] = useState<number | null>(null); // null = not known yet
  useEffect(
    () =>
      onSnapshot(
        query(collection(db, "counts"), where("uid", "==", uid)),
        { includeMetadataChanges: true },
        (s) => setN(s.docs.filter((d) => d.metadata.hasPendingWrites).length),
        () => undefined,
      ),
    [uid],
  );
  // Cleared only a moment after everything was sent: a refused count stops being "pending" too, just before the block shows
  useEffect(() => {
    if (n === null) return;
    const set = (on: boolean) => { try { if (on) localStorage.setItem(unsentKey(uid), "1"); else localStorage.removeItem(unsentKey(uid)); } catch { /* storage unavailable */ } };
    if (n > 0) { set(true); return; }
    const t = setTimeout(() => set(false), SETTLE_MS);
    return () => clearTimeout(t);
  }, [n, uid]);
  const requests = useCopies(uid).filter((c) => !c.refused && c.path.startsWith("unknownItems/")).length;
  const total = (n ?? 0) + requests;
  if (!total) return null;
  return <div className="w-offline">{total} ספירות ממתינות לשליחה</div>;
}
