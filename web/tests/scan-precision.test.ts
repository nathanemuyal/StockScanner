/**
 * Precision: the app must return exactly the code printed on the product. Each block reproduces one way a code could
 * come out different (synthetic codes drawn with the zxing writer, or unit-level), measured in the commit message.
 */
import { describe, expect, it } from "vitest";
import {
  candidatesFromNative, compressUpcA, createScanConsensus, dropConflicts, expandUpcE, normalizeCandidate, scanFrame,
  type Candidate, type NativeResult,
} from "../src/lib/scanPipeline";
import { nodeReader } from "./helpers/zxingNode";
import { cropX, drawCode, sideBySide } from "./helpers/synth";

const still = async (img: Parameters<typeof scanFrame>[1]) => (await scanFrame(nodeReader, img, { mode: "product", effort: "still" })).map((c) => `${c.format}:${c.value}`);
const live = async (img: Parameters<typeof scanFrame>[1]) => (await scanFrame(nodeReader, img, { mode: "product", effort: "live" })).map((c) => `${c.format}:${c.value}`);

describe("format spelling: one value per printed code, as ML Kit and the catalog spell it", () => {
  it("UPC-E is read as its 8 printed digits (zxing-wasm 3 returns 13 and the pipeline used to drop it)", async () => {
    expect(expandUpcE("01234565")).toBe("012345000065");
    for (const e7 of ["0123456", "0425261", "0120000", "1987653", "0555554"]) {
      const img = await drawCode(e7, "UPCE");
      const [s] = await still(img);
      expect(s).toMatch(new RegExp(`^UPCE:${e7}\\d$`));
      expect(await live(img)).toEqual([s]);
      expect(compressUpcA(expandUpcE(s.slice(5)))).toBe(s.slice(5));
    }
  });

  it("compressUpcA inverts expandUpcE for every UPC-E pattern", () => {
    for (let i = 0; i < 2000; i++) {
      const body = String(Math.floor(Math.random() * 1e6)).padStart(6, "0");
      const ns = i % 2 ? "1" : "0";
      const a0 = expandUpcE(ns + body + "0").slice(0, 11);
      let s = 0;
      for (let k = 0; k < 11; k++) s += Number(a0[10 - k]) * (k % 2 === 0 ? 3 : 1);
      const a = a0 + ((10 - (s % 10)) % 10);
      const e = compressUpcA(a);
      expect(e && expandUpcE(e)).toBe(a);
    }
    expect(compressUpcA("729001149109")).toBeNull(); // not a UPC-E number system
  });

  it("UPC-A is 12 digits, never the 13-digit EAN with a leading 0; EAN-13/EAN-8/Code 128 are unchanged", async () => {
    expect(await still(await drawCode("036000291452", "UPCA"))).toEqual(["UPCA:036000291452"]);
    expect(await still(await drawCode("0036000291452", "EAN13"))).toEqual(["UPCA:036000291452"]);
    expect(await still(await drawCode("7290001491096", "EAN13"))).toEqual(["EAN13:7290001491096"]);
    expect(await still(await drawCode("6583325", "EAN8"))).toEqual(["EAN8:65833254"]);
    expect(await still(await drawCode("I7296015072054", "Code128"))).toEqual(["Code128:I7296015072054"]);
  });

  it("no symbology prefix and no FNC1/GS at the start, from either engine", () => {
    expect(normalizeCandidate({ value: "\u001D0104607078117294", format: "DataMatrix" }).value).toBe("0104607078117294");
    expect(normalizeCandidate({ value: "0036000291452", format: "EAN13" })).toEqual({ value: "036000291452", format: "UPCA" });
    expect(normalizeCandidate({ value: "0012345000065", format: "UPCE" })).toEqual({ value: "01234565", format: "UPCE" });
    const box = { x: 0, y: 0, width: 100, height: 40 };
    const n = candidatesFromNative([
      { rawValue: "0036000291452", format: "ean_13", boundingBox: box },
      { rawValue: "\u001D0104607078117294", format: "data_matrix", boundingBox: { ...box, x: 500 } },
    ], "product");
    expect(n.map((c) => c.value)).toEqual(["036000291452", "0104607078117294"]);
  });

  it("an EAN-8 (or UPC-E) found inside a longer code is rejected by the quiet-zone check, also from the native engine", async () => {
    // a native EAN-8 read over the left half of an EAN-13: bars continue past its edges
    const ean13 = await drawCode("7290001491096", "EAN13", { module: 4, height: 120 });
    const w = ean13.width, h = ean13.height, q = 40; // 10 modules quiet zone at 4 px
    const half: NativeResult = { rawValue: "65833254", format: "ean_8", boundingBox: { x: q + 20, y: 20, width: (w - 2 * q) / 2, height: h - 40 } };
    expect(candidatesFromNative([half], "product", null, ean13)).toEqual([]);
    expect(candidatesFromNative([half], "product", null)).toHaveLength(1); // without pixels it cannot tell
    const ean8 = await drawCode("6583325", "EAN8", { module: 4, height: 120 });
    const whole: NativeResult = { rawValue: "65833254", format: "ean_8", boundingBox: { x: q, y: 20, width: ean8.width - 2 * q, height: h - 40 } };
    expect(candidatesFromNative([whole], "product", null, ean8)).toHaveLength(1);
  });

  it("an EAN-13 cut by the frame edge is never read as the UPC-E / EAN-8 hiding in its left half", async () => {
    // zxing reads 7290001491096 cut after its centre guard as UPC-E 0129100000007 (= 12900017), with 150 scan lines
    for (const code of ["7290001491096", "7290112357113", "7290019629528"]) {
      const img = await drawCode(code, "EAN13", { module: 3, height: 90, quiet: 12 });
      const wrong = new Set<string>();
      for (let cut = 6; cut < img.width - 6; cut += 3) {
        for (const part of [cropX(img, 0, cut), cropX(img, cut, img.width)]) {
          // "live" without a pass list runs every pass and keeps the first read: the least strict path
          for (const v of await live(part)) if (v !== `EAN13:${code}`) wrong.add(v);
        }
      }
      expect([...wrong]).toEqual([]);
    }
  }, 240_000);

  it("the native engine's UPC-E at the frame edge is rejected the same way", async () => {
    const img = await drawCode("7290001491096", "EAN13", { module: 3, height: 90, quiet: 12 });
    const part = cropX(img, 0, 36 + 51 * 3); // quiet zone + the left 51 modules (where the UPC-E is)
    const r: NativeResult = { rawValue: "12900017", format: "upc_e", boundingBox: { x: 36, y: 10, width: 51 * 3, height: 70 } };
    expect(candidatesFromNative([r], "product", null, part)).toEqual([]);
  });

  it("two different products side by side are both read (conflict detection is per place, not per frame)", async () => {
    const img = sideBySide(await drawCode("7290001491096", "EAN13"), await drawCode("7290112357113", "EAN13"), 200);
    const got = (await scanFrame(nodeReader, img, { mode: "product", effort: "live" })).map((c) => c.value).sort();
    expect(got).toEqual(["7290001491096", "7290112357113"]);
  });
});

describe("agreement before a code is accepted", () => {
  const at = (value: string, cx: number, format = "EAN13"): Candidate => ({
    value, format, cx, cy: 50, corners: [{ x: cx - 100, y: 0 }, { x: cx + 100, y: 0 }, { x: cx + 100, y: 100 }, { x: cx - 100, y: 100 }],
  });

  it("two different values at the same place in one decode: both dropped", () => {
    expect(dropConflicts([at("7290001491096", 300), at("8290062491096", 310)])).toEqual([]);
    expect(dropConflicts([at("7290001491096", 300), at("7290112357113", 900)])).toHaveLength(2);
  });

  it("two agreeing reads within the window accept an EAN, even with a missed frame between", () => {
    const e = createScanConsensus();
    expect(e.offer({ value: "7290005437632", format: "EAN13" })).toBeNull();
    expect(e.offer(null)).toBeNull();
    expect(e.offer({ value: "7290005437632", format: "EAN13" })).toBe("7290005437632");
  });

  it("a disagreement in the window must be outvoted; weak-checksum formats need three reads", () => {
    const c = createScanConsensus();
    const ok = { value: "7290001491096", format: "EAN13" };
    expect(c.offer(ok)).toBeNull();
    expect(c.offer({ ...ok, value: "8290062491096" })).toBeNull();
    expect(c.offer(ok)).toBeNull(); // 2 reads, 1 disagreement: needs 4
    expect(c.offer(ok)).toBeNull();
    expect(c.offer(ok)).toBe(ok.value);
    const w = createScanConsensus();
    const code39 = { value: "ABC123", format: "Code39" };
    expect(w.offer(code39)).toBeNull();
    expect(w.offer(code39)).toBeNull();
    expect(w.offer(code39)).toBe("ABC123");
    const qr = createScanConsensus();
    expect(qr.offer({ value: "07017001", format: "QRCode" })).toBe("07017001");
  });
});
