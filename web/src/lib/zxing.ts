import { prepareZXingModule } from "barcode-detector/ponyfill";
import wasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url";

/**
 * Self-host the zxing reader wasm (bundled by Vite, precached by the service worker)
 * instead of the default CDN, and start initializing it at app start so scanning works offline.
 */
export function initScannerEngine(): void {
  prepareZXingModule({
    overrides: {
      locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? wasmUrl : prefix + path),
    },
    fireImmediately: true,
  });
}
