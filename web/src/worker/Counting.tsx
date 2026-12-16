import { useEffect, useMemo, useState } from "react";
import { collection, deleteDoc, doc, onSnapshot, query, serverTimestamp, setDoc, where } from "firebase/firestore";
import { db } from "../firebase";
import type { Area, CountDoc, Product, UnknownItem, UserDoc } from "../types";
import { defineBarcode, loadCatalog, type Catalog } from "../lib/catalog";
import { findCatalogCode, nearCatalogCodes } from "../lib/codeMatch";
import { locationInArea } from "../lib/areas";
import { Link } from "react-router-dom";
import Screen, { Loading } from "../ui/Screen";
import Button from "../ui/Button";
import { Notice, Toast } from "../ui/Notice";
import Scanner from "./Scanner";
import QuantityForm from "./QuantityForm";
import { buildCountData, countId, legacyCountId, type CountQuantity } from "../lib/counts";
import "./worker.css";

type Mode = "idle" | "scanLoc" | "scanProd" | "search" | "qty";

interface Props {
  me: UserDoc; area: Area | null; onRelease?: () => void;
  /** admin: an unknown barcode can be tied to a מקט right here instead of going to the "לא מוכרים" queue */
  canDefine?: boolean;
}

export default function Counting({ me, area, onRelease, canDefine }: Props) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [loadErr, setLoadErr] = useState(false);
  // Remember the active location on this phone, so closing the app mid-shelf doesn't lose it.
  const locKey = `activeLocation:${me.uid}:${me.areaId ?? ""}`;
  const [location, setLocationState] = useState<string | null>(() => {
    try { return localStorage.getItem(locKey); } catch { return null; }
  });
  const setLocation = (v: string | null) => {
    setLocationState(v);
    try { if (v) localStorage.setItem(locKey, v); else localStorage.removeItem(locKey); } catch { /* storage unavailable */ }
  };
  const [pendingLoc, setPendingLoc] = useState<string | null>(null); // outside-area warning
  const [mode, setMode] = useState<Mode>("idle");
  const [product, setProduct] = useState<Product | null>(null);
  const [barcode, setBarcode] = useState(""); // the code actually scanned: the row is keyed by it, like Android
  const [counts, setCounts] = useState<(CountDoc & { id: string })[]>([]);
  const [areaTotal, setAreaTotal] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);
  const [notFound, setNotFound] = useState<string | null>(null);
  /** A code not in the catalog that is one or two characters off a catalog code: maybe a misread. */
  const [suspect, setSuspect] = useState<{ code: string; near: { code: string; product: Product }[] } | null>(null);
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
      (s) => setCounts(s.docs.map((d) => ({ id: d.id, ...(d.data() as CountDoc) }))
        .sort((a, b) => (b.updatedAt?.toMillis() ?? Infinity) - (a.updatedAt?.toMillis() ?? Infinity))),
      () => setMsg("שגיאה בטעינת הספירות"));
  }, [location]);

  useEffect(() => {
    return onSnapshot(query(collection(db, "counts"), where("areaId", "==", me.areaId ?? null)),
      (s) => setAreaTotal(new Set(s.docs.map((d) => d.data().sku)).size), () => undefined);
  }, [me.areaId]);

  useEffect(() => {
    return onSnapshot(query(collection(db, "unknownItems"), where("uid", "==", me.uid), where("status", "==", "open")),
      (s) => setOpenUnknown(s.docs.map((d) => d.data() as UnknownItem)), () => undefined);
  }, [me.uid]);
  // every location this worker has counted in, newest first: tap one to continue there
  const [myCounts, setMyCounts] = useState<CountDoc[]>([]);
  useEffect(() => {
    return onSnapshot(query(collection(db, "counts"), where("uid", "==", me.uid)),
      (s) => setMyCounts(s.docs.map((d) => d.data() as CountDoc)), () => undefined);
  }, [me.uid]);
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

  const sendUnknown = (barcode: string, description: string, quantity: number) => {
    if (!location) return;
    const item: Omit<UnknownItem, "createdAt"> = {
      barcode, description, quantity, location, areaId: me.areaId, uid: me.uid, userName: me.name, status: "open",
    };
    // offline-safe: do not await the server ack
    setDoc(doc(collection(db, "unknownItems")), { ...item, createdAt: serverTimestamp() })
      .catch(() => setMsg("השליחה למנהל נכשלה"));
    setNotFound(null);
    setMsg("נשלח למנהל");
    setMode("scanProd");
  };

  /** Admin: tie the unknown code to a מקט of the catalog, then count it straight away. */
  const defineAndCount = (code: string, sku: string): string | null => {
    if (!catalog) return "הקטלוג לא נטען";
    const r = defineBarcode(catalog, code, sku);
    if (!r.ok) return r.error;
    // offline-safe: the catalog is updated locally now, the write syncs when online
    setDoc(doc(db, "barcodeAliases", code), { sku: r.product.sku, createdAt: serverTimestamp() })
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

  const onLocation = (v: string) => {
    setMode("idle");
    if (!locationInArea(v, area)) setPendingLoc(v); else setLocation(v);
  };

  const pick = (p: Product, code = p.barcode) => { setProduct(p); setBarcode(code); setNotFound(null); setSuspect(null); setMode("qty"); };

  const onBarcode = (code: string) => {
    // the same code in another spelling (UPC-A as 13 digits, a "]C1" prefix, zeros lost in Excel) counts under the
    // catalog's own spelling
    const hit = catalog ? findCatalogCode(catalog, code) : null;
    const byCode = hit ? catalog?.byBarcode.get(hit) : undefined;
    if (hit && byCode) return pick(byCode, hit);
    // not a barcode but a מקט: find the product, count under its primary barcode
    const bySku = catalog?.bySku.get(code);
    if (bySku) return pick(bySku);
    setMode("idle");
    // close to a catalog code: ask for a rescan first (never replace the scan with the catalog code)
    const near = catalog ? nearCatalogCodes(catalog, code) : [];
    if (near.length) { setSuspect({ code, near }); return; }
    setNotFound(code);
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

  const save = async (q: CountQuantity) => {
    if (!product || !location) return;
    const data = buildCountData({
      sku: product.sku, barcode, description: product.description, location,
      areaId: me.areaId, uid: me.uid, userName: me.name,
    }, q, existing?.createdAt);
    // offline, setDoc resolves only on server ack: do not block the UI on it
    setDoc(doc(db, "counts", countId(location, product.sku, barcode)), data)
      .catch(() => setMsg("השמירה נכשלה"));
    if (existing && existing.id !== countId(location, product.sku, barcode)) deleteDoc(doc(db, "counts", existing.id)).catch(() => undefined);
    setMsg("נשמר");
    setProduct(null);
    setText("");
    setMode("scanProd"); // like Android: next scan opens automatically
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
      <div className="card w-item"><span>👋 שלום <b>{me.name}</b></span><span className="badge approved">נספרו {areaTotal}</span></div>

      {pendingLoc && (
        <Notice kind="warning">
          המיקום {pendingLoc} מחוץ לאזור שלך. להמשיך בכל זאת?
          <div className="w-row" style={{ marginTop: 8 }}>
            <Button onClick={() => { setLocation(pendingLoc); setPendingLoc(null); }}>המשך</Button>
            <Button variant="secondary" onClick={() => setPendingLoc(null)}>ביטול</Button>
          </div>
        </Notice>
      )}
      {suspect && (
        <Notice kind="warning">
          הברקוד שנקרא אינו בקטלוג:
          <div className="w-code" dir="ltr">{suspect.code}</div>
          הוא שונה בספרה אחת או שתיים מ:
          {suspect.near.map((n) => (
            <div key={n.code}><b dir="ltr">{n.code}</b> · {n.product.description || n.product.sku}</div>
          ))}
          ייתכן שהסריקה שגויה. השוו לספרות המודפסות על המוצר.
          <div className="w-row" style={{ marginTop: 8 }}>
            <Button onClick={() => { setSuspect(null); setMode("scanProd"); }}>סרוק שוב</Button>
            <Button variant="secondary" onClick={() => { const c = suspect.code; setSuspect(null); setNotFound(c); }}>הקוד נכון</Button>
          </div>
        </Notice>
      )}
      {notFound && (location
        ? canDefine
          ? <DefineForm barcode={notFound} catalog={catalog} onDefine={defineAndCount} onCancel={() => setNotFound(null)}
            onRescan={() => { setNotFound(null); setMode("scanProd"); }} />
          : <UnknownForm barcode={notFound} onSend={sendUnknown} onCancel={() => setNotFound(null)} />
        : <Notice kind="error">⚠️ ברקוד לא נמצא בקטלוג: {notFound}</Notice>)}

      {mode === "qty" && product && location ? (
        <QuantityForm product={product} location={location} barcode={barcode} info={catalog.info.get(barcode)} existing={existing}
          onSave={save} onCancel={() => { setProduct(null); setMode("idle"); }}
          onRescan={() => { setProduct(null); setMode("scanProd"); }} />
      ) : !location ? (
        <>
          <Button block onClick={() => { setNotFound(null); setMode("scanLoc"); }}>סרוק מיקום</Button>
          <ManualEntry label="או הקלד מיקום" onSubmit={onLocation} />
          <h3 style={{ margin: "6px 0 0" }}>המיקומים שלי ({myLocations.length})</h3>
          {myLocations.length === 0
            ? <div className="empty">עוד לא ספרתם באף מיקום.<br />סרקו מיקום כדי להתחיל.</div>
            : (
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
              <Button variant="secondary" onClick={() => { setLocation(null); setNotFound(null); }}>סיים מיקום</Button>
              <Button onClick={() => { setLocation(null); setNotFound(null); setSuspect(null); setMode("scanLoc"); }}>מיקום הבא ›</Button>
            </div></div>
          <Button block onClick={() => { setNotFound(null); setSuspect(null); setMode("scanProd"); }}>סרוק מוצר</Button>
          <ManualEntry label="או הקלד ברקוד" onSubmit={onBarcode} />
          <label>חיפוש לפי מקט / תיאור
            <input value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          <ul className="w-list">
            {results.map((p) => (
              <li key={p.sku}><Button block variant="secondary" onClick={() => pick(p)}>{p.description || p.sku} · {p.sku}</Button></li>
            ))}
          </ul>
          {pendingHere > 0 && <Notice kind="warning">ממתינים למנהל ({pendingHere})</Notice>}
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
        </>
      )}

      {mode === "scanLoc" && <Scanner title="סרוק QR של המדף" mode="location" onResult={onLocation} onClose={() => setMode("idle")} />}
      {mode === "scanProd" && <Scanner title={`מיקום: ${location}`} mode="product" currentLocation={location} onResult={onBarcode} onClose={() => setMode("idle")} />}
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

function UnknownForm({ barcode, onSend, onCancel }: {
  barcode: string; onSend: (barcode: string, description: string, quantity: number) => void; onCancel: () => void;
}) {
  const [desc, setDesc] = useState("");
  const [qty, setQty] = useState("1");
  const n = Number(qty);
  const valid = Number.isFinite(n) && n > 0;
  return (
    <form className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}
      onSubmit={(e) => { e.preventDefault(); if (valid) onSend(barcode, desc.trim(), n); }}>
      <Notice kind="warning">ברקוד לא נמצא בקטלוג — נשלח למנהל<br /><b dir="ltr">{barcode}</b></Notice>
      <label>תיאור (אופציונלי)<input value={desc} onChange={(e) => setDesc(e.target.value)} /></label>
      <label>כמות (יחידות)<input type="number" inputMode="numeric" min={1} value={qty} onChange={(e) => setQty(e.target.value)} /></label>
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
