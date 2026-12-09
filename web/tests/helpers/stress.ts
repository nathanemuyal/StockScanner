/**
 * Synthetic stress images: real-looking codes drawn by bwip-js (MIT, tests only) and degraded deterministically
 * (seeded), one degradation per condition at increasing severity, to find where each format stops reading.
 */
import bwipjs from "bwip-js/node";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";
import { hasValidGtinCheckDigit, type RawImage } from "../../src/lib/scanPipeline";

/** Float grayscale image (0..255). */
export interface F { d: Float32Array; w: number; h: number }

export function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const gauss = () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
  return { next, gauss };
}

const checkDigit = (body: string) => {
  for (let c = 0; c < 10; c++) if (hasValidGtinCheckDigit(body + c)) return String(c);
  throw new Error(body);
};

// ---------- codes ----------

export interface Spec { format: string; bcid: string; value: string; is2D: boolean }

/** Two values per format, like the store's goods: 729 EAN-13, UPC-A/E, EAN-8, internal Code 128, Data Matrix shelf label. */
export function specs(): Spec[] {
  const r = rng(729);
  const digits = (n: number) => Array.from({ length: n }, () => Math.floor(r.next() * 10)).join("");
  const out: Spec[] = [];
  for (let i = 0; i < 2; i++) {
    const e13 = "729" + digits(9);
    out.push({ format: "EAN13", bcid: "ean13", value: e13 + checkDigit(e13), is2D: false });
  }
  for (let i = 0; i < 2; i++) {
    const a = String(1 + Math.floor(r.next() * 8)) + digits(10);
    out.push({ format: "UPCA", bcid: "upca", value: a + checkDigit(a), is2D: false });
  }
  for (const e7 of ["0425261", "0123456"]) { // a UPC-E's check digit is the one of its UPC-A expansion
    const c = [..."0123456789"].find((d) => hasValidGtinCheckDigit(expand(e7 + d)))!;
    out.push({ format: "UPCE", bcid: "upce", value: e7 + c, is2D: false });
  }
  for (let i = 0; i < 2; i++) {
    const e8 = (i ? "729" : "") + digits(i ? 4 : 7);
    out.push({ format: "EAN8", bcid: "ean8", value: e8 + checkDigit(e8), is2D: false });
  }
  out.push({ format: "Code128", bcid: "code128", value: "INT-" + digits(6), is2D: false });
  out.push({ format: "Code128", bcid: "code128", value: digits(10), is2D: false });
  out.push({ format: "DataMatrix", bcid: "datamatrix", value: "07017001", is2D: true });
  out.push({ format: "DataMatrix", bcid: "datamatrix", value: "LOC-B12-04", is2D: true });
  return out;
}

function expand(u: string): string { // 8-digit UPC-E -> 12-digit UPC-A (same as scanPipeline.expandUpcE)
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

const RENDER = 6; // px per module at render time (downscaled later with area averaging)
const cache = new Map<string, { img: F; module: number }>();

/** The code on white with a 10-module quiet zone, `RENDER` px per module (1D with its printed digits). */
export async function render(s: Spec): Promise<{ img: F; module: number }> {
  const key = s.bcid + s.value;
  const hit = cache.get(key);
  if (hit) return hit;
  const buf = await bwipjs.toBuffer({
    bcid: s.bcid, text: s.value, scale: s.is2D ? RENDER / 2 : RENDER, includetext: !s.is2D, textxalign: "center",
    backgroundcolor: "FFFFFF", paddingwidth: 10, paddingheight: s.is2D ? 10 : 4, ...(s.is2D ? {} : { height: 16 }),
  } as never);
  const p = PNG.sync.read(buf);
  const d = new Float32Array(p.width * p.height);
  for (let i = 0; i < d.length; i++) d[i] = (p.data[i * 4] * 299 + p.data[i * 4 + 1] * 587 + p.data[i * 4 + 2] * 114) / 1000;
  const out = { img: { d, w: p.width, h: p.height }, module: RENDER };
  cache.set(key, out);
  return out;
}

// ---------- image ops ----------

const at = (g: F, x: number, y: number, bg: number) => {
  if (x < 0 || y < 0 || x > g.w - 1 || y > g.h - 1) return bg;
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(g.w - 1, x0 + 1), y1 = Math.min(g.h - 1, y0 + 1), fx = x - x0, fy = y - y0;
  const a = g.d[y0 * g.w + x0] * (1 - fx) + g.d[y0 * g.w + x1] * fx;
  const b = g.d[y1 * g.w + x0] * (1 - fx) + g.d[y1 * g.w + x1] * fx;
  return a * (1 - fy) + b * fy;
};

/** Area-averaging resize (exact for downscales: a 0.8 px module becomes a gray smear, as on a sensor). */
export function resize(g: F, k: number): F {
  const w = Math.max(1, Math.round(g.w * k)), h = Math.max(1, Math.round(g.h * k));
  if (k >= 1) return warp(g, w, h, (x, y) => [(x + 0.5) / k - 0.5, (y + 0.5) / k - 0.5]);
  const d = new Float32Array(w * h), cnt = new Float32Array(w * h);
  for (let y = 0; y < g.h; y++) {
    const ty = Math.min(h - 1, Math.floor(y * k));
    for (let x = 0; x < g.w; x++) {
      const i = ty * w + Math.min(w - 1, Math.floor(x * k));
      d[i] += g.d[y * g.w + x]; cnt[i]++;
    }
  }
  for (let i = 0; i < d.length; i++) d[i] /= cnt[i] || 1;
  return { d, w, h };
}

export function warp(g: F, w: number, h: number, src: (x: number, y: number) => [number, number], bg = 200): F {
  const d = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [sx, sy] = src(x, y); d[y * w + x] = at(g, sx, sy, bg); }
  return { d, w, h };
}

export function pad(g: F, m: number, bg = 200): F {
  return warp(g, g.w + 2 * m, g.h + 2 * m, (x, y) => [x - m, y - m], bg);
}

function convolve1D(g: F, k: number[], horizontal: boolean): F {
  const r = (k.length - 1) / 2, d = new Float32Array(g.d.length);
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
    let s = 0;
    for (let i = 0; i < k.length; i++) {
      const xx = horizontal ? Math.min(g.w - 1, Math.max(0, x + i - r)) : x, yy = horizontal ? y : Math.min(g.h - 1, Math.max(0, y + i - r));
      s += g.d[yy * g.w + xx] * k[i];
    }
    d[y * g.w + x] = s;
  }
  return { d, w: g.w, h: g.h };
}

export function gaussian(g: F, sigma: number): F {
  if (sigma <= 0) return g;
  const r = Math.ceil(sigma * 3), k = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * sigma * sigma)));
  const s = k.reduce((a, b) => a + b, 0), kn = k.map((v) => v / s);
  return convolve1D(convolve1D(g, kn, true), kn, false);
}

/** Linear motion blur across the bars (horizontal), `len` px long. */
export function motion(g: F, len: number): F {
  const n = Math.max(1, Math.round(len)) | 1;
  return convolve1D(g, Array(n).fill(1 / n), true);
}

export const map = (g: F, f: (v: number, x: number, y: number) => number): F => {
  const d = new Float32Array(g.d.length);
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) d[y * g.w + x] = f(g.d[y * g.w + x], x, y);
  return { d, w: g.w, h: g.h };
};

export const noise = (g: F, std: number, seed: number) => { const r = rng(seed); return map(g, (v) => v + r.gauss() * std); };

/** Contrast `c` (1 = black on white) around a mid-gray, like a faded print under dim light. */
export const contrast = (g: F, c: number) => map(g, (v) => 150 + (v - 150) * c);

/** A bright hot spot (lamp reflection on a glossy pack) that saturates `strength` x its centre. */
export const glare = (g: F, strength: number, cx: number, cy: number, r: number) =>
  map(g, (v, x, y) => v + strength * 255 * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (r * r)));

export function jpegRoundTrip(g: F, quality: number): F {
  const raw = toRaw(g);
  const enc = jpeg.encode({ data: Buffer.from(raw.data.buffer), width: g.w, height: g.h }, quality);
  const dec = jpeg.decode(enc.data, { useTArray: true, formatAsRGBA: true });
  return map(g, (_, x, y) => dec.data[(y * g.w + x) * 4]);
}

export function rotate(g: F, deg: number, bg = 200): F {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const w = Math.ceil(Math.abs(g.w * c) + Math.abs(g.h * s)), h = Math.ceil(Math.abs(g.w * s) + Math.abs(g.h * c));
  return warp(g, w, h, (x, y) => {
    const dx = x - w / 2, dy = y - h / 2;
    return [dx * c + dy * s + g.w / 2, -dx * s + dy * c + g.h / 2];
  }, bg);
}

/** Projective map taking the 4 points `from` (TL, TR, BR, BL) to `to`. */
function homography(from: [number, number][], to: [number, number][]): (x: number, y: number) => [number, number] {
  const A: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = from[i], [u, v] = to[i];
    A.push([x, y, 1, 0, 0, 0, -x * u, -y * u, u]);
    A.push([0, 0, 0, x, y, 1, -x * v, -y * v, v]);
  }
  for (let c = 0; c < 8; c++) { // Gauss-Jordan with partial pivoting
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < 8; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k < 9; k++) A[r][k] -= f * A[c][k]; }
  }
  const h = A.map((row, i) => row[8] / row[i]);
  return (x, y) => { const z = h[6] * x + h[7] * y + 1; return [(h[0] * x + h[1] * y + h[2]) / z, (h[3] * x + h[4] * y + h[5]) / z]; };
}

/** Viewed at an angle: the code's right edge is `t` x shorter than its left (0 = flat-on). */
export function perspective(g: F, t: number): F {
  const W = g.w, H = g.h;
  // output (the trapezoid) -> source rectangle
  const back = homography([[0, 0], [W, (t * H) / 2], [W, H - (t * H) / 2], [0, H]], [[0, 0], [W, 0], [W, H], [0, H]]);
  return warp(g, W, H, back);
}

/**
 * Wrapped around a can/bottle (axis vertical), seen straight on: the code spans `span` radians of the cylinder
 * (0.5 = gentle, 2.5 = wrapped most of the way round); edges compress and darken.
 */
export function curve(g: F, span: number): F {
  if (span <= 0) return g;
  const R = g.w / span, half = R * Math.sin(span / 2), w = Math.round(2 * half);
  const flat = warp(g, w, g.h, (x, y) => [R * Math.asin(Math.max(-1, Math.min(1, (x - half) / R))) + g.w / 2, y]);
  return map(flat, (v, x) => v * (0.55 + 0.45 * Math.sqrt(Math.max(0, 1 - ((x - half) / R) ** 2))));
}

/** A finger/sticker (flat gray) over the rectangle (fractions of the image). */
export const occlude = (g: F, x0: number, y0: number, x1: number, y1: number, v = 120) =>
  map(g, (p, x, y) => (x >= x0 * g.w && x < x1 * g.w && y >= y0 * g.h && y < y1 * g.h ? v : p));

export const cropCols = (g: F, x0: number, x1: number): F => warp(g, Math.round(x1 - x0), g.h, (x, y) => [x + x0, y]);

export function place(g: F, W: number, H: number, bg = 190): F {
  const ox = Math.floor((W - g.w) / 2), oy = Math.floor((H - g.h) / 2);
  return warp(g, W, H, (x, y) => [x - ox, y - oy], bg);
}

export function beside(a: F, b: F, gap: number, bg = 255): F {
  const w = a.w + gap + b.w, h = Math.max(a.h, b.h);
  return map({ d: new Float32Array(w * h), w, h }, (_, x, y) =>
    x < a.w ? (y < a.h ? a.d[y * a.w + x] : bg) : x >= a.w + gap ? (y < b.h ? b.d[y * b.w + x - a.w - gap] : bg) : bg);
}

export function toRaw(g: F): RawImage {
  const data = new Uint8ClampedArray(g.w * g.h * 4);
  for (let i = 0; i < g.d.length; i++) { const v = Math.round(g.d[i]); data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v; data[i * 4 + 3] = 255; }
  return { data, width: g.w, height: g.h };
}

/** Bounding box (px) of the dark pixels: where the symbol is. */
export function darkBox(g: F, thr = 100, rows = 1) {
  let x0 = g.w, y0 = g.h, x1 = -1, y1 = -1;
  for (let y = 0; y < g.h * rows; y++) for (let x = 0; x < g.w; x++) if (g.d[y * g.w + x] < thr) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  return { x0, y0, x1, y1 };
}

// ---------- conditions ----------

export interface Condition {
  name: string;
  /** Severity levels, easiest first, with a short label each. */
  levels: { label: string; make: (s: Spec, seed: number) => Promise<{ img: RawImage; expected: string[] }> }[];
}

/** The code at `module` px per module (area-averaged from the render), mild sensor noise. */
async function at1(s: Spec, module: number): Promise<F> {
  const { img, module: m } = await render(s);
  return resize(img, module / m);
}

const one = (s: Spec, g: F) => ({ img: toRaw(g), expected: [s.value] });
const BASE = 2; // px per module for conditions that are not about size

const lv = (label: string, f: (s: Spec, seed: number) => Promise<F>) =>
  ({ label, make: async (s: Spec, seed: number) => one(s, await f(s, seed)) });

export function conditions(): Condition[] {
  const base = (s: Spec, k = BASE) => at1(s, s.is2D ? k * 1.5 : k);
  return [
    { name: "module px", levels: [3, 2, 1.5, 1.25, 1, 0.9, 0.8, 0.7, 0.6].map((m) =>
      lv(`${m}`, async (s, seed) => noise(pad(await at1(s, s.is2D ? m * 1.5 : m), 20), 3, seed))) },
    { name: "gaussian blur", levels: [0.5, 0.8, 1.1, 1.4, 1.7, 2, 2.5].map((sg) =>
      lv(`s${sg}`, async (s, seed) => noise(gaussian(pad(await base(s), 20), sg), 3, seed))) },
    { name: "motion blur", levels: [2, 3, 4, 5, 6, 8].map((l) =>
      lv(`${l}px`, async (s, seed) => noise(motion(pad(await base(s), 20), l), 3, seed))) },
    { name: "noise", levels: [10, 20, 30, 45, 60, 80].map((n) =>
      lv(`sd${n}`, async (s, seed) => noise(pad(await base(s), 20), n, seed))) },
    { name: "low contrast", levels: [0.5, 0.3, 0.2, 0.12, 0.08, 0.05].map((c) =>
      lv(`${c}`, async (s, seed) => noise(contrast(pad(await base(s), 20), c), 2, seed))) },
    { name: "glare", levels: [0.4, 0.7, 1, 1.5, 2.5].map((st) =>
      lv(`${st}`, async (s, seed) => { const g = pad(await base(s), 20); return noise(glare(g, st, g.w * 0.45, g.h * 0.45, Math.min(g.w, g.h) * 0.35), 3, seed); })) },
    { name: "jpeg (1.5px module)", levels: [60, 40, 30, 20, 10].map((q) =>
      lv(`q${q}`, async (s, seed) => jpegRoundTrip(noise(pad(await base(s, 1.5), 20), 3, seed), q))) },
    { name: "rotation", levels: [5, 10, 20, 30, 45, 60, 90].map((d) =>
      lv(`${d}deg`, async (s, seed) => noise(rotate(pad(await base(s), 20), d), 3, seed))) },
    { name: "perspective", levels: [0.15, 0.3, 0.45, 0.6, 0.75].map((t) =>
      lv(`${t}`, async (s, seed) => noise(perspective(pad(await base(s, 2.5), 20), t), 3, seed))) },
    { name: "curved", levels: [0.5, 1, 1.5, 2, 2.5, 3].map((sp) =>
      lv(`${sp}rad`, async (s, seed) => noise(pad(curve(await base(s, 2.5), sp), 20), 3, seed))) },
    { name: "occluded band", levels: [0.3, 0.5, 0.7, 0.85].map((f) =>
      lv(`${f * 100}%h`, async (s, seed) => noise(occlude(pad(await base(s), 20), 0, 0.15, 1, 0.15 + f * 0.7), 3, seed))) },
    { name: "occluded strip", levels: [0.05, 0.1, 0.2, 0.35].map((f) =>
      lv(`${f * 100}%w`, async (s, seed) => noise(occlude(pad(await base(s), 20), 0.55, 0, 0.55 + f, 1), 3, seed))) },
    { name: "cut edge (modules)", levels: [-7, -3, 0, 3, 6, 10, 20].map((n) =>
      lv(`${n}`, async (s, seed) => {
        const g = await base(s);
        const b = darkBox(g, 100, 0.5); // the bars, not the printed digits (UPC-A prints one outside them)
        const cut = Math.round(b.x1 + 1 - n * (s.is2D ? BASE * 1.5 : BASE)); // n modules off the code's right side
        return noise(pad(cropCols(g, 0, Math.max(10, cut)), 0), 3, seed);
      })) },
    { name: "small in 1920x1080", levels: [2, 1.5, 1.2, 1, 0.8].map((m) =>
      lv(`${m}px`, async (s, seed) => noise(place(await at1(s, s.is2D ? m * 1.5 : m), 1920, 1080), 3, seed))) },
    { name: "two side by side", levels: [15, 9, 5, 2].map((gap) => ({
      label: `gap${gap}`,
      make: async (s: Spec, seed: number) => {
        const other = specs().find((o) => o.format === s.format && o.value !== s.value)!;
        const crop = async (x: Spec) => { const g = await base(x); const b = darkBox(g); return cropCols(g, b.x0, b.x1 + 1); };
        const g = noise(pad(beside(await crop(s), await crop(other), Math.round(gap * (s.is2D ? BASE * 1.5 : BASE))), 30, 255), 3, seed);
        return { img: toRaw(g), expected: [s.value, other.value] };
      },
    })) },
  ];
}
