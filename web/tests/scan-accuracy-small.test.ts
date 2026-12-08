/** Small / low-resolution codes (the field problem): alone, and inside a 1920x1080 camera frame. See scan-accuracy.test.ts. */
import { describe, expect, it } from "vitest";
import { SMALL_READABLE, SMALL_TINY } from "./helpers/fixtures";
import { baseline, pipeline } from "./helpers/strategies";
import { assertNoWrong, framesOf, printTable, run, summarize, type Row } from "./helpers/harness";

const strategy = process.env.SCAN_BASELINE ? baseline : pipeline();
// BASELINE: small-image 9/13 (+1 wrong), tiny-image 1/6, small-in-frame 9/13 (+1 wrong), tiny-in-frame 1/6.

describe("scan accuracy: small codes", () => {
  it("small readable codes (image alone / in a camera frame) and tiny ones never misread", async () => {
    const rows: Row[] = [];
    rows.push(...(await run(strategy, "small-image", SMALL_READABLE, framesOf.burst)));
    rows.push(...(await run(strategy, "small-in-frame", SMALL_READABLE, framesOf.inFrame)));
    rows.push(...(await run(strategy, "tiny-image", SMALL_TINY, framesOf.burst)));
    rows.push(...(await run(strategy, "tiny-in-frame", SMALL_TINY, framesOf.inFrame)));
    printTable("small codes (live)", rows);
    expect(assertNoWrong(rows)).toEqual([]);
    if (process.env.SCAN_BASELINE) return;
    const s = summarize(rows);
    expect(s["small-image"].read).toBeGreaterThanOrEqual(12); // baseline 9
    expect(s["small-in-frame"].read).toBeGreaterThanOrEqual(13); // baseline 9
    expect(s["tiny-image"].read).toBeGreaterThanOrEqual(2); // baseline 1
    expect(s["tiny-in-frame"].read).toBeGreaterThanOrEqual(1); // baseline 1
  }, 240_000);
});
