import { useState } from "react";
import type { CountDoc, Product, QuantityType } from "../types";
import { totalUnits } from "../lib/quantity";
import Button from "../ui/Button";
import { Notice } from "../ui/Notice";
import { parseQty } from "./logic";

const TYPES: QuantityType[] = ["יחידות", "חבילות", "משולב"];
const init = (n?: number) => (n ? String(n) : "");

interface Props {
  product: Product;
  location: string;
  existing?: CountDoc;
  onSave: (q: Pick<CountDoc, "quantityType" | "packageContent" | "packageCount" | "looseUnits" | "quantity">) => Promise<void>;
  onCancel: () => void;
}

/** Quantity entry: units / packages / mixed — same rules as the Android InventoryActivity. */
export default function QuantityForm({ product, location, existing, onSave, onCancel }: Props) {
  const [type, setType] = useState<QuantityType>(existing?.quantityType ?? "יחידות");
  const [units, setUnits] = useState(existing?.quantityType === "יחידות" ? String(existing.quantity) : "");
  const [content, setContent] = useState(init(existing?.packageContent));
  const [pkgs, setPkgs] = useState(init(existing?.packageCount));
  const [loose, setLoose] = useState(init(existing?.looseUnits));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const n = (s: string) => parseQty(s) ?? 0;
  const total = totalUnits({ quantityType: type, units: n(units), packageContent: n(content), packageCount: n(pkgs), looseUnits: n(loose) });

  const save = async () => {
    if (type === "יחידות" && parseQty(units) === null) return setErr("יש להזין כמות תקינה");
    if (type !== "יחידות" && (parseQty(content) === null || parseQty(pkgs) === null))
      return setErr("יש להזין כמות תכולה וכמות חבילות תקינות");
    if (type === "משולב" && parseQty(loose) === null) return setErr("יש להזין כמות יחידות בודדות תקינה");
    setBusy(true);
    try {
      await onSave({
        quantityType: type,
        packageContent: type === "יחידות" ? 0 : n(content),
        packageCount: type === "יחידות" ? 0 : n(pkgs),
        looseUnits: type === "משולב" ? n(loose) : 0,
        quantity: total,
      });
    } catch { setErr("השמירה נכשלה"); setBusy(false); }
  };

  const field = (label: string, v: string, set: (s: string) => void) => (
    <label>{label}
      <input type="text" inputMode="numeric" pattern="[0-9]*" value={v} onChange={(e) => { setErr(null); set(e.target.value); }} />
    </label>
  );

  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div><div className="w-big">{product.description || product.sku}</div>
        <small className="muted">מקט {product.sku} · ברקוד {product.barcode} · מיקום {location}</small></div>
      {existing && <Notice kind="info">כבר נספר: {existing.quantity} (ע"י {existing.userName}). השמירה תחליף את הכמות.</Notice>}
      <div className="w-tabs">
        {TYPES.map((t) => (
          <Button key={t} variant={t === type ? "primary" : "secondary"} onClick={() => { setType(t); setErr(null); }}>{t}</Button>
        ))}
      </div>
      {type === "יחידות" && field("כמות יחידות", units, setUnits)}
      {type !== "יחידות" && field("תכולת חבילה (יחידות)", content, setContent)}
      {type !== "יחידות" && field("כמות חבילות", pkgs, setPkgs)}
      {type === "משולב" && field("יחידות בודדות", loose, setLoose)}
      <div className="w-big">סך הכל יחידות: {total}</div>
      {err && <Notice kind="error">{err}</Notice>}
      <div className="w-row">
        <Button disabled={busy} onClick={save}>שמור והמשך</Button>
        <Button variant="secondary" onClick={onCancel}>ביטול</Button>
      </div>
    </div>
  );
}
