/**
 * Full benchmark on the zxing-cpp sample images (npm run bench:scan; fetch them first with npm run fetch:datasets).
 * Per folder: zxing-wasm alone vs our pipeline as a still photo and as a live camera. BENCH_FOLDERS=a,b limits it.
 */
import { describe, expect, it } from "vitest";
import { hasZxingCpp, listSamples, loadSample, ZXING_CPP_FOLDERS } from "../helpers/datasets";
import { ENGINES, newTally, runEngine, score, table, type Engine, type Tally } from "./bench";

const folders = process.env.BENCH_FOLDERS?.split(",") ?? ZXING_CPP_FOLDERS;

describe.skipIf(!hasZxingCpp())("benchmark: zxing-cpp samples", () => {
  it("per folder: zxing alone / pipeline still / pipeline live", async () => {
    const rows: [string, Record<Engine, Tally>][] = [];
    const hard: Record<Engine, Tally> = { zxing: newTally(), still: newTally(), live: newTally() };
    const detail: string[] = [];
    for (const folder of folders) {
      const r = { zxing: newTally(), still: newTally(), live: newTally() };
      for (const s of listSamples(folder)) {
        const img = await loadSample(s);
        const marks: string[] = [];
        for (const e of ENGINES) {
          const o = await runEngine(e, img);
          const res = score(r[e], o, s.expected, s.file, s.binary);
          if (s.hard && !folder.startsWith("none")) score(hard[e], o, s.expected, `${folder}/${s.file}`, s.binary);
          marks.push(`${e}=${res}${o.got.length ? `(${o.got[0].slice(0, 20)})` : ""}`);
        }
        detail.push(`${folder}/${s.file}${s.hard ? " [hard]" : ""} ${img.width}x${img.height}: ${marks.join(" ")}`);
      }
      rows.push([folder, r]);
    }
    if (process.env.BENCH_DETAIL) console.log(detail.join("\n"));
    console.log(table("zxing-cpp samples (images: ok/wrong/none, avg ms per image)", rows));
    console.log(table("of which zxing-cpp's own 'not expected to read' images", [["hard", hard]]));
    // precision first: the pipeline never returns a wrong value
    expect(rows.flatMap(([g, r]) => [...r.still.wrongList, ...r.live.wrongList].map((w) => `${g} ${w}`))).toEqual([]);
  }, 3_600_000);
});
