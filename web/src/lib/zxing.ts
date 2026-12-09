import { scanEngine } from "./scanEngine";

/** Start the decode worker (and its self-hosted wasm) at app start so scanning also works offline. */
export function initScannerEngine(): void {
  scanEngine.warm();
}
