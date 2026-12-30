import { useEffect, useMemo, useState } from "react";
import { deleteDoc, doc, updateDoc } from "firebase/firestore";
import { unitsPatch } from "../lib/counts";
import { db } from "../firebase";
import Button from "../ui/Button";
import { Notice } from "../ui/Notice";
import { loadCatalog, type Catalog } from "../lib/catalog";
import { parseQty } from "../worker/logic";
import { lockExpired, lockRef, type ShelfLock } from "../worker/shelfLock";
import { byShelf } from "./lookup";
import { useAreas, useCounts, useShelfLocks } from "./hooks";
import { computeStats, fmtTime, lastCounts, searchCounts, uncountedProducts, type CountRow } from "./logic";

export default function ProgressTab() {
  const counts = useCounts(), areas = useAreas();
  const [q, setQ] = useState(""), [err, setErr] = useState("");
  const stats = useMemo(() => computeStats(counts, areas), [counts, areas]);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  useEffect(() => { loadCatalog().then(setCatalog).catch(() => setErr("טעינת הקטלוג נכשלה")); }, []);
  // a מקט of the secondary catalog is not expected to be in the warehouse: it is part of the total only once counted
  const expected = useMemo(() => {
    const done = new Set(counts.map((c) => c.sku));
    return catalog?.list.filter((p) => !p.secondary || done.has(p.sku)) ?? [];
  }, [catalog, counts]);
  const total = useMemo(() => new Set(expected.map((p) => p.sku)).size, [expected]);
  const left = useMemo(() => uncountedProducts(expected, counts), [expected, counts]);
  const rows = useMemo(() => (q.trim() ? searchCounts(counts, q).slice(0, 100) : lastCounts(counts, 20)), [counts, q]);

  const run = async (f: () => Promise<unknown>) => { setErr(""); try { await f(); } catch (e) { setErr((e as Error).message); } };
  const edit = (c: CountRow) => {
    const v = prompt(`כמות יחידות חדשה עבור ${c.sku} ב-${c.location}`, String(c.quantity));
    if (v === null) return;
    const n = parseQty(v); // an empty field is not a zero
    if (n === null) { setErr("הכמות לא שונתה: יש להזין מספר שלם (0 ומעלה)"); return; }
    run(() => updateDoc(doc(db, "counts", c.id), unitsPatch(n)));
  };
  const del = (c: CountRow) => confirm("למחוק את הספירה?") && run(() => deleteDoc(doc(db, "counts", c.id)));

  return (
    <>
      {err && <Notice kind="error">{err}</Notice>}
      <div className="stats">
        <div className="card stat"><b>{stats.skus}{catalog ? ` / ${total}` : ""}</b>
          מקטים שנספרו: {stats.skus} מתוך {catalog ? total : "..."}{catalog && total ? ` (${Math.round((stats.skus / total) * 100)}%)` : ""}
          {catalog && total > 0 && <div className="progress" role="progressbar" aria-valuenow={Math.round((stats.skus / total) * 100)} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${Math.min(100, (stats.skus / total) * 100)}%` }} /></div>}</div>
      </div>
      <LockedShelves onError={setErr} />
      <NameNotes counts={counts} />
      <div className="card"><h3>לפי אזור</h3>
        <Table head={["אזור", "מקטים", "שורות"]} rows={stats.byArea.map((a) => [a.label, a.skus, a.lines])} /></div>
      <div className="card"><h3>לפי עובד</h3>
        <Table head={["עובד", "מקטים", "שורות"]} rows={stats.byWorker.map((a) => [a.label, a.skus, a.lines])} /></div>
      {catalog && (
        <details className="card"><summary>מקטים שלא נספרו עדיין ({left.length})</summary>
          {left.slice(0, 100).map((p) => <div key={p.sku} className="muted">{p.sku} · {p.description}</div>)}
          {left.length > 100 && <p className="muted">ועוד {left.length - 100}...</p>}
        </details>
      )}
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
        {!rows.length && <div className="empty">אין ספירות עדיין.</div>}
      </div>
    </>
  );
}

/** Better product names suggested by the workers, live; the same ones are in the "הערה" column of the export. */
function NameNotes({ counts }: { counts: CountRow[] }) {
  const notes = counts.filter((c) => c.nameNote);
  if (!notes.length) return null;
  return (
    <details className="card" open>
      <summary>✏️ המלצות לשינוי שם ({notes.length})</summary>
      {notes.map((c) => (
        <div key={c.id} style={{ borderTop: "1px solid var(--border)", padding: "6px 0" }}>
          <b>{c.nameNote}</b><br />
          <span className="muted">במקום: {c.description || "ללא תיאור"} · {c.sku} · {c.location} · {c.nameNoteBy ?? c.userName}</span>
        </div>
      ))}
    </details>
  );
}

/** Shelves someone is counting on right now; the admin can free one (e.g. a worker who went home mid-shelf). */
function LockedShelves({ onError }: { onError: (s: string) => void }) {
  const locks = useShelfLocks().filter((l) => !lockExpired(l)).sort((a, b) => byShelf(a.location, b.location));
  if (!locks.length) return null;
  const free = (l: ShelfLock) => confirm(`לשחרר את המדף ${l.location}? ${l.userName} סופר בו עכשיו.`)
    && deleteDoc(lockRef(l.location)).catch((e) => onError((e as Error).message));
  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <h3>🔒 מדפים בספירה עכשיו ({locks.length})</h3>
      {locks.map((l) => (
        <div key={l.location} className="row spread">
          <span><b dir="ltr">{l.location}</b> · {l.userName}</span>
          <Button className="sm" variant="secondary" onClick={() => free(l)}>שחרר נעילה</Button>
        </div>
      ))}
    </div>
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
