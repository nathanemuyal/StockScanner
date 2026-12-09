/**
 * zxing-cpp test samples (Apache-2.0, fetched by `npm run fetch:datasets`, not committed): image loading and the
 * expected text(s) of each image, read the way zxing-cpp's BlackboxTestRunner reads them.
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";
import decodeWebp, { init as initWebp } from "@jsquash/webp/decode.js";
import { normalizeCandidate, type RawImage } from "../../src/lib/scanPipeline";

const require = createRequire(import.meta.url);
export const ZXING_CPP_DIR = path.resolve(__dirname, "../fixtures/datasets/zxing-cpp");
export const hasZxingCpp = () => fs.existsSync(path.join(ZXING_CPP_DIR, "none-1"));

export interface Sample {
  folder: string;
  file: string;
  /** Every value a correct read may return (normalized like the pipeline's output). Empty: no code expected. */
  expected: string[];
  /** zxing-cpp itself does not expect to read it (name ends in "!", or no data file). */
  hard: boolean;
  /** A binary payload (TextHex) we cannot compare as text: any read is neither right nor wrong. */
  binary: boolean;
}

/** zxing-cpp folder prefix -> zxing-wasm format of its codes (for normalizing expected values). */
const FORMAT: Record<string, string> = {
  ean13: "EAN13", ean8: "EAN8", upca: "UPCA", upce: "UPCE", code128: "Code128", code39: "Code39", itf: "ITF",
  datamatrix: "DataMatrix", qrcode: "QRCode",
};

const CTRL = ["NUL", "SOH", "STX", "ETX", "EOT", "ENQ", "ACK", "BEL", "BS", "HT", "LF", "VT", "FF", "CR", "SO", "SI", "DLE",
  "DC1", "DC2", "DC3", "DC4", "NAK", "SYN", "ETB", "CAN", "EM", "SUB", "ESC", "FS", "GS", "RS", "US"];
/** Undo zxing-cpp's EscapeNonGraphical ("<GS>", "<CR>", "<U+00A0>" ...). */
function unescape(s: string): string {
  return s.replace(/<([A-Z]{2,3}|U\+[0-9A-F]{2,6})>/g, (m, n: string) => {
    if (n.startsWith("U+")) return String.fromCodePoint(parseInt(n.slice(2), 16));
    if (n === "DEL") return "\u007F";
    const i = CTRL.indexOf(n);
    return i < 0 ? m : String.fromCharCode(i);
  });
}

function parseToml(src: string): Record<string, string>[] {
  const recs: Record<string, string>[] = [];
  let cur: Record<string, string> = {};
  let top: Record<string, string> | null = null;
  for (const raw of src.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line === "[[symbol]]") {
      if (!top) top = cur; else recs.push(cur);
      cur = { ...top };
      continue;
    }
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    let v = line.slice(eq + 1).trim();
    // basic TOML string (may hold raw control characters, which JSON.parse refuses)
    if (v.startsWith('"')) {
      v = v.slice(1, v.lastIndexOf('"')).replace(/\\(u[0-9A-Fa-f]{4}|U[0-9A-Fa-f]{8}|.)/g, (_, e: string) =>
        e.length > 1 ? String.fromCodePoint(parseInt(e.slice(1), 16)) : ({ n: "\n", t: "\t", r: "\r", b: "\b", f: "\f" } as Record<string, string>)[e] ?? e);
    }
    cur[line.slice(0, eq).trim()] = v;
  }
  recs.push(cur);
  return recs;
}

function dataFile(dir: string, file: string): string | null {
  let stem = path.parse(file).name;
  for (;;) {
    for (const ext of [".toml", ".txt"]) if (fs.existsSync(path.join(dir, stem + ext))) return path.join(dir, stem + ext);
    const sep = Math.max(stem.lastIndexOf("-"), stem.lastIndexOf("_"), stem.lastIndexOf("!"));
    if (sep < 0) return null;
    stem = stem.slice(0, sep);
  }
}

const IMG = /\.(webp|png|jpe?g)$/i;

export function listSamples(folder: string): Sample[] {
  const dir = path.join(ZXING_CPP_DIR, folder);
  const format = FORMAT[folder.split("-")[0]];
  const out: Sample[] = [];
  for (const file of fs.readdirSync(dir).filter((f) => IMG.test(f)).sort()) {
    const data = dataFile(dir, file);
    let texts: string[] = [];
    let binary = false;
    if (data?.endsWith(".txt")) texts = [fs.readFileSync(data, "utf8")];
    else if (data) {
      for (const r of parseToml(fs.readFileSync(data, "utf8"))) {
        if (r.TextHex) binary = true;
        const t = r.TextPlain ?? (r.TextEscaped !== undefined ? unescape(r.TextEscaped) : undefined);
        if (t !== undefined) texts.push(t);
      }
    }
    const expected = texts.map((t) => (format ? normalizeCandidate({ value: t, format }).value : t));
    out.push({ folder, file, expected, hard: path.parse(file).name.endsWith("!") || !data, binary });
  }
  return out;
}

let webpReady: Promise<void> | null = null;

export async function loadSample(s: Pick<Sample, "folder" | "file">): Promise<RawImage> {
  const p = path.join(ZXING_CPP_DIR, s.folder, s.file);
  const buf = fs.readFileSync(p);
  const ext = path.extname(p).toLowerCase();
  if (ext === ".webp") {
    webpReady ??= WebAssembly.compile(fs.readFileSync(require.resolve("@jsquash/webp/codec/dec/webp_dec.wasm")))
      .then((m) => initWebp(m as never));
    await webpReady;
    const d = await decodeWebp(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
    return { data: d.data, width: d.width, height: d.height };
  }
  if (ext === ".png") {
    const d = PNG.sync.read(buf);
    return { data: new Uint8ClampedArray(d.data.buffer, d.data.byteOffset, d.data.byteLength), width: d.width, height: d.height };
  }
  const d = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true });
  return { data: new Uint8ClampedArray(d.data.buffer, d.data.byteOffset, d.data.byteLength), width: d.width, height: d.height };
}

/** Pipeline-normalized value of a raw zxing hit, for comparing with `Sample.expected`. */
export const normalizeHit = (h: { text: string; format: string }) => normalizeCandidate({ value: h.text, format: h.format }).value;

export const ZXING_CPP_FOLDERS = [
  "ean13-1", "ean13-2", "ean8-1", "upca-1", "upca-2", "upce-1", "upce-2", "code128-1", "code128-2", "code39-1", "code39-2",
  "itf-1", "itf-2", "datamatrix-1", "datamatrix-2", "datamatrix-3", "datamatrix-4", "qrcode-1", "qrcode-2", "qrcode-3",
  "qrcode-4", "none-1", "none-2",
];
