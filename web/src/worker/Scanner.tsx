import { useEffect, useRef, useState } from "react";
import { BarcodeDetector } from "barcode-detector/ponyfill";
import type { BarcodeFormat } from "barcode-detector/ponyfill";
import Button from "../ui/Button";
import { Notice } from "../ui/Notice";
import { createConsensus } from "./logic";
import "./worker.css";

export const LOCATION_FORMATS: BarcodeFormat[] = ["qr_code", "data_matrix"];
export const PRODUCT_FORMATS: BarcodeFormat[] = [
  "qr_code", "data_matrix", "ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "itf",
];

interface Props {
  title: string;
  formats: BarcodeFormat[];
  onResult: (value: string) => void;
  onClose: () => void;
}

/** Full-screen camera scanner; falls back to manual entry when the camera is unavailable. */
export default function Scanner({ title, formats, onResult, onClose }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [torch, setTorch] = useState<boolean | null>(null); // null = unsupported
  const [manual, setManual] = useState("");
  const doneRef = useRef(false);

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    let raf = 0;
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("no camera api");
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (stopped) { stream.getTracks().forEach((t) => t.stop()); return; }
        const track = stream.getVideoTracks()[0];
        trackRef.current = track;
        const caps = (track.getCapabilities?.() ?? {}) as { torch?: boolean };
        if (caps.torch) setTorch(false);
        const video = videoRef.current!;
        video.srcObject = stream;
        await video.play().catch(() => undefined);
        const detector = new BarcodeDetector({ formats });
        const consensus = createConsensus(2);
        let busy = false;
        const loop = async () => {
          if (stopped || doneRef.current) return;
          if (!busy && video.readyState >= 2) {
            busy = true;
            try {
              const found = await detector.detect(video);
              const hit = consensus.push(found.length ? found[0].rawValue : null);
              if (hit && !doneRef.current) {
                doneRef.current = true;
                navigator.vibrate?.(50);
                onResult(hit);
                return;
              }
            } catch { /* transient decode error: keep looping */ }
            busy = false;
          }
          raf = requestAnimationFrame(loop);
        };
        loop();
      } catch {
        if (!stopped) setError("אין גישה למצלמה. אפשר להקליד את הקוד ידנית.");
      }
    })();
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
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

  return (
    <div className="w-scanner">
      <div className="w-scanner-hint">{title}</div>
      <video ref={videoRef} playsInline muted autoPlay />
      <div className="w-frame" />
      {error && (
        <div style={{ padding: 12 }}>
          <Notice kind="warning">{error}</Notice>
        </div>
      )}
      <div className="w-scanner-bar">
        {error && (
          <>
            <input className="w-input-ltr" value={manual} onChange={(e) => setManual(e.target.value)} placeholder="קוד" />
            <Button disabled={!manual.trim()} onClick={() => onResult(manual.trim())}>אישור</Button>
          </>
        )}
        {torch !== null && <Button variant="secondary" onClick={toggleTorch}>{torch ? "כבה פנס" : "הדלק פנס"}</Button>}
        <Button variant="danger" onClick={onClose}>סגור</Button>
      </div>
    </div>
  );
}
