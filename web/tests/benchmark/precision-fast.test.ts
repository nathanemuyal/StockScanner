/**
 * Fast slice of the scan benchmark (npm run bench:scan has the full one), with hard limits: never a read on images
 * without a code, never a wrong read on retail 1D codes or on cut / side-by-side codes. The zxing-cpp images are
 * fetched by `npm run fetch:datasets`; without them those blocks are skipped.
 */
import { describe, expect, it } from "vitest";
import { hasZxingCpp, listSamples, loadSample } from "../helpers/datasets";
import { conditions, specs } from "../helpers/stress";
import { newTally, runEngine, score, type Engine } from "./bench";
import { nodeReader } from "../helpers/zxingNode";
import { scanFrame, type Pass, type RawImage } from "../../src/lib/scanPipeline";

async function bench(folders: string[], engines: Engine[]) {
  const t = Object.fromEntries(engines.map((e) => [e, newTally()]));
  for (const folder of folders) {
    for (const s of listSamples(folder)) {
      const img = await loadSample(s);
      for (const e of engines) score(t[e], await runEngine(e, img), s.expected, `${folder}/${s.file}`);
    }
  }
  return t;
}

describe.skipIf(!hasZxingCpp())("benchmark slice: zxing-cpp samples", () => {
  it("no read at all on images without a barcode (none-1, none-2)", async () => {
    const t = await bench(["none-1", "none-2"], ["still"]);
    expect(t.still.wrongList).toEqual([]);
    expect(t.still.ok).toBe(0);
  }, 120_000);

  it("no wrong read on EAN-13 / UPC-A photos, still and live", async () => {
    const t = await bench(["ean13-1", "ean13-2", "upca-2"], ["still", "live"]);
    expect([...t.still.wrongList, ...t.live.wrongList]).toEqual([]);
    // measured: still 84/124, live 80/124 (zxing-wasm alone: 78 right, 4 wrong)
    expect(t.still.ok).toBeGreaterThanOrEqual(82);
    expect(t.live.ok).toBeGreaterThanOrEqual(78);
  }, 180_000);
});

/** One pass alone (as the live planner runs it, then repeats it while it reads): the value it returns, if any. */
const onePass = async (img: RawImage, pass: Pass) => (await scanFrame(nodeReader, img, { mode: "product", passes: [pass] })).map((c) => c.value);
const synth = async (cond: string, label: string, value: string) => {
  const c = conditions().find((x) => x.name === cond)!, li = c.levels.findIndex((l) => l.label === label);
  const si = specs().findIndex((s) => s.value === value);
  return (await c.levels[li].make(specs()[si], 1000 * li + si + 1)).img;
};

describe("single passes that used to misread (measured on the benchmark)", () => {
  it("EAN-8 at 1 px per module, center crop enlarged 1.25x, read as 12900237", async () => {
    expect(await onePass(await synth("small in 1920x1080", "1px", "72900437"), { frac: 0.5, scale: "auto", prep: "none" })).not.toContain("12900237");
  });
  it("UPC-E seen at an angle, halved, read as 01232585 by 42 scan lines", async () => {
    expect(await onePass(await synth("perspective", "0.3", "01234565"), { frac: 1, scale: 0.5, prep: "none" })).toEqual([]);
  });
  it.skipIf(!hasZxingCpp())("UPC-E photo after local-mean binarization read as 00114455 by 60 scan lines", async () => {
    expect(await onePass(await loadSample({ folder: "upce-1", file: "2.png" }), { frac: 1, scale: 1, prep: "adaptive" })).not.toContain("00114455");
  });
});

describe("benchmark slice: synthetic cut and side-by-side codes", () => {
  it("a code cut by the frame edge or next to another is read right or not at all", async () => {
    const t = newTally();
    for (const cond of conditions().filter((c) => c.name.startsWith("cut edge") || c.name.startsWith("two side"))) {
      for (const [li, level] of cond.levels.entries()) {
        for (const [si, s] of specs().entries()) {
          const { img, expected } = await level.make(s, 1000 * li + si + 1);
          score(t, await runEngine("still", img), expected, `${cond.name} ${level.label} ${s.format} ${s.value}`);
        }
      }
    }
    expect(t.wrongList).toEqual([]);
    expect(t.ok).toBeGreaterThan(t.images / 3);
  }, 120_000);
});
