import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { onAuthStateChanged, type User } from "firebase/auth";
import { doc, onSnapshot, serverTimestamp, updateDoc } from "firebase/firestore";
import { auth, db } from "../firebase";
import type { UserDoc } from "../types";
import Screen, { Loading } from "../ui/Screen";
import { Notice } from "../ui/Notice";
import InstallPrompt from "../ui/InstallPrompt";
import JoinScan from "./JoinScan";
import Counting from "./Counting";
import PendingWrites from "./PendingWrites";
import "./worker.css";

function useOnline() {
  const [on, setOn] = useState(navigator.onLine);
  useEffect(() => {
    const f = () => setOn(navigator.onLine);
    window.addEventListener("online", f);
    window.addEventListener("offline", f);
    return () => { window.removeEventListener("online", f); window.removeEventListener("offline", f); };
  }, []);
  return on;
}

export default function WorkerHome() {
  const online = useOnline();
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [me, setMe] = useState<UserDoc | null | undefined>(undefined);

  useEffect(() => onAuthStateChanged(auth, setUser), []);

  const uid = user?.uid;
  const status = me?.status;

  useEffect(() => {
    if (!uid) { setMe(user === null ? null : undefined); return; }
    return onSnapshot(doc(db, "users", uid), (s) => setMe(s.exists() ? ({ uid, ...s.data() } as UserDoc) : null),
      () => setMe(null));
  }, [uid, user]);

  useEffect(() => {
    if (!uid || !me) return;
    updateDoc(doc(db, "users", uid), { lastSeen: serverTimestamp() }).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid, !!me]);

  const banner = !online && <div className="w-offline">אין חיבור - עובד במצב לא מקוון</div>;
  const wrap = (body: React.ReactNode) => <Screen title="ספירת מלאי">{banner}<InstallPrompt />{body}</Screen>;

  if (user === undefined || me === undefined) return wrap(<Loading />);
  if (!user || !me) return wrap(<>
    <Notice kind="info">יש לסרוק את קוד ה-QR שקיבלת מהמנהל כדי להצטרף. <Link to="/join">להצטרפות</Link></Notice>
    <JoinScan />
  </>);
  if (me.status === "pending") return wrap(<Notice kind="info">שלום {me.name}, ממתין לאישור המנהל... המסך יתעדכן אוטומטית.</Notice>);
  if (me.status === "blocked") return wrap(<Notice kind="error">הגישה שלך נחסמה. פנה למנהל.</Notice>);

  return (
    <>
      {banner}
      <PendingWrites uid={me.uid} />
      <Counting me={me} area={null} lockFinished />
    </>
  );
}
