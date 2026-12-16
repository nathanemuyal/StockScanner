import { useState } from "react";
import { doc, writeBatch } from "firebase/firestore";
import { db } from "../firebase";
import Button from "../ui/Button";
import { Notice } from "../ui/Notice";
import type { UserDoc, UserStatus } from "../types";
import { useAreas, useCounts, useUsers } from "./hooks";
import { fmtTime, sortUsers } from "./logic";

export default function WorkersTab() {
  const users = useUsers(), areas = useAreas(), counts = useCounts();
  const [err, setErr] = useState("");
  const run = async (f: () => Promise<unknown>) => { setErr(""); try { await f(); } catch (e) { setErr((e as Error).message); } };

  const setStatus = (u: UserDoc, status: UserStatus) => run(async () => {
    const b = writeBatch(db);
    b.update(doc(db, "users", u.uid), { status });
    if (status === "blocked" && u.areaId) { b.update(doc(db, "users", u.uid), { areaId: null }); b.update(doc(db, "areas", u.areaId), { assignedUid: null }); }
    await b.commit();
  });
  const assign = (u: UserDoc, areaId: string) => run(async () => {
    const b = writeBatch(db);
    if (u.areaId) b.update(doc(db, "areas", u.areaId), { assignedUid: null });
    const target = areas.find((a) => a.id === areaId);
    if (target?.assignedUid && target.assignedUid !== u.uid) b.update(doc(db, "users", target.assignedUid), { areaId: null });
    if (areaId) b.update(doc(db, "areas", areaId), { assignedUid: u.uid });
    b.update(doc(db, "users", u.uid), { areaId: areaId || null });
    await b.commit();
  });
  const remove = (u: UserDoc) => confirm(`למחוק את ${u.name}? הספירות שלו יישארו.`) && run(async () => {
    const b = writeBatch(db);
    if (u.areaId) b.update(doc(db, "areas", u.areaId), { assignedUid: null });
    b.delete(doc(db, "users", u.uid));
    await b.commit();
  });

  const list = sortUsers(users);
  return (
    <>
      {err && <Notice kind="error">{err}</Notice>}
      {!list.length && <div className="empty">אין עובדים עדיין.<br />הציגו את קוד ההצטרפות בלשונית "QR הצטרפות".</div>}
      {list.map((u) => (
        <div className="card" key={u.uid} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div className="row spread">
            <h3>{u.name}</h3>
            <span className={`badge ${u.status}`}>{{ pending: "ממתין", approved: "מאושר", blocked: "חסום" }[u.status]}</span>
          </div>
          <div className="muted">
            <a href={`tel:${u.phone}`}>{u.phone}</a> · נראה: {fmtTime(u.lastSeen)} · ספירות: {counts.filter((c) => c.uid === u.uid).length}
          </div>
          <div className="row">
            {u.status === "pending" && <Button className="sm" onClick={() => setStatus(u, "approved")}>אשר</Button>}
            {u.status === "pending" && <Button className="sm" variant="danger" onClick={() => setStatus(u, "blocked")}>חסום</Button>}
            {u.status === "approved" && (
              <>
                <select className="grow" aria-label="אזור" value={u.areaId ?? ""} onChange={(e) => assign(u, e.target.value)}>
                  <option value="">ללא אזור</option>
                  {areas.map((a) => <option key={a.id} value={a.id}>{a.name}{a.assignedUid && a.assignedUid !== u.uid ? " (תפוס)" : ""}</option>)}
                </select>
                <Button className="sm" variant="secondary" onClick={() => setStatus(u, "blocked")}>חסום</Button>
              </>
            )}
            {u.status === "blocked" && <Button className="sm" variant="secondary" onClick={() => setStatus(u, "approved")}>בטל חסימה</Button>}
            <Button className="sm" variant="danger" onClick={() => remove(u)}>מחק</Button>
          </div>
        </div>
      ))}
    </>
  );
}

