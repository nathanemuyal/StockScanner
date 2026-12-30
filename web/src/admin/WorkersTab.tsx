import { useEffect, useState } from "react";
import { arrayRemove, arrayUnion, collection, deleteField, doc, getDocs, onSnapshot, query, serverTimestamp, where, writeBatch, type WriteBatch } from "firebase/firestore";
import { auth, db } from "../firebase";
import Button from "../ui/Button";
import { Notice } from "../ui/Notice";
import { errorText } from "../lib/quota";
import type { UserDoc, UserStatus } from "../types";
import { useAreas, useCountTotals, useUsers } from "./hooks";
import { fmtTime, sortUsers } from "./logic";
import WorkerCounts from "./WorkerCounts";

export default function WorkersTab() {
  const users = useUsers(), areas = useAreas();
  // this is the tab the panel opens on: reading all the counts here cost thousands of reads a day
  const totals = useCountTotals(users.map((u) => u.uid).sort());
  const [err, setErr] = useState("");
  const run = async (f: () => Promise<unknown>) => { setErr(""); try { await f(); } catch (e) { setErr(errorText(e)); } };

  // config/admins: only the owner may change it (rules), so only the owner sees the promote buttons.
  const [adminUids, setAdminUids] = useState<string[]>([]);
  const [owner, setOwner] = useState<string | null>(null);
  useEffect(() => onSnapshot(doc(db, "config", "admins"), (s) => {
    const d = s.data() as { uids?: string[]; owner?: string } | undefined;
    setAdminUids(d?.uids ?? []); setOwner(d?.owner ?? d?.uids?.[0] ?? null);
  }, () => undefined), []);
  const isOwner = !!owner && auth.currentUser?.uid === owner;

  const makeAdmin = (u: UserDoc) => confirm(
    `להפוך את ${u.name} למנהל?\n\nפאנל הניהול ייפתח אצלו לבד, בטלפון שבו הוא רשום כעובד, בלי אימייל וסיסמה. האזור שלו יתפנה. ` +
    `ההרשאה קשורה לדפדפן של הטלפון הזה: מי שמחזיק אותו פתוח מקבל גישת ניהול, ומחיקת נתוני הדפדפן מבטלת אותה.`,
  ) && run(async () => {
    const b = writeBatch(db);
    b.update(doc(db, "config", "admins"), {
      uids: arrayUnion(u.uid), [`members.${u.uid}`]: { email: `${u.name} (עובד, ${u.phone})`, addedAt: serverTimestamp() },
    });
    b.update(doc(db, "users", u.uid), { admin: true, areaId: null });
    if (u.areaId) b.update(doc(db, "areas", u.areaId), { assignedUid: null });
    await b.commit();
  });
  const removeAdmin = (u: UserDoc) => confirm(`להסיר את ${u.name} מהמנהלים? הוא יחזור למסך העובד.`) && run(async () => {
    const b = writeBatch(db);
    dropAdmin(b, u);
    b.update(doc(db, "users", u.uid), { admin: deleteField() });
    await b.commit();
  });

  // The admin list is separate from the worker list: blocking or deleting a promoted worker must also take them off
  // config/admins (owner only, by the rules), in the same batch, or they would keep full admin access.
  const isAdminUid = (u: UserDoc) => adminUids.includes(u.uid);
  const dropAdmin = (b: WriteBatch, u: UserDoc) => {
    if (isAdminUid(u)) b.update(doc(db, "config", "admins"), { uids: arrayRemove(u.uid), [`members.${u.uid}`]: deleteField() });
  };

  /** Someone who will not come back to finish a shelf must not keep it locked for the others. */
  const freeShelves = async (b: WriteBatch, u: UserDoc) =>
    (await getDocs(query(collection(db, "shelfLocks"), where("uid", "==", u.uid)))).forEach((d) => { b.delete(d.ref); });

  const block = (u: UserDoc) => confirm(
    `לחסום את ${u.name}?\n\nהוא לא יוכל לספור, והמדף שהוא סופר בו יתפנה. ספירות שנשמרו יישארו. ` +
    `ספירות שעוד לא נשלחו מהטלפון שלו כי אין לו חיבור לא ייקלטו.`,
  ) && setStatus(u, "blocked");
  const setStatus = (u: UserDoc, status: UserStatus) => run(async () => {
    const b = writeBatch(db);
    if (status === "blocked") { dropAdmin(b, u); await freeShelves(b, u); }
    b.update(doc(db, "users", u.uid), { status, ...(status === "blocked"
      ? { admin: deleteField(), blockedBy: auth.currentUser?.uid ?? "" } : { blockedBy: deleteField() }) });
    if (status === "blocked" && u.areaId) { b.update(doc(db, "users", u.uid), { areaId: null }); b.update(doc(db, "areas", u.areaId), { assignedUid: null }); }
    await b.commit();
  });
  const assign = (u: UserDoc, areaId: string) => run(async () => {
    const b = writeBatch(db);
    if (u.areaId) b.update(doc(db, "areas", u.areaId), { assignedUid: null });
    const target = areas.find((a) => a.id === areaId);
    if (target?.assignedUid && target.assignedUid !== u.uid) b.update(doc(db, "users", target.assignedUid), { areaId: null });
    if (areaId) b.update(doc(db, "areas", areaId), { assignedUid: u.uid });
    b.update(doc(db, "users", u.uid), { areaId: areaId || null });
    await b.commit();
  });
  const remove = (u: UserDoc) => confirm(`למחוק את ${u.name}? הספירות שלו יישארו, והוא יוכל לבקש להצטרף שוב עם קוד ה-QR. כדי להרחיק אותו, חסום אותו במקום למחוק.`) && run(async () => {
    const b = writeBatch(db);
    if (u.areaId) b.update(doc(db, "areas", u.areaId), { assignedUid: null });
    dropAdmin(b, u);
    await freeShelves(b, u);
    b.delete(doc(db, "users", u.uid));
    await b.commit();
  });

  /** a worker who is also an admin can be blocked or deleted only by the owner (and the owner never) */
  const canRemove = (u: UserDoc) => (!isAdminUid(u) || (isOwner && u.uid !== owner)) && !ownerBlocked(u);
  /** blocked by the owner, and I am not the owner: hands off (the rules refuse it too) */
  const ownerBlocked = (u: UserDoc) => !isOwner && u.status === "blocked" && !!owner && u.blockedBy === owner;
  /** the same person may ask to join again from another phone or browser */
  const blockedPhone = (u: UserDoc) => u.status === "pending" && users.some((x) => x.uid !== u.uid && x.status === "blocked" && x.phone === u.phone);

  const list = sortUsers(users);
  return (
    <>
      {err && <Notice kind="error">{err}</Notice>}
      {!list.length && <div className="empty">אין עובדים עדיין.<br />הציגו את קוד ההצטרפות בלשונית "QR הצטרפות".</div>}
      {list.map((u) => (
        <div className="card" key={u.uid} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div className="row spread">
            <h3>{u.name}{adminUids.includes(u.uid) && " 🔑"}</h3>
            <span className={`badge ${u.status}`}>{{ pending: "ממתין", approved: "מאושר", blocked: "חסום" }[u.status]}</span>
          </div>
          <div className="muted">
            <a href={`tel:${u.phone}`}>{u.phone}</a> · נראה: {fmtTime(u.lastSeen)} · ספירות: {totals[u.uid] ?? "…"}
          </div>
          {u.hold && <Notice kind="warning">✋ נעצר במדף <b dir="ltr">{u.hold.location}</b> וממתין להחלטה בלשונית "חריגים".{isOwner && !isAdminUid(u) && " אפשר להפוך אותו למנהל רק אחרי ההחלטה."}</Notice>}
          {blockedPhone(u) && <Notice kind="error">מספר הטלפון הזה שייך לעובד חסום. בדוק לפני שאתה מאשר.</Notice>}
          {ownerBlocked(u) && <div className="muted">נחסם על ידי המנהל הראשי. רק הוא יכול לבטל את החסימה.</div>}
          <div className="row">
            {u.status === "pending" && <Button className="sm" onClick={() => setStatus(u, "approved")}>אשר</Button>}
            {u.status === "pending" && <Button className="sm" variant="danger" onClick={() => block(u)}>חסום</Button>}
            {u.status === "approved" && (
              <>
                <select className="grow" aria-label="אזור" value={u.areaId ?? ""} onChange={(e) => assign(u, e.target.value)}>
                  <option value="">ללא אזור</option>
                  {areas.map((a) => <option key={a.id} value={a.id}>{a.name}{a.assignedUid && a.assignedUid !== u.uid ? " (תפוס)" : ""}</option>)}
                </select>
                {canRemove(u) && <Button className="sm" variant="secondary" onClick={() => block(u)}>חסום</Button>}
              </>
            )}
            {u.status === "blocked" && !ownerBlocked(u) && <Button className="sm" variant="secondary" onClick={() => setStatus(u, "approved")}>בטל חסימה</Button>}
            {isOwner && u.uid !== owner && (isAdminUid(u)
              ? <Button className="sm" variant="secondary" onClick={() => removeAdmin(u)}>הסר ממנהלים</Button>
              : u.status === "approved" && !u.hold && <Button className="sm" variant="secondary" onClick={() => makeAdmin(u)}>הפוך למנהל</Button>)}
            {canRemove(u) && <Button className="sm" variant="danger" onClick={() => remove(u)}>מחק</Button>}
          </div>
          {isOwner && <WorkerCounts user={u} total={totals[u.uid]} />}
        </div>
      ))}
    </>
  );
}

