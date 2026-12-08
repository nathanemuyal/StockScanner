import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { doc, setDoc } from "firebase/firestore";
import { db } from "../firebase";
import Button from "../ui/Button";
import { Notice } from "../ui/Notice";
import { useSettings } from "./hooks";
import { generateJoinToken } from "./logic";

export default function JoinTab() {
  const { settings, loaded } = useSettings();
  const token = settings?.joinToken;
  const [img, setImg] = useState("");
  const [err, setErr] = useState("");
  const link = token ? `${location.origin}/join?t=${token}` : "";

  const save = async (data: Record<string, unknown>) => { setErr(""); try { await setDoc(doc(db, "config", "settings"), data, { merge: true }); } catch (e) { setErr((e as Error).message); } };

  useEffect(() => { // first visit: create the token
    if (loaded && !token) save({ joinToken: generateJoinToken(), ...(settings?.areaMode ? {} : { areaMode: "assigned" }) });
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
        <Button variant="secondary" onClick={() => confirm("ליצור קוד חדש? הקוד הישן יפסיק לעבוד להצטרפות עובדים חדשים.") && save({ joinToken: generateJoinToken() })}>צור קוד חדש</Button>
      </div>
      <p className="muted noprint">קוד חדש חוסם הצטרפות חדשה עם הקוד הישן (למשל אם הוא דלף). עובדים שכבר הצטרפו ואושרו לא מושפעים.</p>
    </div>
  );
}
