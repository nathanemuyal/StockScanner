import { useEffect, useMemo, useState } from "react";
import { doc, getDoc } from "firebase/firestore";
import { auth, db } from "../firebase";
import type { UserDoc } from "../types";
import Counting from "../worker/Counting";
import PendingWrites from "../worker/PendingWrites";
import SafetyNotice from "../worker/SafetyNotice";
import { Loading } from "../ui/Screen";
import { useAreas } from "./hooks";

/** Admin counts like a worker: same Counting component, with a synthetic counter. */
export default function CountTab() {
  const areas = useAreas();
  const [areaId, setAreaId] = useState<string>("");
  const uid = auth.currentUser?.uid ?? "admin";
  // a promoted worker goes on counting under their own name; an email account has no users doc
  const worker = !!auth.currentUser?.isAnonymous;
  const [name, setName] = useState(worker ? "" : "מנהל");
  useEffect(() => {
    if (worker) getDoc(doc(db, "users", uid)).then((s) => setName((s.data()?.name as string | undefined) || "מנהל"), () => setName("מנהל"));
  }, [worker, uid]);
  const me: UserDoc = useMemo(() => ({
    uid, name, phone: "", status: "approved", areaId: areaId || null, joinToken: "",
  }), [uid, name, areaId]);
  const area = areas.find((a) => a.id === areaId) ?? null;

  return (
    <>
      <PendingWrites uid={uid} />
      <SafetyNotice uid={uid} areaId={areaId || null} />
      <div className="card">
        <label>אזור לספירה
          <select value={areaId} onChange={(e) => setAreaId(e.target.value)}>
            <option value="">ללא אזור</option>
            {areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
      </div>
      {name ? <Counting key={areaId} me={me} area={area} canDefine /> : <Loading />}
    </>
  );
}
