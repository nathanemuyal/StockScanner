import { useEffect, useRef, useState } from "react";
import { useEmulator } from "../firebase";
import { downloadBackup, findMissing, lastBackup, parseBackup, restore, type Missing } from "../lib/backup";
import { errorText } from "../lib/quota";
import Button from "../ui/Button";
import { Notice } from "../ui/Notice";

const DAY = 20 * 3600_000; // a little less than a day, so that it does not get later every day
const RETRY = 3600_000;
const TRIED = "lastBackupTry";

/** Owner, on a computer: one backup file a day while the panel is open. Quiet; the export tab shows when it was. */
export function AutoBackup() {
  useEffect(() => {
    if (!matchMedia("(min-width: 768px)").matches) return; // a phone would fill up with files
    if (useEmulator && !localStorage.getItem("autoBackupInTests")) return;
    const run = () => {
      const now = Date.now();
      if (now - (lastBackup()?.at ?? 0) < DAY || now - Number(localStorage.getItem(TRIED) ?? 0) < RETRY) return;
      localStorage.setItem(TRIED, String(now)); // also keeps a second open tab from doing the same
      downloadBackup().catch(() => undefined); // no answer or no quota: again in an hour
    };
    const first = window.setTimeout(run, 15_000), t = window.setInterval(run, 5 * 60_000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, []);
  return null;
}

const LABEL: Record<keyof Missing, string> = {
  counts: "ספירות", unknownItems: "פריטים לא מוכרים", barcodeAliases: "שיוכי ברקודים", extraProducts: "מקטים ידניים", areas: "אזורים",
};

export default function BackupSection() {
  const [last, setLast] = useState(lastBackup);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const f = () => setLast(lastBackup());
    window.addEventListener("backup-done", f);
    return () => window.removeEventListener("backup-done", f);
  }, []);
  const run = async (what: string, f: () => Promise<string | null>) => {
    setBusy(what); setMsg(null);
    try { const text = await f(); setMsg(text ? { kind: "success", text } : null); } catch (e) { setMsg({ kind: "error", text: errorText(e) }); }
    setBusy("");
  };

  const backup = () => run("מכין גיבוי…", async () => {
    const r = await downloadBackup();
    return `הגיבוי ירד: ${r.counts} ספירות ו-${r.unknown} פריטים לא מוכרים.`;
  });
  const load = (file: File) => run("בודק מה חסר…", async () => {
    const b = parseBackup(await file.text());
    const missing = await findMissing(b);
    const parts = (Object.keys(LABEL) as (keyof Missing)[]).filter((c) => missing[c].length).map((c) => `${missing[c].length} ${LABEL[c]}`);
    if (!parts.length) return "לא חסר כלום: כל מה שבגיבוי נמצא בשרת.";
    if (!confirm(`הגיבוי מ-${new Date(b.at).toLocaleString("he-IL")}.\n\nחסרים בשרת ויוחזרו: ${parts.join(", ")}.\n\n` +
      `מה שקיים בשרת לא ישתנה. שים לב: יוחזר גם מה שנמחק בכוונה אחרי הגיבוי. להמשיך?`)) return null;
    const n = await restore(b, missing, (done, total) => setBusy(`משחזר… ${done}/${total}`));
    return `שוחזרו ${n} רשומות.`;
  });

  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 16 }}>
      <h2>גיבוי מלא</h2>
      <p className="muted">קובץ אחד עם כל הספירות, הפריטים הלא מוכרים והתמונות, שיוכי הברקודים, האזורים והעובדים. במחשב הוא יורד לבד פעם ביום, כשמסך הניהול פתוח.</p>
      <p style={{ margin: 0 }}>{last ? <>גיבוי אחרון במכשיר הזה: <b>{new Date(last.at).toLocaleString("he-IL")}</b> ({last.counts} ספירות)</> : <b>עוד לא נעשה גיבוי במכשיר הזה.</b>}</p>
      <div className="row">
        <Button onClick={() => void backup()} disabled={!!busy}>{busy || "הורד גיבוי עכשיו"}</Button>
        <Button variant="secondary" onClick={() => input.current?.click()} disabled={!!busy}>שחזר מקובץ</Button>
        <input ref={input} type="file" accept=".json,application/json" hidden aria-label="קובץ גיבוי"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void load(f); }} />
      </div>
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
    </div>
  );
}
