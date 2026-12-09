/**
 * Accuracy harness for the web scanner's decode pipeline, run in node on the real fixtures of the Android app
 * (app/src/androidTest/assets), with the same code the browser runs (src/lib/scanPipeline.ts + zxing-wasm).
 * Expected values come from ScanAccuracyTest.kt / RealPhotoScannerTest.kt. Like the Android tests, every photo is
 * fed as a short hand-held "burst" through the 2-frame consensus.
 *
 * BASELINE (before this work: zxing ponyfill defaults on the full frame, first result, 2-frame consensus, no
 * validation) measured with SCAN_BASELINE=1:
 *   photos 17/29 (+1 wrong: a shelf label), small-image 9/13, tiny-image 1/6, small-in-frame 9/13, tiny-in-frame 1/6,
 *   lowres-640 16/29, lowres-480 10/29, blurred 5/28, location 4/4, product_barcode_only 0/1, and 3 WRONG values
 *   (a shelf label as product, a UPC-A reported as 13 digits - twice - and a Data Matrix without its GS1 separator).
 * Note: the Android thresholds (95%) were set for ML Kit; zxing misses blurred/tilted warehouse shots ML Kit reads.
 */
import { describe, expect, it } from "vitest";
import { MILK_DM, LABELED } from "./helpers/fixtures";
import { baseline, pipeline, still } from "./helpers/strategies";
import { assertNoWrong, framesOf, loadRoot, printTable, run, summarize, type Row } from "./helpers/harness";
import { burst, scaleTo } from "./helpers/images";

const strategy = process.env.SCAN_BASELINE ? baseline : pipeline();

describe("scan accuracy: photos", () => {
  it("labeled photos (live burst): never wrong, hit rate locked in", async () => {
    const rows: Row[] = [];
    rows.push(...(await run(strategy, "photos", LABELED, framesOf.burst)));
    rows.push(...(await run(strategy, "milk-dm", { "web_datamatrix_code_on_a_bottle_of_milk.jpg": MILK_DM }, framesOf.burst)));
    rows.push(...(await run(strategy, "no-barcode", { "web_package_tracking_barcode_scanner.jpg": null }, framesOf.burst)));
    printTable("photos (live)", rows);
    expect(assertNoWrong(rows)).toEqual([]);
    const s = summarize(rows);
    expect(s["milk-dm"].read).toBe(1);
    expect(s.photos.read).toBeGreaterThanOrEqual(process.env.SCAN_BASELINE ? 0 : 23); // baseline was 17/29
  }, 240_000);

  it("labeled photos taken with the camera app (still, one validated read): locked in", async () => {
    const rows = await run(still, "photos-still", LABELED, framesOf.single);
    printTable("photos (still)", rows);
    expect(assertNoWrong(rows)).toEqual([]);
    expect(summarize(rows)["photos-still"].read).toBeGreaterThanOrEqual(24);
  }, 240_000);

  it("shelf labels (location mode) and a product off-center (4000x3000 photo scaled like a camera frame)", async () => {
    const rows: Row[] = [];
    const loc: [string, string][] = [
      ["accuracy/warehouse_151045.jpg", "07016001"], ["accuracy/warehouse_151101.jpg", "07028001"],
      ["shelf_qr_with_nearby_barcode_1.jpg", "07017001"], ["shelf_qr_with_nearby_barcode_2.jpg", "07026001"],
    ];
    for (const [f, expected] of loc) {
      rows.push({ group: "location", name: f.split("/").pop()!, expected, got: await strategy(burst(scaleTo(loadRoot(f), 1920)), "location") });
    }
    // location mode must never return a 1D product barcode
    rows.push({ group: "loc-no-label", name: "product_barcode_only.jpg", expected: null, got: await strategy(burst(scaleTo(loadRoot("product_barcode_only.jpg"), 1920)), "location") });
    // an off-center sideways code: the live path may miss it, the photo path (tiles) reads it
    rows.push({ group: "product-still", name: "product_barcode_only.jpg", expected: "7290001165188", got: await still([scaleTo(loadRoot("product_barcode_only.jpg"), 1920)], "product") });
    printTable("location / product", rows);
    expect(assertNoWrong(rows)).toEqual([]);
    expect(summarize(rows).location.read).toBe(4);
    if (!process.env.SCAN_BASELINE) expect(summarize(rows)["product-still"].read).toBe(1);
  }, 240_000);
});
