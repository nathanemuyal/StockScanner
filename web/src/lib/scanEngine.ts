import { scanFrame, type Candidate, type PipelineOptions, type RawImage } from "./scanPipeline";
import type { ScanJob, ScanReply } from "./scan.worker";
import { zxingReader } from "./zxingReader";

/**
 * Runs the decode pipeline off the main thread (Web Worker) so the camera preview and the UI stay
 * smooth; falls back to the main thread when workers are unavailable.
 */
class ScanEngine {
  private worker: Worker | null = null;
  private pending = new Map<number, (c: Candidate[]) => void>();
  private nextId = 1;
  private failed = false;

  private ensure(): Worker | null {
    if (this.worker || this.failed) return this.worker;
    try {
      const w = new Worker(new URL("./scan.worker.ts", import.meta.url), { type: "module" });
      w.onmessage = (e: MessageEvent<ScanReply>) => {
        const cb = this.pending.get(e.data.id);
        this.pending.delete(e.data.id);
        cb?.(e.data.candidates);
      };
      w.onerror = () => {
        this.failed = true;
        this.worker = null;
        for (const cb of this.pending.values()) cb([]);
        this.pending.clear();
      };
      this.worker = w;
    } catch {
      this.failed = true;
    }
    return this.worker;
  }

  /** Start the worker and the wasm early (app start) so the first scan is instant, also offline. */
  warm(): void { this.ensure(); }

  async scan(img: RawImage, opts: PipelineOptions): Promise<Candidate[]> {
    const w = this.ensure();
    if (!w) return scanFrame(zxingReader, img, opts);
    const id = this.nextId++;
    return new Promise<Candidate[]>((resolve) => {
      this.pending.set(id, resolve);
      const buffer = img.data.buffer as ArrayBuffer;
      w.postMessage({ id, width: img.width, height: img.height, buffer, opts } satisfies ScanJob, [buffer]);
    });
  }
}

export const scanEngine = new ScanEngine();
