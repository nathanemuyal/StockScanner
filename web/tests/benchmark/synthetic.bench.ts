/**
 * Synthetic stress benchmark (npm run bench:scan): each format x degradation x severity, read by zxing-wasm alone and by
 * our pipeline (still / live). Prints, per condition and format, the hardest level still read every time, and every
 * wrong read. BENCH_CONDITIONS=noise,rotation limits it; BENCH_DUMP=<dir> writes the images as PNG.
 */
import fs from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import { conditions, specs } from "../helpers/stress";
import { ENGINES, newTally, runEngine, score, table, type Engine, type Tally } from "./bench";

const only = process.env.BENCH_CONDITIONS?.split(",");
const dump = process.env.BENCH_DUMP;

describe("benchmark: synthetic stress images", () => {
  it("threshold per format and degradation, never a wrong read", async () => {
    const all = specs();
    const formats = [...new Set(all.map((s) => s.format))];
    const rows: [string, Record<Engine, Tally>][] = [];
    const thr: string[] = ["condition".padEnd(22) + formats.map((f) => f.padEnd(26)).join(""),
      "".padEnd(22) + formats.map(() => "zxing / still / live".padEnd(26)).join("")];
    for (const cond of conditions().filter((c) => !only || only.some((o) => c.name.startsWith(o)))) {
      const tally = { zxing: newTally(), still: newTally(), live: newTally() };
      const cells: string[] = [];
      for (const format of formats) {
        // per engine: the last level (easiest first) up to which every value was read
        const reach: Record<Engine, string> = { zxing: "-", still: "-", live: "-" };
        const broken: Record<Engine, boolean> = { zxing: false, still: false, live: false };
        for (const [li, level] of cond.levels.entries()) {
          const okAll: Record<Engine, boolean> = { zxing: true, still: true, live: true };
          for (const [si, s] of all.filter((x) => x.format === format).entries()) {
            const { img, expected } = await level.make(s, 1000 * li + si + 1);
            if (dump) {
              const p = new PNG({ width: img.width, height: img.height });
              p.data = Buffer.from(img.data.buffer);
              fs.mkdirSync(dump, { recursive: true });
              fs.writeFileSync(path.join(dump, `${cond.name.replace(/\W+/g, "_")}-${level.label}-${s.value}.png`), PNG.sync.write(p));
            }
            for (const e of ENGINES) {
              const res = score(tally[e], await runEngine(e, img), expected, `${format} ${level.label} ${s.value}`);
              if (res !== "ok") okAll[e] = false;
            }
          }
          for (const e of ENGINES) {
            if (!okAll[e]) broken[e] = true;
            else if (!broken[e]) reach[e] = level.label;
          }
        }
        cells.push(`${reach.zxing} / ${reach.still} / ${reach.live}`.padEnd(26));
      }
      thr.push(cond.name.padEnd(22) + cells.join(""));
      rows.push([cond.name, tally]);
    }
    console.log(`== synthetic: hardest level read every time (levels easiest first) ==\n${thr.join("\n")}`);
    console.log(table("synthetic stress (images: ok/wrong/none, avg ms per image)", rows));
    expect(rows.flatMap(([g, r]) => [...r.still.wrongList, ...r.live.wrongList].map((w) => `${g} ${w}`))).toEqual([]);
  }, 3_600_000);
});
