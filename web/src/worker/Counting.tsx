import { useEffect, useMemo, useRef, useState } from "react";
import { collection, deleteDoc, doc, onSnapshot, query, serverTimestamp, setDoc, where } from "firebase/firestore";
import { db } from "../firebase";
import type { Area, CountDoc, Product, UnknownItem, UserDoc } from "../types";
import { aliasData, aliasRef, defineBarcode, loadCatalog, refreshCatalog, watchAliases, type Catalog } from "../lib/catalog";
import { findProduct } from "../lib/codeMatch";
import { locationInArea } from "../lib/areas";
import { compressPhoto } from "../lib/photo";
import { Link } from "react-router-dom";
import Screen, { Loading } from "../ui/Screen";
import Button from "../ui/Button";
import { Notice, Toast } from "../ui/Notice";
import Scanner from "./Scanner";
import QuantityForm, { useQuantity } from "./QuantityForm";
import { buildCountData, countId, legacyCountId, nameNoteFields, type CountQuantity } from "../lib/counts";
import { QUOTA_MSG } from "../lib/quota";
import { TYPE_UNITS } from "../lib/quantity";
import { LOCKED_LOCATION_MSG, finishedLocations, locationAccess, normLocation } from "./logic";
import { useShelfLock } from "./shelfLock";
import { reportAnomalies } from "./anomaly";
import { checkSave } from "../lib/anomalies";
import "./worker.css";

type Mode = "idle" | "scanLoc" | "scanProd" | "search" | "qty";

interface Props {
  me: UserDoc; area: Area | null; onRelease?: () => void;
  /** admin: an unknown barcode can be tied to a מקט right here instead of going to the "לא מוכרים" queue */
  canDefine?: boolean;
  /** told when a product is being filled in, so that the screen is not replaced meanwhile */
  onBusy?: (busy: boolean) => void;
  /**
   * worker: a location they finished is locked — no list of what they counted there, no going back by typing or
   * tapping; only scanning its QR again lets them in, to count again (earlier counts stay hidden, the last count wins).
   * The admin's own counting screen leaves this off.
   */
  lockFinished?: boolean;
  /** worker: too many מקטים on a shelf stop the worker and alert the admins (lib/anomalies.ts) */
  watchShelves?: boolean;
}

/** Back at a finished location through its QR: what was counted on this visit (the earlier figures are not shown). */
interface Revisit { location: string; added: { id: string; label: string; quantity: number }[] }

export default function Counting({ me, area, onRelease, canDefine, lockFinished, watchShelves, onBusy }: Props) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [loadErr, setLoadErr] = useState(false);
  // Remember the active location on this phone, so closing the app mid-shelf doesn't lose it.
  const locKey = `activeLocation:${me.uid}:${me.areaId ?? ""}`;
  const [location, setLocationState] = useState<string | null>(() => {
    try { const v = localStorage.getItem(locKey); return v ? normLocation(v) : null; } catch { return null; }
  });
  const revisitKey = `revisitLocation:${me.uid}:${me.areaId ?? ""}`;
  const [revisit, setRevisitState] = useState<Revisit | null>(() => {
    try {
      const r = JSON.parse(localStorage.getItem(revisitKey) ?? "null") as Revisit | null;
      return r && r.location === location ? r : null;
    } catch { return null; }
  });
  const setRevisit = (r: Revisit | null) => {
    setRevisitState(r);
    try { if (r) localStorage.setItem(revisitKey, JSON.stringify(r)); else localStorage.removeItem(revisitKey); } catch { /* storage unavailable */ }
  };
  const setLocation = (v: string | null, again = false) => {
    setLocationState(v);
    setRevisit(v && again ? { location: v, added: [] } : null);
    try { if (v) localStorage.setItem(locKey, v); else localStorage.removeItem(locKey); } catch { /* storage unavailable */ }
  };
  /** this worker is back at a location they had finished: a new count replaces the earlier one, which stays hidden */
  const recount = !!lockFinished && !!revisit && revisit.location === location;
  const [pendingLoc, setPendingLoc] = useState<{ loc: string; again: boolean } | null>(null); // outside-area warning
  const [locked, setLocked] = useState<string | null>(null); // typed a finished location
  const [mode, setMode] = useState<Mode>("idle");
  const lock = useShelfLock(location, me.uid, me.name);
  /** the shelf is not mine to count on right now: someone else is there, or the check is still running */
  const shelfBlocked = lock.state.kind === "checking" || lock.state.kind === "taken" || lock.state.kind === "released";
  const [product, setProduct] = useState<Product | null>(null);
  const [barcode, setBarcode] = useState(""); // the code actually scanned: the row is keyed by it, like Android
  const [counts, setCounts] = useState<(CountDoc & { id: string })[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [notFound, setNotFound] = useState<string | null>(null);
  /** the worker found no barcode on the product: the photo form is open */
  const [photoReq, setPhotoReq] = useState(false);
  /** A code not in the catalog that is one or two characters off a catalog code: maybe a misread. */
  const [text, setText] = useState("");
  const [openUnknown, setOpenUnknown] = useState<UnknownItem[]>([]);

  useEffect(() => {
    loadCatalog().then(setCatalog).catch(() => setLoadErr(true));
  }, []);

  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 2500);
    return () => clearTimeout(t);
  }, [msg]);

  useEffect(() => {
    if (!location) { setCounts([]); return; }
    return onSnapshot(query(collection(db, "counts"), where("location", "==", location)),
      (s) => {
        setCounts(s.docs.map((d) => ({ id: d.id, ...(d.data() as CountDoc) }))
          .sort((a, b) => (b.updatedAt?.toMillis() ?? Infinity) - (a.updatedAt?.toMillis() ?? Infinity)));
      },
      () => setMsg("שגיאה בטעינת הספירות"));
  }, [location]);

  useEffect(() => {
    return onSnapshot(query(collection(db, "unknownItems"), where("uid", "==", me.uid), where("status", "==", "open")),
      (s) => setOpenUnknown(s.docs.map((d) => d.data() as UnknownItem)), () => undefined);
  }, [me.uid]);
  // Every listener here costs one Firestore read per matching change on every phone, out of 50,000 free a day: listen
  // only to this worker's own rows and to the open shelf, never to the whole team's counts.
  // every location this worker has counted in, newest first (workers: finished ones are locked)
  const [myCounts, setMyCounts] = useState<CountDoc[]>([]);
  const [myCountsReady, setMyCountsReady] = useState(false);
  useEffect(() => {
    return onSnapshot(query(collection(db, "counts"), where("uid", "==", me.uid)),
      (s) => { setMyCounts(s.docs.map((d) => d.data({ serverTimestamps: "estimate" }) as CountDoc)); setMyCountsReady(true); }, () => undefined);
  }, [me.uid]);
  /** this visit's counts that still exist: an admin may have deleted the shelf's count meanwhile */
  const visited = useMemo(() => (revisit?.added ?? []).filter((a) => counts.some((c) => c.id === a.id)), [revisit, counts]);
  const mySkus = useMemo(() => new Set(myCounts.map((c) => c.sku)).size, [myCounts]);
  const finished = useMemo(() => finishedLocations(myCounts, location), [myCounts, location]);
  const myLocations = useMemo(() => {
    const m = new Map<string, { location: string; skus: Set<string>; last: number }>();
    for (const c of myCounts) {
      const e = m.get(c.location) ?? { location: c.location, skus: new Set<string>(), last: 0 };
      e.skus.add(c.sku);
      e.last = Math.max(e.last, c.updatedAt?.toMillis() ?? Date.now());
      m.set(c.location, e);
    }
    return [...m.values()].sort((a, b) => b.last - a.last);
  }, [myCounts]);
  const pendingHere = useMemo(() => openUnknown.filter((u) => u.location === location).length, [openUnknown, location]);

  const sendUnknown = (barcode: string, description: string, quantity: CountQuantity, photo: string) => {
    if (!location || shelfBlocked) return;
    lock.touch();
    const item: Omit<UnknownItem, "createdAt"> = {
      barcode, photo, description, ...quantity, location, areaId: me.areaId, uid: me.uid, userName: me.name, status: "open",
    };
    // offline-safe: do not await the server ack
    setDoc(doc(collection(db, "unknownItems")), { ...item, createdAt: serverTimestamp() })
      .catch(() => setMsg("השליחה למנהל נכשלה"));
    setNotFound(null);
    setPhotoReq(false);
    setMsg("נשלח למנהל");
    setMode("idle");
  };

  const filling = mode === "qty" || notFound !== null || photoReq;
  useEffect(() => { onBusy?.(filling); }, [filling, onBusy]);

  // the area was changed while counting: the active shelf stays, under the new area
  const keptUnder = useRef(locKey);
  useEffect(() => {
    if (keptUnder.current === locKey) return;
    try { localStorage.removeItem(keptUnder.current); if (location) localStorage.setItem(locKey, location); } catch { /* storage unavailable */ }
    keptUnder.current = locKey;
  }, [locKey, location]);

  const loaded = catalog !== null;
  useEffect(() => (loaded ? watchAliases(setCatalog) : undefined), [loaded]);

  /** Admin: tie the unknown code to a מקט of the catalog, then count it straight away. */
  const defineAndCount = (code: string, sku: string): string | null => {
    if (!catalog) return "הקטלוג לא נטען";
    const r = defineBarcode(catalog, code, sku);
    if (!r.ok) return r.error;
    // offline-safe: the catalog is updated locally now, the write syncs when online
    setDoc(aliasRef(code), aliasData(code, r.product.sku))
      .catch(() => setMsg("שמירת השיוך נכשלה"));
    setCatalog(r.catalog);
    setMsg(`הברקוד שויך למקט ${r.product.sku}`);
    pick(r.product, code);
    return null;
  };

  const existing = useMemo(
    () => {
      if (!product || !location) return undefined;
      const id = countId(location, product.sku, barcode);
      return counts.find((c) => c.id === id)
        // doc written before the per-barcode id: same row when its barcode matches
        ?? counts.find((c) => c.id === legacyCountId(location, product.sku) && (c.barcode ?? "") === barcode);
    },
    [counts, product, location, barcode],
  );

  /** viaQr: the shelf's QR was scanned (proof of being there); otherwise the location was typed or picked. */
  const onLocation = (raw: string, viaQr = false) => {
    const v = normLocation(raw);
    setMode("idle");
    setLocked(null);
    let again = false;
    if (lockFinished) {
      // until the worker's own counts are loaded we cannot tell a finished location: a typed one waits
      if (!viaQr && !myCountsReady) { setMsg("רגע, טוען…"); return; }
      const access = locationAccess(v, finished, viaQr);
      if (access === "locked") { setLocked(v); return; }
      again = access === "revisit";
    }
    if (!locationInArea(v, area)) setPendingLoc({ loc: v, again }); else setLocation(v, again);
  };
  const leaveLocation = () => { lock.release(); setLocation(null); setNotFound(null); setLocked(null); };

  const pick = (p: Product, code = p.barcode) => { setProduct(p); setBarcode(code); setNotFound(null); setMode("qty"); };

  /** Count the code if this catalog knows it; false when it does not. */
  const tryPick = (cat: Catalog | null, code: string): boolean => {
    // the same code in another spelling (UPC-A as 13 digits, a "]C1" prefix, zeros lost in Excel) counts under the
    // catalog's own spelling; a מקט counts under its primary barcode
    const hit = cat && findProduct(cat, code);
    if (hit) pick(hit.product, hit.barcode);
    return !!hit;
  };

  const onBarcode = (code: string) => {
    if (tryPick(catalog, code)) return;
    // close the previous unknown barcode now, not after the lookup: what is filled in it meanwhile would be lost
    setNotFound(null);
    setMode("idle");
    // the owner may have added this מקט by hand (or linked this barcode) since the catalog was loaded: re-read the
    // additions made since then (the Excel chunks stay cached) before calling the code unknown
    refreshCatalog()
      .then((fresh) => { setCatalog(fresh); return tryPick(fresh, code); })
      .catch(() => false)
      // unknown code: a worker sends it to the admin, the admin links it to a מקט himself (no guessing from similar codes)
      .then((found) => { if (!found) setNotFound(code); });
  };

  const results = useMemo(() => {
    const q = text.trim().toLowerCase();
    if (!catalog || q.length < 2) return [];
    const words = q.split(/\s+/);
    return catalog.list
      .filter((p) => {
        const hay = `${p.sku} ${p.barcode} ${p.description}`.toLowerCase();
        return words.every((w) => hay.includes(w));
      })
      .slice(0, 30);
  }, [catalog, text]);

  const save = async (q: CountQuantity, nameNote: string) => {
    if (!product || !location || shelfBlocked) return;
    lock.touch();
    // one row per product on a shelf: whoever counts it last sets the quantity, nothing is added up
    if (recount && revisit) {
      const id = countId(location, product.sku, barcode);
      setRevisit({ ...revisit, added: [...visited.filter((a) => a.id !== id),
        { id, label: `${product.description || product.sku} · ${product.sku}`, quantity: q.quantity }] });
    }
    const data = buildCountData({
      sku: product.sku, barcode, description: product.description, location,
      areaId: me.areaId, uid: me.uid, userName: me.name,
      // on a recount the earlier suggestion is not shown, so leaving the field empty does not remove it
      ...nameNoteFields(nameNote || (recount ? existing?.nameNote ?? "" : ""), me.name, existing),
    }, q, existing?.createdAt);
    // offline, setDoc resolves only on server ack: do not block the UI on it
    setDoc(doc(db, "counts", countId(location, product.sku, barcode)), data)
      .catch(() => setMsg("השמירה נכשלה"));
    if (existing && existing.id !== countId(location, product.sku, barcode)) deleteDoc(doc(db, "counts", existing.id)).catch(() => undefined);
    setMsg("נשמר");
    if (watchShelves) {
      // both listeners: right after opening the app one of them may still be loading
      const mine = [...myCounts, ...counts.filter((c) => c.uid === me.uid)];
      const check = checkSave(mine, location, product.sku, me.allowedShelves);
      if (check.hold || check.streak) reportAnomalies(me, location, check).catch(() => setMsg("שליחת ההתראה למנהל נכשלה"));
    }
    setProduct(null);
    setText("");
    setMode("idle"); // the camera opens by itself only when moving on to the next shelf ("מיקום הבא")
  };

  const remove = (c: CountDoc & { id: string }) => {
    if (confirm(`למחוק את הספירה של ${c.description || c.sku}?`)) deleteDoc(doc(db, "counts", c.id)).catch(() => setMsg("המחיקה נכשלה"));
  };

  const edit = (c: CountDoc) => {
    setBarcode(c.barcode ?? "");
    setProduct(catalog?.bySku.get(c.sku) ?? { sku: c.sku, barcode: c.barcode, description: c.description, location: c.location, extra: {} });
    setMode("qty");
  };

  const header = <>{onRelease && <Button variant="secondary" onClick={onRelease}>שחרר אזור</Button>}<Link to="/tutorial">הדרכה</Link></>;

  if (loadErr) return <Screen title="ספירה"><Notice kind="error">טעינת הקטלוג נכשלה. בדוק חיבור ורענן.</Notice></Screen>;
  if (!catalog) return <Screen title="ספירה"><Loading>טוען קטלוג…</Loading></Screen>;
  if (catalog.list.length === 0) return <Screen title="ספירה"><Notice kind="warning">הקטלוג ריק. המנהל צריך להעלות קובץ Excel.</Notice></Screen>;

  return (
    <Screen title={area ? `אזור: ${area.name}` : "ספירה"} actions={header}>
      <div className="card w-item"><span>👋 שלום <b>{me.name}</b></span><span className="badge approved">ספרת {mySkus} מקטים</span></div>

      {locked && (
        <Notice kind="warning">
          <b dir="ltr">{locked}</b> — {LOCKED_LOCATION_MSG}
          <div className="w-row" style={{ marginTop: 8 }}>
            <Button onClick={() => { setLocked(null); setMode("scanLoc"); }}>סרוק QR של המיקום</Button>
            <Button variant="secondary" onClick={() => setLocked(null)}>ביטול</Button>
          </div>
        </Notice>
      )}
      {pendingLoc && (
        <Notice kind="warning">
          המיקום {pendingLoc.loc} מחוץ לאזור שלך. להמשיך בכל זאת?
          <div className="w-row" style={{ marginTop: 8 }}>
            <Button onClick={() => { setLocation(pendingLoc.loc, pendingLoc.again); setPendingLoc(null); }}>המשך</Button>
            <Button variant="secondary" onClick={() => setPendingLoc(null)}>ביטול</Button>
          </div>
        </Notice>
      )}
      {location && lock.state.kind === "taken" && (
        <Notice kind="error">
          🔒 המדף <b dir="ltr">{location}</b> נעול: {lock.state.by} סופר בו עכשיו. הוא ייפתח כשהספירה בו תסתיים.
          <div className="w-row" style={{ marginTop: 8 }}>
            <Button onClick={leaveLocation}>מדף אחר</Button>
            {canDefine && <Button variant="danger" onClick={() => {
              if (confirm("לשחרר את הנעילה ולעבור לספור במדף הזה?")) lock.free().catch(() => setMsg("שחרור הנעילה נכשל"));
            }}>שחרר נעילה</Button>}
          </div>
        </Notice>
      )}
      {location && lock.state.kind === "released" && (
        <Notice kind="warning">
          המנהל שחרר את המדף <b dir="ltr">{location}</b>.
          <div className="w-row" style={{ marginTop: 8 }}>
            <Button onClick={lock.retry}>המשך לספור כאן</Button>
            <Button variant="secondary" onClick={leaveLocation}>מדף אחר</Button>
          </div>
        </Notice>
      )}
      {location && lock.state.kind === "checking" && <Loading>בודק שהמדף פנוי…</Loading>}
      {location && lock.state.kind === "offline" && <Notice kind="warning">אין חיבור: אי אפשר לבדוק אם מישהו אחר סופר במדף הזה.</Notice>}
      {location && lock.state.kind === "quota" && <Notice kind="warning">{QUOTA_MSG}. אפשר להמשיך לספור: הספירות נשמרות בטלפון ונשלחות כשהשרת חוזר. עד אז אי אפשר לבדוק אם מישהו אחר סופר במדף הזה.</Notice>}
      {notFound && !shelfBlocked && (location
        ? canDefine
          ? <DefineForm barcode={notFound} catalog={catalog} onDefine={defineAndCount} onCancel={() => setNotFound(null)}
            onRescan={() => { setNotFound(null); setMode("scanProd"); }} />
          : <PhotoRequestForm key={notFound} barcode={notFound} onSend={(desc, qty, photo) => sendUnknown(notFound, desc, qty, photo)} onCancel={() => setNotFound(null)} />
        : <Notice kind="error">⚠️ ברקוד לא נמצא בקטלוג: {notFound}</Notice>)}

      {location && shelfBlocked ? null : mode === "qty" && product && location ? (
        <QuantityForm product={product} location={location} barcode={barcode} info={catalog.info.get(barcode)}
          existing={recount ? undefined : existing} recount={recount}
          onSave={save} onCancel={() => { setProduct(null); setMode("idle"); }}
          onRescan={() => { setProduct(null); setMode("scanProd"); }} />
      ) : !location ? (
        <>
          <Button block onClick={() => { setNotFound(null); setLocked(null); setMode("scanLoc"); }}>סרוק מיקום</Button>
          <ManualEntry label="או הקלד מיקום" onSubmit={onLocation} />
          <h3 style={{ margin: "6px 0 0" }}>המיקומים שלי ({myLocations.length})</h3>
          {myLocations.length === 0
            ? <div className="empty">עוד לא ספרתם באף מיקום.<br />סרקו מיקום כדי להתחיל.</div>
            : lockFinished ? (
              // finished = locked: only a "done" mark, no item details and no way back in from here
              <ul className="w-list">
                {myLocations.map((l) => (
                  <li key={l.location} className="card w-item">
                    <b className="w-loc-name">{l.location}</b><span className="badge approved">✓ נספר</span>
                  </li>
                ))}
              </ul>
            ) : (
              <ul className="w-list">
                {myLocations.map((l) => (
                  <li key={l.location}>
                    <button type="button" className="linkrow w-item" onClick={() => onLocation(l.location)}>
                      <span><b className="w-loc-name">{l.location}</b><br /><small className="muted">{l.skus.size === 1 ? "מקט אחד" : `${l.skus.size} מקטים`} · {new Date(l.last).toLocaleString("he-IL", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })}</small></span>
                      <span aria-hidden="true">›</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
        </>
      ) : (
        <>
          <div className="card w-location"><small className="muted">מיקום פעיל</small><div className="w-big">{location}</div>
            <div className="w-row" style={{ width: "100%" }}>
              <Button variant="secondary" onClick={leaveLocation}>סיים מיקום</Button>
              <Button onClick={() => { leaveLocation(); setMode("scanLoc"); }}>מיקום הבא ›</Button>
            </div>
            {lockFinished && !recount && <small className="muted">אחרי סיום המיקום ננעל: אפשר לספור בו שוב רק אחרי סריקת ה-QR שלו</small>}
          </div>
          <Button block onClick={() => { setNotFound(null); setMode("scanProd"); }}>סרוק מוצר</Button>
          <ManualEntry label="או הקלד ברקוד" onSubmit={onBarcode} />
          {photoReq
            ? <PhotoRequestForm onSend={(desc, qty, photo) => sendUnknown("", desc, qty, photo)} onCancel={() => setPhotoReq(false)} />
            : <Button block variant="secondary" onClick={() => { setNotFound(null); setPhotoReq(true); }}>📷 לא מוצא ברקוד — שלח תמונה למנהל</Button>}
          <label>חיפוש לפי מקט / תיאור
            <input value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          <ul className="w-list">
            {results.map((p) => (
              <li key={p.sku}><Button block variant="secondary" onClick={() => pick(p)}>{p.description || p.sku} · {p.sku}</Button></li>
            ))}
          </ul>
          {pendingHere > 0 && <Notice kind="warning">ממתינים למנהל ({pendingHere})</Notice>}
          {recount && revisit ? (<>
            <Notice kind="info">חזרת למיקום שכבר נספר: ספירה חדשה של מוצר תחליף את הקודמת. הספירה הקודמת לא מוצגת.</Notice>
            <h3 style={{ margin: 0 }}>נספרו בביקור הזה ({visited.length})</h3>
            {visited.length === 0 && <div className="empty">סרקו מוצר כדי לספור שוב.</div>}
            <ul className="w-list">
              {visited.map((a, i) => (
                <li key={i} className="card w-item"><div><b>{a.label}</b><br /><small>{a.quantity} יח'</small></div></li>
              ))}
            </ul>
          </>) : (<>
          <h3 style={{ margin: 0 }}>נספרו במיקום ({counts.length})</h3>
          {counts.length === 0 && <div className="empty">עוד לא נספרו מוצרים במיקום הזה.<br />סרקו מוצר כדי להתחיל.</div>}
          <ul className="w-list">
            {counts.map((c) => (
              <li key={c.id} className="card w-item">
                <div><b>{c.description || c.sku}</b><br /><small>{c.sku} · {c.quantity} יח' · {c.userName}</small></div>
                {c.uid === me.uid && (
                  <div className="w-row" style={{ flex: "none" }}>
                    <Button variant="secondary" onClick={() => edit(c)}>עריכה</Button>
                    <Button variant="danger" onClick={() => remove(c)}>מחק</Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          </>)}
        </>
      )}

      {mode === "scanLoc" && <Scanner title="סרוק QR של המדף" mode="location" onResult={(v, typed) => onLocation(v, !typed)} onClose={() => setMode("idle")} />}
      {mode === "scanProd" && !shelfBlocked && <Scanner title={`מיקום: ${location}`} mode="product" currentLocation={location} onResult={onBarcode} onClose={() => setMode("idle")} />}
      {msg && <Toast>{msg}</Toast>}
    </Screen>
  );
}

function ManualEntry({ label, onSubmit }: { label: string; onSubmit: (v: string) => void }) {
  const [v, setV] = useState("");
  return (
    <form className="w-row" onSubmit={(e) => { e.preventDefault(); if (v.trim()) { onSubmit(v.trim()); setV(""); } }}>
      <input className="w-input-ltr" placeholder={label} value={v} onChange={(e) => setV(e.target.value)} />
      <Button type="submit" variant="secondary" style={{ flex: "none" }}>אישור</Button>
    </form>
  );
}

/**
 * Send the admin a product the catalog does not know, always with a photo of it (+ optional note and quantity):
 * either its `barcode` is not in the catalog, or the worker found no barcode on it at all.
 */
function PhotoRequestForm({ barcode, onSend, onCancel }: {
  barcode?: string;
  onSend: (description: string, quantity: CountQuantity, photo: string) => void; onCancel: () => void;
}) {
  const [photo, setPhoto] = useState("");
  const [desc, setDesc] = useState("");
  const { fields, read } = useQuantity({ type: TYPE_UNITS, units: "1", content: "", pkgs: "", loose: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const q = read();
  const valid = typeof q !== "string" && q.quantity > 0 && !!photo && !busy;
  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true); setErr("");
    try { setPhoto(await compressPhoto(f)); } catch { setPhoto(""); setErr("לא הצלחתי לעבד את התמונה, נסה לצלם שוב"); }
    setBusy(false);
  };
  return (
    <form className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}
      onSubmit={(e) => { e.preventDefault(); if (valid) onSend(desc.trim(), q, photo); }}>
      <Notice kind="warning">{barcode
        ? <>ברקוד לא נמצא בקטלוג — צלם את המוצר ושלח למנהל<br /><b dir="ltr">{barcode}</b></>
        : "לא מצאת ברקוד? צלם את המוצר ושלח למנהל — הוא ישייך אותו למקט"}</Notice>
      <label>{photo ? "צלם שוב" : "צלם את המוצר"}
        <input type="file" accept="image/*" capture="environment" onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ""; }} />
      </label>
      {busy && <small className="muted">מעבד תמונה…</small>}
      {photo && <img src={photo} alt="תמונת המוצר" style={{ maxWidth: "100%", maxHeight: 240, borderRadius: 8, alignSelf: "center" }} />}
      {err && <Notice kind="error">{err}</Notice>}
      <label>תיאור (אופציונלי)<input value={desc} onChange={(e) => setDesc(e.target.value)} /></label>
      {fields}
      <div className="w-row">
        <Button type="submit" disabled={!valid}>שלח למנהל</Button>
        <Button type="button" variant="secondary" onClick={onCancel}>ביטול</Button>
      </div>
    </form>
  );
}

/** Admin: tie the unknown barcode to a מקט of the catalog — type it or pick a product. New מקטים are not allowed. */
function DefineForm({ barcode, catalog, onDefine, onCancel, onRescan }: {
  barcode: string; catalog: Catalog;
  onDefine: (code: string, sku: string) => string | null;
  onCancel: () => void; onRescan: () => void;
}) {
  const [sku, setSku] = useState("");
  const [find, setFind] = useState("");
  const [err, setErr] = useState("");
  const typed = sku.trim();
  const known = catalog.bySku.get(typed);
  const results = useMemo(() => {
    const words = find.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (find.trim().length < 2) return [];
    return catalog.list.filter((p) => { const h = `${p.sku} ${p.description}`.toLowerCase(); return words.every((w) => h.includes(w)); }).slice(0, 15);
  }, [catalog, find]);
  const submit = (s: string) => setErr(onDefine(barcode, s) ?? "");
  return (
    <form className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}
      onSubmit={(e) => { e.preventDefault(); if (known) submit(typed); }}>
      <Notice kind="warning">ברקוד לא נמצא בקטלוג — שייך אותו למקט מהקטלוג וספור<div className="w-code" dir="ltr">{barcode}</div></Notice>
      <label>מקט<input dir="ltr" value={sku} onChange={(e) => { setSku(e.target.value); setErr(""); }} autoFocus /></label>
      {typed && (known
        ? <small>מוצר: <b>{known.description || known.sku}</b> — הברקוד יתווסף אליו</small>
        : <small className="muted">המקט לא קיים בקטלוג</small>)}
      {err && <Notice kind="error">{err}</Notice>}
      <div className="w-row">
        <Button type="submit" disabled={!known}>שייך וספור</Button>
        <Button type="button" variant="secondary" onClick={onRescan}>סרוק שוב</Button>
        <Button type="button" variant="secondary" onClick={onCancel}>ביטול</Button>
      </div>
      <label>או חפש מוצר מהקטלוג (מקט / תיאור)<input value={find} onChange={(e) => setFind(e.target.value)} /></label>
      {results.map((p) => (
        <Button key={p.sku} type="button" block variant="secondary" onClick={() => submit(p.sku)}>{p.description || p.sku} · {p.sku}</Button>
      ))}
    </form>
  );
}
