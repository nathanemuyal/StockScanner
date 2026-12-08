import { useEffect, useState, type FormEvent } from "react";
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, type User } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { auth, db } from "../firebase";
import Screen from "../ui/Screen";
import Button from "../ui/Button";
import { Notice } from "../ui/Notice";
import CatalogTab from "./CatalogTab";
import WorkersTab from "./WorkersTab";
import AreasTab from "./AreasTab";
import JoinTab from "./JoinTab";
import ProgressTab from "./ProgressTab";
import ExportTab from "./ExportTab";
import "./admin.css";

const TABS = [
  ["catalog", "קטלוג", CatalogTab],
  ["workers", "עובדים", WorkersTab],
  ["areas", "אזורים", AreasTab],
  ["join", "QR הצטרפות", JoinTab],
  ["progress", "התקדמות", ProgressTab],
  ["export", "ייצוא", ExportTab],
] as const;

type Gate = "loading" | "out" | "admin";

export default function AdminApp() {
  const [gate, setGate] = useState<Gate>("loading");
  const [msg, setMsg] = useState("");
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("workers");

  useEffect(() => onAuthStateChanged(auth, async (u: User | null) => {
    if (!u || u.isAnonymous) return setGate("out");
    try {
      const snap = await getDoc(doc(db, "config", "admins"));
      const uids: string[] = snap.exists() ? snap.data().uids ?? [] : [];
      if (uids.includes(u.uid)) { setMsg(""); return setGate("admin"); }
    } catch { /* treated as not admin */ }
    setMsg("אין הרשאת מנהל");
    await signOut(auth);
    setGate("out");
  }), []);

  if (gate === "loading") return <Screen title="ניהול">טוען…</Screen>;
  if (gate === "out") return <Login msg={msg} setMsg={setMsg} />;

  const Active = TABS.find((t) => t[0] === tab)![2];
  return (
    <div className="admin">
      <Screen title="ניהול ספירה" actions={<Button variant="secondary" onClick={() => signOut(auth)}>התנתק</Button>} />
      <div className="tabs" role="tablist">
        {TABS.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} className="tab" onClick={() => setTab(k)}>{label}</button>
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
      <form className="card" onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <label>אימייל<input type="email" dir="ltr" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
        <label>סיסמה<input type="password" dir="ltr" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} required /></label>
        {msg && <Notice kind="error">{msg}</Notice>}
        <Button type="submit" disabled={busy}>{busy ? "נכנס…" : "כניסה"}</Button>
      </form>
    </Screen>
  );
}
