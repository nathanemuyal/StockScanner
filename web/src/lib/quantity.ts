import type { QuantityInput } from "../types";

const n = (v: unknown) => {
  const x = Number(v);
  return Number.isFinite(x) && x > 0 ? Math.floor(x) : 0;
};

/** Total units: units -> units; packages -> content*count; mixed -> content*count + loose */
export function totalUnits(q: QuantityInput): number {
  switch (q.quantityType) {
    case "יחידות":
      return n(q.units ?? q.looseUnits);
    case "חבילות":
      return n(q.packageContent) * n(q.packageCount);
    case "משולב":
      return n(q.packageContent) * n(q.packageCount) + n(q.looseUnits);
  }
}
