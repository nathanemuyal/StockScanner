/**
 * A phone held still: the camera delivers the same picture frame after frame, so a pass that misreads a code does so
 * on every frame and two "agreeing" frames prove nothing.
 *
 * Measured before the fix with a sweep of the labeled photos at 1920/1280/960/800/640/480 px x 3 blur levels
 * (504 steady scans): 5 WRONG values accepted - 7290112357113 as 2282112357113 (food_01/02 at 960 px) and
 * 7290001491096 as 8290062491096 (food_10 at 800 px). In each, one pass (half size or upscaled, no preprocessing)
 * decoded the same symbol twice with two different values, the aim picked the wrong one, and that pass was then
 * repeated ("sticky") on the next identical frame, which "confirmed" it. The hand-held bursts gave 0 wrong.
 */
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LABELED, SMALL_READABLE } from "./helpers/fixtures";
import { lastRun, steady } from "./helpers/strategies";
import { assertNoWrong, digits, load, printTable, summarize, type Row } from "./helpers/harness";
import { blurred, inCameraFrame, loadJpeg, scaleTo } from "./helpers/images";
import { grayToRaw, resizeGray, toGray } from "../src/lib/imageOps";
import type { RawImage } from "../src/lib/scanPipeline";

/** Downscale by k and back up: the softness of a slightly out-of-focus camera. */
const soften = (img: RawImage, k: number): RawImage => {
  const g = toGray(img);
  return grayToRaw(resizeGray(resizeGray(g, g.width / k, g.height / k), g.width, g.height));
};

describe("scan accuracy: misreads the old consensus accepted", () => {
  it("a phone held still on these photos used to accept another code", async () => {
    const cases: [string, number, number][] = [
      ["web_israel_food_01.jpg", 960, 1], ["web_israel_food_01.jpg", 960, 2],
      ["web_israel_food_02.jpg", 960, 1], ["web_israel_food_02.jpg", 960, 2], ["web_israel_food_10.jpg", 800, 1],
    ];
    const rows: Row[] = [];
    for (const [name, side, k] of cases) {
      const img = scaleTo(load(name), side);
      rows.push({ group: "old-misreads", name: `${name}@${side}/${k}`, expected: LABELED[name], got: await steady()([k > 1 ? soften(img, k) : img], "product") });
    }
    printTable("old misreads (steady camera)", rows);
    expect(assertNoWrong(rows)).toEqual([]);
  }, 240_000);
});

/** Phone photos added for this test (tests/fixtures/precision), with the code printed on them. */
export const PHONE: Record<string, string> = {
  "label_upside_down_7290019629528.jpg": "7290019629528",
  "food15_small.jpg": "7290015161190",
  "food20_small.jpg": "7290003060047",
  "notebook_sideways.jpg": "7290001165188",
  "box_blurred_diagonal.jpg": "7296015072054",
};
const phone = (n: string) => loadJpeg(path.resolve(__dirname, "fixtures/precision", n));
const cam = (img: RawImage) => (Math.max(img.width, img.height) > 1920 ? scaleTo(img, 1920) : img);

async function runSteady(group: string, items: Record<string, string>, frame: (n: string) => RawImage, rows: Row[], frames: number[]) {
  const s = steady();
  for (const [name, expected] of Object.entries(items)) {
    const got = await s([frame(name)], "product");
    rows.push({ group, name, expected, got });
    if (got) frames.push(lastRun.frames);
  }
}

describe("scan accuracy: phone held still (identical frames)", () => {
  it("never accepts a misread that repeats on every frame", async () => {
    const rows: Row[] = [];
    const frames: number[] = [];
    const t0 = Date.now();
    await runSteady("steady", LABELED, (n) => cam(load(n)), rows, frames);
    await runSteady("steady-640", digits(LABELED), (n) => scaleTo(load(n), 640), rows, frames);
    await runSteady("steady-blur", digits(LABELED), (n) => blurred(cam(load(n))), rows, frames);
    await runSteady("steady-small", SMALL_READABLE, (n) => inCameraFrame(load(n)), rows, frames);
    await runSteady("steady-phone", PHONE, (n) => cam(phone(n)), rows, frames);
    printTable("steady camera (live)", rows);
    const avg = frames.reduce((a, b) => a + b, 0) / Math.max(1, frames.length);
    console.log(`frames per accepted scan: ${avg.toFixed(2)}; node time ${((Date.now() - t0) / rows.length).toFixed(0)} ms per scan`);
    expect(assertNoWrong(rows)).toEqual([]);
    const s = summarize(rows);
    expect(s.steady.read).toBeGreaterThanOrEqual(24);
    expect(s["steady-small"].read).toBeGreaterThanOrEqual(13);
  }, 600_000);
});
