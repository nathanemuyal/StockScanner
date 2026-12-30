import { useEffect, useState } from "react";
import { collection, query, where } from "firebase/firestore";
import { db } from "../firebase";
import { countDocs } from "../lib/quota";

/**
 * How many unknown items are open, for the tab's badge. Counted on the server (one read) every few minutes instead of
 * listening to the items, each of which carries a photo; while the tab itself is open its own list gives the number.
 */
const EVERY_MS = 3 * 60_000;
let count = 0;
let readAt = 0;
const listeners = new Set<(n: number) => void>();

export function setUnknownCount(n: number) {
  count = n; readAt = Date.now();
  listeners.forEach((f) => f(n));
}
function refresh() {
  if (document.hidden || Date.now() - readAt < EVERY_MS) return;
  readAt = Date.now(); // also when it fails: no quick retries
  countDocs(query(collection(db, "unknownItems"), where("status", "==", "open")))
    .then((n) => { if (n !== null) setUnknownCount(n); });
}

export function useUnknownCount(): number {
  const [n, setN] = useState(count);
  useEffect(() => {
    listeners.add(setN);
    setN(count);
    refresh();
    const t = window.setInterval(refresh, 30_000);
    document.addEventListener("visibilitychange", refresh);
    return () => { listeners.delete(setN); clearInterval(t); document.removeEventListener("visibilitychange", refresh); };
  }, []);
  return n;
}
