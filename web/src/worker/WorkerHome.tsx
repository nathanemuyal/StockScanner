import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { onAuthStateChanged, type User } from "firebase/auth";
import { doc, getDoc, onSnapshot, serverTimestamp, updateDoc } from "firebase/firestore";
import { auth, db } from "../firebase";
import type { UserDoc } from "../types";
import Screen, { Loading } from "../ui/Screen";
import { Notice } from "../ui/Notice";
import Button from "../ui/Button";
import InstallPrompt from "../ui/InstallPrompt";
import JoinScan from "./JoinScan";
import Counting from "./Counting";
import SafetyNotice from "./SafetyNotice";
import { useCopies } from "./safetyCopies";
import PendingWrites, { hadUnsent } from "./PendingWrites";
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

/**
 * Admins land in the panel right away and count from its "ספירה" tab. An email account is always an admin's; a worker the owner promoted is looked up
 * in config/admins (denied for everyone else) in the background, so plain workers never wait for it, and again when `flag` (users/{uid}.admin) changes.
 */
function useIsAdmin(user: User | null | undefined, flag: boolean) {
  const [adminUid, setAdminUid] = useState<string | null>(null);
  useEffect(() => {
    if (!user?.isAnonymous) return;
    let live = true;
    getDoc(doc(db, "config", "admins"))
      .then((s) => { if (live) setAdminUid(s.data()?.uids?.includes(user.uid) ? user.uid : null); })
      .catch(() => { if (live) setAdminUid(null); }); // not an admin: permission denied
    return () => { live = false; };
  }, [user, flag]);
  return !!user && (!user.isAnonymous || adminUid === user.uid);
}

export default function WorkerHome() {
  const online = useOnline();
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [me, setMe] = useState<UserDoc | null | undefined>(undefined);

  useEffect(() => onAuthStateChanged(auth, setUser), []);
  const isAdmin = useIsAdmin(user, !!me?.admin);
  const [busy, setBusy] = useState(false); // in the middle of a product: the panel waits until it is saved
  const nav = useNavigate();
  const demoted = (useLocation().state as { demoted?: boolean } | null)?.demoted === true;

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

  const copies = useCopies(me?.uid ?? "");

  if (isAdmin && !busy) return <Navigate to="/admin" replace />;

  const banner = !online && <div className="w-offline">אין חיבור - עובד במצב לא מקוון</div>;
  const wrap = (body: React.ReactNode) => <Screen title="ספירת מלאי">{banner}<InstallPrompt />{body}</Screen>;

  if (user === undefined || me === undefined) return wrap(<Loading />);
  if (!user || !me) return wrap(<>
    <Notice kind="info">יש לסרוק את קוד ה-QR שקיבלת מהמנהל כדי להצטרף. <Link to="/join">להצטרפות</Link></Notice>
    <JoinScan />
  </>);
  if (me.status === "pending") return wrap(<Notice kind="info">שלום {me.name}, ממתין לאישור המנהל... המסך יתעדכן אוטומטית.</Notice>);
  if (me.status === "blocked") return wrap(<>
    <Notice kind="error">הגישה שלך נחסמה. פנה למנהל.</Notice>
    {!copies.length && hadUnsent(me.uid) && <Notice kind="warning">ייתכן שספירות שעוד לא נשלחו מהטלפון הזה לא נקלטו. עדכן את המנהל.</Notice>}
    <SafetyNotice uid={me.uid} areaId={me.areaId} canSend={false} />
  </>);

  return (
    <>
      {banner}
      {isAdmin && <div className="w-answer"><Notice kind="info">הפכת למנהל. פאנל הניהול ייפתח אחרי שתשמור את המוצר.</Notice></div>}
      {demoted && !isAdmin && (
        <div className="w-answer">
          <Notice kind="info">אתה עכשיו עובד. אפשר להמשיך לספור.
            <div style={{ marginTop: 8 }}><Button variant="secondary" onClick={() => nav("/", { replace: true })}>הבנתי</Button></div>
          </Notice>
        </div>
      )}
      <PendingWrites uid={me.uid} />
      <SafetyNotice uid={me.uid} areaId={me.areaId} />
      <Counting me={me} area={null} lockFinished watchShelves onBusy={setBusy} />
    </>
  );
}
