import { useEffect, useState, type FormEvent } from "react";
import { deleteApp, getApps, initializeApp } from "firebase/app";
import { connectAuthEmulator, createUserWithEmailAndPassword, getAuth, signOut } from "firebase/auth";
import { arrayRemove, arrayUnion, deleteField, doc, getDoc, onSnapshot, serverTimestamp, updateDoc, writeBatch } from "firebase/firestore";
import { auth, db, firebaseConfig, useEmulator } from "../firebase";
import Button from "../ui/Button";
import { Notice } from "../ui/Notice";

interface AdminsDoc { uids: string[]; owner?: string; members?: Record<string, { email?: string }> }

/** Create an Email/Password account on a throwaway secondary app so the owner stays signed in. */
async function createAccount(email: string, password: string): Promise<string> {
  const old = getApps().find((a) => a.name === "secondary");
  if (old) await deleteApp(old);
  const secondary = initializeApp(firebaseConfig, "secondary");
  try {
    const sAuth = getAuth(secondary);
    if (useEmulator) connectAuthEmulator(sAuth, "http://127.0.0.1:9099", { disableWarnings: true });
    const cred = await createUserWithEmailAndPassword(sAuth, email, password);
    await signOut(sAuth);
    return cred.user.uid;
  } finally {
    await deleteApp(secondary).catch(() => {});
  }
}

export default function AdminsTab() {
  const me = auth.currentUser;
  const [data, setData] = useState<AdminsDoc | null>(null);
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [uidInput, setUidInput] = useState("");
  const [uidEmail, setUidEmail] = useState("");
  const [showUid, setShowUid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");

  useEffect(() => onSnapshot(doc(db, "config", "admins"), (s) => setData(s.exists() ? (s.data() as AdminsDoc) : { uids: [] })), []);

  if (!data || !me) return <div>טוען…</div>;
  const owner = data.owner ?? data.uids[0];
  const isOwner = me.uid === owner;
  const members = data.members ?? {};

  /** Fields written on every management action: owner (legacy docs) + the owner's own email. */
  const base = (): Record<string, unknown> => {
    const f: Record<string, unknown> = {};
    if (!data.owner) f.owner = owner;
    if (!members[owner]?.email && me.email) f[`members.${owner}`] = { email: me.email, addedAt: serverTimestamp() };
    return f;
  };
  const run = async (f: () => Promise<void>) => {
    setErr(""); setOk(""); setBusy(true);
    try { await f(); } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };
  const link = `${window.location.origin}/admin`;

  const addUid = async (uid: string, mail: string) => {
    await updateDoc(doc(db, "config", "admins"), {
      ...base(), uids: arrayUnion(uid), [`members.${uid}`]: { email: mail, addedAt: serverTimestamp() },
    });
  };

  const create = (e: FormEvent) => {
    e.preventDefault();
    const mail = email.trim();
    if (pw.length < 6) return setErr("הסיסמה חייבת להכיל לפחות 6 תווים");
    run(async () => {
      let uid: string;
      try { uid = await createAccount(mail, pw); }
      catch (ex) {
        if ((ex as { code?: string }).code === "auth/email-already-in-use") {
          setShowUid(true); setUidEmail(mail);
          throw new Error("האימייל כבר קיים ב-Firebase. אתר את המשתמש ב-Firebase Console ← Authentication ← Users, העתק את ה-UID שלו והדבק אותו בשדה 'הוספה לפי UID'.");
        }
        throw ex;
      }
      await addUid(uid, mail);
      setOk(`${mail} נוסף כמנהל. שלח לו את הקישור ${link}, את האימייל ואת הסיסמה ההתחלתית.`);
      setEmail(""); setPw("");
    });
  };
  const byUid = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      await addUid(uidInput.trim(), uidEmail.trim());
      setOk("המנהל נוסף לפי UID."); setUidInput(""); setUidEmail("");
    });
  };
  const remove = (uid: string) => {
    const label = members[uid]?.email ?? uid;
    if (!confirm(`להסיר את ${label} מהמנהלים? מי שהיה עובד יחזור למסך העובד; חשבון עם אימייל יישאר אך בלי גישת ניהול.`)) return;
    run(async () => {
      const b = writeBatch(db), userRef = doc(db, "users", uid);
      b.update(doc(db, "config", "admins"), { ...base(), uids: arrayRemove(uid), [`members.${uid}`]: deleteField() });
      if ((await getDoc(userRef)).exists()) b.update(userRef, { admin: deleteField() }); // a promoted worker
      await b.commit();
    });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {err && <Notice kind="error">{err}</Notice>}
      {ok && <Notice kind="info">{ok}</Notice>}
      <div className="card">
        <h3>מנהלים</h3>
        {data.uids.map((uid) => (
          <div key={uid} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, padding: "6px 0" }}>
            <span dir="ltr">
              {members[uid]?.email ?? uid}
              {uid === owner && " (בעלים)"}{uid === me.uid && " (אתה)"}
            </span>
            {isOwner && uid !== owner && <Button variant="secondary" disabled={busy} onClick={() => remove(uid)}>הסר</Button>}
          </div>
        ))}
        <small>הסרת מנהל מבטלת רק את גישת הניהול; חשבון ההתחברות שלו ממשיך להתקיים.</small>
      </div>
      {!isOwner && <Notice kind="info">רק הבעלים יכול להוסיף או להסיר מנהלים.</Notice>}
      {isOwner && (
        <>
          <form className="card" onSubmit={create} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <h3>הוספת מנהל</h3>
            <label>אימייל<input type="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
            <label>סיסמה התחלתית (לפחות 6 תווים)<input type="text" dir="ltr" minLength={6} value={pw} onChange={(e) => setPw(e.target.value)} required /></label>
            <Button type="submit" disabled={busy}>{busy ? "מוסיף…" : "צור והוסף מנהל"}</Button>
            <small>לאחר ההוספה: מסור למנהל החדש את הקישור {link}, את האימייל ואת הסיסמה ההתחלתית.</small>
          </form>
          <div className="card">
            <Button variant="secondary" onClick={() => setShowUid(!showUid)}>{showUid ? "הסתר" : "הוספה לפי UID"}</Button>
            {showUid && (
              <form onSubmit={byUid} style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 12 }}>
                <label>UID<input dir="ltr" value={uidInput} onChange={(e) => setUidInput(e.target.value)} required /></label>
                <label>אימייל (להצגה)<input type="email" dir="ltr" value={uidEmail} onChange={(e) => setUidEmail(e.target.value)} required /></label>
                <Button type="submit" disabled={busy}>הוסף לפי UID</Button>
              </form>
            )}
          </div>
        </>
      )}
    </div>
  );
}
