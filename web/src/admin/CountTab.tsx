import { useMemo, useState } from "react";
import { auth } from "../firebase";
import type { UserDoc } from "../types";
import Counting from "../worker/Counting";
import { useAreas } from "./hooks";

/** Admin counts like a worker: same Counting component, with a synthetic counter. */
export default function CountTab() {
  const areas = useAreas();
  const [areaId, setAreaId] = useState<string>("");
  const uid = auth.currentUser?.uid ?? "admin";
  const me: UserDoc = useMemo(() => ({
    uid, name: "מנהל", phone: "", status: "approved", areaId: areaId || null, joinToken: "",
  }), [uid, areaId]);
  const area = areas.find((a) => a.id === areaId) ?? null;

  return (
    <>
      <div className="card">
        <label>אזור לספירה
          <select value={areaId} onChange={(e) => setAreaId(e.target.value)}>
            <option value="">ללא אזור</option>
            {areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
      </div>
      <Counting key={areaId} me={me} area={area} canDefine />
    </>
  );
}
