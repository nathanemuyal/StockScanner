import { useState } from "react";
import { useNavigate } from "react-router-dom";
import Button from "../ui/Button";
import { Notice } from "../ui/Notice";
import Scanner from "./Scanner";
import { joinTokenFromQr } from "./logic";

/** "Scan the join QR with the camera, right here in the app": opens the scanner and continues to /join. */
export default function JoinScan() {
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const onResult = (value: string) => {
    const t = joinTokenFromQr(value);
    setOpen(false);
    if (!t) { setErr("הקוד שנסרק אינו קוד הצטרפות. בקש מהמנהל את קוד ה-QR להצטרפות."); return; }
    setErr(null);
    nav(`/join?t=${encodeURIComponent(t)}`);
  };

  return (
    <>
      {err && <Notice kind="error">{err}</Notice>}
      <Button block onClick={() => { setErr(null); setOpen(true); }}>📷 סרוק קוד QR להצטרפות</Button>
      {open && <Scanner title="סרוק את קוד ההצטרפות של המנהל" mode="location" onResult={onResult} onClose={() => setOpen(false)} />}
    </>
  );
}
