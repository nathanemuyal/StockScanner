import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { onAuthStateChanged, signInAnonymously } from "firebase/auth";
import { doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";
import { auth, db } from "../firebase";
import Screen from "../ui/Screen";
import Button from "../ui/Button";
import { Notice } from "../ui/Notice";
import { normalizePhone } from "./logic";
import JoinScan from "./JoinScan";
import "./worker.css";

export default function JoinPage() {
  const [params] = useSearchParams();
  const token = params.get("t")?.trim() ?? "";
  const nav = useNavigate();
  const [uid, setUid] = useState<string | null>(null);
  const [checking, setChecking] = useState(true);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      try {
        const user = u ?? (await signInAnonymously(auth)).user;
        const snap = await getDoc(doc(db, "users", user.uid));
        if (snap.exists()) { nav("/", { replace: true }); return; }
        setUid(user.uid);
      } catch {
        setErr("שגיאת התחברות. בדוק חיבור לאינטרנט ונסה שוב.");
      }
      setChecking(false);
    });
    return unsub;
  }, [nav]);

  const submit = async () => {
    setErr(null);
    const p = normalizePhone(phone);
    if (!name.trim()) return setErr("יש להזין שם");
    if (!p) return setErr("מספר טלפון לא תקין (פורמט 05X-XXXXXXX)");
    if (!uid) return;
    setBusy(true);
    try {
      await setDoc(doc(db, "users", uid), {
        name: name.trim(), phone: p, status: "pending", areaId: null,
        joinToken: token, createdAt: serverTimestamp(), lastSeen: serverTimestamp(),
      });
      nav("/", { replace: true });
    } catch {
      setErr("ההצטרפות נכשלה. ייתכן שהקוד פג תוקף - בקש מהמנהל קוד QR חדש.");
    }
    setBusy(false);
  };

  return (
    <Screen title="הצטרפות לספירה">
      {!token ? (
        <>
          <Notice kind="error">קוד ההצטרפות חסר או לא תקין. בקש מהמנהל קוד QR חדש.</Notice>
          <JoinScan />
        </>
      ) : checking ? (
        <p>טוען...</p>
      ) : (
        <>
          {err && <Notice kind="error">{err}</Notice>}
          {uid && (
            <div className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <label>שם מלא
                <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
              </label>
              <label>טלפון נייד
                <input className="w-input-ltr" type="tel" inputMode="tel" placeholder="050-1234567"
                  value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" />
              </label>
              <Button block disabled={busy} onClick={submit}>{busy ? "שולח..." : "הצטרף"}</Button>
            </div>
          )}
        </>
      )}
    </Screen>
  );
}
