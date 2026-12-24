import { useMemo, useState } from "react";
import { LOADED_IN_ROW, LOADED_SKUS, SHELF_MAX_SKUS, workerAnomalies } from "../lib/anomalies";
import AlertCard from "./AlertCard";
import { HISTORY, useAlertHistory, useOpenAlerts, type AlertRow } from "./alerts";
import { useCounts } from "./hooks";
import { fmtTime } from "./logic";

const SHOW = 100;

/** Everything unusual in one place: what waits for a decision, loaded shelves now, figures per worker, past alerts. */
export default function AlertsTab() {
  const open = useOpenAlerts(), history = useAlertHistory(), counts = useCounts();
  const [q, setQ] = useState("");
  const match = (...v: string[]) => !q.trim() || v.some((x) => x.toLowerCase().includes(q.trim().toLowerCase()));
  const workers = useMemo(() => workerAnomalies(counts), [counts]);
  const alertsBy = useMemo(() => {
    const m = new Map<string, number>();
    history.forEach((a) => m.set(a.uid, (m.get(a.uid) ?? 0) + 1));
    return m;
  }, [history]);
  const loaded = useMemo(() => workers.flatMap((w) => w.shelves.filter((s) => s.skus > LOADED_SKUS).map((s) => ({ ...s, uid: w.uid, name: w.name })))
    .sort((a, b) => b.skus - a.skus), [workers]);
  const shownLoaded = loaded.filter((s) => match(s.location, s.name));
  const done = history.filter((a) => a.status === "done" && match(a.location, a.userName));

  return (
    <>
      <div className="stats">
        <div className="card stat"><b>{open.filter((a) => a.type === "shelf").length}</b>עובדים ממתינים להחלטה</div>
        <div className="card stat"><b>{open.filter((a) => a.type === "streak").length}</b>התראות רצף פתוחות</div>
        <div className="card stat"><b>{loaded.length}</b>מדפים מעל {LOADED_SKUS} מקטים</div>
        <div className="card stat"><b>{loaded.filter((s) => s.skus > SHELF_MAX_SKUS).length}</b>מדפים מעל {SHELF_MAX_SKUS} מקטים</div>
      </div>
      <p className="muted" style={{ margin: 0 }}>
        עובד שסופר יותר מ-{SHELF_MAX_SKUS} מקטים במדף אחד נעצר עד להחלטה שלך. יותר מ-{LOADED_IN_ROW} מדפים ברצף עם יותר מ-{LOADED_SKUS} מקטים: התראה בלבד.
      </p>
      {open.map((a) => <AlertCard key={a.id} alert={a} />)}
      {!open.length && <div className="empty">אין התראות פתוחות.</div>}

      <input type="search" placeholder="חיפוש לפי עובד או מדף" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="card"><h3>לפי עובד</h3>
        <Table head={["עובד", "מדפים", "ממוצע מקטים למדף", `מעל ${LOADED_SKUS}`, `מעל ${SHELF_MAX_SKUS}`, "רצף עמוס ארוך", "התראות"]}
          rows={workers.filter((w) => match(w.name)).map((w) => [w.uid, w.name, w.shelves.length, w.average, w.loaded, w.over, w.longest, alertsBy.get(w.uid) ?? 0])} /></div>
      <div className="card"><h3>מדפים עמוסים ({shownLoaded.length})</h3>
        <Table head={["מדף", "עובד", "מקטים", "ספירה אחרונה"]} rows={shownLoaded.slice(0, SHOW).map((s) => [
          `${s.uid}|${s.location}`, <b dir="ltr">{s.location}</b>, s.name,
          <span className={`badge ${s.skus > SHELF_MAX_SKUS ? "blocked" : "pending"}`}>{s.skus}</span>,
          s.last ? fmtTime({ toDate: () => new Date(s.last) }) : "—",
        ])} />
        {shownLoaded.length > SHOW && <p className="muted">מוצגים {SHOW} הראשונים.</p>}</div>
      <div className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}><h3>היסטוריית התראות ({done.length})</h3>
        {!done.length && <p className="muted">אין התראות שטופלו.</p>}
        {done.map((a) => <Past key={a.id} a={a} />)}
        {history.length === HISTORY && <p className="muted">מוצגות {HISTORY} ההתראות האחרונות.</p>}</div>
    </>
  );
}

function Past({ a }: { a: AlertRow }) {
  const decision = a.type === "streak" ? "נצפתה"
    : `הספירה ${a.countAction === "delete" ? "נמחקה" : "נשארה"}, העובד ${a.workerAction === "block" ? "נחסם" : "שוחרר"}`;
  return (
    <div style={{ borderTop: "1px solid var(--border)", paddingTop: 8 }}>
      <b>{a.userName}</b> · <b dir="ltr">{a.location}</b> · {a.type === "streak" ? `${a.inRow} מדפים עמוסים ברצף` : `${a.skus} מקטים במדף`}<br />
      <span className="muted">{fmtTime(a.createdAt)} · {decision} · טופל {fmtTime(a.resolvedAt)}</span>
      {!!a.deleted?.length && (
        <details><summary>הספירות שנמחקו ({a.deleted.length})</summary>
          {a.deleted.map((d) => <div key={`${d.sku}_${d.barcode}`} className="row spread"><span>{d.description || d.sku} <span className="muted">({d.sku})</span></span><b>{d.quantity}</b></div>)}
        </details>
      )}
    </div>
  );
}

/** rows: [key, ...cells] */
function Table({ head, rows }: { head: string[]; rows: [string, ...React.ReactNode[]][] }) {
  if (!rows.length) return <p className="muted">אין נתונים.</p>;
  return (
    <div className="tbl-wrap"><table className="tbl">
      <thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
      <tbody>{rows.map(([key, ...cells]) => <tr key={key}>{cells.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
    </table></div>
  );
}
