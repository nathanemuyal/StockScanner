import { serverTimestamp } from "firebase/firestore";
import type { CountDoc, QuantityType, UnknownItem } from "../types";
import { TYPE_MIXED, TYPE_PACKAGE, TYPE_UNITS, normalizeType } from "./quantity";

/** The one spelling of a shelf name: typed "a-1 " and scanned "A-1" are the same shelf. Counts are stored with it. */
export const normLocation = (s: string) => s.trim().toUpperCase();

/**
 * Deterministic count document id. Android keeps one row per (מקט, מיקום, ברקוד);
 * a package barcode and a unit barcode on one shelf are separate rows.
 */
export const countId = (location: string, sku: string, barcode: string) =>
  `${location}__${sku}__${barcode}`.replace(/\//g, "_");

/** Id format used before the per-barcode alignment (docs written then keep that id). */
export const legacyCountId = (location: string, sku: string) => `${location}__${sku}`.replace(/\//g, "_");

export type CountQuantity = Pick<CountDoc, "quantityType" | "packageContent" | "packageCount" | "looseUnits" | "quantity">;

/** The name suggestion as stored on a count; none = no fields (Firestore refuses undefined). `kept` = the row's earlier one. */
export function nameNoteFields(note: string, by: string, kept?: Pick<CountDoc, "nameNote" | "nameNoteBy">): Pick<CountDoc, "nameNote" | "nameNoteBy"> {
  const text = note.trim();
  if (!text) return {};
  return { nameNote: text, nameNoteBy: text === kept?.nameNote ? kept.nameNoteBy ?? by : by };
}

/** Single shared builder of the doc every writer (worker, admin unknown-item, admin edit) stores. */
export function buildCountData(
  row: { sku: string; barcode: string; description: string; location: string; areaId: string | null; uid: string; userName: string } & Pick<CountDoc, "nameNote" | "nameNoteBy">,
  q: CountQuantity,
  createdAt?: CountDoc["createdAt"],
) {
  return { ...row, ...q, createdAt: createdAt ?? serverTimestamp(), updatedAt: serverTimestamp() };
}

/** Plain units count (Android TYPE_UNITS): breakdown fields are always 0. */
export function unitsQuantity(quantity: number, type: QuantityType = TYPE_UNITS): CountQuantity {
  return { quantityType: type, packageContent: 0, packageCount: 0, looseUnits: 0, quantity };
}

/** Partial update used by the admin count edit. */
export const unitsPatch = (quantity: number) => ({ ...unitsQuantity(quantity), updatedAt: serverTimestamp() });

/** The quantity of a request sent to the admin, as the worker typed it; items of older versions are plain units. */
export function unknownQuantity(u: Pick<UnknownItem, "quantity" | "quantityType" | "packageContent" | "packageCount" | "looseUnits">): CountQuantity {
  const type = normalizeType(u.quantityType);
  if (type === TYPE_UNITS) return unitsQuantity(u.quantity);
  return { quantityType: type, packageContent: u.packageContent ?? 0, packageCount: u.packageCount ?? 0, looseUnits: u.looseUnits ?? 0, quantity: u.quantity };
}

/** Two counts in one row. Packages of the same content stay packages; any other content is added as loose units. */
export function addQuantity(a: CountQuantity, b: CountQuantity): CountQuantity {
  const quantity = a.quantity + b.quantity;
  const [main, other] = normalizeType(a.quantityType) === TYPE_UNITS ? [b, a] : [a, b];
  if (normalizeType(main.quantityType) === TYPE_UNITS) return unitsQuantity(quantity);
  const same = normalizeType(other.quantityType) !== TYPE_UNITS && other.packageContent === main.packageContent;
  const packageCount = main.packageCount + (same ? other.packageCount : 0);
  const looseUnits = quantity - main.packageContent * packageCount;
  return { quantityType: looseUnits > 0 ? TYPE_MIXED : TYPE_PACKAGE, packageContent: main.packageContent, packageCount, looseUnits, quantity };
}
