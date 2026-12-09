import fs from "node:fs";
import path from "node:path";
import jpeg from "jpeg-js";
import { grayToRaw, resizeGray, rotateGray as rotate, toGray, type Gray, type RawImage } from "../../src/lib/imageOps";

export const ASSETS = path.resolve(__dirname, "../../../app/src/androidTest/assets");

export function loadJpeg(rel: string): RawImage {
  const buf = fs.readFileSync(path.resolve(ASSETS, rel)); // relative to the Android assets, or absolute
  const d = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true });
  return { data: new Uint8ClampedArray(d.data.buffer, d.data.byteOffset, d.data.byteLength), width: d.width, height: d.height };
}

/** The code as the camera delivers it: a small area in the middle of a 1920x1080 frame on a gray shelf. */
export function inCameraFrame(code: RawImage): RawImage {
  const W = 1920, H = 1080;
  const out = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) { out[i * 4] = 190; out[i * 4 + 1] = 190; out[i * 4 + 2] = 185; out[i * 4 + 3] = 255; }
  const ox = Math.floor((W - code.width) / 2), oy = Math.floor((H - code.height) / 2);
  for (let y = 0; y < code.height; y++) {
    for (let x = 0; x < code.width; x++) {
      const s = (y * code.width + x) * 4, d = ((y + oy) * W + x + ox) * 4;
      out[d] = code.data[s]; out[d + 1] = code.data[s + 1]; out[d + 2] = code.data[s + 2];
    }
  }
  return { data: out, width: W, height: H };
}

export function scaleTo(img: RawImage, longSide: number): RawImage {
  const k = longSide / Math.max(img.width, img.height);
  const g = resizeGray(toGray(img), img.width * k, img.height * k);
  return grayToRaw(g);
}

export function scaleBy(img: RawImage, k: number): RawImage {
  return grayToRaw(resizeGray(toGray(img), img.width * k, img.height * k));
}

/** Downscale 5x then upscale back: smears the thin bars like a moving hand. */
export function blurred(img: RawImage): RawImage {
  const g = toGray(img);
  const small = resizeGray(g, g.width / 5, g.height / 5);
  return grayToRaw(resizeGray(small, g.width, g.height));
}

/** A hand-held burst of one shot: unchanged, 90% scale, darker, 4 degree tilt (as in ScanAccuracyTest.kt). */
export function burst(img: RawImage): RawImage[] {
  const g = toGray(img);
  const darker: Gray = { data: g.data.map((v) => v * 0.7), width: g.width, height: g.height };
  return [
    img,
    grayToRaw(resizeGray(g, g.width * 0.9, g.height * 0.9)),
    grayToRaw(darker),
    grayToRaw(rotate(g, 4)),
  ];
}
