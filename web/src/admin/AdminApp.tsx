import { useEffect, useState, type FormEvent } from "react";
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, type User } from "firebase/auth";
import { doc, getDocFromServer } from "firebase/firestore";
import { auth, db } from "../firebase";
import Screen, { Loading } from "../ui/Screen";
import Button from "../ui/Button";
import { Notice } from "../ui/Notice";
import CatalogTab from "./CatalogTab";
import WorkersTab from "./WorkersTab";
import JoinTab from "./JoinTab";
import ProgressTab from "./ProgressTab";
import LookupTab from "./LookupTab";
import ExportTab from "./ExportTab";
import CountTab from "./CountTab";
import UnknownTab, { UnknownBadge } from "./UnknownTab";
import AdminsTab from "./AdminsTab";
import "./admin.css";

const TABS = [
  ["catalog", "📦 קטלוג", CatalogTab],
  ["workers", "👷 עובדים", WorkersTab],
  ["join", "📱 QR הצטרפות", JoinTab],
  ["progress", "📊 התקדמות", ProgressTab],
  ["lookup", "🔎 בדיקת מלאי", LookupTab],
  ["count", "✅ ספירה", CountTab],
  ["unknown", "❓ לא מוכרים", UnknownTab],
  ["export", "⬇️ ייצוא", ExportTab],
  ["admins", "🔑 מנהלים", AdminsTab],
] as const;

type Gate = "loading" | "out" | "admin";

export default function AdminApp() {
  const [gate, setGate] = useState<Gate>("loading");
  const [msg, setMsg] = useState("");
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("workers");

  useEffect(() => onAuthStateChanged(auth, async (u: User | null) => {
    if (!u || u.isAnonymous) return setGate("out");
    // Right after sign-in Firestore may still hold the previous (anonymous) token,
    // so make sure the fresh token is ready and retry once before giving up.
    let reason = "";
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await u.getIdToken();
        const snap = await getDocFromServer(doc(db, "config", "admins"));
        const uids: string[] = snap.exists() ? snap.data().uids ?? [] : [];
        if (uids.includes(u.uid)) { setMsg(""); return setGate("admin"); }
        reason = "";
        break;
      } catch (e) {
        reason = (e as { code?: string }).code ?? String(e);
        await new Promise((r) => setTimeout(r, 700));
      }
    }
    setMsg(reason ? `אין הרשאת מנהל (${reason})` : "אין הרשאת מנהל");
    await signOut(auth);
    setGate("out");
  }), []);

  if (gate === "loading") return <Screen title="ניהול"><Loading /></Screen>;
  if (gate === "out") return <Login msg={msg} setMsg={setMsg} />;

  const Active = TABS.find((t) => t[0] === tab)![2];
  return (
    <div className="admin">
      <Screen title="ניהול ספירה" actions={<Button variant="secondary" onClick={() => signOut(auth)}>התנתק</Button>} />
      <div className="tabs" role="tablist">
        {TABS.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} className="tab" onClick={() => setTab(k)}>{label}{k === "unknown" && <UnknownBadge />}</button>
        ))}
      </div>
      <div className="admin-body"><Active /></div>
    </div>
  );
}

function Login({ msg, setMsg }: { msg: string; setMsg: (s: string) => void }) {
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg("");
    try { await signInWithEmailAndPassword(auth, email.trim(), pw); }
    catch { setMsg("אימייל או סיסמה שגויים"); }
    setBusy(false);
  }
  return (
    <Screen title="כניסת מנהל">
      <p className="muted" style={{ textAlign: "center", margin: "12px 0 0" }}>התחבר עם חשבון המנהל כדי לנהל את הספירה</p>
      <form className="card" onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <label>אימייל<input type="email" dir="ltr" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
        <label>סיסמה<input type="password" dir="ltr" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} required /></label>
        {msg && <Notice kind="error">{msg}</Notice>}
        <Button type="submit" disabled={busy}>{busy ? "נכנס…" : "כניסה"}</Button>
      </form>
    </Screen>
  );
}
