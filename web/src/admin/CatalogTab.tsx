import { useEffect, useState } from "react";
import Button from "../ui/Button";
import { Notice } from "../ui/Notice";
import { parseCatalogExcel } from "../lib/excel";
import { loadCatalog, uploadCatalog } from "../lib/catalog";
import type { ParseError, Product } from "../types";
import { useSettings } from "./hooks";
import { fmtTime } from "./logic";

export default function CatalogTab() {
  const { settings } = useSettings();
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => { setCount(null); if (settings?.catalogVersion) loadCatalog().then((c) => setCount(c.list.length)).catch(() => {}); }, [settings?.catalogVersion]);
  const [parsed, setParsed] = useState<{ name: string; products: Product[]; errors: ParseError[] } | null>(null);
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  async function pick(f: File | undefined) {
    setMsg(null); setParsed(null);
    if (!f) return;
    try {
      const r = parseCatalogExcel(await f.arrayBuffer());
      setParsed({ name: f.name, ...r });
    } catch (e) { setMsg({ kind: "error", text: "קריאת הקובץ נכשלה: " + (e as Error).message }); }
  }
  async function confirm() {
    if (!parsed) return;
    setProgress([0, 1]); setMsg(null);
    try {
      const r = await uploadCatalog(parsed.products, parsed.name, (d, t) => setProgress([d, t]));
      setMsg({ kind: "success", text: `הקטלוג הועלה (גרסה ${r.version}, ${parsed.products.length} מוצרים)` });
      setParsed(null);
    } catch (e) { setMsg({ kind: "error", text: "ההעלאה נכשלה: " + (e as Error).message }); }
    setProgress(null);
  }

  return (
    <>
      <div className="card">
        <h2>קטלוג נוכחי</h2>
        {settings?.catalogVersion ? (
          <p>קובץ: <b>{settings.catalogFileName}</b><br />הועלה: {fmtTime(settings.catalogUploadedAt)}<br />
            מוצרים: {count ?? "טוען…"} (גרסה {settings.catalogVersion})</p>
        ) : <p className="muted">עדיין לא הועלה קטלוג.</p>}
      </div>
      <div className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <h2>העלאת אקסל מקורי</h2>
        <Notice kind="warning">החלפת הקטלוג אינה מוחקת ספירות קיימות; הן נשארות כפי שהן.</Notice>
        <input type="file" accept=".xlsx,.xls" onChange={(e) => pick(e.target.files?.[0])} disabled={!!progress} />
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
