import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { deleteField, doc, onSnapshot, setDoc } from "firebase/firestore";
import { db } from "../firebase";
import Button from "../ui/Button";
import { Notice } from "../ui/Notice";
import { useSettings } from "./hooks";
import { generateJoinToken } from "./logic";

export default function JoinTab() {
  const { settings, loaded } = useSettings();
  // the token lives in config/join (admin-only); the old settings.joinToken was readable by every signed-in user
  const [token, setToken] = useState<string | null | undefined>(undefined);
  useEffect(() => onSnapshot(doc(db, "config", "join"), (s) => setToken(s.exists() ? (s.data().token as string) : null),
    (e) => setErr(e.message)), []);
  const [img, setImg] = useState("");
  const [err, setErr] = useState("");
  const link = token ? `${location.origin}/join?t=${token}` : "";

  const saveToken = async (t: string) => { setErr(""); try { await setDoc(doc(db, "config", "join"), { token: t }); } catch (e) { setErr((e as Error).message); } };

  useEffect(() => { // first visit / migration: move the legacy token out of config/settings, or create one
    if (!loaded || token !== null) return;
    (async () => {
      setErr("");
      try {
        const legacy = settings?.joinToken;
        await setDoc(doc(db, "config", "join"), { token: legacy || generateJoinToken() });
        await setDoc(doc(db, "config", "settings"), { ...(legacy ? { joinToken: deleteField() } : {}), ...(settings?.areaMode ? {} : { areaMode: "assigned" }) }, { merge: true });
      } catch (e) { setErr((e as Error).message); }
    })();
  }, [loaded, token]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (link) QRCode.toDataURL(link, { width: 720, margin: 2 }).then(setImg); }, [link]);

  return (
    <div className="card qr">
      <h2>קוד הצטרפות לעובדים</h2>
      {err && <Notice kind="error">{err}</Notice>}
      {img ? <img src={img} alt="QR הצטרפות" /> : <p>יוצר קוד…</p>}
      <div className="linktxt">{link}</div>
      <div className="row noprint">
        <Button onClick={() => window.print()} disabled={!img}>הדפס</Button>
        <Button variant="secondary" onClick={() => confirm("ליצור קוד חדש? הקוד הישן יפסיק לעבוד להצטרפות עובדים חדשים.") && saveToken(generateJoinToken())}>צור קוד חדש</Button>
      </div>
      <p className="muted noprint">קוד חדש חוסם הצטרפות חדשה עם הקוד הישן (למשל אם הוא דלף). עובדים שכבר הצטרפו ואושרו לא מושפעים.</p>
    </div>
  );
}
