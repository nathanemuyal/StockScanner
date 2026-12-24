import { serverTimestamp } from "firebase/firestore";
import type { CountDoc, QuantityType } from "../types";
import { TYPE_UNITS } from "./quantity";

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
