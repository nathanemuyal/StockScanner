import { useEffect, useRef, useState } from "react";
import Button from "../ui/Button";
import { Notice } from "../ui/Notice";
import { scanEngine } from "../lib/scanEngine";
import { scanFeedback } from "../lib/feedback";
import {
  candidatesFromNative, createLivePlanner, createScanConsensus, is2D, NATIVE_LOCATION_FORMATS, NATIVE_PRODUCT_FORMATS, pickAimed,
  samePlace, type Candidate, type NativeResult, type RawImage, type ScanMode,
} from "../lib/scanPipeline";
import "./worker.css";

interface Props {
  title: string;
  mode: ScanMode;
  /** Product mode: the shelf label just scanned, so 2D codes shaped like it are not taken as products. */
  currentLocation?: string | null;
  /** typed: the value came from the manual fallback field, not from a decoded code (no proof of being at the shelf) */
  onResult: (value: string, typed?: boolean) => void;
  onClose: () => void;
}

interface NativeDetector { detect(src: CanvasImageSource): Promise<NativeResult[]> }
interface Range { min: number; max: number; step?: number }
type Caps = MediaTrackCapabilities & { torch?: boolean; zoom?: Range; focusMode?: string[]; width?: Range; height?: Range };

/** Longest side of a frame handed to the decoder; bigger video is sampled by center crops at native size. */
const MAX_SIDE = 1920;
const MAX_PHOTO_SIDE = 4096;
const ZOOM_STEPS = [1, 2, 3];

async function createNativeDetector(mode: ScanMode): Promise<NativeDetector | null> {
  try {
    const Ctor = (window as unknown as { BarcodeDetector?: { new (o: { formats: string[] }): NativeDetector; getSupportedFormats(): Promise<string[]> } }).BarcodeDetector;
    if (!Ctor) return null;
    const wanted = mode === "location" ? NATIVE_LOCATION_FORMATS : NATIVE_PRODUCT_FORMATS;
    const supported = await Ctor.getSupportedFormats();
    const formats = wanted.filter((f) => supported.includes(f));
    // Use the native engine only when it can read everything this mode needs (all of the 1D set, and 2D).
    return formats.length === wanted.length ? new Ctor({ formats }) : null;
  } catch { return null; }
}

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  return c;
}
const ctx2d = (c: HTMLCanvasElement) => c.getContext("2d", { willReadFrequently: true })!;

type Crop = { x: number; y: number; w: number; h: number };

/** Draw a (cropped) region of the video onto `canvas`, no larger than `maxSide`. */
function drawVideo(video: HTMLVideoElement, canvas: HTMLCanvasElement, crop: Crop, maxSide: number): void {
  const k = Math.min(1, maxSide / Math.max(crop.w, crop.h));
  const w = Math.max(1, Math.round(crop.w * k)), h = Math.max(1, Math.round(crop.h * k));
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  ctx2d(canvas).drawImage(video, crop.x, crop.y, crop.w, crop.h, 0, 0, w, h);
}

/** The canvas's pixels, read only when asked for (getImageData is not free). */
const pixelsOf = (canvas: HTMLCanvasElement) => (): RawImage => {
  const d = ctx2d(canvas).getImageData(0, 0, canvas.width, canvas.height);
  return { data: d.data, width: canvas.width, height: canvas.height };
};

/** Grab a (cropped) region of the video as RGBA pixels no larger than MAX_SIDE. */
function captureVideo(video: HTMLVideoElement, canvas: HTMLCanvasElement, crop: Crop, maxSide: number): RawImage {
  drawVideo(video, canvas, crop, maxSide);
  return pixelsOf(canvas)();
}

/** Full-screen camera scanner; falls back to a photo or manual entry when live scanning can't read a code. */
export default function Scanner({ title, mode, currentLocation, onResult, onClose }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const capsRef = useRef<Caps>({});
  const photoRef = useRef<HTMLInputElement>(null);
  const doneRef = useRef(false);
  const digitalZoomRef = useRef(1);
  const pausedRef = useRef(false);
  const restartRef = useRef<() => Promise<void>>(async () => undefined);
  const [error, setError] = useState<string | null>(null);
  const [torch, setTorch] = useState<boolean | null>(null); // null = unsupported
  const [opticalZoom, setOpticalZoom] = useState<Range | null>(null);
  const [zoom, setZoom] = useState(1);
  const [manual, setManual] = useState("");
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoMsg, setPhotoMsg] = useState<string | null>(null);

  const accept = (value: string) => {
    if (doneRef.current) return;
    doneRef.current = true;
    scanFeedback();
    onResult(value);
  };

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    let raf = 0;
    let escalate = 0;
    const timers: number[] = [];
    const consensus = createScanConsensus();
    const planner = createLivePlanner();
    const canvas = makeCanvas(2, 2);
    const nativeCanvas = makeCanvas(2, 2);

    const applyAdvanced = async (c: Record<string, unknown>) => {
      try { await trackRef.current?.applyConstraints({ advanced: [c as MediaTrackConstraintSet] }); } catch { /* unsupported */ }
    };

    const startCamera = async () => {
      stream?.getTracks().forEach((t) => t.stop());
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("no camera api");
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } },
        audio: false,
      });
      if (stopped) { stream.getTracks().forEach((t) => t.stop()); return; }
      const track = stream.getVideoTracks()[0];
      trackRef.current = track;
      const caps = (track.getCapabilities?.() ?? {}) as Caps;
      capsRef.current = caps;
      if (caps.torch) setTorch(false);
      if (caps.zoom && caps.zoom.max > caps.zoom.min) setOpticalZoom(caps.zoom);
      // Continuous autofocus / exposure: the single biggest help for small, close-up codes.
      if (caps.focusMode?.includes("continuous")) await applyAdvanced({ focusMode: "continuous" });
      await applyAdvanced({ exposureMode: "continuous" });
      const video = videoRef.current!;
      video.srcObject = stream;
      await video.play().catch(() => undefined);
    };
    restartRef.current = async () => { try { await startCamera(); } catch { /* keep the old state */ } };

    (async () => {
      try {
        await startCamera();
        if (stopped) return;
        const video = videoRef.current!;
        const native = await createNativeDetector(mode);
        let n = 0;
        let busy = false;
        const startedAt = Date.now();
        let triedHiRes = false;

        const attempt = async (): Promise<{ picked: Candidate | null }> => {
          const vw = video.videoWidth, vh = video.videoHeight;
          const dz = digitalZoomRef.current;
          const rw = vw / dz, rh = vh / dz;
          const region = { x: (vw - rw) / 2, y: (vh - rh) / 2, w: rw, h: rh };
          if (native) {
            try {
              // Detect on a copy of the frame (full resolution) so the same pixels can be checked afterwards.
              drawVideo(video, nativeCanvas, region, MAX_PHOTO_SIDE);
              const found = await native.detect(nativeCanvas);
              const cands = candidatesFromNative(found, mode, currentLocation, pixelsOf(nativeCanvas));
              if (cands.length) return { picked: pickAimed(cands, nativeCanvas.width, nativeCanvas.height) };
            } catch { /* fall through to the wasm engine */ }
          }
          // Frames bigger than MAX_SIDE: alternate the whole frame (downscaled) with the center at native size,
          // where small codes keep all their pixels.
          const centerAtNative = Math.max(rw, rh) > MAX_SIDE * 1.3 && n % 2 === 1;
          const cropRegion = centerAtNative
            ? (() => { const f = MAX_SIDE / Math.max(rw, rh); return { x: region.x + (rw - rw * f) / 2, y: region.y + (rh - rh * f) / 2, w: rw * f, h: rh * f }; })()
            : region;
          const img = captureVideo(video, canvas, cropRegion, MAX_SIDE);
          const cands = await scanEngine.scan(img, { mode, effort: "live", passes: planner.plan(img.width, img.height), currentLocation });
          planner.report(cands);
          return { picked: pickAimed(cands, img.width, img.height) };
        };

        const loop = async () => {
          if (stopped || doneRef.current) return;
          if (!busy && !pausedRef.current && video.readyState >= 2 && video.videoWidth) {
            busy = true;
            try {
              const { picked } = await attempt();
              n++;
              const hit = consensus.offer(picked);
              if (hit) { accept(hit); return; }
            } catch { /* transient decode error: keep looping */ }
            busy = false;
            // No read for a while on a camera that can do 4K: ask for more pixels for tiny codes.
            const caps = capsRef.current;
            if (!triedHiRes && Date.now() - startedAt > 4000 && (caps.width?.max ?? 0) >= 3840 && (caps.height?.max ?? 0) >= 2160) {
              triedHiRes = true;
              try { await trackRef.current?.applyConstraints({ width: { ideal: 3840 }, height: { ideal: 2160 } }); } catch { /* stay at 1080p */ }
            }
          }
          raf = requestAnimationFrame(loop);
        };
        loop();
      } catch {
        if (!stopped) setError("אין גישה למצלמה. אפשר לצלם תמונה או להקליד את הקוד ידנית.");
      }
    })();
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      clearTimeout(escalate);
      timers.forEach((t) => clearTimeout(t));
      stream?.getTracks().forEach((t) => t.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleTorch = async () => {
    const next = !torch;
    try {
      await trackRef.current?.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] });
      setTorch(next);
    } catch { setTorch(null); }
  };

  const setZoomLevel = async (z: number) => {
    const range = opticalZoom;
    if (range) {
      const target = Math.max(range.min, Math.min(range.max, z));
      try {
        await trackRef.current?.applyConstraints({ advanced: [{ zoom: target } as MediaTrackConstraintSet] });
        digitalZoomRef.current = 1;
        setZoom(target);
        return;
      } catch { /* fall back to digital */ }
    }
    digitalZoomRef.current = z; // crop the center of the frame
    setZoom(z);
  };

  /** Tap to focus where the camera supports it (single-shot focus at the point, then back to continuous). */
  const tapFocus = async (e: React.MouseEvent<HTMLVideoElement>) => {
    const caps = capsRef.current;
    if (!caps.focusMode?.includes("single-shot")) return;
    const r = e.currentTarget.getBoundingClientRect();
    const pt = { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
    try {
      await trackRef.current?.applyConstraints({ advanced: [{ focusMode: "single-shot", pointsOfInterest: [pt] } as MediaTrackConstraintSet] });
      window.setTimeout(() => {
        if (caps.focusMode?.includes("continuous")) trackRef.current?.applyConstraints({ advanced: [{ focusMode: "continuous" } as MediaTrackConstraintSet] }).catch(() => undefined);
      }, 1500);
    } catch { /* not supported */ }
  };

  /** Decode a full-resolution still from the phone's own camera app (native focus: best for tiny codes). */
  const onPhoto = async (file: File | undefined) => {
    if (!file) return;
    setPhotoBusy(true);
    setPhotoMsg(null);
    pausedRef.current = true;
    try {
      let bmp: ImageBitmap | null = null;
      try { bmp = await createImageBitmap(file, { imageOrientation: "from-image" }); } catch { bmp = null; }
      let source: CanvasImageSource, sw: number, sh: number, revoke = "";
      if (bmp) { source = bmp; sw = bmp.width; sh = bmp.height; }
      else {
        const img = new Image();
        revoke = URL.createObjectURL(file);
        img.src = revoke;
        await img.decode();
        source = img; sw = img.naturalWidth; sh = img.naturalHeight;
      }
      const k = Math.min(1, MAX_PHOTO_SIDE / Math.max(sw, sh));
      const w = Math.round(sw * k), h = Math.round(sh * k);
      const canvas = makeCanvas(w, h);
      const c = ctx2d(canvas);
      c.drawImage(source, 0, 0, w, h);
      bmp?.close();
      if (revoke) URL.revokeObjectURL(revoke);
      let picked: Candidate | null = null;
      const pixels = pixelsOf(canvas);
      const native = await createNativeDetector(mode);
      if (native) {
        try { picked = pickAimed(candidatesFromNative(await native.detect(canvas), mode, currentLocation, pixels), w, h); } catch { /* use wasm */ }
        // One photo has no second frame to agree with: a 1D read of the native engine must not be contradicted by a
        // plain zxing decode of the same pixels (a different value at the same place means one of them misread).
        if (picked && !is2D(picked.format)) {
          const p = picked;
          const check = await scanEngine.scan(pixels(), { mode, effort: "live", passes: [{ frac: 1, scale: 1, prep: "none" }], currentLocation });
          if (check.some((o) => !is2D(o.format) && o.value !== p.value && samePlace(o, p))) {
            setPhotoMsg("הברקוד נקרא בשני ערכים שונים. צלמו שוב, ישר ובמיקוד, או הקלידו ידנית.");
            return;
          }
        }
      }
      if (!picked) {
        const cands = await scanEngine.scan(pixels(), { mode, effort: "still", currentLocation });
        picked = pickAimed(cands, w, h);
      }
      if (picked) accept(picked.value);
      else setPhotoMsg("לא נמצא ברקוד בתמונה. נסו לצלם מקרוב ובמיקוד, או להקליד ידנית.");
    } catch {
      setPhotoMsg("לא הצלחנו לפענח את התמונה. נסו שוב.");
    } finally {
      setPhotoBusy(false);
      pausedRef.current = false;
      // Some phones (iOS) stop the live stream while the camera app is open.
      const t = trackRef.current;
      if (!doneRef.current && (!t || t.readyState === "ended")) void restartRef.current();
      else void videoRef.current?.play().catch(() => undefined);
    }
  };

  const zoomButtons = ZOOM_STEPS.filter((z) => !opticalZoom || z <= opticalZoom.max);
  const visualZoom = opticalZoom ? 1 : zoom;

  return (
    <div className="w-scanner">
      <div className="w-scanner-hint">{title}</div>
      <video
        ref={videoRef} playsInline muted autoPlay onClick={tapFocus}
        style={visualZoom > 1 ? { transform: `scale(${visualZoom})` } : undefined}
      />
      <div className="w-frame" />
      {(error || photoMsg) && (
        <div style={{ padding: 12 }}>
          <Notice kind="warning">{error ?? photoMsg}</Notice>
        </div>
      )}
      {!error && (
        <div className="w-zoom">
          {zoomButtons.map((z) => (
            <button key={z} type="button" className={Math.abs(zoom - z) < 0.05 ? "on" : ""} onClick={() => setZoomLevel(z)}>{z}x</button>
          ))}
        </div>
      )}
      <div className="w-scanner-bar">
        {error && (
          <>
            <input className="w-input-ltr" value={manual} onChange={(e) => setManual(e.target.value)} placeholder="קוד" />
            <Button disabled={!manual.trim()} onClick={() => onResult(manual.trim(), true)}>אישור</Button>
          </>
        )}
        <input
          ref={photoRef} type="file" accept="image/*" capture="environment" hidden
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void onPhoto(f); }}
        />
        <Button variant="secondary" disabled={photoBusy} onClick={() => photoRef.current?.click()}>
          {photoBusy ? "מפענח..." : "צלם תמונה"}
        </Button>
        {torch !== null && <Button variant="secondary" onClick={toggleTorch}>{torch ? "כבה פנס" : "הדלק פנס"}</Button>}
        <Button variant="danger" onClick={onClose}>סגור</Button>
      </div>
    </div>
  );
}
