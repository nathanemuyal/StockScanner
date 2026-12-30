import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, type User } from "firebase/auth";
import { doc, getDocFromCache, getDocFromServer, onSnapshot } from "firebase/firestore";
import { auth, db } from "../firebase";
import Screen, { Loading } from "../ui/Screen";
import Button from "../ui/Button";
import { Notice } from "../ui/Notice";
import CatalogTab from "./CatalogTab";
import WorkersTab from "./WorkersTab";
import JoinTab from "./JoinTab";
import InstallTab from "./InstallTab";
import ProgressTab from "./ProgressTab";
import LookupTab from "./LookupTab";
import ExportTab from "./ExportTab";
import CountTab from "./CountTab";
import { QUOTA_MSG, isQuotaError } from "../lib/quota";
import { AutoBackup } from "./BackupSection";
import UnknownTab, { UnknownBadge } from "./UnknownTab";
import AdminsTab from "./AdminsTab";
import AlertsTab from "./AlertsTab";
import AlertPopup, { AlertBadge } from "./AlertPopup";
import ProductScan from "./ProductScan";
import "./admin.css";

/** [key, icon, label, component]. MAIN ones sit on the phone's bottom bar, the rest under "more". */
const TABS = [
  ["catalog", "📦", "קטלוג", CatalogTab],
  ["workers", "👷", "עובדים", WorkersTab],
  ["join", "📱", "QR הצטרפות", JoinTab],
  ["install", "📲", "התקנת האפליקציה", InstallTab],
  ["progress", "📊", "התקדמות", ProgressTab],
  ["alerts", "🚨", "חריגים", AlertsTab],
  ["lookup", "🔎", "בדיקת מלאי", LookupTab],
  ["count", "✅", "ספירה", CountTab],
  ["unknown", "❓", "לא מוכרים", UnknownTab],
  ["export", "⬇️", "ייצוא", ExportTab],
  ["admins", "🔑", "מנהלים", AdminsTab],
] as const;

// Import/export of files and the admin list belong to the owner only (the matching writes are owner-only in firestore.rules).
const OWNER_ONLY: readonly string[] = ["catalog", "export", "admins"];
const MAIN = ["workers", "progress", "alerts", "count", "unknown"] as const;

/** Without a connection: was this uid an admin when this device last saw the list? (the rules still guard every write) */
const wasAdmin = async (uid: string) => {
  const snap = await getDocFromCache(doc(db, "config", "admins")).catch(() => null);
  return !!snap?.data()?.uids?.includes(uid);
};

/** No answer from the server (no connection, or the day's quota is used up): not a refusal. */
const noAnswer = (e: unknown) => (e as { code?: string }).code === "unavailable" || isQuotaError(e);

type Gate = "loading" | "out" | "admin";

export default function AdminApp() {
  const [gate, setGate] = useState<Gate>("loading");
  const [msg, setMsg] = useState("");
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("workers");
  const nav = useNavigate();
  const [ownerUid, setOwnerUid] = useState<string | null>(null);
  const [pinned, setPinned] = useState(false); // side menu held open (desktop)
  const [more, setMore] = useState(false); // bottom "more" sheet (phone)
  const isMain = (MAIN as readonly string[]).includes(tab);
  const go = (k: (typeof TABS)[number][0]) => { setTab(k); setMore(false); setPinned(false); window.scrollTo({ top: 0 }); };

  useEffect(() => {
    if (gate !== "admin") return;
    // taken off the admin list while the panel is open: close it
    const lost = () => {
      // a promoted worker goes back to the worker screen (which also tells them if they were blocked)
      if (auth.currentUser?.isAnonymous) return nav("/", { replace: true, state: { demoted: true } });
      setOwnerUid(null); setMsg("אין הרשאת מנהל"); setGate("out");
    };
    return onSnapshot(doc(db, "config", "admins"), (d) => {
      const x = d.data() as { owner?: string; uids?: string[] } | undefined;
      setOwnerUid(x?.owner ?? x?.uids?.[0] ?? null); // legacy doc without owner: the first admin, like AdminsTab
      if (x?.uids && !x.uids.includes(auth.currentUser?.uid ?? "")) lost();
    }, lost);
  }, [gate, nav]);
  const isOwner = ownerUid !== null && auth.currentUser?.uid === ownerUid;
  const tabs = TABS.filter((t) => isOwner || !OWNER_ONLY.includes(t[0]));

  useEffect(() => onAuthStateChanged(auth, async (u: User | null) => {
    if (!u) return setGate("out");
    if (u.isAnonymous) { // a worker the owner promoted to admin; anyone else just sees the login form (never signed out)
      try {
        const snap = await getDocFromServer(doc(db, "config", "admins"));
        const uids: string[] = snap.exists() ? snap.data().uids ?? [] : [];
        if (uids.includes(u.uid)) { setMsg(""); return setGate("admin"); }
      } catch (e) { // not an admin: permission denied
        if (noAnswer(e) && await wasAdmin(u.uid)) { setMsg(""); return setGate("admin"); }
      }
      return setGate("out");
    }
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
        if (isQuotaError(e)) { reason = "quota"; break; }
        reason = (e as { code?: string }).code ?? String(e);
        await new Promise((r) => setTimeout(r, 700));
      }
    }
    if (reason === "unavailable" || reason === "quota") { // no connection is not a refusal: keep the login, open from what this device last saw
      if (await wasAdmin(u.uid)) { setMsg(""); return setGate("admin"); }
      setMsg(reason === "quota" ? QUOTA_MSG : "אין חיבור לאינטרנט. בדוק את החיבור ורענן.");
      return setGate("out");
    }
    setMsg(reason ? `אין הרשאת מנהל (${reason})` : "אין הרשאת מנהל");
    await signOut(auth);
    setGate("out");
  }), []);

  if (gate === "loading") return <Screen title="ניהול"><Loading /></Screen>;
  if (gate === "out") return <Login msg={msg} setMsg={setMsg} />;

  const Active = (tabs.find((t) => t[0] === tab) ?? tabs[0])[3];
  return (
    <div className="admin">
      <Screen title="ניהול ספירה" actions={<>{isOwner && <ProductScan />}{!auth.currentUser?.isAnonymous /* for a promoted worker, signing out would drop their identity */
        && <Button variant="secondary" onClick={() => signOut(auth)}>התנתק</Button>}</>} />

      {/* desktop: slim icon rail on the side that expands on hover or with the ☰ button */}
      <nav className={`rail noprint${pinned ? " open" : ""}`} aria-label="תפריט ניהול">
        <button type="button" className="rail-toggle" aria-label="הצג תפריט" aria-expanded={pinned} onClick={() => setPinned(!pinned)}>☰</button>
        <div role="tablist" aria-orientation="vertical" className="rail-list">
          {tabs.map(([k, icon, label]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} className="rail-item" title={label} onClick={() => go(k)}>
              <span className="nav-icon" aria-hidden="true">{icon}</span>
              <span className="rail-label">{label}{k === "unknown" && <UnknownBadge />}{k === "alerts" && <AlertBadge />}</span>
            </button>
          ))}
          <button type="button" className="rail-item" title="הדרכה" onClick={() => nav("/tutorial")}>
            <span className="nav-icon" aria-hidden="true">💡</span><span className="rail-label">הדרכה</span>
          </button>
        </div>
      </nav>

      <AlertPopup />
      {isOwner && <AutoBackup />}
      <div className="admin-body"><Active /></div>

      {/* phone: fixed bottom bar with the main options, the rest under "more" */}
      <nav className="bottombar noprint" aria-label="ניווט ראשי">
        {tabs.filter((t) => (MAIN as readonly string[]).includes(t[0])).map(([k, icon, label]) => (
          <button key={k} type="button" aria-current={tab === k ? "page" : undefined} className="bb-item" onClick={() => go(k)}>
            <span className="nav-icon" aria-hidden="true">{icon}</span>
            <span>{label}{k === "unknown" && <UnknownBadge />}{k === "alerts" && <AlertBadge />}</span>
          </button>
        ))}
        <button type="button" aria-current={more || !isMain ? "page" : undefined} className="bb-item" aria-expanded={more} onClick={() => setMore(!more)}>
          <span className="nav-icon" aria-hidden="true">☰</span><span>עוד</span>
        </button>
      </nav>
      {more && (
        <>
          <div className="sheet-backdrop noprint" onClick={() => setMore(false)} />
          <div className="sheet noprint" role="menu">
            {tabs.filter((t) => !(MAIN as readonly string[]).includes(t[0])).map(([k, icon, label]) => (
              <button key={k} type="button" role="menuitem" aria-current={tab === k ? "page" : undefined} className="sheet-item" onClick={() => go(k)}>
                <span className="nav-icon" aria-hidden="true">{icon}</span>{label}
              </button>
            ))}
            <button type="button" role="menuitem" className="sheet-item" onClick={() => nav("/tutorial")}>
              <span className="nav-icon" aria-hidden="true">💡</span>הדרכה
            </button>
          </div>
        </>
      )}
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
