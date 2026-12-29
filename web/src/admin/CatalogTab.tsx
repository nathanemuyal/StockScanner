import { useEffect, useRef, useState, type ReactNode } from "react";
import Button from "../ui/Button";
import { Notice } from "../ui/Notice";
import { parseCatalogExcel } from "../lib/excel";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { auth, db } from "../firebase";
import { addManualProduct, deleteManualProduct, loadCatalog, removeSecondaryCatalog, uploadCatalog, type Catalog, type CatalogKind } from "../lib/catalog";
import type { ExtraProductDoc, ParseError, Product } from "../types";
import { useSettings } from "./hooks";
import { fmtTime, validateManualSku } from "./logic";

export default function CatalogTab() {
  const { settings } = useSettings();
  const [count, setCount] = useState<{ total: number; secondary: number } | null>(null);
  const [removing, setRemoving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const loaded = !!settings?.catalogVersion || !!settings?.secondaryChunks;
  const versions = `${settings?.catalogVersion ?? 0}/${settings?.secondaryVersion ?? 0}`;
  const recount = () => loadCatalog()
    .then((c) => setCount({ total: c.list.length, secondary: c.list.filter((p) => p.secondary).length })).catch(() => {});
  useEffect(() => { setCount(null); if (loaded) void recount(); }, [loaded, versions]);

  async function removeSecondary() {
    if (!confirm("להסיר את הקטלוג הנוסף? המקטים שנשאבו ממנו לא יזוהו יותר בסריקה. ספירות שכבר נעשו להם יישארו.")) return;
    setRemoving(true); setErr(null);
    try { await removeSecondaryCatalog(); } catch (e) { setErr("ההסרה נכשלה: " + (e as Error).message); }
    setRemoving(false);
  }

  return (
    <>
      <div className="card">
        <h2>קטלוג נוכחי</h2>
        {settings?.catalogVersion ? (
          <p>קובץ: <b>{settings.catalogFileName}</b><br />הועלה: {fmtTime(settings.catalogUploadedAt)}<br />
            מוצרים: {count?.total ?? "טוען…"} (גרסה {settings.catalogVersion}){!!count?.secondary && `, מתוכם ${count.secondary} מהקטלוג הנוסף`}</p>
        ) : <p className="muted">עדיין לא הועלה קטלוג.</p>}
      </div>
      <CatalogUpload kind="main" title="העלאת אקסל מקורי"
        note="החלפת הקטלוג אינה מוחקת ספירות קיימות ואינה מוחקת מקטים שנוספו ידנית או את הקטלוג הנוסף; הם נשארים כפי שהם." />
      <CatalogUpload kind="secondary" title="קטלוג נוסף (להשלמת מקטים חסרים)"
        note="מקטים שחסרים בקטלוג הראשי יישאבו מכאן. מקט או ברקוד שקיים בקטלוג הראשי נשאר תמיד לפי הראשי.">
        {settings?.secondaryChunks ? (
          <>
            <p style={{ margin: 0 }}>קובץ: <b>{settings.secondaryFileName}</b><br />הועלה: {fmtTime(settings.secondaryUploadedAt)}<br />
              מוצרים שנשאבו ממנו: {count?.secondary ?? "טוען…"}</p>
            <Button type="button" variant="danger" disabled={removing} onClick={removeSecondary}>הסר קטלוג נוסף</Button>
          </>
        ) : <p className="muted" style={{ margin: 0 }}>לא הועלה קטלוג נוסף.</p>}
        {err && <Notice kind="error">{err}</Notice>}
      </CatalogUpload>
      <ManualSkus version={versions} onChange={recount} />
    </>
  );
}

/** Choose an Excel, see what was read from it, confirm the upload. */
function CatalogUpload({ kind, title, note, children }: { kind: CatalogKind; title: string; note: string; children?: ReactNode }) {
  const [parsed, setParsed] = useState<{ name: string; products: Product[]; errors: ParseError[] } | null>(null);
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Shared by the file picker and drag-and-drop.
  async function handleFile(f: File | undefined) {
    setMsg(null); setParsed(null);
    if (!f) return;
    try {
      const r = parseCatalogExcel(await f.arrayBuffer());
      setParsed({ name: f.name, ...r });
    } catch (e) { setMsg({ kind: "error", text: "קריאת הקובץ נכשלה: " + (e as Error).message }); }
  }

  // Stop the browser from opening a file dropped anywhere outside the drop zone while this tab is open.
  useEffect(() => {
    const prevent = (e: DragEvent) => e.preventDefault();
    window.addEventListener("dragover", prevent);
    window.addEventListener("drop", prevent);
    return () => {
      window.removeEventListener("dragover", prevent);
      window.removeEventListener("drop", prevent);
    };
  }, []);

  function openPicker() { if (!progress) inputRef.current?.click(); }
  function onDragOver(e: React.DragEvent) { e.preventDefault(); if (!progress) setDragging(true); }
  function onDragLeave(e: React.DragEvent) {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
  }
  function onDrop(e: React.DragEvent) {
    e.preventDefault(); setDragging(false);
    if (progress) return;
    const f = e.dataTransfer.files?.[0];
    if (!f) return;
    if (!/\.(xlsx|xls)$/i.test(f.name)) {
      setParsed(null); setMsg({ kind: "error", text: "יש לגרור קובץ אקסל (xlsx)" });
      return;
    }
    handleFile(f);
  }
  async function confirm() {
    if (!parsed) return;
    setProgress([0, 1]); setMsg(null);
    try {
      const r = await uploadCatalog(parsed.products, parsed.name, (d, t) => setProgress([d, t]), kind);
      setMsg({ kind: "success", text: `${kind === "main" ? "הקטלוג" : "הקטלוג הנוסף"} הועלה (גרסה ${r.version}, ${parsed.products.length} מוצרים)` });
      setParsed(null);
    } catch (e) { setMsg({ kind: "error", text: "ההעלאה נכשלה: " + (e as Error).message }); }
    setProgress(null);
  }

  return (
    <>
      <div className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <h2>{title}</h2>
        {children}
        <Notice kind={kind === "main" ? "warning" : "info"}>{note}</Notice>
        <div
          className={`dropzone${dragging ? " dragging" : ""}${progress ? " disabled" : ""}`}
          role="button"
          tabIndex={progress ? -1 : 0}
          aria-disabled={!!progress}
          onClick={openPicker}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openPicker(); } }}
          onDragOver={onDragOver}
          onDragEnter={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
        >
          גרור לכאן קובץ אקסל או לחץ לבחירה
        </div>
        <input ref={inputRef} type="file" aria-label={title} accept=".xlsx,.xls" onChange={(e) => handleFile(e.target.files?.[0])} disabled={!!progress} />
        {parsed && (
          <>
            <Notice kind={parsed.products.length ? "info" : "error"}>
              {parsed.name}: {parsed.products.length} מוצרים תקינים, {parsed.errors.length} שגיאות
            </Notice>
            {parsed.errors.length > 0 && (
              <ul className="muted" style={{ maxHeight: 160, overflow: "auto", margin: 0 }}>
                {parsed.errors.slice(0, 50).map((e, i) => <li key={i}>שורה {e.row}: {e.message}</li>)}
                {parsed.errors.length > 50 && <li>ועוד {parsed.errors.length - 50}…</li>}
              </ul>
            )}
            <Button disabled={!parsed.products.length || !!progress} onClick={confirm}>אשר והעלה</Button>
          </>
        )}
        {progress && <div><progress value={progress[0]} max={progress[1]} style={{ width: "100%" }} /> <span className="muted">{progress[0]}/{progress[1]}</span></div>}
        {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      </div>
    </>
  );
}

type ManualRow = ExtraProductDoc & { id: string };

/** מקטים missing from the Excel: the owner adds them by hand. They live in extraProducts, so a new import keeps them. */
function ManualSkus({ version, onChange }: { version: string; onChange: () => void }) {
  const [cat, setCat] = useState<Catalog | null>(null);
  const [rows, setRows] = useState<ManualRow[]>([]);
  const [sku, setSku] = useState("");
  const [description, setDescription] = useState("");
  const [location, setLocation] = useState("");
  const [barcodes, setBarcodes] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  const reload = () => loadCatalog().then(setCat).catch(() => setMsg({ kind: "error", text: "טעינת הקטלוג נכשלה" }));
  useEffect(() => { void reload(); }, [version]);
  useEffect(() => onSnapshot(query(collection(db, "extraProducts"), where("manual", "==", true)),
    (s) => setRows(s.docs.map((d) => ({ ...(d.data() as ExtraProductDoc), id: d.id }))
      .sort((a, b) => (b.createdAt?.toMillis() ?? Infinity) - (a.createdAt?.toMillis() ?? Infinity))),
    () => setRows([])), []);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (!cat) return setMsg({ kind: "error", text: "הקטלוג עדיין נטען, נסה שוב בעוד רגע" });
    const r = validateManualSku(cat, { sku, description, location, barcodes });
    if (!r.ok) return setMsg({ kind: "error", text: r.error });
    setBusy(true);
    try {
      await addManualProduct(r.product, auth.currentUser?.uid ?? "");
      setMsg({ kind: "success", text: `המקט ${r.product.sku} נוסף לקטלוג` });
      setSku(""); setDescription(""); setLocation(""); setBarcodes("");
      await reload();
      onChange();
    } catch (err) {
      // the rules refuse to overwrite: someone added this מקט a moment ago
      setMsg({ kind: "error", text: "ההוספה נכשלה (ייתכן שהמקט כבר קיים): " + (err as Error).message });
      await reload();
    }
    setBusy(false);
  }

  async function remove(r: ManualRow) {
    if (!confirm(`למחוק את המקט ${r.sku}${r.description ? ` (${r.description})` : ""}? ספירות שכבר נעשו לו יישארו.`)) return;
    setMsg(null);
    try { await deleteManualProduct(r.id); await reload(); onChange(); }
    catch (err) { setMsg({ kind: "error", text: "המחיקה נכשלה: " + (err as Error).message }); }
  }

  return (
    <>
      <form className="card" onSubmit={add} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <h2>הוסף מקט</h2>
        <p className="muted" style={{ margin: 0 }}>למוצר שחסר בקובץ האקסל. הוא נשמר בנפרד, כך שהעלאת אקסל חדש לא מוחקת אותו.</p>
        <label>מקט *
          <input dir="ltr" value={sku} onChange={(e) => setSku(e.target.value)} required maxLength={100} autoComplete="off" />
        </label>
        <label>תאור המוצר
          <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} />
        </label>
        <label>מיקום
          <input dir="ltr" value={location} onChange={(e) => setLocation(e.target.value)} maxLength={100} />
        </label>
        <label>ברקודים (לא חובה; כמה ברקודים — מופרדים בפסיק, הראשון הוא הראשי)
          <input dir="ltr" value={barcodes} onChange={(e) => setBarcodes(e.target.value)} inputMode="numeric" autoComplete="off" />
        </label>
        <Button type="submit" disabled={busy || !cat || !sku.trim()}>{cat ? "הוסף מקט" : "טוען קטלוג…"}</Button>
        {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      </form>
      {rows.length > 0 && (
        <div className="card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <h2>מקטים שנוספו ידנית ({rows.length})</h2>
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr><th>מקט</th><th>תאור</th><th>ברקודים</th><th>מיקום</th><th></th></tr></thead>
              <tbody>
                {rows.map((r) => {
                  const inExcel = !!cat && cat.bySku.get(r.sku)?.manual !== true;
                  return (
                    <tr key={r.id}>
                      <td dir="ltr">{r.sku}</td>
                      <td>{r.description || "—"}{inExcel && <div className="muted">קיים גם באקסל שהועלה — נתוני האקסל קובעים</div>}</td>
                      <td dir="ltr">{[r.barcode, ...(r.barcodes ?? []).map((b) => b.barcode)].filter(Boolean).join(", ") || "—"}</td>
                      <td dir="ltr">{r.location || "—"}</td>
                      <td><Button type="button" className="sm" variant="danger" onClick={() => remove(r)}>מחק</Button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
