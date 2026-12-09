/** Synthetic barcodes drawn with the zxing-wasm writer (tests only: the writer wasm is never shipped to the app). */
import fs from "node:fs";
import { createRequire } from "node:module";
import { prepareZXingModule, writeBarcode } from "zxing-wasm/writer";
import type { RawImage } from "../../src/lib/scanPipeline";

const require = createRequire(import.meta.url);
let ready: Promise<unknown> | null = null;

export interface DrawOpts {
  /** Pixels per module. */
  module?: number;
  /** Bar height in pixels (1D). */
  height?: number;
  /** White margin around the symbol, in modules. */
  quiet?: number;
  /** Canvas size; the symbol is drawn at (x, y) (default: centred). */
  canvas?: { width: number; height: number; x?: number; y?: number };
}

/** Draw `text` as `format` (black on white) and return RGBA pixels. */
export async function drawCode(text: string, format: string, o: DrawOpts = {}): Promise<RawImage> {
  ready ??= prepareZXingModule({
    overrides: { wasmBinary: fs.readFileSync(require.resolve("zxing-wasm/writer/zxing_writer.wasm")) as unknown as ArrayBuffer },
    fireImmediately: true,
  });
  await ready;
  const res = await writeBarcode(text, { format, withQuietZones: false, withHRT: false } as never);
  if (res.error) throw new Error(`${format} ${text}: ${res.error}`);
  const sym = res.symbol;
  const m = o.module ?? 3, q = o.quiet ?? 10;
  const is1D = sym.height === 1;
  const sw = sym.width * m, sh = is1D ? (o.height ?? 80) : sym.height * m;
  const W = o.canvas?.width ?? sw + 2 * q * m, H = o.canvas?.height ?? sh + 2 * q * m;
  const ox = o.canvas?.x ?? Math.round((W - sw) / 2), oy = o.canvas?.y ?? Math.round((H - sh) / 2);
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let y = 0; y < sh; y++) {
    const sy = is1D ? 0 : Math.floor(y / m);
    for (let x = 0; x < sw; x++) {
      const px = ox + x, py = oy + y;
      if (px < 0 || py < 0 || px >= W || py >= H) continue;
      // the symbol matrix holds 0 for a dark module
      const dark = sym.data[sy * sym.width + Math.floor(x / m)] === 0;
      if (!dark) continue;
      const i = (py * W + px) * 4;
      data[i] = data[i + 1] = data[i + 2] = 0;
    }
  }
  return { data, width: W, height: H };
}

/** Columns [x0, x1) of an image: a code cut by the edge of the camera frame. */
export function cropX(img: RawImage, x0: number, x1: number): RawImage {
  const w = x1 - x0, data = new Uint8ClampedArray(w * img.height * 4);
  for (let y = 0; y < img.height; y++) data.set(img.data.subarray((y * img.width + x0) * 4, (y * img.width + x1) * 4), y * w * 4);
  return { data, width: w, height: img.height };
}

/** Side-by-side copy of two images on one white canvas with `gap` pixels between them. */
export function sideBySide(a: RawImage, b: RawImage, gap: number): RawImage {
  const W = a.width + gap + b.width, H = Math.max(a.height, b.height);
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  const put = (img: RawImage, ox: number) => {
    for (let y = 0; y < img.height; y++) data.set(img.data.subarray(y * img.width * 4, (y + 1) * img.width * 4), (y * W + ox) * 4);
  };
  put(a, 0); put(b, a.width + gap);
  return { data, width: W, height: H };
}
