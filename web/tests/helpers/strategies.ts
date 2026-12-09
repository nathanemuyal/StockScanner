import { createConsensus } from "../../src/worker/logic";
import { createLivePlanner, createScanConsensus, pickAimed, scanFrame, type PipelineOptions, type RawImage } from "../../src/lib/scanPipeline";
import { scaleBy } from "./images";
import { nodeReader } from "./zxingNode";

export type Strategy = (frames: RawImage[], mode: "product" | "location") => Promise<string | null>;

/** What the web app did before: zxing ponyfill defaults on the full frame, first result, 2-frame consensus. */
export const baseline: Strategy = async (frames, mode) => {
  const formats = mode === "location" ? ["QRCode", "DataMatrix"] : ["QRCode", "DataMatrix", "EAN13", "EAN8", "UPCA", "UPCE", "Code128", "Code39", "ITF"];
  const consensus = createConsensus(2);
  for (const f of frames) {
    const found = await nodeReader(f, { formats });
    const hit = consensus.push(found.length ? (found[0] as unknown as { text: string }).text : null);
    if (hit) return hit;
  }
  return null;
};

/** The new pipeline as the live scanner runs it: validated multi-pass, aim, 1D consensus. */
export const pipeline = (opts: Partial<PipelineOptions> = {}): Strategy => async (frames, mode) => {
  opts = { currentLocation: "07017001", ...opts };
  const consensus = createScanConsensus();
  const planner = createLivePlanner();
  // A live camera delivers many more frames than the 4-shot burst: cycle it (the extra pass rotates every frame).
  // Later cycles are resampled slightly differently, like successive hand-held frames (never bit-identical).
  const jittered = new Map<number, RawImage>();
  for (let i = 0; i < frames.length * 3; i++) {
    lastRun.frames = i + 1;
    const cycle = Math.floor(i / frames.length);
    let f = frames[i % frames.length];
    if (cycle > 0) {
      if (!jittered.has(i)) jittered.set(i, scaleBy(f, 1 - 0.015 * cycle - 0.004 * (i % frames.length)));
      f = jittered.get(i)!;
    }
    const cands = await scanFrame(nodeReader, f, { mode, effort: "live", passes: planner.plan(f.width, f.height), ...opts });
    planner.report(cands);
    const hit = consensus.offer(pickAimed(cands, f.width, f.height));
    if (hit) return hit;
  }
  return null;
};

/** Frames decoded by the last `pipeline`/`steady` run before it answered (speed: frames per accepted scan). */
export const lastRun = { frames: 0 };

/**
 * A phone held still on the code: the camera keeps delivering the SAME picture, so any pass that misreads it once
 * misreads it on every frame. The worst case for a consensus of consecutive frames.
 */
export const steady = (opts: Partial<PipelineOptions> = {}, n = 14): Strategy => async (frames, mode) => {
  const consensus = createScanConsensus();
  const planner = createLivePlanner();
  const f = frames[0];
  for (let i = 0; i < n; i++) {
    lastRun.frames = i + 1;
    const cands = await scanFrame(nodeReader, f, { mode, effort: "live", passes: planner.plan(f.width, f.height), currentLocation: "07017001", ...opts });
    planner.report(cands);
    const hit = consensus.offer(pickAimed(cands, f.width, f.height));
    if (hit) return hit;
  }
  return null;
};

/** A single still photo: one validated read is accepted. */
export const still: Strategy = async (frames, mode) => {
  const cands = await scanFrame(nodeReader, frames[0], { mode, effort: "still", currentLocation: "07017001" });
  return pickAimed(cands, frames[0].width, frames[0].height)?.value ?? null;
};
