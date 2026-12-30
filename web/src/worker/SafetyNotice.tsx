import { useEffect, useState } from "react";
import Button from "../ui/Button";
import { Notice } from "../ui/Notice";
import { checkCopies, copiesCsv, forgetRefused, sendAgain, useCopies } from "./safetyCopies";

/** Counts the server does not have and will not get by itself: they are still on this phone. */
export default function SafetyNotice({ uid, areaId, canSend = true }: { uid: string; areaId: string | null; canSend?: boolean }) {
  const refused = useCopies(uid).filter((c) => c.refused);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    const check = () => { void checkCopies(uid); };
    check();
    const t = window.setInterval(check, 5 * 60_000);
    window.addEventListener("online", check);
    return () => { clearInterval(t); window.removeEventListener("online", check); };
  }, [uid]);
  if (!refused.length) return null;

  const again = async () => {
    setBusy(true); setErr("");
    try { await sendAgain(uid, areaId); } catch (e) {
      setErr((e as { code?: string }).code === "permission-denied" ? "השרת לא מקבל אותן. שמור לקובץ ושלח למנהל." : "השרת לא עונה כרגע. נסה שוב אחר כך.");
    }
    setBusy(false);
  };
  const file = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([copiesCsv(refused)], { type: "text/csv;charset=utf-8" }));
    a.download = `ספירות_שלא_נקלטו_${new Date().toLocaleDateString("en-CA")}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  };
  return (
    <div className="w-answer"><Notice kind="error">
      <b>{refused.length} ספירות לא נקלטו בשרת. הן שמורות בטלפון הזה.</b>
      <details><summary>מה לא נקלט</summary>
        {refused.map((c) => <div key={c.path}><b dir="ltr">{String(c.data.location)}</b> · {String(c.data.description || c.data.sku || c.data.barcode || "תמונת מוצר")} · {String(c.data.quantity)}</div>)}
      </details>
      {err && <div>{err}</div>}
      <div className="row" style={{ marginTop: 8 }}>
        {canSend && <Button disabled={busy} onClick={() => void again()}>{busy ? "שולח…" : "שלח שוב"}</Button>}
        <Button variant="secondary" onClick={file}>שמור לקובץ</Button>
        <Button variant="danger" disabled={busy} onClick={() => {
          if (confirm(`למחוק ${refused.length} ספירות מהטלפון? הן לא נמצאות בשרת, ואי אפשר יהיה לשחזר אותן.`)) forgetRefused(uid);
        }}>מחק</Button>
      </div>
    </Notice></div>
  );
}
