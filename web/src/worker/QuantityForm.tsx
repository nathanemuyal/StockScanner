import { useState } from "react";
import type { BarcodeInfo, CountDoc, Product, QuantityType } from "../types";
import { QUANTITY_TYPES, TYPE_MIXED, TYPE_PACKAGE, TYPE_UNITS, normalizeType, totalUnits } from "../lib/quantity";
import type { CountQuantity } from "../lib/counts";
import Button from "../ui/Button";
import { Notice } from "../ui/Notice";
import { parseQty } from "./logic";

const TYPES = QUANTITY_TYPES;
const init = (n?: number) => (n ? String(n) : "");

interface Props {
  product: Product;
  location: string;
  /** the scanned barcode and what it means (role/content), like Android BarcodeEntity */
  barcode?: string;
  info?: BarcodeInfo;
  existing?: CountDoc;
  /** back at a finished location: the quantity replaces the earlier count, which is not shown */
  recount?: boolean;
  /** nameNote: the worker's suggestion for a better product name, "" = none */
  onSave: (q: CountQuantity, nameNote: string) => Promise<void>;
  onCancel: () => void;
  /** Back to the camera: the scan was not the product in hand. */
  onRescan?: () => void;
}

/** Quantity entry: units / packages / mixed — same rules as the Android InventoryActivity. */
/** InventoryActivity: a counted row is restored as typed; otherwise the code's role shapes the form, counting fields empty. */
function initial(existing?: CountDoc, info?: BarcodeInfo): QuantityInit {
  if (existing) return typedQuantity(existing);
  const type: QuantityType = info?.role === "אריזה" ? TYPE_PACKAGE : info?.role === "מעורב" ? TYPE_MIXED : TYPE_UNITS;
  return { type, units: "", content: info && info.content > 0 ? String(info.content) : "", pkgs: "", loose: "" };
}

/** A saved quantity as it was typed, to correct it. */
export function typedQuantity(q: CountQuantity): QuantityInit {
  const type = normalizeType(q.quantityType);
  return {
    type,
    units: type === TYPE_UNITS ? init(q.quantity) : "",
    content: init(q.packageContent), pkgs: init(q.packageCount), loose: init(q.looseUnits),
  };
}

const ROLE_LABEL = { "בודד": "ברקוד בודד", "אריזה": "ברקוד אריזה", "מעורב": "ברקוד אריזה ובודד" } as const;

interface QuantityInit { type: QuantityType; units: string; content: string; pkgs: string; loose: string }

/** The units / packages / mixed choice with its fields, shared by the count form and the request sent to the admin. */
export function useQuantity(ini: QuantityInit, onChange?: () => void) {
  const [type, setType] = useState<QuantityType>(ini.type);
  const [units, setUnits] = useState(ini.units);
  const [content, setContent] = useState(ini.content);
  const [pkgs, setPkgs] = useState(ini.pkgs);
  const [loose, setLoose] = useState(ini.loose);

  const n = (s: string) => parseQty(s) ?? 0;
  const total = totalUnits({ quantityType: type, units: n(units), packageContent: n(content), packageCount: n(pkgs), looseUnits: n(loose) });

  /** What was typed, or the message saying what is missing. */
  const read = (): CountQuantity | string => {
    if (type === TYPE_UNITS && parseQty(units) === null) return "יש להזין כמות תקינה";
    if (type !== TYPE_UNITS && (parseQty(content) === null || parseQty(pkgs) === null)) return "יש להזין כמות תכולה וכמות חבילות תקינות";
    if (type === TYPE_MIXED && parseQty(loose) === null) return "יש להזין כמות יחידות בודדות תקינה";
    return {
      quantityType: type,
      packageContent: type === TYPE_UNITS ? 0 : n(content),
      packageCount: type === TYPE_UNITS ? 0 : n(pkgs),
      looseUnits: type === TYPE_MIXED ? n(loose) : 0,
      quantity: total,
    };
  };

  const field = (label: string, v: string, set: (s: string) => void) => (
    <label>{label}
      <input type="text" inputMode="numeric" pattern="[0-9]*" value={v} onChange={(e) => { onChange?.(); set(e.target.value); }} />
    </label>
  );
  const fields = (
    <>
      <div className="w-tabs">
        {TYPES.map((t) => (
          <Button key={t} type="button" variant={t === type ? "primary" : "secondary"} onClick={() => { setType(t); onChange?.(); }}>{t}</Button>
        ))}
      </div>
      {type === TYPE_UNITS && field("כמות יחידות", units, setUnits)}
      {type !== TYPE_UNITS && field("תכולת חבילה (יחידות)", content, setContent)}
      {type !== TYPE_UNITS && field("כמות חבילות", pkgs, setPkgs)}
      {type === TYPE_MIXED && field("יחידות בודדות", loose, setLoose)}
      <div className="w-big">סך הכל יחידות: {total}</div>
    </>
  );
  return { fields, read };
}

/**
 * A suggestion for a better product name, behind its own button and a second "are you sure" step that shows both names:
 * it is meant for a name that is really wrong, not for every product. Only an approved one is saved with the count.
 */
function NameSuggestion({ current, note, onNote, onPending }: {
  current: string; note: string; onNote: (s: string) => void; onPending: (pending: boolean) => void;
}) {
  const [step, setStep] = useState<"" | "edit" | "confirm">("");
  const [draft, setDraft] = useState("");
  const go = (s: typeof step) => { setStep(s); onPending(s !== ""); };
  const text = draft.trim();

  if (step === "edit") return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <b>המלצה לשינוי שם המוצר</b>
      <small>השם היום: <b>{current}</b></small>
      <label>השם שאתה ממליץ
        <input maxLength={200} value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus />
      </label>
      <div className="w-row">
        <Button disabled={!text || text === current.trim()} onClick={() => go("confirm")}>המשך לאישור</Button>
        <Button variant="secondary" onClick={() => go("")}>בטל המלצה</Button>
      </div>
    </div>
  );
  if (step === "confirm") return (
    <Notice kind="warning">
      <b>רגע, בטוח שצריך לשנות את השם?</b>
      <div>השם היום: <b>{current}</b></div>
      <div>השם שהמלצת: <b>{text}</b></div>
      <small>בדוק שוב מול מה שמודפס על המוצר. ההמלצה תישלח למנהל עם השם שלך.</small>
      <div className="w-row" style={{ marginTop: 8 }}>
        <Button onClick={() => { onNote(text); go(""); }}>כן, אני בטוח</Button>
        <Button variant="secondary" onClick={() => go("edit")}>חזור לתיקון</Button>
        <Button variant="secondary" onClick={() => go("")}>בטל המלצה</Button>
      </div>
    </Notice>
  );
  if (note) return (
    <Notice kind="info">
      ✏️ המלצה לשינוי שם: <b>{note}</b>
      <div className="w-row" style={{ marginTop: 8 }}>
        <Button variant="secondary" onClick={() => { setDraft(note); go("edit"); }}>שנה המלצה</Button>
        <Button variant="secondary" onClick={() => onNote("")}>הסר המלצה</Button>
      </div>
    </Notice>
  );
  return <Button variant="secondary" onClick={() => { setDraft(""); go("edit"); }}>✏️ המלץ על שינוי שם</Button>;
}

export default function QuantityForm({ product, location, barcode, info, existing, recount, onSave, onCancel, onRescan }: Props) {
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(existing?.nameNote ?? "");
  const [notePending, setNotePending] = useState(false); // a suggestion was started and neither approved nor cancelled
  const { fields, read } = useQuantity(initial(existing, info), () => setErr(null));

  const save = async () => {
    const q = read();
    if (typeof q === "string") return setErr(q);
    if (notePending) return setErr("התחלת המלצה לשינוי שם: יש לאשר או לבטל אותה לפני השמירה");
    setBusy(true);
    try { await onSave(q, note); } catch { setErr("השמירה נכשלה"); setBusy(false); }
  };

  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div><div className="w-big">{product.description || product.sku}</div>
        <div className="w-code" dir="ltr">{barcode ?? product.barcode}</div>
        <small className="muted">מקט {product.sku} · מיקום {location} · בדקו שהברקוד זהה למודפס</small>
        {info && <div><small>{ROLE_LABEL[info.role]}{info.content > 0 ? ` · ${info.content} יח' באריזה` : ""}</small></div>}</div>
      {recount && <Notice kind="info">אם המוצר כבר נספר כאן, הכמות הזאת תחליף את הקודמת.</Notice>}
      {existing && <Notice kind="info">כבר נספר: {existing.quantity} (ע"י {existing.userName}). השמירה תחליף את הכמות.</Notice>}
      {fields}
      <NameSuggestion current={product.description || product.sku} note={note} onNote={setNote}
        onPending={(p) => { setNotePending(p); setErr(null); }} />
      {err && <Notice kind="error">{err}</Notice>}
      <div className="w-row">
        <Button disabled={busy} onClick={save}>שמור והמשך</Button>
        {onRescan && <Button variant="secondary" onClick={onRescan}>סרוק שוב</Button>}
        <Button variant="secondary" onClick={onCancel}>ביטול</Button>
      </div>
    </div>
  );
}
