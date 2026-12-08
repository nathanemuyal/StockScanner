import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";
import wasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url";
import { readDefaults, type RawHit, type Reader } from "./scanPipeline";

let ready: Promise<unknown> | null = null;

/**
 * Self-host the zxing reader wasm (bundled by Vite, precached by the service worker)
 * instead of the default CDN, so scanning works offline. Safe to call many times, from the
 * main thread or from a worker.
 */
export function initZxing(): Promise<unknown> {
  ready ??= prepareZXingModule({
    overrides: {
      locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? wasmUrl : prefix + path),
    },
    fireImmediately: true,
  });
  return ready;
}

/** The decode engine used by the pipeline in the browser. */
export const zxingReader: Reader = async (img, opts) => {
  await initZxing();
  const res = await readBarcodes(img as unknown as ImageData, readDefaults(opts) as never);
  return res as unknown as RawHit[];
};
