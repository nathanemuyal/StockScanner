import { useEffect, useState } from "react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { db } from "../firebase";

/** Shows how many of this worker's counts are saved locally but not yet acknowledged by the server. */
export default function PendingWrites({ uid }: { uid: string }) {
  const [n, setN] = useState(0);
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
  if (n === 0) return null;
  return <div className="w-offline">{n} ספירות ממתינות לשליחה</div>;
}
