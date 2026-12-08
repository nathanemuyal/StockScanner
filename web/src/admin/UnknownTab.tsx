import { useEffect, useMemo, useState } from "react";
import { collection, doc, getDoc, onSnapshot, query, runTransaction, serverTimestamp, setDoc, updateDoc, where } from "firebase/firestore";
import { db } from "../firebase";
import Button from "../ui/Button";
import { Notice } from "../ui/Notice";
import { loadCatalog, type Catalog } from "../lib/catalog";
import { countId } from "../worker/logic";
import type { CountDoc, Product, UnknownItem } from "../types";

type Row = UnknownItem & { id: string };

function useUnknown(onlyOpen: boolean) {
  const [rows, setRows] = useState<Row[]>([]);
  useEffect(() => {
    const col = collection(db, "unknownItems");
    return onSnapshot(onlyOpen ? query(col, where("status", "==", "open")) : col,
      (s) => setRows(s.docs.map((d) => ({ id: d.id, ...(d.data() as UnknownItem) }))
        .sort((a, b) => (b.createdAt?.toMillis() ?? Infinity) - (a.createdAt?.toMillis() ?? Infinity))),
      () => undefined);
  }, [onlyOpen]);
  return rows;
}

/** Live count of open items, shown on the tab label. */
export function UnknownBadge() {
  const n = useUnknown(true).length;
  return n > 0 ? <span className="badge" style={{ marginInlineStart: 6, background: "var(--danger, #c62828)", color: "#fff", borderRadius: 999, padding: "0 7px" }}>{n}</span> : null;
}

/** Add the item's quantity to counts/{location__sku} (creating it if missing). */
export async function writeCount(item: UnknownItem, sku: string, barcode: string, description: string) {
  const ref = doc(db, "counts", countId(item.location, sku));
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    const prev = snap.exists() ? (snap.data() as CountDoc).quantity ?? 0 : 0;
    const total = prev + item.quantity;
    const base = snap.exists() ? (snap.data() as CountDoc) : null;
    tx.set(ref, {
      sku, barcode: base?.barcode || barcode, description: base?.description || description, location: item.location,
      areaId: item.areaId ?? null, uid: base?.uid ?? item.uid, userName: base?.userName ?? item.userName,
      quantityType: "יחידות", packageContent: 0, packageCount: 0, looseUnits: total, quantity: total,
      updatedAt: serverTimestamp(),
    });
  });
}

const fmt = (ts: UnknownItem["createdAt"]) => (ts ? ts.toDate().toLocaleString("he-IL") : "");

export default function UnknownTab() {
  const [showAll, setShowAll] = useState(false);
  const rows = useUnknown(false);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { loadCatalog().then(setCatalog).catch(() => setErr("טעינת הקטלוג נכשלה")); }, []);
  const shown = rows.filter((r) => showAll || r.status === "open");

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> הצג גם טופלו
      </label>
      {err && <Notice kind="error">{err}</Notice>}
      {shown.length === 0 && <p className="muted">אין פריטים לא מוכרים.</p>}
      {shown.map((r) => <ItemCard key={r.id} row={r} catalog={catalog} onError={setErr} />)}
    </div>
  );
}

function ItemCard({ row, catalog, onError }: { row: Row; catalog: Catalog | null; onError: (s: string) => void }) {
  const [mode, setMode] = useState<"" | "link" | "add">("");
  const [busy, setBusy] = useState(false);
  const open = row.status === "open";
  const itemRef = doc(db, "unknownItems", row.id);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); onError("");
    try { await fn(); setMode(""); } catch (e) { onError("הפעולה נכשלה: " + (e as Error).message); }
    setBusy(false);
  };
  const link = (p: Product) => run(async () => {
    await setDoc(doc(db, "barcodeAliases", row.barcode), { sku: p.sku, createdAt: serverTimestamp() });
    await writeCount(row, p.sku, p.barcode || row.barcode, p.description);
    await updateDoc(itemRef, { status: "linked", sku: p.sku });
  });
  const add = (sku: string, description: string) => run(async () => {
    if ((await getDoc(doc(db, "extraProducts", sku))).exists() || catalog?.bySku.has(sku)) throw new Error("המקט כבר קיים");
    await setDoc(doc(db, "extraProducts", sku), { sku, barcode: row.barcode, description, location: "", extra: {} });
    await writeCount(row, sku, row.barcode, description);
    await updateDoc(itemRef, { status: "added", sku });
  });
  const reject = () => run(() => updateDoc(itemRef, { status: "rejected" }));

  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div><b dir="ltr">{row.barcode}</b> {!open && <small className="muted">· {row.status}{row.sku ? ` (${row.sku})` : ""}</small>}</div>
      <small>{row.description || "ללא תיאור"} · כמות: {row.quantity} · מיקום: {row.location} · {row.userName} · {fmt(row.createdAt)}</small>
      {open && mode === "" && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Button disabled={busy} onClick={() => setMode("link")}>שייך למוצר קיים</Button>
          <Button variant="secondary" disabled={busy} onClick={() => setMode("add")}>הוסף כמוצר חדש</Button>
          <Button variant="danger" disabled={busy} onClick={reject}>דחה</Button>
        </div>
      )}
      {open && mode === "link" && <LinkPicker catalog={catalog} busy={busy} onPick={link} onCancel={() => setMode("")} />}
      {open && mode === "add" && <AddForm initialDesc={row.description} busy={busy} onSave={add} onCancel={() => setMode("")} />}
    </div>
  );
}

function LinkPicker({ catalog, busy, onPick, onCancel }: { catalog: Catalog | null; busy: boolean; onPick: (p: Product) => void; onCancel: () => void }) {
  const [text, setText] = useState("");
  const results = useMemo(() => {
    const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!catalog || text.trim().length < 2) return [];
    return catalog.list.filter((p) => { const h = `${p.sku} ${p.description}`.toLowerCase(); return words.every((w) => h.includes(w)); }).slice(0, 20);
  }, [catalog, text]);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <input placeholder="חיפוש לפי מקט / תיאור" value={text} onChange={(e) => setText(e.target.value)} autoFocus />
      {results.map((p) => <Button key={p.sku} variant="secondary" disabled={busy} onClick={() => onPick(p)}>{p.description || p.sku} · {p.sku}</Button>)}
      <Button variant="secondary" onClick={onCancel}>ביטול</Button>
    </div>
  );
}

function AddForm({ initialDesc, busy, onSave, onCancel }: { initialDesc: string; busy: boolean; onSave: (sku: string, desc: string) => void; onCancel: () => void }) {
  const [sku, setSku] = useState("");
  const [desc, setDesc] = useState(initialDesc);
  const ok = sku.trim() !== "" && !sku.includes("/");
  return (
    <form style={{ display: "flex", flexDirection: "column", gap: 8 }} onSubmit={(e) => { e.preventDefault(); if (ok) onSave(sku.trim(), desc.trim()); }}>
      <label>מקט<input dir="ltr" value={sku} onChange={(e) => setSku(e.target.value)} /></label>
      <label>תיאור<input value={desc} onChange={(e) => setDesc(e.target.value)} /></label>
      <div style={{ display: "flex", gap: 8 }}>
        <Button type="submit" disabled={!ok || busy}>הוסף</Button>
        <Button type="button" variant="secondary" onClick={onCancel}>ביטול</Button>
      </div>
    </form>
  );
}
