/** Pure helpers for the worker side. */

/** Israeli mobile 05X-XXXXXXX -> "05XXXXXXXXX" digits; accepts +972/972 prefixes. Returns null if invalid. */
export function normalizePhone(input: string): string | null {
  let d = input.replace(/[\s\-().]/g, "");
  if (d.startsWith("+972")) d = "0" + d.slice(4);
  else if (d.startsWith("972")) d = "0" + d.slice(3);
  return /^05\d{8}$/.test(d) ? d : null;
}

/** Deterministic count document id: one record per product per shelf. */
export const countId = (location: string, sku: string) => `${location}__${sku}`.replace(/\//g, "_");

/** Accepts a value only after it was seen on `need` consecutive frames. */
export function createConsensus(need = 2) {
  let last: string | null = null;
  let n = 0;
  return {
    push(value: string | null): string | null {
      if (!value) { last = null; n = 0; return null; }
      if (value === last) n++; else { last = value; n = 1; }
      if (n >= need) { last = null; n = 0; return value; }
      return null;
    },
    reset() { last = null; n = 0; },
  };
}

/** Parse a non-negative integer field; null when empty/invalid. */
export function parseQty(s: string): number | null {
  if (!/^\d+$/.test(s.trim())) return null;
  return Number(s.trim());
}
