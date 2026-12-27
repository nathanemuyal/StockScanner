import { useEffect, useState } from "react";
import QRCode from "qrcode";
import Button from "../ui/Button";

/** QR + link of the app itself, for installing it on a phone (separate from the join QR, which also registers a worker). */
export default function InstallTab() {
  const link = location.origin;
  const [img, setImg] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => { QRCode.toDataURL(link, { width: 720, margin: 2 }).then(setImg); }, [link]);

  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* clipboard unavailable */ }
  };

  return (
    <div className="card qr">
      <h2>התקנת האפליקציה בטלפון</h2>
      {img ? <img src={img} alt="QR התקנה" /> : <p>יוצר קוד…</p>}
      <div className="linktxt" dir="ltr">{link}</div>
      <div className="row noprint">
        <Button onClick={copy}>{copied ? "הועתק ✓" : "העתק קישור"}</Button>
        <Button variant="secondary" onClick={() => window.print()} disabled={!img}>הדפס</Button>
      </div>
      <div className="muted">
        <p><strong>Android:</strong> לסרוק את הקוד, ב-Chrome ללחוץ "התקן עכשיו" (או תפריט ⋮ ← "התקן אפליקציה").</p>
        <p><strong>iPhone:</strong> לפתוח את הקישור ב-<strong>Safari</strong>, ללחוץ על שיתוף ← "הוסף למסך הבית". בדפדפן אחר או בתוך WhatsApp ההתקנה לא עובדת.</p>
        <p>להצטרפות עובד חדש יש להשתמש בקוד "QR הצטרפות" - הקוד הזה רק מתקין את האפליקציה.</p>
      </div>
    </div>
  );
}
