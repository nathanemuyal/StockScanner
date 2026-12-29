import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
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
import PendingWrites from "./PendingWrites";
import { SHELF_MAX_SKUS } from "../lib/anomalies";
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
 * Admins land in the panel right away. An email account is always an admin's; a worker the owner promoted is looked up
 * in config/admins (denied for everyone else) in the background, so plain workers never wait for it.
 */
function useIsAdmin(user: User | null | undefined) {
  const [adminUid, setAdminUid] = useState<string | null>(null);
  useEffect(() => {
    if (!user?.isAnonymous) return;
    let live = true;
    getDoc(doc(db, "config", "admins"))
      .then((s) => { if (live && s.data()?.uids?.includes(user.uid)) setAdminUid(user.uid); })
      .catch(() => undefined); // not an admin: permission denied
    return () => { live = false; };
  }, [user]);
  return !!user && (!user.isAnonymous || adminUid === user.uid);
}

export default function WorkerHome() {
  const online = useOnline();
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [me, setMe] = useState<UserDoc | null | undefined>(undefined);

  useEffect(() => onAuthStateChanged(auth, setUser), []);
  const isAdmin = useIsAdmin(user);
  // set by the panel's "לעבודה" button: a promoted worker who chose to count stays here
  const toWork = (useLocation().state as { work?: boolean } | null)?.work === true;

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

  // the admin's answer after a hold. `at` is empty until the server has the hold, so a refused one is not taken for an answer
  const lastHold = useRef<string | null>(null);
  const [answer, setAnswer] = useState<{ location: string; kept: boolean } | null>(null);
  useEffect(() => {
    if (!me) return;
    if (me.hold) { if (me.hold.at) lastHold.current = me.hold.location; setAnswer(null); return; }
    if (lastHold.current) setAnswer({ location: lastHold.current, kept: !!me.allowedShelves?.includes(lastHold.current) });
    lastHold.current = null;
  }, [me]);

  if (isAdmin && !(user?.isAnonymous && toWork)) return <Navigate to="/admin" replace />;

  const banner = <>
    {!online && <div className="w-offline">אין חיבור - עובד במצב לא מקוון</div>}
    {isAdmin && <div className="w-to-admin"><Link to="/admin">חזרה לניהול</Link></div>}
  </>;
  const wrap = (body: React.ReactNode) => <Screen title="ספירת מלאי">{banner}<InstallPrompt />{body}</Screen>;

  if (user === undefined || me === undefined) return wrap(<Loading />);
  if (!user || !me) return wrap(<>
    <Notice kind="info">יש לסרוק את קוד ה-QR שקיבלת מהמנהל כדי להצטרף. <Link to="/join">להצטרפות</Link></Notice>
    <JoinScan />
  </>);
  if (me.status === "pending") return wrap(<Notice kind="info">שלום {me.name}, ממתין לאישור המנהל... המסך יתעדכן אוטומטית.</Notice>);
  if (me.status === "blocked") return wrap(<Notice kind="error">הגישה שלך נחסמה. פנה למנהל.</Notice>);

  if (me.hold) return wrap(<>
    <PendingWrites uid={me.uid} />
    <div className="card w-hold" role="alert">
      <div className="w-hold-icon" aria-hidden="true">✋</div>
      <h2>יש להמתין למנהל המערכת</h2>
      <p>נספרו יותר מ-{SHELF_MAX_SKUS} מקטים במדף <b dir="ltr">{me.hold.location}</b>, ולכן הספירה נעצרה עד שהמנהל יחליט איך להמשיך.</p>
      <p className="muted">{me.hold.at ? "ההתראה נשלחה למנהל. המסך ייפתח לבד אחרי ההחלטה." : "ההתראה תישלח למנהל ברגע שיהיה חיבור."}</p>
    </div>
  </>);

  return (
    <>
      {banner}
      {answer && (
        <div className="w-answer">
          <Notice kind={answer.kept ? "success" : "warning"}>
            {answer.kept
              ? <>המנהל אישר את הספירה במדף <b dir="ltr">{answer.location}</b>. אפשר להמשיך.</>
              : <>המנהל מחק את הספירה שלך במדף <b dir="ltr">{answer.location}</b>. יש לספור אותו מחדש.</>}
            <div style={{ marginTop: 8 }}><Button variant="secondary" onClick={() => setAnswer(null)}>הבנתי</Button></div>
          </Notice>
        </div>
      )}
      <PendingWrites uid={me.uid} />
      <Counting me={me} area={null} lockFinished watchShelves />
    </>
  );
}
