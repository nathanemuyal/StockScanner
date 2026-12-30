import { useState } from "react";
import { errorText } from "../lib/quota";
import Button from "../ui/Button";
import { Notice } from "../ui/Notice";
import { LOADED_SKUS, SHELF_MAX_SKUS } from "../lib/anomalies";
import { acknowledge, deleteShelfCount, useShelfCounts, type AlertRow } from "./alerts";
import { fmtTime } from "./logic";

/** An open alert. `onLater` (popup only): put it aside, it stays open. */
export default function AlertCard({ alert: a, onLater }: { alert: AlertRow; onLater?: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const run = async (f: () => Promise<void>) => {
    setBusy(true); setErr("");
    try { await f(); } catch (e) { setErr("הפעולה נכשלה: " + errorText(e)); setBusy(false); } // done: the card disappears
  };
  const later = onLater && <Button variant="secondary" disabled={busy} onClick={onLater}>אחר כך</Button>;
  return (
    <div className={`card alert-card ${a.type}`} data-testid={`alert-${a.type}`}>
      {a.type === "shelf" ? <ShelfBody a={a} busy={busy} run={run} later={later} /> : (
        <>
          <h3>⚠️ {a.inRow} מדפים עמוסים ברצף</h3>
          <div><b>{a.userName}</b> ספר {a.inRow} מדפים ברצף עם יותר מ-{LOADED_SKUS} מקטים בכל אחד. ייתכן שהמיקום לא מוחלף בזמן. העובד ממשיך לעבוד.</div>
          <div className="row">{a.shelves?.map((s) => <span key={s.location} className="badge"><b dir="ltr">{s.location}</b> · {s.skus} מקטים</span>)}</div>
          <small className="muted">{fmtTime(a.createdAt)}</small>
          <div className="row"><Button disabled={busy} onClick={() => run(() => acknowledge(a))}>ראיתי, סגור התראה</Button>{later}</div>
        </>
      )}
      {err && <Notice kind="error">{err}</Notice>}
    </div>
  );
}

function ShelfBody({ a, busy, run, later }: {
  a: AlertRow; busy: boolean; run: (f: () => Promise<void>) => void; later: React.ReactNode;
}) {
  const [open, setOpen] = useState(false); // the rows are read only when asked for
  return (
    <>
      <h3>⚠️ מדף עם הרבה מקטים</h3>
      <div><b>{a.userName}</b> ספר {a.skus} מקטים במדף <b dir="ltr">{a.location}</b> (מעל {SHELF_MAX_SKUS}). העובד ממשיך לעבוד.</div>
      <small className="muted">{fmtTime(a.createdAt)}</small>
      <details onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>מה נספר במדף</summary>
        {open && <ShelfRows a={a} busy={busy} run={run} />}
      </details>
      <div className="row"><Button disabled={busy} onClick={() => run(() => acknowledge(a))}>ראיתי, סגור התראה</Button>{later}</div>
    </>
  );
}

function ShelfRows({ a, busy, run }: { a: AlertRow; busy: boolean; run: (f: () => Promise<void>) => void }) {
  const rows = useShelfCounts(a);
  if (!rows) return <div className="muted">טוען…</div>;
  const remove = () => confirm(`למחוק ${rows.length} ספירות של ${a.userName} במדף ${a.location}?\n\nהעובד לא מקבל על זה הודעה: צריך לבקש ממנו לספור את המדף שוב.`)
    && run(() => deleteShelfCount(a, rows));
  return (
    <>
      <div className="alert-rows">
        {rows.map((c) => (
          <div key={c.id} className="row spread"><span>{c.description || c.sku} <span className="muted">({c.sku})</span></span><b>{c.quantity}</b></div>
        ))}
      </div>
      {!!rows.length && <Button className="sm" variant="danger" disabled={busy} onClick={remove}>מחק את הספירה של המדף</Button>}
    </>
  );
}
