import { blurred, burst, inCameraFrame, loadJpeg, scaleTo } from "./images";
import { path } from "./fixtures";
import type { RawImage } from "../../src/lib/scanPipeline";
import type { Strategy } from "./strategies";

export interface Row { group: string; name: string; expected: string | null; got: string | null }
export type Frames = (name: string) => RawImage[];

const cache = new Map<string, RawImage>();
export const load = (n: string): RawImage => {
  let i = cache.get(n);
  if (!i) { i = loadJpeg(path(n)); cache.set(n, i); }
  return i;
};
export const loadRoot = (n: string): RawImage => {
  let i = cache.get(n);
  if (!i) { i = loadJpeg(n); cache.set(n, i); }
  return i;
};

export const framesOf = {
  burst: (n: string) => burst(load(n)),
  inFrame: (n: string) => burst(inCameraFrame(load(n))),
  single: (n: string) => [load(n)],
  singleInFrame: (n: string) => [inCameraFrame(load(n))],
  lowRes: (side: number) => (n: string) => burst(scaleTo(load(n), side)),
  blurred: (n: string) => burst(blurred(load(n))),
};

export async function run(strategy: Strategy, group: string, items: Record<string, string | null>, frames: Frames, mode: "product" | "location" = "product"): Promise<Row[]> {
  const rows: Row[] = [];
  for (const [name, expected] of Object.entries(items)) rows.push({ group, name, expected, got: await strategy(frames(name), mode) });
  return rows;
}

/** Every `step`-th entry (keeps the heavy degraded groups inside the test time budget). */
export const every = <T>(r: Record<string, T>, step: number): Record<string, T> =>
  Object.fromEntries(Object.entries(r).filter((_, i) => i % step === 0));

export const digits = (r: Record<string, string>) => Object.fromEntries(Object.entries(r).filter(([, v]) => /^\d+$/.test(v)));

const show = (s: string | null) => (s === null ? "-" : s.replace(/\u001D/g, "<GS>").slice(0, 28));

export function summarize(rows: Row[]) {
  const out: Record<string, { read: number; total: number; wrong: string[] }> = {};
  for (const g of new Set(rows.map((r) => r.group))) {
    const rs = rows.filter((r) => r.group === g);
    out[g] = {
      read: rs.filter((r) => r.expected !== null && r.got === r.expected).length,
      total: rs.filter((r) => r.expected !== null).length,
      wrong: rs.filter((r) => r.got !== null && r.got !== r.expected).map((r) => `${r.name}: expected ${show(r.expected)}, got ${show(r.got)}`),
    };
  }
  return out;
}

/** Baseline table (file, expected, got) + per-group hit rate, printed to the test log. */
export function printTable(title: string, rows: Row[]) {
  const lines = [`== ${title} ==`, "group".padEnd(15) + "file".padEnd(60) + "expected".padEnd(30) + "got".padEnd(30)];
  for (const r of rows) {
    lines.push(`${r.group.padEnd(15)}${r.name.padEnd(60)}${show(r.expected).padEnd(30)}${show(r.got).padEnd(30)}${r.got === r.expected ? "ok" : r.got === null ? "miss" : "WRONG"}`);
  }
  for (const [g, v] of Object.entries(summarize(rows))) lines.push(`  ${g.padEnd(16)}${v.read}/${v.total}${v.wrong.length ? `   WRONG x${v.wrong.length}` : ""}`);
  console.log(lines.join("\n"));
}

export function assertNoWrong(rows: Row[]): string[] {
  return Object.values(summarize(rows)).flatMap((v) => v.wrong);
}
