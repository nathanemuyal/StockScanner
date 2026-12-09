/**
 * Benchmark core: run one image through the plain zxing-wasm reader (what the library alone can do) and through our
 * pipeline (still photo / live camera), and tally right, wrong and missed reads per group.
 */
import { burst } from "../helpers/images";
import { lastRun, pipeline } from "../helpers/strategies";
import { nodeReader } from "../helpers/zxingNode";
import { normalizeHit } from "../helpers/datasets";
import { PRODUCT_ZX_FORMATS, pickAimed, scanFrame, type RawImage } from "../../src/lib/scanPipeline";

export type Engine = "zxing" | "still" | "live";
export const ENGINES: Engine[] = ["zxing", "still", "live"];

export interface Outcome { got: string[]; ms: number; frames?: number }

/** zxing-wasm alone, every option on, all product formats, no filtering: every value it returns. */
async function zxingAlone(img: RawImage): Promise<string[]> {
  const hits = await nodeReader(img, { formats: PRODUCT_ZX_FORMATS, tryHarder: true, tryRotate: true, tryInvert: true, tryDownscale: true });
  return [...new Set(hits.filter((h) => h.isValid !== false).map(normalizeHit))];
}

const live = pipeline({ currentLocation: null });

export async function runEngine(engine: Engine, img: RawImage, frames?: RawImage[]): Promise<Outcome> {
  const t0 = performance.now();
  if (engine === "zxing") return { got: await zxingAlone(img), ms: performance.now() - t0 };
  if (engine === "still") {
    const c = pickAimed(await scanFrame(nodeReader, img, { mode: "product", effort: "still", currentLocation: null }), img.width, img.height);
    return { got: c ? [c.value] : [], ms: performance.now() - t0 };
  }
  const v = await live(frames ?? burst(img), "product");
  return { got: v ? [v] : [], ms: performance.now() - t0, frames: lastRun.frames };
}

export interface Tally {
  images: number; ok: number; wrong: number; none: number; ms: number;
  /** live: frames decoded in total, and over accepted scans only */
  frames: number; framesOk: number; wrongList: string[];
}
export const newTally = (): Tally => ({ images: 0, ok: 0, wrong: 0, none: 0, ms: 0, frames: 0, framesOk: 0, wrongList: [] });

/**
 * Score one outcome. Right: something was read and all of it is expected. Wrong: any value not expected (for zxing
 * alone, which may return several codes, one stray value makes the image wrong). `neutral`: cannot be judged.
 */
export function score(t: Tally, o: Outcome, expected: string[], label: string, neutral = false) {
  t.images++; t.ms += o.ms; t.frames += o.frames ?? 0;
  if (!o.got.length) { t.none++; return "none"; }
  if (neutral) { t.none++; return "neutral"; }
  const bad = o.got.filter((g) => !expected.includes(g));
  if (bad.length) { t.wrong++; t.wrongList.push(`${label}: expected ${show(expected.join("|"))} got ${show(bad.join("|"))}`); return "wrong"; }
  t.ok++; t.framesOk += o.frames ?? 0;
  return "ok";
}

const show = (s: string) => (s ? s.replace(/[\u0000-\u001F]/g, (c) => `<${c.charCodeAt(0)}>`).slice(0, 40) : "-");

export function table(title: string, rows: [string, Record<Engine, Tally>][]): string {
  const head = "group".padEnd(26) + ENGINES.map((e) => `| ${e.padEnd(6)} ok/wrong/none   ms`.padEnd(34)).join("");
  const lines = [`== ${title} ==`, head];
  const sum: Record<Engine, Tally> = { zxing: newTally(), still: newTally(), live: newTally() };
  const fmt = (t: Tally) => `| ${String(t.images).padStart(4)}: ${String(t.ok).padStart(4)}/${String(t.wrong).padStart(3)}/${String(t.none).padStart(4)} ${(t.ms / Math.max(1, t.images)).toFixed(0).padStart(6)}`.padEnd(34);
  for (const [g, r] of rows) {
    lines.push(g.padEnd(26) + ENGINES.map((e) => fmt(r[e])).join(""));
    for (const e of ENGINES) for (const k of ["images", "ok", "wrong", "none", "ms", "frames", "framesOk"] as const) sum[e][k] += r[e][k];
  }
  lines.push("TOTAL".padEnd(26) + ENGINES.map((e) => fmt(sum[e])).join(""));
  const l = sum.live;
  lines.push(`live: ${(l.framesOk / Math.max(1, l.ok)).toFixed(2)} frames per accepted scan, ${(l.ms / Math.max(1, l.frames)).toFixed(1)} ms per frame`);
  for (const [g, r] of rows) for (const e of ENGINES) for (const w of r[e].wrongList) lines.push(`  WRONG ${e.padEnd(5)} ${g}: ${w}`);
  return lines.join("\n");
}
