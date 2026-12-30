import { useMemo, useState } from "react";
import { doc, writeBatch } from "firebase/firestore";
import { db } from "../firebase";
import Button from "../ui/Button";
import { Notice } from "../ui/Notice";
import type { UserDoc } from "../types";
import { useWorkerCounts } from "./hooks";
import { fmtTime, workerCountsFilter, type CountRow } from "./logic";

const BATCH = 400;
const SHOW = 50;

/** Owner tool: delete what one worker counted - everything, one shelf, one product, or single rows. */
export default function WorkerCounts({ user, total }: { user: UserDoc; total?: number }) {
  const [open, setOpen] = useState(false); // the rows are read only when the owner opens the list
  const loaded = useWorkerCounts(user.uid, open);
  const mine = useMemo(() => loaded ?? [], [loaded]);
  const shelves = useMemo(() => [...new Set(mine.map((c) => c.location))].sort(), [mine]);
  const [shelf, setShelf] = useState("");
  const [product, setProduct] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const rows = useMemo(() => workerCountsFilter(mine, user.uid, shelf, product), [mine, user.uid, shelf, product]);

  const del = async (list: CountRow[], what: string) => {
    if (!list.length || !confirm(`למחוק ${list.length} ספירות של ${user.name} (${what})?\nאי אפשר לשחזר.`)) return;
    setErr(""); setBusy(true);
    try {
      for (let i = 0; i < list.length; i += BATCH) {
        const b = writeBatch(db);
        list.slice(i, i + BATCH).forEach((c) => b.delete(doc(db, "counts", c.id)));
        await b.commit();
      }
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };

  const filtered = !!shelf || !!product.trim();
  const what = [shelf && `מדף ${shelf}`, product.trim() && `מוצר "${product.trim()}"`].filter(Boolean).join(", ") || "הכל";

  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>ספירות של העובד ({loaded?.length ?? total ?? "…"})</summary>
      <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 8 }}>
        {err && <Notice kind="error">{err}</Notice>}
        {!loaded ? <div className="muted">טוען…</div> : !mine.length ? <div className="empty">העובד עוד לא ספר.</div> : (
          <>
            <select value={shelf} onChange={(e) => setShelf(e.target.value)} aria-label="מדף">
              <option value="">כל המדפים</option>
              {shelves.map((l) => <option key={l} value={l}>{l}</option>)}
            </select>
            <input type="search" placeholder="מוצר: מקט, ברקוד או תיאור" value={product} onChange={(e) => setProduct(e.target.value)} />
            <Button className="sm" variant="danger" disabled={busy || !rows.length} onClick={() => del(rows, what)}>
              {filtered ? `מחק את התוצאות (${rows.length})` : `מחק את כל הספירות של העובד (${rows.length})`}
            </Button>
            {rows.slice(0, SHOW).map((c) => (
              <div key={c.id} className="row spread" style={{ borderTop: "1px solid var(--border)", paddingTop: 6 }}>
                <div className="grow">
                  <b>{c.description || c.sku}</b> <span className="muted">({c.sku})</span><br />
                  <span className="muted">{c.location} · {fmtTime(c.updatedAt)}</span>
                </div>
                <b>{c.quantity}</b>
                <Button className="sm" variant="secondary" disabled={busy} onClick={() => del([c], `${c.sku} ב-${c.location}`)}>מחק</Button>
              </div>
            ))}
            {rows.length > SHOW && <p className="muted">מוצגות {SHOW} הראשונות מתוך {rows.length}. המחיקה חלה על כולן.</p>}
          </>
        )}
      </div>
    </details>
  );
}
