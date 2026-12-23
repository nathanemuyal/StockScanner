import { serverTimestamp } from "firebase/firestore";
import type { CountDoc, QuantityType } from "../types";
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

/** Single shared builder of the doc every writer (worker, admin unknown-item, admin edit) stores. */
export function buildCountData(
  row: { sku: string; barcode: string; description: string; location: string; areaId: string | null; uid: string; userName: string },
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

/**
 * Add a new count on top of an earlier one of the same row (a worker back at a finished location adds, without
 * seeing the old figure). Same package content keeps the breakdown (packages + loose units); otherwise units.
 */
export function addQuantity(prev: CountQuantity, add: CountQuantity): CountQuantity {
  const total = (prev.quantity || 0) + (add.quantity || 0);
  const isUnits = (q: CountQuantity) => normalizeType(q.quantityType) === TYPE_UNITS;
  if (isUnits(prev) && isUnits(add)) return unitsQuantity(total);
  const content = !isUnits(prev) ? prev.packageContent : add.packageContent;
  const sameContent = (isUnits(prev) || prev.packageContent === content) && (isUnits(add) || add.packageContent === content);
  if (!content || !sameContent) return unitsQuantity(total);
  const part = (q: CountQuantity) => isUnits(q)
    ? { pkgs: 0, loose: q.quantity || 0 }
    : { pkgs: q.packageCount || 0, loose: q.quantity - content * (q.packageCount || 0) };
  const a = part(prev), b = part(add);
  const packageCount = a.pkgs + b.pkgs, looseUnits = a.loose + b.loose;
  return {
    quantityType: looseUnits > 0 ? TYPE_MIXED : TYPE_PACKAGE,
    packageContent: content, packageCount, looseUnits, quantity: content * packageCount + looseUnits,
  };
}
