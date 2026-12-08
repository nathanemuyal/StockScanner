import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { onAuthStateChanged, type User } from "firebase/auth";
import { collection, doc, onSnapshot, runTransaction, serverTimestamp, updateDoc } from "firebase/firestore";
import { auth, db } from "../firebase";
import type { Area, AreaMode, SettingsConfig, UserDoc } from "../types";
import { isAreaTaken } from "../lib/areas";
import Screen from "../ui/Screen";
import Button from "../ui/Button";
import { Notice } from "../ui/Notice";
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
  const [areaMode, setAreaMode] = useState<AreaMode>("assigned");
  const [areas, setAreas] = useState<Area[]>([]);
  const [err, setErr] = useState<string | null>(null);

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

  useEffect(() => {
    if (!uid) return;
    return onSnapshot(doc(db, "config", "settings"), (s) =>
      setAreaMode(((s.data() as Partial<SettingsConfig> | undefined)?.areaMode) ?? "assigned"), () => undefined);
  }, [uid]);

  useEffect(() => {
    if (status !== "approved") return;
    return onSnapshot(collection(db, "areas"),
      (s) => setAreas(s.docs.map((d) => ({ id: d.id, ...d.data() } as Area)).sort((a, b) => a.name.localeCompare(b.name, "he"))),
      () => undefined);
  }, [status]);

  const claim = async (areaId: string) => {
    if (!uid) return;
    setErr(null);
    try {
      await runTransaction(db, async (tx) => {
        const aRef = doc(db, "areas", areaId);
        const a = await tx.get(aRef);
        const owner = a.data()?.assignedUid ?? null;
        if (!a.exists() || (owner && owner !== uid)) throw new Error("taken");
        tx.update(aRef, { assignedUid: uid });
        tx.update(doc(db, "users", uid), { areaId });
      });
    } catch (e) {
      setErr((e as Error).message === "taken" ? "האזור כבר נתפס על ידי עובד אחר" : "לא ניתן לבחור אזור כרגע");
    }
  };

  const release = async () => {
    if (!uid || !me?.areaId) return;
    setErr(null);
    const areaId = me.areaId;
    try {
      await runTransaction(db, async (tx) => {
        const aRef = doc(db, "areas", areaId);
        const a = await tx.get(aRef);
        if (a.data()?.assignedUid === uid) tx.update(aRef, { assignedUid: null });
        tx.update(doc(db, "users", uid), { areaId: null });
      });
    } catch { setErr("שחרור האזור נכשל"); }
  };

  const banner = !online && <div className="w-offline">אין חיבור - עובד במצב לא מקוון</div>;
  const wrap = (body: React.ReactNode) => <Screen title="ספירת מלאי">{banner}{body}</Screen>;

  if (user === undefined || me === undefined) return wrap(<p>טוען...</p>);
  if (!user || !me) return wrap(<Notice kind="info">יש לסרוק את קוד ה-QR שקיבלת מהמנהל כדי להצטרף. <Link to="/join">להצטרפות</Link></Notice>);
  if (me.status === "pending") return wrap(<Notice kind="info">שלום {me.name}, ממתין לאישור המנהל... המסך יתעדכן אוטומטית.</Notice>);
  if (me.status === "blocked") return wrap(<Notice kind="error">הגישה שלך נחסמה. פנה למנהל.</Notice>);

  const myArea = areas.find((a) => a.id === me.areaId) ?? null;
  if (me.areaId && (myArea || areas.length === 0)) {
    return (
      <>
        {banner}
        <PendingWrites uid={me.uid} />
        <Counting me={me} area={myArea} onRelease={areaMode === "self" ? release : undefined} />
      </>
    );
  }

  return wrap(
    <>
      {err && <Notice kind="error">{err}</Notice>}
      {areaMode === "assigned" ? (
        <Notice kind="info">ממתין לשיוך אזור מהמנהל...</Notice>
      ) : (
        <>
          <h2 style={{ margin: 0 }}>בחר אזור</h2>
          {areas.length === 0 && <p className="muted">אין אזורים עדיין.</p>}
          <ul className="w-list">
            {areas.map((a) => {
              const taken = isAreaTaken(a, me.uid);
              return (
                <li key={a.id}>
                  <Button block variant="secondary" disabled={taken} onClick={() => claim(a.id)}>
                    {a.name}{taken ? " (תפוס)" : ""}
                  </Button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </>,
  );
}
