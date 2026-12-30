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
  if (existing) {
    const type = normalizeType(existing.quantityType);
    return {
      type,
      units: type === TYPE_UNITS ? init(existing.quantity) : "",
      content: init(existing.packageContent), pkgs: init(existing.packageCount), loose: init(existing.looseUnits),
    };
  }
  const type: QuantityType = info?.role === "אריזה" ? TYPE_PACKAGE : info?.role === "מעורב" ? TYPE_MIXED : TYPE_UNITS;
  return { type, units: "", content: info && info.content > 0 ? String(info.content) : "", pkgs: "", loose: "" };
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

export default function QuantityForm({ product, location, barcode, info, existing, recount, onSave, onCancel, onRescan }: Props) {
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(existing?.nameNote ?? "");
  const [noteOpen, setNoteOpen] = useState(!!existing?.nameNote);
  const { fields, read } = useQuantity(initial(existing, info), () => setErr(null));

  const save = async () => {
    const q = read();
    if (typeof q === "string") return setErr(q);
    setBusy(true);
    try { await onSave(q, noteOpen ? note : ""); } catch { setErr("השמירה נכשלה"); setBusy(false); }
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
      {noteOpen ? (
        <label>המלצה לשם אחר למוצר
          <input maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="איך נכון לקרוא למוצר?" />
          <small className="muted">ההמלצה נשלחת למנהל כהערה. השם בקטלוג לא משתנה.</small>
        </label>
      ) : <Button variant="secondary" onClick={() => setNoteOpen(true)}>✏️ המלץ על שם אחר למוצר</Button>}
      {err && <Notice kind="error">{err}</Notice>}
      <div className="w-row">
        <Button disabled={busy} onClick={save}>שמור והמשך</Button>
        {onRescan && <Button variant="secondary" onClick={onRescan}>סרוק שוב</Button>}
        <Button variant="secondary" onClick={onCancel}>ביטול</Button>
      </div>
    </div>
  );
}
