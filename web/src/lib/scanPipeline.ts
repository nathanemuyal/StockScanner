/**
 * Pure barcode decode pipeline shared by the browser scanner (main thread or worker) and the
 * node accuracy harness. It takes ImageData-like pixels and returns validated codes.
 * Modelled on the Android app's scan/* classes (MultiPassScanner, BarcodeValidator,
 * QuietZoneCheck, AimSelector, ScanConsensus), but on the zxing-wasm engine.
 */
import {
  adaptiveThreshold, cropGray, grayToRaw, resizeGray, rotateGray, stretchContrast, thickenBars, toGray,
  type Gray, type RawImage,
} from "./imageOps";

export type { RawImage } from "./imageOps";
export type ScanMode = "product" | "location";

/** zxing-wasm format names. */
export const PRODUCT_ZX_FORMATS = ["QRCode", "DataMatrix", "EAN13", "EAN8", "UPCA", "UPCE", "Code128", "Code39", "ITF"];
export const LOCATION_ZX_FORMATS = ["QRCode", "DataMatrix"];

export interface Corner { x: number; y: number }
/** What a zxing read looks like to the pipeline (subset of zxing-wasm ReadResult). */
export interface RawHit {
  text: string;
  format: string;
  isValid?: boolean;
  /** How many scan lines decoded to this same value (1D codes). */
  lineCount?: number;
  position: { topLeft: Corner; topRight: Corner; bottomRight: Corner; bottomLeft: Corner };
}
export interface ReadOptions {
  formats: string[];
  tryHarder?: boolean;
  tryRotate?: boolean;
  tryInvert?: boolean;
  tryDownscale?: boolean;
  binarizer?: "LocalAverage" | "GlobalHistogram" | "FixedThreshold" | "BoolCast";
  maxNumberOfSymbols?: number;
}
export type Reader = (img: RawImage, opts: ReadOptions) => Promise<RawHit[]>;

/**
 * zxing-wasm options every read uses (browser and tests): the code's own text only - no "(01)" HRI brackets, no
 * symbology prefix, and an EAN-13's 2/5-digit add-on is never appended (a price or issue number, not the product code).
 */
export const readDefaults = (opts: ReadOptions) => ({ textMode: "Plain", eanAddOnSymbol: "Ignore", ...opts });

export interface Candidate {
  value: string;
  format: string;
  /** Centre of the code in the original frame's pixels. */
  cx: number;
  cy: number;
  corners: Corner[];
  /** Index (in the pass list used) of the pass that read it. */
  passIndex?: number;
  /** 1D: how many scan lines agreed on the value. */
  lines?: number;
}

// ---------- validation (BarcodeValidator.kt) ----------

const GS = "\u001D";
export function hasValidGtinCheckDigit(d: string): boolean {
  if (d.length < 2 || !/^\d+$/.test(d)) return false;
  let sum = 0;
  const body = d.slice(0, -1);
  for (let i = 0; i < body.length; i++) sum += Number(body[body.length - 1 - i]) * (i % 2 === 0 ? 3 : 1);
  return (10 - (sum % 10)) % 10 === Number(d[d.length - 1]);
}

export function expandUpcE(u: string): string {
  const ns = u[0], d = u.slice(1, 7), check = u[7];
  let body: string;
  switch (d[5]) {
    case "0": case "1": case "2": body = d[0] + d[1] + d[5] + "0000" + d[2] + d[3] + d[4]; break;
    case "3": body = d[0] + d[1] + d[2] + "00000" + d[3] + d[4]; break;
    case "4": body = d[0] + d[1] + d[2] + d[3] + "00000" + d[4]; break;
    default: body = d[0] + d[1] + d[2] + d[3] + d[4] + "0000" + d[5];
  }
  return ns + body + check;
}

export function isValidValue(value: string, format: string): boolean {
  if (!value || !value.trim()) return false;
  if (value !== value.replace(/^[^\S\u001D]+|[^\S\u001D]+$/g, "")) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001C\u001E-\u001F\u007F]/.test(value)) return false;
  switch (format) {
    case "EAN13": return value.length === 13 && hasValidGtinCheckDigit(value);
    case "EAN8": return value.length === 8 && hasValidGtinCheckDigit(value);
    case "UPCA": return value.length === 12 && hasValidGtinCheckDigit(value);
    case "UPCE":
      return value.length === 8 && /^[01]\d{7}$/.test(value) && hasValidGtinCheckDigit(expandUpcE(value));
    case "Code128": case "Code39": return value.length >= 4;
    case "ITF": return value.length >= 6 && value.length % 2 === 0 && (value.length !== 14 || hasValidGtinCheckDigit(value));
    default: return true; // QR / Data Matrix carry Reed-Solomon
  }
}

export const is2D = (format: string) => format === "QRCode" || format === "DataMatrix";

// ---------- quiet zone (QuietZoneCheck.kt) ----------

const MODULES: Record<string, number> = { EAN13: 95, UPCA: 95, EAN8: 67, UPCE: 51 };
const SHORT = new Set(["EAN8", "UPCE"]);

/** False when an EAN/UPC read has bars where its quiet zone should be (a fragment of a longer code). */
export function passesQuietZone(c: Candidate, g: Gray): boolean {
  const modules = MODULES[c.format];
  if (!modules || c.corners.length < 4) return true;
  const [p0, p1, p2, p3] = c.corners;
  const rows = [0.3, 0.5, 0.7].map((t) => [
    p0.x + (p3.x - p0.x) * t, p0.y + (p3.y - p0.y) * t, p1.x + (p2.x - p1.x) * t, p1.y + (p2.y - p1.y) * t,
  ]);
  const length = rows.reduce((s, r) => s + Math.hypot(r[2] - r[0], r[3] - r[1]), 0) / 3;
  if (length < modules) return true;
  const module = length / modules;
  const luma = (x: number, y: number): number | null => {
    const ix = Math.round(x), iy = Math.round(y);
    return ix < 0 || iy < 0 || ix >= g.width || iy >= g.height ? null : g.data[iy * g.width + ix];
  };
  const vals: number[] = [];
  for (let i = 0; i <= 40; i++) {
    const t = i / 40, r = rows[1];
    const v = luma(r[0] + (r[2] - r[0]) * t, r[1] + (r[3] - r[1]) * t);
    if (v !== null) vals.push(v);
  }
  if (vals.length < 10) return true;
  vals.sort((a, b) => a - b);
  const dark = vals[Math.floor(vals.length / 10)], light = vals[Math.floor((vals.length * 9) / 10)];
  if (light - dark < 40) return true;
  const threshold = (dark + light) / 2;
  const short = SHORT.has(c.format);
  const hasBars = (ex: number, ey: number, dx: number, dy: number) => {
    const steps = Math.max(4, Math.round(3.5 * module));
    let dk = 0, seen = 0;
    for (let i = 0; i <= steps; i++) {
      const d = 1.5 * module + (i * 3.5 * module) / steps;
      const v = luma(ex + dx * d, ey + dy * d);
      if (v === null) continue;
      seen++;
      if (v < threshold) dk++;
    }
    // Quiet zone outside the frame: unknown. A short code (EAN-8 / UPC-E) must show both its quiet zones: an EAN-13
    // cut by the frame edge right after its centre guard reads as a valid UPC-E (measured: 7290001491096 -> 12900017).
    if (seen < steps / 2) return short;
    return dk / seen > 0.2;
  };
  let left = 0, right = 0;
  for (const r of rows) {
    const ux = (r[2] - r[0]) / length, uy = (r[3] - r[1]) / length;
    if (hasBars(r[0], r[1], -ux, -uy)) left++;
    if (hasBars(r[2], r[3], ux, uy)) right++;
  }
  const l = left >= 2, r = right >= 2;
  return short ? !l && !r : !(l && r);
}

// ---------- aim (AimSelector.kt) ----------

export function pickAimed(cands: Candidate[], width: number, height: number): Candidate | null {
  if (!cands.length) return null;
  const cx = width / 2, cy = height / 2;
  const contains = (c: Candidate) => {
    const xs = c.corners.map((p) => p.x), ys = c.corners.map((p) => p.y);
    return cx >= Math.min(...xs) && cx <= Math.max(...xs) && cy >= Math.min(...ys) && cy <= Math.max(...ys);
  };
  const under = cands.filter(contains);
  const pool = under.length ? under : cands;
  const dist = (c: Candidate) => ((c.cx - cx) / width) ** 2 + ((c.cy - cy) / height) ** 2;
  return pool.reduce((a, b) => (dist(b) < dist(a) ? b : a));
}

// ---------- consensus (ScanConsensus.kt) ----------

/** 1D formats whose check is weak (Code 128: one mod-103 character) or absent (Code 39, ITF): they need more reads. */
export const WEAK_1D = new Set(["Code128", "Code39", "ITF"]);

/**
 * Cross-frame agreement before a code is accepted. 2D codes (Reed-Solomon) are accepted at once. A 1D value needs
 * `need1D` reads (`needWeak` for weak-checksum formats) within the last `window` frames, and:
 *  - every different 1D value read in that window adds 2 to what it needs (a disagreement is a warning sign);
 */
type Read = Pick<Candidate, "value" | "format">;
export function createScanConsensus(need1D = 2, needWeak = 3, window = 8) {
  let recent: (Read | null)[] = [];
  return {
    offer(c: Read | null): string | null {
      recent.push(c ? { value: c.value, format: c.format } : null);
      if (recent.length > window) recent.shift();
      if (!c) return null;
      if (is2D(c.format)) return c.value;
      const reads = recent.filter((r): r is Read => r !== null && !is2D(r.format));
      const same = reads.filter((r) => r.value === c.value);
      const others = new Set(reads.filter((r) => r.value !== c.value).map((r) => r.value)).size;
      const need = (WEAK_1D.has(c.format) ? needWeak : need1D) + 2 * others;
      return same.length >= need ? c.value : null;
    },
    reset() { recent = []; },
  };
}

/** The 8-digit UPC-E that expands to this 12-digit UPC-A (the form printed under the bars and returned by ML Kit). */
export function compressUpcA(a: string): string | null {
  if (!/^[01]\d{11}$/.test(a)) return null;
  const ns = a[0], m = a.slice(1, 6), p = a.slice(6, 11), ck = a[11];
  const tries = [
    m.slice(2) === "000" || m.slice(2) === "100" || m.slice(2) === "200" ? m[0] + m[1] + p.slice(2) + m[2] : null,
    m.slice(3) === "00" ? m.slice(0, 3) + p.slice(3) + "3" : null,
    m[4] === "0" ? m.slice(0, 4) + p[4] + "4" : null,
    m.slice(0, 5) + p[4],
  ];
  for (const t of tries) {
    if (!t) continue;
    const e = ns + t + ck;
    if (expandUpcE(e) === a) return e;
  }
  return null;
}

/**
 * One spelling per printed code, the one ML Kit (Android app) and the catalog use:
 *  - an EAN-13 starting with 0 is the same bars as a UPC-A: 12 digits, format UPC-A;
 *  - zxing-wasm 3 returns a UPC-E expanded to 13 digits: back to the 8 printed digits;
 *  - a leading FNC1/GS (ML Kit, GS1 codes) is dropped, as zxing does.
 */
export function normalizeCandidate<T extends Pick<Candidate, "value" | "format">>(c: T): T {
  let { value, format } = c;
  value = value.replace(/^\u001D+/, "");
  if ((format === "EAN13" || format === "UPCA") && /^0\d{12}$/.test(value)) { format = "UPCA"; value = value.slice(1); }
  if (format === "UPCE" && /^\d{12,13}$/.test(value)) value = compressUpcA(value.slice(-12)) ?? value;
  return value === c.value && format === c.format ? c : { ...c, value, format };
}

/** Two reads of different values at the same place: one of them is wrong, and we cannot tell which. */
export function samePlace(a: Candidate, b: Candidate): boolean {
  const len = (c: Candidate) => (c.corners.length >= 2 ? Math.hypot(c.corners[1].x - c.corners[0].x, c.corners[1].y - c.corners[0].y) : 0);
  const reach = Math.max(len(a), len(b), 1) * 0.6;
  return Math.hypot(a.cx - b.cx, a.cy - b.cy) < reach;
}

/** Drop every 1D read that has a read of a different value at the same place. */
export function dropConflicts(cands: Candidate[]): Candidate[] {
  return cands.filter((c) => is2D(c.format) || !cands.some((o) => o !== c && !is2D(o.format) && o.value !== c.value && samePlace(c, o)));
}

// ---------- decoding ----------

export interface Pass {
  /** Fraction of each side kept (crop). */
  frac: number;
  /** Crop centre as a fraction of the frame (default 0.5, 0.5). */
  cx?: number;
  cy?: number;
  /** Rotate the crop by this many degrees before decoding (for diagonal 1D codes). */
  rotate?: number;
  /** Upscale factor; "auto" picks one that lifts the crop to ~1200 px (2x to 3x). */
  scale: number | "auto";
  prep: "none" | "stretch" | "thick" | "adaptive";
  binarizer?: ReadOptions["binarizer"];
}

export interface PipelineOptions {
  mode: ScanMode;
  /** "live" = cheap passes for video frames; "still" = every pass (full-res photo). */
  effort?: "live" | "still";
  /** Explicit pass list (tests/experiments); overrides `effort`. */
  passes?: Pass[];
  /** Product mode: drop 2D codes shaped like this shelf label (ShelfLabelFilter.kt). */
  currentLocation?: string | null;
}

/** Minimum agreeing scan lines for a 1D read: plain pixels / after preprocessing (which can invent bars). */
export const MIN_LINES_PLAIN = 3;
export const MIN_LINES_PREP = 6;

const OPTS_BASE = { tryHarder: true, tryRotate: true, tryInvert: true, tryDownscale: true };

function toCandidates(hits: RawHit[], back: (p: Corner) => Corner, minLines: number): Candidate[] {
  const out: Candidate[] = [];
  for (const h of hits) {
    if (h.isValid === false) continue;
    // A real 1D read is confirmed by many scan lines; checksum-valid misreads of blurred codes (e.g. 7290011126469 read
    // as 8290058126469) show only 2-5. Measured on the fixtures.
    if (!is2D(h.format) && (h.lineCount ?? minLines) < minLines) continue;
    const p = h.position;
    const corners = [p.topLeft, p.topRight, p.bottomRight, p.bottomLeft].map(back);
    out.push({
      value: h.text, format: h.format, corners, ...(is2D(h.format) ? {} : { lines: h.lineCount }),
      cx: corners.reduce((s, c) => s + c.x, 0) / 4, cy: corners.reduce((s, c) => s + c.y, 0) / 4,
    });
  }
  return out;
}

const FULL: Pass = { frac: 1, scale: 1, prep: "none" };
export const DEFAULT_PASSES: Pass[] = [FULL];

/**
 * Extra passes, cheapest/most useful first. Each one answers a failure measured on the fixtures:
 * upscaled whole frame (small images), center crops enlarged (small codes in a big frame), local-mean
 * binarization (wrinkled / unevenly lit codes), bar thickening (thin bars lost to blur), half size
 * (blurred codes), quadrant tiles (off-center codes), tilted copies (diagonal 1D codes).
 */
export const EXTRA_PASSES: Pass[] = [
  { frac: 1, scale: "auto", prep: "none" },
  { frac: 0.5, scale: "auto", prep: "none" },
  { frac: 1, scale: 1, prep: "adaptive" },
  { frac: 1, scale: 1, prep: "thick" },
  { frac: 0.25, scale: "auto", prep: "none" },
  { frac: 1, scale: 0.5, prep: "none" },
  { frac: 1, scale: 0.5, prep: "thick" },
  { frac: 0.55, cx: 0.3, cy: 0.3, scale: 2, prep: "none" },
  { frac: 0.55, cx: 0.7, cy: 0.3, scale: 2, prep: "none" },
  { frac: 0.55, cx: 0.3, cy: 0.7, scale: 2, prep: "none" },
  { frac: 0.55, cx: 0.7, cy: 0.7, scale: 2, prep: "none" },
  { frac: 1, scale: 1, prep: "none", rotate: -20 },
  { frac: 1, scale: 1, prep: "none", rotate: 20 },
];

const isNoop = (p: Pass) => p.frac === 1 && p.scale === 1 && p.prep === "none" && !p.rotate && !p.binarizer;

/** Passes worth cycling through while aiming a live camera (no off-center tiles). */
export function liveExtras(width: number, height: number): Pass[] {
  return usefulExtras(width, height).filter((p) => !(p.frac < 1 && p.cx !== undefined));
}

function usefulExtras(width: number, height: number): Pass[] {
  // "auto" (2x or more) of a frame already >= 1200 px costs too much for what it adds: the center crops cover it.
  return EXTRA_PASSES.filter((p) => !(p.scale === "auto" && p.frac === 1 && Math.max(width, height) >= 1200));
}

function selectPasses(opts: PipelineOptions, width: number, height: number): Pass[] {
  if (opts.passes) return opts.passes;
  return [FULL, ...usefulExtras(width, height)];
}

/**
 * Live scanning budget: the full frame every time plus ONE extra pass, rotating from frame to frame so a phone keeps
 * its frame rate while every pass is covered within a second or two. An extra that just produced a read is repeated
 * ("sticky") so the consensus can confirm it quickly.
 */
export function createLivePlanner() {
  let tick = 0;
  let sticky: Pass | null = null;
  let misses = 0;
  let last: Pass[] = [];
  return {
    plan(width: number, height: number): Pass[] {
      const extras = liveExtras(width, height);
      const extra = sticky ?? extras[tick++ % extras.length];
      last = [FULL, extra];
      return last;
    },
    report(found: Candidate[]): void {
      if (found.length) {
        misses = 0;
        if (found[0].passIndex === 1) sticky = last[1];
        return;
      }
      if (sticky && ++misses >= 3) { sticky = null; misses = 0; }
    },
  };
}

const shape = (v: string) => v.replace(/\d/g, "9").replace(/[A-Za-z]/g, "A");
/** A 2D code that is (or looks like) the current shelf label is not a product (ShelfLabelFilter.kt). */
export function isShelfLabel(c: Pick<Candidate, "value" | "format">, currentLocation?: string | null): boolean {
  if (!currentLocation || !is2D(c.format)) return false;
  return c.value === currentLocation || shape(c.value) === shape(currentLocation);
}

/** A 1D read agreed on by fewer scan lines than this is checked against an enlarged copy of the code (`contradicted`). */
export const STRONG_LINES = 8;
const LINEAR_ZX_FORMATS = PRODUCT_ZX_FORMATS.filter((f) => !is2D(f));

/**
 * True when a 1D read is contradicted by a decode of the same spot of the original frame enlarged ~2.5x: a different
 * value read there by more scan lines than this value got. Enlarging (bilinear) gives zxing sub-pixel edges; a misread
 * caused by ink spread, blur or resampling changes, a true read stays. Applied to weak reads (< STRONG_LINES lines) and
 * to every 1D read of an extra pass (resampled / binarized / rotated pixels). Measured on the zxing-cpp samples and the
 * synthetic stress set: it rejects all 7 checksum-valid weak misreads (e.g. UPC-A 023942431015 read as EAN-13
 * 9074932437075 by 3 lines, accepted by the still and live pipeline before) and the extra-pass misreads (UPC-E read as
 * 00114455 by 60 lines after adaptive binarization, as 01232585 by 42 lines at half size), and none of the 94 correct
 * weak reads; no pass lost a correct read.
 */
async function contradicted(read: Reader, gray: Gray, c: Candidate): Promise<boolean> {
  const [p0, p1, p2, p3] = c.corners;
  const len = Math.max(Math.hypot(p1.x - p0.x, p1.y - p0.y), Math.hypot(p2.x - p3.x, p2.y - p3.y), 1);
  const xs = c.corners.map((p) => p.x), ys = c.corners.map((p) => p.y), m = len * 0.15;
  let y0 = Math.min(...ys) - m, y1 = Math.max(...ys) + m;
  if (y1 - y0 < len * 0.4) { y0 = c.cy - len * 0.2; y1 = c.cy + len * 0.2; }
  const x0 = Math.max(0, Math.floor(Math.min(...xs) - m)), x1 = Math.min(gray.width, Math.ceil(Math.max(...xs) + m));
  y0 = Math.max(0, Math.floor(y0)); y1 = Math.min(gray.height, Math.ceil(y1));
  if (x1 - x0 < 8 || y1 - y0 < 2) return false;
  const k = Math.max(1.5, Math.min(2.5, 1600 / Math.max(x1 - x0, y1 - y0)));
  const up = resizeGray(cropGray(gray, x0, y0, x1 - x0, y1 - y0), (x1 - x0) * k, (y1 - y0) * k);
  const hits = await read(grayToRaw(up), { formats: LINEAR_ZX_FORMATS, ...OPTS_BASE });
  let same = c.lines ?? 0, other = 0;
  for (const o of toCandidates(hits, (p) => ({ x: x0 + p.x / k, y: y0 + p.y / k }), 1).map(normalizeCandidate)) {
    if (!isValidValue(o.value, o.format) || !samePlace(c, o)) continue;
    if (o.value === c.value) same = Math.max(same, o.lines ?? 0);
    else other = Math.max(other, o.lines ?? 0);
  }
  return other > same;
}

/**
 * Decode one frame/photo into validated candidates in the frame's own pixel coordinates.
 * In "still" mode a 1D code found only after image preprocessing must be confirmed by a second pass
 * (or be the only thing ever seen) before it is returned: one photo has no cross-frame consensus.
 */
export async function scanFrame(read: Reader, img: RawImage, opts: PipelineOptions): Promise<Candidate[]> {
  const formats = opts.mode === "location" ? LOCATION_ZX_FORMATS : PRODUCT_ZX_FORMATS;
  const gray = toGray(img);
  const votes = new Map<string, { c: Candidate; n: number }>();
  const strict = opts.effort === "still" && !opts.passes;
  let passIndex = -1;
  for (const pass of selectPasses(opts, img.width, img.height)) {
    passIndex++;
    const w = Math.round(img.width * pass.frac), h = Math.round(img.height * pass.frac);
    if (pass.frac < 1 && Math.min(w, h) < 40) continue;
    const x = Math.max(0, Math.min(img.width - w, Math.round(img.width * (pass.cx ?? 0.5) - w / 2)));
    const y = Math.max(0, Math.min(img.height - h, Math.round(img.height * (pass.cy ?? 0.5) - h / 2)));
    let g = pass.frac === 1 ? gray : cropGray(gray, x, y, w, h);
    // "auto": at least 2x - a bilinear 1.25x of 1 px modules makes uneven bars (measured: EAN-8 72900437 read as 12900237)
    const scale = pass.scale === "auto" ? Math.max(2, Math.min(3, 1200 / Math.max(w, h))) : pass.scale;
    if (scale !== 1) g = resizeGray(g, g.width * scale, g.height * scale);
    const preRot = g;
    if (pass.rotate) g = rotateGray(g, pass.rotate);
    if (pass.prep === "stretch") g = stretchContrast(g);
    if (pass.prep === "thick") g = thickenBars(stretchContrast(g), 1);
    if (pass.prep === "adaptive") g = adaptiveThreshold(g, Math.max(8, Math.min(40, Math.round(Math.max(g.width, g.height) / 60))));
    const raw = pass.frac === 1 && scale === 1 && pass.prep === "none" && !pass.rotate ? img : grayToRaw(g);
    const hits = await read(raw, { formats, ...OPTS_BASE, ...(pass.binarizer ? { binarizer: pass.binarizer } : {}) });
    const rad = ((pass.rotate ?? 0) * Math.PI) / 180, cs = Math.cos(rad), sn = Math.sin(rad);
    const back = (p: Corner): Corner => {
      let px = p.x, py = p.y;
      if (pass.rotate) { // rotated canvas -> pre-rotation crop (inverse of rotateGray's sampling)
        const dx = px - g.width / 2, dy = py - g.height / 2;
        px = dx * cs + dy * sn + preRot.width / 2; py = -dx * sn + dy * cs + preRot.height / 2;
      }
      return { x: x + px / scale, y: y + py / scale };
    };
    let found: Candidate[] = dropConflicts(toCandidates(hits, back, pass.prep === "none" && !pass.rotate ? MIN_LINES_PLAIN : MIN_LINES_PREP)
      .map(normalizeCandidate)
      .filter((c) => isValidValue(c.value, c.format))
      .filter((c) => opts.mode === "location" || !isShelfLabel(c, opts.currentLocation))
      .filter((c) => passesQuietZone(c, gray)))
      .map((c) => ({ ...c, passIndex }));
    const suspect = (c: Candidate) => c.lines !== undefined && (c.lines < STRONG_LINES || !isNoop(pass));
    if (found.some(suspect)) {
      const kept: Candidate[] = [];
      for (const c of found) if (!suspect(c) || !(await contradicted(read, gray, c))) kept.push(c);
      found = kept;
    }
    if (!found.length) continue;
    if (!strict || isNoop(pass) || found.some((c) => is2D(c.format))) return found;
    for (const c of found) {
      // a different value already seen at this place by another pass: neither can be trusted
      for (const v of votes.values()) if (v.c.value !== c.value && samePlace(v.c, c)) { v.n = -Infinity; votes.set(c.value, { c, n: -Infinity }); }
      const v = votes.get(c.value);
      if (v && v.n === -Infinity) continue;
      if (v) { v.n++; return [v.c]; }
      votes.set(c.value, { c, n: 1 });
    }
  }
  const ok = [...votes.values()].filter((v) => v.n > 0);
  return votes.size === 1 && ok.length === 1 ? [ok[0].c] : [];
}

// ---------- native BarcodeDetector (Android Chrome: ML Kit / Play services) ----------

export interface NativeResult {
  rawValue: string;
  format: string;
  cornerPoints?: Corner[];
  boundingBox?: { x: number; y: number; width: number; height: number };
}
export const NATIVE_PRODUCT_FORMATS = ["qr_code", "data_matrix", "ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "itf"];
export const NATIVE_LOCATION_FORMATS = ["qr_code", "data_matrix"];
const NATIVE_TO_ZX: Record<string, string> = {
  ean_13: "EAN13", ean_8: "EAN8", upc_a: "UPCA", upc_e: "UPCE", code_128: "Code128", code_39: "Code39",
  itf: "ITF", qr_code: "QRCode", data_matrix: "DataMatrix",
};

/**
 * Same validation as the zxing path, for results of the browser's native BarcodeDetector. `pixels` (the image the
 * detector saw) enables the quiet-zone check on EAN/UPC reads, which catches a short code read inside a longer one.
 */
export function candidatesFromNative(
  results: NativeResult[], mode: ScanMode, currentLocation?: string | null, pixels?: RawImage | (() => RawImage),
): Candidate[] {
  const out: Candidate[] = [];
  let gray: Gray | null = null;
  for (const r of results) {
    const format = NATIVE_TO_ZX[r.format];
    if (!format) continue;
    if (mode === "location" && !is2D(format)) continue;
    const b = r.boundingBox;
    const corners = r.cornerPoints?.length === 4 ? r.cornerPoints
      : b ? [{ x: b.x, y: b.y }, { x: b.x + b.width, y: b.y }, { x: b.x + b.width, y: b.y + b.height }, { x: b.x, y: b.y + b.height }] : [];
    if (!corners.length) continue;
    const c = normalizeCandidate({
      value: r.rawValue, format, corners,
      cx: corners.reduce((s, p) => s + p.x, 0) / corners.length, cy: corners.reduce((s, p) => s + p.y, 0) / corners.length,
    });
    if (!isValidValue(c.value, c.format)) continue;
    if (mode === "product" && isShelfLabel(c, currentLocation)) continue;
    if (pixels && MODULES[c.format]) {
      gray ??= toGray(typeof pixels === "function" ? pixels() : pixels);
      if (!passesQuietZone(c, gray)) continue;
    }
    out.push(c);
  }
  return dropConflicts(out);
}
