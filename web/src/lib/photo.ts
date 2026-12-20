/**
 * A product photo a worker sends to the admin is stored inside the Firestore doc as a JPEG data URL (the free
 * Firebase plan has no Storage). It is downscaled and recompressed until it fits `MAX_PHOTO_CHARS`, far below
 * the 1 MiB document limit and the matching check in firestore.rules.
 */
export const MAX_PHOTO_CHARS = 200_000;

const SIDES = [960, 800, 640, 480, 360];
const QUALITIES = [0.7, 0.55, 0.4];

/** Size the picture is drawn at so its longer side is `side` px (never enlarged). */
export function fitSize(w: number, h: number, side: number): { width: number; height: number } {
  const k = Math.min(1, side / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
}

/** Compress a camera / gallery picture to a small JPEG data URL; throws if it cannot be read or made small enough. */
export async function compressPhoto(file: Blob): Promise<string> {
  const bmp = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas unavailable");
    for (const side of SIDES) {
      const { width, height } = fitSize(bmp.width, bmp.height, side);
      canvas.width = width; canvas.height = height;
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, width, height);
      ctx.drawImage(bmp, 0, 0, width, height);
      for (const q of QUALITIES) {
        const url = canvas.toDataURL("image/jpeg", q);
        if (url.length <= MAX_PHOTO_CHARS) return url;
      }
    }
    throw new Error("photo too large");
  } finally {
    bmp.close();
  }
}
