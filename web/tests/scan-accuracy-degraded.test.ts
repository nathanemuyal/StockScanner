/** Degraded images (whole photos shrunk to 640/480 px, heavy blur): must never be misread; the rate is locked in. */
import { describe, expect, it } from "vitest";
import { LABELED } from "./helpers/fixtures";
import { baseline, pipeline } from "./helpers/strategies";
import { assertNoWrong, digits, every, framesOf, printTable, run, summarize, type Row } from "./helpers/harness";

const strategy = process.env.SCAN_BASELINE ? baseline : pipeline();
// BASELINE on these same files (every 2nd one, to stay fast): lowres-640 6/15, lowres-480 5/15, blurred 2/14.

describe("scan accuracy: degraded images", () => {
  it("never misreads shrunken or blurred photos", async () => {
    const rows: Row[] = [];
    rows.push(...(await run(strategy, "lowres-640", every(LABELED, 2), framesOf.lowRes(640))));
    rows.push(...(await run(strategy, "lowres-480", every(LABELED, 2), framesOf.lowRes(480))));
    rows.push(...(await run(strategy, "blurred", every(digits(LABELED), 2), framesOf.blurred)));
    printTable("degraded (live)", rows);
    expect(assertNoWrong(rows)).toEqual([]);
    if (process.env.SCAN_BASELINE) return;
    const s = summarize(rows);
    expect(s["lowres-640"].read).toBeGreaterThanOrEqual(9);
    expect(s["lowres-480"].read).toBeGreaterThanOrEqual(7);
    expect(s.blurred.read).toBeGreaterThanOrEqual(4);
  }, 240_000);
});
