import { scanFrame, type Candidate, type PipelineOptions } from "./scanPipeline";
import { initZxing, zxingReader } from "./zxingReader";

export interface ScanJob {
  id: number;
  width: number;
  height: number;
  buffer: ArrayBuffer;
  opts: PipelineOptions;
}
export interface ScanReply { id: number; candidates: Candidate[]; error?: string }

const ctx = self as unknown as { onmessage: ((e: MessageEvent<ScanJob>) => void) | null; postMessage(m: ScanReply, t?: Transferable[]): void };
void initZxing().catch(() => undefined);

ctx.onmessage = async (e: MessageEvent<ScanJob>) => {
  const { id, width, height, buffer, opts } = e.data;
  try {
    const candidates = await scanFrame(zxingReader, { data: new Uint8ClampedArray(buffer), width, height }, opts);
    ctx.postMessage({ id, candidates } satisfies ScanReply);
  } catch (err) {
    ctx.postMessage({ id, candidates: [], error: String(err) } satisfies ScanReply);
  }
};
