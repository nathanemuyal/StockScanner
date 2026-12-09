import fs from "node:fs";
import { createRequire } from "node:module";
import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";
import { readDefaults, type RawHit, type Reader } from "../../src/lib/scanPipeline";

const require = createRequire(import.meta.url);
let ready: Promise<unknown> | null = null;

/** The same zxing-wasm reader the browser uses, loading its wasm from node_modules. */
export const nodeReader: Reader = async (img, opts) => {
  ready ??= prepareZXingModule({
    overrides: { wasmBinary: fs.readFileSync(require.resolve("zxing-wasm/reader/zxing_reader.wasm")) as unknown as ArrayBuffer },
    fireImmediately: true,
  });
  await ready;
  const res = await readBarcodes(img as unknown as ImageData, readDefaults(opts) as never);
  return res as unknown as RawHit[];
};
