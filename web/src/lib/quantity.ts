import type { QuantityInput, QuantityType } from "../types";

/** Mirrors Android ProductEntity.TYPE_* */
export const TYPE_UNITS: QuantityType = "יחידות";
export const TYPE_PACKAGE: QuantityType = "אריזות";
export const TYPE_MIXED: QuantityType = "מעורב";
export const QUANTITY_TYPES: QuantityType[] = [TYPE_UNITS, TYPE_PACKAGE, TYPE_MIXED];

/** Docs written before the alignment used "חבילות"; anything unknown is units (like ExcelReader). */
export function normalizeType(t: unknown): QuantityType {
  if (t === "אריזות" || t === "חבילות") return TYPE_PACKAGE;
  if (t === "מעורב" || t === "משולב") return TYPE_MIXED;
  return TYPE_UNITS;
}

const n = (v: unknown) => {
  const x = Number(v);
  return Number.isFinite(x) && x > 0 ? Math.floor(x) : 0;
};

/** Total units: units -> units; packages -> content*count; mixed -> content*count + loose */
export function totalUnits(q: QuantityInput): number {
  switch (normalizeType(q.quantityType)) {
    default:
      return n(q.units ?? q.looseUnits);
    case TYPE_PACKAGE:
      return n(q.packageContent) * n(q.packageCount);
    case TYPE_MIXED:
      return n(q.packageContent) * n(q.packageCount) + n(q.looseUnits);
  }
}
