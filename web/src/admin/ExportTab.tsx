import { useState } from "react";
import { collection, getDocs, query, where } from "firebase/firestore";
import { db } from "../firebase";
import Button from "../ui/Button";
import { Notice } from "../ui/Notice";
import { buildExportWorkbook } from "../lib/excel";
import { loadCatalog } from "../lib/catalog";
import type { CountDoc, UnknownItem } from "../types";
import { exportFileName } from "./logic";

export default function ExportTab() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  async function run() {
    setBusy(true); setMsg(null);
    try {
      const [catalog, snap, unk] = await Promise.all([loadCatalog(true), getDocs(collection(db, "counts")),
        getDocs(query(collection(db, "unknownItems"), where("status", "==", "open")))]);
      const counts = snap.docs.map((d) => d.data() as CountDoc);
      const buf = buildExportWorkbook(catalog.list, counts, unk.docs.map((d) => d.data() as UnknownItem));
      const url = URL.createObjectURL(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      const a = Object.assign(document.createElement("a"), { href: url, download: exportFileName() });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      setMsg({ kind: "success", text: `יוצאו ${catalog.list.length} מוצרים ו-${counts.length} ספירות` });
    } catch (e) { setMsg({ kind: "error", text: "הייצוא נכשל: " + (e as Error).message }); }
    setBusy(false);
  }

  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h2>ייצוא לאקסל</h2>
      <p className="muted">קובץ האקסל המקורי עם עמודות הספירה. מוצר שנספר בכמה מיקומים יופיע בכמה שורות.</p>
      <Button onClick={run} disabled={busy}>{busy ? "מכין קובץ…" : "הורד קובץ ספירה"}</Button>
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
    </div>
  );
}
