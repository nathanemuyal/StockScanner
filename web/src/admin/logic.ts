import type { Area, CountDoc, UserDoc } from "../types";

export type CountRow = CountDoc & { id: string };

const ALPHABET = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

/** Random URL-safe token (default 24 chars) from crypto.getRandomValues, no modulo bias. */
export function generateJoinToken(len = 24, rnd: (a: Uint8Array) => Uint8Array = (a) => crypto.getRandomValues(a)): string {
  let out = "";
  const limit = 256 - (256 % ALPHABET.length);
  while (out.length < len) {
    for (const b of rnd(new Uint8Array(len))) {
      if (b < limit && out.length < len) out += ALPHABET[b % ALPHABET.length];
    }
  }
  return out;
}

export function parsePrefixes(s: string): string[] {
  return s.split(",").map((x) => x.trim()).filter(Boolean);
}

export function exportFileName(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `ספירה_${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.xlsx`;
}

/** pending first, then approved, then blocked; by name inside each group */
export function sortUsers(users: UserDoc[]): UserDoc[] {
  const rank = { pending: 0, approved: 1, blocked: 2 } as const;
  return [...users].sort((a, b) => rank[a.status] - rank[b.status] || a.name.localeCompare(b.name, "he"));
}

export interface Stats {
  total: number;
  lines: number;
  byArea: { key: string; label: string; lines: number; units: number }[];
  byWorker: { key: string; label: string; lines: number; units: number }[];
}

export function computeStats(counts: CountDoc[], areas: Pick<Area, "id" | "name">[]): Stats {
  const area = new Map<string, { lines: number; units: number }>();
  const worker = new Map<string, { label: string; lines: number; units: number }>();
  let total = 0;
  for (const c of counts) {
    total += c.quantity;
    const ak = c.areaId ?? "";
    const a = area.get(ak) ?? { lines: 0, units: 0 };
    a.lines++; a.units += c.quantity; area.set(ak, a);
    const w = worker.get(c.uid) ?? { label: c.userName, lines: 0, units: 0 };
    w.lines++; w.units += c.quantity; worker.set(c.uid, w);
  }
  const name = (id: string) => areas.find((x) => x.id === id)?.name ?? (id ? "אזור שנמחק" : "ללא אזור");
  const byArea = [...area].map(([key, v]) => ({ key, label: name(key), ...v })).sort((a, b) => b.lines - a.lines);
  const byWorker = [...worker].map(([key, v]) => ({ key, ...v })).sort((a, b) => b.lines - a.lines);
  return { total, lines: counts.length, byArea, byWorker };
}

export function lastCounts<T extends { updatedAt?: { toMillis(): number } | null }>(counts: T[], n = 20): T[] {
  return [...counts].sort((a, b) => (b.updatedAt?.toMillis() ?? 0) - (a.updatedAt?.toMillis() ?? 0)).slice(0, n);
}

export function searchCounts<T extends CountDoc>(counts: T[], q: string): T[] {
  const s = q.trim().toLowerCase();
  if (!s) return counts;
  return counts.filter((c) => [c.sku, c.barcode, c.description, c.location, c.userName].some((v) => (v ?? "").toLowerCase().includes(s)));
}

export function fmtTime(t?: { toDate(): Date } | null): string {
  return t ? t.toDate().toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" }) : "—";
}
