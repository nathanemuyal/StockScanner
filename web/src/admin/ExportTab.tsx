import { useState } from "react";
import { collection, doc, getDoc, getDocsFromServer, query, where } from "firebase/firestore";
import { db } from "../firebase";
import Button from "../ui/Button";
import { Notice } from "../ui/Notice";
import { errorText } from "../lib/quota";
import BackupSection from "./BackupSection";
import ResetSection from "./ResetSection";
import { buildLocationsQuantitiesWorkbook, buildMultipleBarcodesWorkbook, buildWorkingFileName } from "../lib/excel";
import { loadCatalog } from "../lib/catalog";
import type { CountDoc, UnknownItem, SettingsConfig } from "../types";

/** Builds and downloads both export files. Only from the server: without an answer it fails, rather than export a part. Returns how many count rows / barcodes were exported. */
export async function downloadExportFiles(): Promise<{ counts: number; barcodes: number }> {
  const [catalog, snap, unk, settings] = await Promise.all([loadCatalog(true), getDocsFromServer(collection(db, "counts")),
    getDocsFromServer(query(collection(db, "unknownItems"), where("status", "==", "open"))), getDoc(doc(db, "config", "settings"))]);
  const counts = snap.docs.map((d) => d.data() as CountDoc);
  const original = (settings.data() as Partial<SettingsConfig> | undefined)?.catalogFileName ?? "";
  const files = [
    { name: buildWorkingFileName(original, "locations"), buf: buildLocationsQuantitiesWorkbook(counts, unk.docs.map((d) => d.data() as UnknownItem)) },
    { name: buildWorkingFileName(original, "barcodes"), buf: buildMultipleBarcodesWorkbook(catalog.barcodeRows, catalog.list) },
  ];
  for (const f of files) {
    const url = URL.createObjectURL(new Blob([f.buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: f.name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    await new Promise((r) => setTimeout(r, 400)); // browsers drop back-to-back downloads
  }
  return { counts: counts.length, barcodes: catalog.barcodeRows.length };
}

export default function ExportTab() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  async function run() {
    setBusy(true); setMsg(null);
    try {
      const r = await downloadExportFiles();
      setMsg({ kind: "success", text: `יוצאו 2 קבצים: ${r.counts} שורות ספירה ו-${r.barcodes} ברקודים` });
    } catch (e) { setMsg({ kind: "error", text: "הייצוא נכשל: " + errorText(e) }); }
    setBusy(false);
  }

  return (
    <>
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <h2>ייצוא לאקסל</h2>
      <p className="muted">שני קבצים כמו באפליקציית האנדרואיד: מיקומים וכמויות (גיליונות: פירוט, סיכום, לפי מיקום, לא מוכרים) וברקודים כפולים. שורה לכל (מקט, מיקום, ברקוד).</p>
      <Button onClick={run} disabled={busy}>{busy ? "מכין קובץ…" : "הורד קבצי ספירה"}</Button>
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
    </div>
    <BackupSection />
    <ResetSection />
    </>
  );
}
