import { useMemo, useState } from "react";
import { deleteDoc, doc, serverTimestamp, updateDoc } from "firebase/firestore";
import { db } from "../firebase";
import Button from "../ui/Button";
import { Notice } from "../ui/Notice";
import { useAreas, useCounts } from "./hooks";
import { computeStats, fmtTime, lastCounts, searchCounts, type CountRow } from "./logic";

export default function ProgressTab() {
  const counts = useCounts(), areas = useAreas();
  const [q, setQ] = useState(""), [err, setErr] = useState("");
  const stats = useMemo(() => computeStats(counts, areas), [counts, areas]);
  const rows = useMemo(() => (q.trim() ? searchCounts(counts, q).slice(0, 100) : lastCounts(counts, 20)), [counts, q]);

  const run = async (f: () => Promise<unknown>) => { setErr(""); try { await f(); } catch (e) { setErr((e as Error).message); } };
  const edit = (c: CountRow) => {
    const v = prompt(`כמות יחידות חדשה עבור ${c.sku} ב-${c.location}`, String(c.quantity));
    const n = v === null ? NaN : Number(v);
    if (!Number.isFinite(n) || n < 0) return;
    run(() => updateDoc(doc(db, "counts", c.id), { quantity: n, quantityType: "יחידות", packageContent: 0, packageCount: 0, looseUnits: 0, updatedAt: serverTimestamp() }));
  };
  const del = (c: CountRow) => confirm("למחוק את הספירה?") && run(() => deleteDoc(doc(db, "counts", c.id)));

  return (
    <>
      {err && <Notice kind="error">{err}</Notice>}
      <div className="stats">
        <div className="card stat"><b>{stats.lines}</b>שורות ספירה</div>
        <div className="card stat"><b>{stats.total}</b>סה"כ יחידות</div>
      </div>
      <div className="card"><h3>לפי אזור</h3>
        <Table head={["אזור", "שורות", "יחידות"]} rows={stats.byArea.map((a) => [a.label, a.lines, a.units])} /></div>
      <div className="card"><h3>לפי עובד</h3>
        <Table head={["עובד", "שורות", "יחידות"]} rows={stats.byWorker.map((a) => [a.label, a.lines, a.units])} /></div>
      <div className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <h3>{q.trim() ? "תוצאות חיפוש" : "20 הספירות האחרונות"}</h3>
        <input type="search" placeholder="חיפוש: מקט, ברקוד, תיאור, מיקום, עובד" value={q} onChange={(e) => setQ(e.target.value)} />
        {rows.map((c) => (
          <div key={c.id} className="row spread" style={{ borderTop: "1px solid var(--border)", paddingTop: 8 }}>
            <div className="grow">
              <b>{c.description || c.sku}</b> <span className="muted">({c.sku})</span><br />
              <span className="muted">{c.location} · {c.userName} · {fmtTime(c.updatedAt)}</span>
            </div>
            <b style={{ fontSize: 22 }}>{c.quantity}</b>
            <Button className="sm" variant="secondary" onClick={() => edit(c)}>ערוך</Button>
            <Button className="sm" variant="danger" onClick={() => del(c)}>מחק</Button>
          </div>
        ))}
        {!rows.length && <p className="muted">אין ספירות.</p>}
      </div>
    </>
  );
}

function Table({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  if (!rows.length) return <p className="muted">אין נתונים.</p>;
  return (
    <div className="tbl-wrap"><table className="tbl">
      <thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
    </table></div>
  );
}
