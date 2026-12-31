import { useEffect, useMemo, useState } from "react";
import { collection, doc, onSnapshot, query, runTransaction, where } from "firebase/firestore";
import { db } from "../firebase";
import Button from "../ui/Button";
import { Notice } from "../ui/Notice";
import { aliasData, aliasRef, loadCatalog, type Catalog } from "../lib/catalog";
import { buildCountData, countId, normLocation, addQuantity, nameNoteFields, unknownQuantity, type CountQuantity } from "../lib/counts";
import { errorText } from "../lib/quota";
import { setUnknownCount, useUnknownCount } from "./unknownCount";
import { TYPE_MIXED, TYPE_UNITS } from "../lib/quantity";
import { typedQuantity, useQuantity } from "../worker/QuantityForm";
import type { CountDoc, Product, UnknownItem } from "../types";

type Row = UnknownItem & { id: string };

function useUnknown(onlyOpen: boolean) {
  const [rows, setRows] = useState<Row[]>([]);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const col = collection(db, "unknownItems");
    return onSnapshot(onlyOpen ? query(col, where("status", "==", "open")) : col,
      (s) => {
        setRows(s.docs.map((d) => ({ id: d.id, ...(d.data() as UnknownItem) }))
          .sort((a, b) => (b.createdAt?.toMillis() ?? Infinity) - (a.createdAt?.toMillis() ?? Infinity)));
        setLoaded(true);
      },
      () => undefined);
  }, [onlyOpen]);
  return { rows, loaded };
}

/** Number of open items, shown on the tab label. */
export function UnknownBadge() {
  const n = useUnknownCount();
  return n > 0 ? <span className="badge" style={{ marginInlineStart: 6, background: "var(--danger, #c62828)", color: "#fff", borderRadius: 999, padding: "0 7px" }}>{n}</span> : null;
}

const HANDLED = "הפריט כבר טופל על ידי מנהל אחר";

/**
 * Link an open item to a catalog מקט: alias + count + status in ONE transaction, and only while the item is still
 * open, so two admins (or a retry after a lost connection) never add its quantity twice.
 * A photo request has no barcode: it is counted under the product's own barcode, with no alias.
 */
export async function linkItem(id: string, p: Product) {
  const itemRef = doc(db, "unknownItems", id);
  await runTransaction(db, async (tx) => {
    const cur = await tx.get(itemRef);
    if (!cur.exists() || cur.data().status !== "open") throw new Error(HANDLED);
    const src = cur.data() as UnknownItem;
    const item = { ...src, barcode: src.barcode || p.barcode, location: normLocation(src.location) };
    const { sku, description } = p;
    const ref = doc(db, "counts", countId(item.location, sku, item.barcode));
    const snap = await tx.get(ref);
    const base = snap.exists() ? (snap.data() as CountDoc) : null;
    const row = { sku, barcode: item.barcode, description: base?.description || description, location: item.location, areaId: item.areaId ?? null,
      ...nameNoteFields(base?.nameNote ?? "", base?.userName ?? "", base ?? undefined) };
    if (!src.barcode) {
      // a photo is of units whose barcode was not found, next to the scanned ones: they are added to the row
      tx.set(ref, buildCountData({ ...row, uid: base?.uid ?? item.uid, userName: base?.userName ?? item.userName },
        base ? addQuantity(base, unknownQuantity(item)) : unknownQuantity(item), base?.createdAt));
    } else if (!base?.updatedAt || !item.createdAt || item.createdAt.toMillis() >= base.updatedAt.toMillis()) {
      // the same barcode on the same shelf: the last count wins, by when it was counted, not by when it was linked
      tx.set(ref, { ...buildCountData({ ...row, uid: item.uid, userName: item.userName }, unknownQuantity(item), base?.createdAt ?? item.createdAt),
        ...(item.createdAt ? { updatedAt: item.createdAt } : {}) });
    }
    if (src.barcode) tx.set(aliasRef(src.barcode), aliasData(src.barcode, sku));
    tx.update(itemRef, { status: "linked", sku });
  });
}

export async function rejectItem(id: string) {
  const itemRef = doc(db, "unknownItems", id);
  await runTransaction(db, async (tx) => {
    const cur = await tx.get(itemRef);
    if (!cur.exists() || cur.data().status !== "open") throw new Error(HANDLED);
    tx.update(itemRef, { status: "rejected" });
  });
}

/** Correct the quantity of an open item: linking it counts the corrected one. What the worker sent stays on the item. */
export async function correctQuantity(id: string, q: CountQuantity) {
  const itemRef = doc(db, "unknownItems", id);
  await runTransaction(db, async (tx) => {
    const cur = await tx.get(itemRef);
    if (!cur.exists() || cur.data().status !== "open") throw new Error(HANDLED);
    const item = cur.data() as UnknownItem;
    tx.update(itemRef, { ...q, sentQuantity: item.sentQuantity ?? item.quantity });
  });
}

/** " (4 חבילות × 6 + 3 בודדות)"; empty for plain units */
const breakdown = (u: UnknownItem) => {
  const q = unknownQuantity(u);
  if (q.quantityType === TYPE_UNITS) return "";
  return ` (${q.packageCount} חבילות × ${q.packageContent}${q.quantityType === TYPE_MIXED ? ` + ${q.looseUnits} בודדות` : ""})`;
};

const fmt = (ts: UnknownItem["createdAt"]) => (ts ? ts.toDate().toLocaleString("he-IL") : "");

export default function UnknownTab() {
  const [showAll, setShowAll] = useState(false);
  // the handled ones, with their photos, are read only when asked for
  const { rows, loaded } = useUnknown(!showAll);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { loadCatalog().then(setCatalog).catch(() => setErr("טעינת הקטלוג נכשלה")); }, []);
  const shown = rows.filter((r) => showAll || r.status === "open");
  const openCount = rows.filter((r) => r.status === "open").length;
  useEffect(() => { if (loaded) setUnknownCount(openCount); }, [loaded, openCount]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> הצג גם טופלו
      </label>
      {err && <Notice kind="error">{err}</Notice>}
      {shown.length === 0 && <p className="muted">{loaded ? "אין פריטים לא מוכרים." : "טוען…"}</p>}
      {shown.map((r) => <ItemCard key={r.id} row={r} catalog={catalog} onError={setErr} />)}
    </div>
  );
}

function ItemCard({ row, catalog, onError }: { row: Row; catalog: Catalog | null; onError: (s: string) => void }) {
  const [mode, setMode] = useState<"" | "link" | "quantity">("");
  const [busy, setBusy] = useState<"" | "link" | "reject" | "quantity">("");
  // The list is long and can lag behind the server by seconds: the result shows on the card itself, at once.
  const [done, setDone] = useState(false);
  const [err, setErr] = useState("");
  const open = row.status === "open";

  const run = async (what: "link" | "reject" | "quantity", fn: () => Promise<void>) => {
    setBusy(what); setErr(""); onError("");
    try { await fn(); setMode(""); if (what !== "quantity") setDone(true); }
    catch (e) {
      const text = "הפעולה נכשלה: " + errorText(e);
      // handled by another admin: this card is about to leave the list, so the message goes above it
      if ((e as Error).message === HANDLED) onError(text); else setErr(text);
    }
    setBusy("");
  };
  const link = (p: Product) => run("link", () => linkItem(row.id, p));
  const reject = () => run("reject", () => rejectItem(row.id));
  const correct = (q: CountQuantity) => run("quantity", () => correctQuantity(row.id, q));
  const [zoom, setZoom] = useState(false);

  if (open && done) return null;
  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div>
        {row.barcode ? <b dir="ltr">{row.barcode}</b> : <b>📷 לא נמצא ברקוד — תמונת מוצר</b>}{" "}
        {!open && <small className="muted">· {row.status}{row.sku ? ` (${row.sku})` : ""}</small>}
      </div>
      {row.photo && (
        <img src={row.photo} alt="תמונת המוצר שנשלחה" onClick={() => setZoom(!zoom)}
          style={{ width: zoom ? "100%" : 140, maxWidth: "100%", borderRadius: 8, cursor: "zoom-in", alignSelf: "flex-start" }} />
      )}
      <small>{row.description || "ללא תיאור"} · כמות: {row.quantity}{breakdown(row)}{row.sentQuantity !== undefined && ` (תוקן, העובד שלח ${row.sentQuantity})`} · מיקום: {row.location} · {row.userName} · {fmt(row.createdAt)}</small>
      {err && <Notice kind="error">{err}</Notice>}
      {open && mode === "" && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Button disabled={!!busy} onClick={() => setMode("link")}>שייך למוצר קיים</Button>
          <Button variant="secondary" disabled={!!busy} onClick={() => setMode("quantity")}>תקן כמות</Button>
          <Button variant="danger" disabled={!!busy} onClick={reject}>{busy === "reject" ? "דוחה…" : "דחה"}</Button>
        </div>
      )}
      {open && mode === "link" && <LinkPicker catalog={catalog} busy={!!busy} onPick={link} onCancel={() => setMode("")} />}
      {open && mode === "quantity" && <QuantityFix item={row} busy={!!busy} onSave={correct} onCancel={() => setMode("")} />}
    </div>
  );
}

const MAX_QUANTITY = 10_000_000; // as in firestore.rules

function QuantityFix({ item, busy, onSave, onCancel }: { item: UnknownItem; busy: boolean; onSave: (q: CountQuantity) => void; onCancel: () => void }) {
  const [err, setErr] = useState("");
  const { fields, read } = useQuantity(typedQuantity(unknownQuantity(item)), () => setErr(""));
  const save = () => {
    const q = read();
    if (typeof q === "string") return setErr(q);
    if (q.quantity <= 0) return setErr("הכמות חייבת להיות גדולה מ-0");
    if (q.quantity > MAX_QUANTITY) return setErr("הכמות גדולה מדי");
    onSave(q);
  };
  return (
    <form style={{ display: "flex", flexDirection: "column", gap: 10 }} onSubmit={(e) => { e.preventDefault(); if (!busy) save(); }}>
      {fields}
      {err && <Notice kind="error">{err}</Notice>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <Button type="submit" disabled={busy}>{busy ? "שומר…" : "שמור כמות"}</Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>ביטול</Button>
      </div>
    </form>
  );
}

/** Search the catalog and pick the מקט a barcode belongs to (an exact מקט comes first). */
export function LinkPicker({ catalog, busy, onPick, onCancel }: { catalog: Catalog | null; busy: boolean; onPick: (p: Product) => void; onCancel: () => void }) {
  const [text, setText] = useState("");
  const results = useMemo(() => {
    const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!catalog || text.trim().length < 2) return [];
    return catalog.list.filter((p) => { const h = `${p.sku} ${p.description}`.toLowerCase(); return words.every((w) => h.includes(w)); })
      .sort((a, b) => Number(b.sku === text.trim()) - Number(a.sku === text.trim())).slice(0, 20);
  }, [catalog, text]);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <input placeholder="חיפוש לפי מקט / תיאור" value={text} onChange={(e) => setText(e.target.value)} autoFocus />
      {results.map((p) => <Button key={p.sku} variant="secondary" disabled={busy} onClick={() => onPick(p)}>{p.description || p.sku} · {p.sku}</Button>)}
      <Button variant="secondary" onClick={onCancel}>ביטול</Button>
    </div>
  );
}
