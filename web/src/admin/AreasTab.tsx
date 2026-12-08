import { useState, type FormEvent } from "react";
import { addDoc, collection, deleteDoc, doc, serverTimestamp, setDoc, updateDoc, writeBatch } from "firebase/firestore";
import { db } from "../firebase";
import Button from "../ui/Button";
import { Notice } from "../ui/Notice";
import type { Area, AreaMode } from "../types";
import { useAreas, useSettings, useUsers } from "./hooks";
import { parsePrefixes } from "./logic";

export default function AreasTab() {
  const areas = useAreas(), users = useUsers();
  const { settings } = useSettings();
  const mode: AreaMode = settings?.areaMode ?? "assigned";
  const [name, setName] = useState(""), [prefix, setPrefix] = useState("");
  const [err, setErr] = useState("");
  const run = async (f: () => Promise<unknown>) => { setErr(""); try { await f(); } catch (e) { setErr((e as Error).message); } };

  const add = (e: FormEvent) => { e.preventDefault(); if (!name.trim()) return;
    run(async () => { await addDoc(collection(db, "areas"), { name: name.trim(), locationPrefixes: parsePrefixes(prefix), assignedUid: null, createdAt: serverTimestamp() }); setName(""); setPrefix(""); }); };
  const release = (a: Area) => run(async () => {
    const b = writeBatch(db);
    b.update(doc(db, "areas", a.id), { assignedUid: null });
    if (a.assignedUid) b.update(doc(db, "users", a.assignedUid), { areaId: null });
    await b.commit();
  });
  const remove = (a: Area) => confirm(`למחוק את האזור "${a.name}"?`) && run(async () => { await release(a); await deleteDoc(doc(db, "areas", a.id)); });
  const edit = (a: Area) => {
    const n = prompt("שם האזור", a.name); if (n === null) return;
    const p = prompt("קידומות מיקום (מופרדות בפסיק)", a.locationPrefixes.join(", ")); if (p === null) return;
    run(() => updateDoc(doc(db, "areas", a.id), { name: n.trim() || a.name, locationPrefixes: parsePrefixes(p) }));
  };

  return (
    <>
      {err && <Notice kind="error">{err}</Notice>}
      <div className="card">
        <h2>מצב שיבוץ</h2>
        <label>
          <select value={mode} onChange={(e) => run(() => setDoc(doc(db, "config", "settings"), { areaMode: e.target.value }, { merge: true }))}>
            <option value="assigned">המנהל משבץ אזור לכל עובד</option>
            <option value="self">העובד בוחר אזור בעצמו</option>
          </select>
        </label>
      </div>
      <form className="card" onSubmit={add} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <h2>אזור חדש</h2>
        <input placeholder="שם האזור" value={name} onChange={(e) => setName(e.target.value)} required />
        <input placeholder="קידומות מיקום, מופרדות בפסיק (A-, B-)" dir="ltr" value={prefix} onChange={(e) => setPrefix(e.target.value)} />
        <Button type="submit">הוסף אזור</Button>
      </form>
      {areas.map((a) => {
        const who = users.find((u) => u.uid === a.assignedUid);
        return (
          <div className="card" key={a.id} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <h3>{a.name}</h3>
            <div className="muted" dir="auto">קידומות: {a.locationPrefixes.join(", ") || "—"}</div>
            <div>משובץ: {a.assignedUid ? who?.name ?? "עובד לא ידוע" : "פנוי"}</div>
            <div className="row">
              <Button className="sm" variant="secondary" onClick={() => edit(a)}>עריכה</Button>
              {a.assignedUid && <Button className="sm" variant="secondary" onClick={() => release(a)}>שחרר</Button>}
              <Button className="sm" variant="danger" onClick={() => remove(a)}>מחק</Button>
            </div>
          </div>
        );
      })}
    </>
  );
}
