/** Small pure image helpers (grayscale buffers) used by the scan pipeline; no DOM needed. */

export interface RawImage {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface Gray {
  data: Uint8Array;
  width: number;
  height: number;
}

export function toGray(img: RawImage): Gray {
  const { data, width, height } = img;
  const out = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    out[i] = (data[p] * 299 + data[p + 1] * 587 + data[p + 2] * 114) / 1000;
  }
  return { data: out, width, height };
}

export function grayToRaw(g: Gray): RawImage {
  const out = new Uint8ClampedArray(g.width * g.height * 4);
  for (let i = 0, p = 0; i < g.data.length; i++, p += 4) {
    out[p] = out[p + 1] = out[p + 2] = g.data[i];
    out[p + 3] = 255;
  }
  return { data: out, width: g.width, height: g.height };
}

export function cropGray(g: Gray, x: number, y: number, w: number, h: number): Gray {
  x = Math.max(0, Math.round(x)); y = Math.max(0, Math.round(y));
  w = Math.min(g.width - x, Math.round(w)); h = Math.min(g.height - y, Math.round(h));
  const out = new Uint8Array(w * h);
  for (let r = 0; r < h; r++) out.set(g.data.subarray((y + r) * g.width + x, (y + r) * g.width + x + w), r * w);
  return { data: out, width: w, height: h };
}

/** Bilinear resize (also fine for mild downscales). */
export function resizeGray(g: Gray, nw: number, nh: number): Gray {
  nw = Math.max(1, Math.round(nw)); nh = Math.max(1, Math.round(nh));
  const out = new Uint8Array(nw * nh);
  const sx = g.width / nw, sy = g.height / nh;
  for (let y = 0; y < nh; y++) {
    const fy = Math.max(0, (y + 0.5) * sy - 0.5);
    const y0 = Math.min(g.height - 1, Math.floor(fy)), y1 = Math.min(g.height - 1, y0 + 1), wy = fy - y0;
    for (let x = 0; x < nw; x++) {
      const fx = Math.max(0, (x + 0.5) * sx - 0.5);
      const x0 = Math.min(g.width - 1, Math.floor(fx)), x1 = Math.min(g.width - 1, x0 + 1), wx = fx - x0;
      const a = g.data[y0 * g.width + x0] * (1 - wx) + g.data[y0 * g.width + x1] * wx;
      const b = g.data[y1 * g.width + x0] * (1 - wx) + g.data[y1 * g.width + x1] * wx;
      out[y * nw + x] = a * (1 - wy) + b * wy;
    }
  }
  return { data: out, width: nw, height: nh };
}

/** Stretch the 2nd..98th percentile range to 0..255. */
export function stretchContrast(g: Gray): Gray {
  const hist = new Uint32Array(256);
  for (let i = 0; i < g.data.length; i++) hist[g.data[i]]++;
  const n = g.data.length;
  let lo = 0, hi = 255, acc = 0;
  for (; lo < 255; lo++) { acc += hist[lo]; if (acc >= n * 0.02) break; }
  acc = 0;
  for (; hi > 0; hi--) { acc += hist[hi]; if (acc >= n * 0.02) break; }
  if (hi - lo < 20) return g;
  const out = new Uint8Array(n);
  const k = 255 / (hi - lo);
  for (let i = 0; i < n; i++) out[i] = Math.max(0, Math.min(255, (g.data[i] - lo) * k));
  return { data: out, width: g.width, height: g.height };
}

/** Horizontal grayscale erosion (min filter): dark bars grow by `radius` px per side. */
export function thickenBars(g: Gray, radius = 1): Gray {
  const out = new Uint8Array(g.data.length);
  const { width: w, height: h } = g;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let m = 255;
      for (let k = Math.max(0, x - radius); k <= Math.min(w - 1, x + radius); k++) {
        const v = g.data[row + k];
        if (v < m) m = v;
      }
      out[row + x] = m;
    }
  }
  return { data: out, width: w, height: h };
}

/** Rotate by `deg` into an enlarged canvas (black corners, which binarize as a quiet border). */
export function rotateGray(g: Gray, deg: number, fill = 255): Gray {
  const rad = (deg * Math.PI) / 180, c = Math.cos(rad), s = Math.sin(rad);
  const w = Math.ceil(Math.abs(g.width * c) + Math.abs(g.height * s));
  const h = Math.ceil(Math.abs(g.width * s) + Math.abs(g.height * c));
  const out = new Uint8Array(w * h).fill(fill);
  const cx = g.width / 2, cy = g.height / 2, ox = w / 2, oy = h / 2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x - ox, dy = y - oy;
      const sx = Math.round(dx * c + dy * s + cx), sy = Math.round(-dx * s + dy * c + cy);
      if (sx >= 0 && sy >= 0 && sx < g.width && sy < g.height) out[y * w + x] = g.data[sy * g.width + sx];
    }
  }
  return { data: out, width: w, height: h };
}


/**
 * Local-mean binarization (integral image): a pixel becomes black when it is darker than
 * `bias` x the mean of its (2r+1)^2 neighbourhood. Recovers wrinkled / unevenly lit / curved 1D codes
 * that a global threshold smears.
 */
export function adaptiveThreshold(g: Gray, r: number, bias = 0.9): Gray {
  const { width: w, height: h } = g;
  const ii = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) { row += g.data[y * w + x]; ii[(y + 1) * (w + 1) + x + 1] = ii[y * (w + 1) + x + 1] + row; }
  }
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const s = ii[y1 * (w + 1) + x1] - ii[y0 * (w + 1) + x1] - ii[y1 * (w + 1) + x0] + ii[y0 * (w + 1) + x0];
      out[y * w + x] = g.data[y * w + x] < (s / ((x1 - x0) * (y1 - y0))) * bias ? 0 : 255;
    }
  }
  return { data: out, width: w, height: h };
}
