import { useEffect, useState } from "react";
import { EmailAuthProvider, reauthenticateWithCredential } from "firebase/auth";
import {
  addDoc, collection, deleteField, doc, setDoc, getCountFromServer, getDocsFromServer, onSnapshot, serverTimestamp, writeBatch, type WriteBatch,
} from "firebase/firestore";
import { auth, db } from "../firebase";
import { downloadBackup } from "../lib/backup";
import { errorText } from "../lib/quota";
import Button from "../ui/Button";
import { Notice } from "../ui/Notice";
import { downloadExportFiles } from "./ExportTab";

const BATCH = 400;

/** Danger zone: wipe all counts + unknown items. Visible to the owner (config/admins.owner) only; rules enforce it too. */
export default function ResetSection() {
  const me = auth.currentUser;
  const [owner, setOwner] = useState<string | null>(null);
  const [totals, setTotals] = useState<{ counts: number; unknown: number } | null>(null);
  const [open, setOpen] = useState(false);
  const [backup, setBackup] = useState(true);
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [err, setErr] = useState("");
  const [done, setDone] = useState(false);

  useEffect(() => onSnapshot(doc(db, "config", "admins"), (s) => {
    const d = s.data() as { owner?: string; uids?: string[] } | undefined;
    setOwner(d?.owner ?? null);
    // Legacy admin doc with a single admin and no owner yet: that admin is the master — record it.
    if (!d?.owner && me && d?.uids?.length === 1 && d.uids[0] === me.uid) {
      setDoc(s.ref, { owner: me.uid, members: { [me.uid]: { email: me.email ?? "", addedAt: serverTimestamp() } } }, { merge: true })
        .catch(() => undefined);
    }
  }), [me]);

  async function refreshTotals() {
    try {
      const [c, u] = await Promise.all([getCountFromServer(collection(db, "counts")), getCountFromServer(collection(db, "unknownItems"))]);
      setTotals({ counts: c.data().count, unknown: u.data().count });
    } catch { setTotals(null); }
  }
  const isOwner = !!me && !!owner && me.uid === owner;
  useEffect(() => { if (isOwner) void refreshTotals(); }, [isOwner]);

  if (!isOwner || !me) return null;

  function close() { if (busy) return; setOpen(false); setPw(""); setErr(""); }

  async function reset() {
    if (!me || !me.email) return setErr("לא ניתן לאמת את החשבון");
    setErr(""); setBusy(true); setDone(false);
    try {
      try {
        await reauthenticateWithCredential(me, EmailAuthProvider.credential(me.email, pw));
      } catch {
        setErr("סיסמה שגויה");
        setBusy(false);
        return;
      }
      setPw(""); // never keep the password
      if (backup) { await downloadBackup(); await downloadExportFiles(); } // either one fails: nothing is deleted
      const [cSnap, uSnap, aSnap, users] = await Promise.all(["counts", "unknownItems", "alerts", "users"].map((c) => getDocsFromServer(collection(db, c))));
      const ops: ((b: WriteBatch) => void)[] = [
        ...[...cSnap.docs, ...uSnap.docs].map((d) => (b: WriteBatch) => { b.delete(d.ref); }),
        // the alerts and what was decided on them are about the counts being wiped; workers waiting on one are let go,
        // before the alerts go, so nobody is left stopped with no alert to decide on
        ...users.docs.filter((d) => d.data().hold || d.data().allowedShelves)
          .map((d) => (b: WriteBatch) => { b.update(d.ref, { hold: deleteField(), allowedShelves: deleteField() }); }),
        ...aSnap.docs.map((d) => (b: WriteBatch) => { b.delete(d.ref); }),
      ];
      await addDoc(collection(db, "resets"), {
        by: me.uid, byEmail: me.email, at: serverTimestamp(), counts: cSnap.size, unknownItems: uSnap.size,
      });
      setProgress({ done: 0, total: ops.length });
      for (let i = 0; i < ops.length; i += BATCH) {
        const b = writeBatch(db);
        ops.slice(i, i + BATCH).forEach((op) => op(b));
        await b.commit();
        setProgress({ done: Math.min(i + BATCH, ops.length), total: ops.length });
      }
      setDone(true);
      setOpen(false);
      await refreshTotals();
    } catch (e) {
      setErr("האיפוס נכשל: " + errorText(e));
    }
    setBusy(false);
    setProgress(null);
  }

  const pct = progress && progress.total ? Math.round((progress.done / progress.total) * 100) : 100;
  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 16, border: "2px solid #c62828" }}>
      <h2 style={{ color: "#c62828" }}>איפוס ספירת מלאי</h2>
      <p className="muted">
        {totals ? `יימחקו ${totals.counts} שורות ספירה ו-${totals.unknown} פריטים לא מוכרים.` : "מוחק את כל הספירות והפריטים הלא מוכרים."}
        {" "}גם היסטוריית ההתראות על מדפים חריגים תימחק. הקטלוג, האזורים, העובדים וההגדרות נשארים.
      </p>
      {done && <Notice kind="success">הספירה אופסה</Notice>}
      <Button variant="danger" onClick={() => { setDone(false); setOpen(true); }} disabled={busy}>אפס ספירה</Button>
      {open && (
        <div role="dialog" aria-modal="true" onClick={close}
          style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.5)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 100, padding: 16 }}>
          <div className="card" onClick={(e) => e.stopPropagation()}
            style={{ background: "#fff", maxWidth: 440, width: "100%", display: "flex", flexDirection: "column", gap: 12 }}>
            <h2 style={{ color: "#c62828" }}>איפוס ספירת מלאי</h2>
            <Notice kind="error">אזהרה: פעולה זו מוחקת את כל הספירות של כל העובדים ולא ניתן לבטל אותה.</Notice>
            <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <input type="checkbox" checked={backup} disabled={busy} onChange={(e) => setBackup(e.target.checked)} />
              הורד גיבוי לפני האיפוס
            </label>
            <label>סיסמת המנהל הראשי
              <input type="password" dir="ltr" autoComplete="current-password" value={pw} disabled={busy} onChange={(e) => setPw(e.target.value)} />
            </label>
            {err && <Notice kind="error">{err}</Notice>}
            {progress && (
              <div>
                <progress value={progress.done} max={progress.total || 1} style={{ width: "100%" }} />
                <div className="muted">{pct}% ({progress.done}/{progress.total})</div>
              </div>
            )}
            <div style={{ display: "flex", gap: 8 }}>
              <Button variant="danger" onClick={reset} disabled={busy || !pw}>{busy ? "מאפס…" : "אפס עכשיו"}</Button>
              <Button variant="secondary" onClick={close} disabled={busy}>ביטול</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
