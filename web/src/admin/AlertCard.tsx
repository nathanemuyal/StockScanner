import { useState } from "react";
import { errorText } from "../lib/quota";
import Button from "../ui/Button";
import { Notice } from "../ui/Notice";
import { LOADED_SKUS, SHELF_MAX_SKUS } from "../lib/anomalies";
import { acknowledge, resolveHold, useShelfCounts, type AlertRow } from "./alerts";
import { useAdminUids } from "./hooks";
import { fmtTime } from "./logic";

/** An open alert with everything needed to decide on it. `onLater` (popup only): put it aside, it stays open. */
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
      {a.type === "shelf" ? <HoldBody a={a} busy={busy} run={run} later={later} /> : (
        <>
          <h3>⚠️ {a.inRow} מדפים עמוסים ברצף</h3>
          <div><b>{a.userName}</b> ספר {a.inRow} מדפים ברצף עם יותר מ-{LOADED_SKUS} מקטים בכל אחד. ייתכן שהמיקום לא מוחלף בזמן. העובד ממשיך לעבוד.</div>
          <div className="row">{a.shelves?.map((s) => <span key={s.location} className="badge"><b dir="ltr">{s.location}</b> · {s.skus} מקטים</span>)}</div>
          <small className="muted">{fmtTime(a.createdAt)}</small>
          <div className="row"><Button disabled={busy} onClick={() => run(() => acknowledge(a.id))}>ראיתי, סגור התראה</Button>{later}</div>
        </>
      )}
      {err && <Notice kind="error">{err}</Notice>}
    </div>
  );
}

function HoldBody({ a, busy, run, later }: {
  a: AlertRow; busy: boolean; run: (f: () => Promise<void>) => void; later: React.ReactNode;
}) {
  const rows = useShelfCounts(a);
  const isAdmin = useAdminUids().includes(a.uid);
  const [count, setCount] = useState<"keep" | "delete" | null>(null);
  const [worker, setWorker] = useState<"release" | "block" | null>(null);
  const decide = () => {
    if (!count || !worker) return;
    if (count === "delete" && !confirm(`למחוק ${rows?.length ?? 0} ספירות של ${a.userName} במדף ${a.location}?`)) return;
    run(() => resolveHold(a, count, worker));
  };
  return (
    <>
      <h3>✋ עובד ממתין להחלטה שלך</h3>
      <div><b>{a.userName}</b> ספר {a.skus} מקטים במדף <b dir="ltr">{a.location}</b> (המקסימום: {SHELF_MAX_SKUS}). הוא חסום עד שתחליט.</div>
      <small className="muted">{fmtTime(a.createdAt)}</small>
      <details>
        <summary>מה נספר במדף ({rows ? rows.length : "…"})</summary>
        <div className="alert-rows">
          {rows?.map((c) => (
            <div key={c.id} className="row spread"><span>{c.description || c.sku} <span className="muted">({c.sku})</span></span><b>{c.quantity}</b></div>
          ))}
        </div>
      </details>
      <Choice label="הספירה של המדף" value={count} onChange={setCount} options={[["keep", "השאר"], ["delete", "מחק"]]} />
      <Choice label="העובד" value={worker} onChange={setWorker} options={[["release", "שחרר להמשך"], ["block", "חסום"]]} disabled={isAdmin ? "block" : undefined} />
      {isAdmin && <small className="muted">העובד הוא גם מנהל, ולכן אפשר לחסום אותו רק מלשונית העובדים.</small>}
      {count === "delete" && worker === "release" && <small className="muted">העובד יתבקש לספור את המדף מחדש.</small>}
      {count === "keep" && worker === "release" && <small className="muted">המדף מאושר: העובד לא ייעצר בו שוב.</small>}
      <div className="row"><Button disabled={busy || !count || !worker || !rows} onClick={decide}>בצע</Button>{later}</div>
    </>
  );
}

function Choice<T extends string>({ label, value, onChange, options, disabled }: {
  label: string; value: T | null; onChange: (v: T) => void; options: [T, string][]; disabled?: T;
}) {
  return (
    <div role="group" aria-label={label} className="choice">
      <b>{label}</b>
      <div className="row">
        {options.map(([k, text]) => (
          <button key={k} type="button" className="choice-btn" aria-pressed={value === k} disabled={disabled === k} onClick={() => onChange(k)}>{text}</button>
        ))}
      </div>
    </div>
  );
}
