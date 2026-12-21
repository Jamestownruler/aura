/**
 * PalmNet 1.7-2 ridge codes — pure math twin of the §1 contract in
 * docs/palm-1_7-2-plan.md. Template side: scripts/generate-palm-ridge-codes.py
 * (numpy). Every step here mirrors that file line-for-line; the §4 parity
 * harness (scripts/palm-ridge-parity.mjs) is the gate that proves it.
 *
 * NO React Native imports — this file must also run under Node for the
 * parity harness (node 24 strips types natively).
 *
 * Parity with the Python side is GATED AT HAMMING < 0.05 (§4), not
 * bit-exact: numpy/V8 float noise can flip near-tie argmax pixels
 * (measured worst 0.0102).
 *
 * Contract (identical to generate-palm-ridge-codes.py):
 *   160x160 RGB (0..255) -> 2x2 box downsample -> 80x80
 *   -> gray = 0.299R + 0.587G + 0.114B (float64)
 *   -> CLAHE (OUR spec: float clip limit 2.0, proportional redistribution,
 *      half-up cdf LUT scaled 255/tileArea, bilinear tile interpolation,
 *      gx = x/tileW - 0.5 clamped)   [NOT cv2.createCLAHE]
 *   -> CompCode: per-pixel argmax of |correlation| over 6 Gabor kernels
 *      (ksize 31, sigma 4.0, lambda 10.0, gamma 0.5, psi 0, thetas
 *      0/30/60/90/120/150), BORDER_REFLECT_101, strict > keeps first (lowest
 *      theta index on ties)
 *   -> Uint8Array 6400 (80x80, values 0..5), base64-packed for storage.
 */

// ---------------------------------------------------------------------------
// contract constants — keep in sync with generate-palm-ridge-codes.py
export const RIDGE_IN = 160;
export const RIDGE_CODE = 80;
export const RIDGE_GRID = 8;
export const RIDGE_CLIP = 2.0;
export const RIDGE_KSIZE = 31;
export const RIDGE_SIGMA = 4.0;
export const RIDGE_LAMBDA = 10.0;
export const RIDGE_GAMMA = 0.5;
export const RIDGE_THETAS = [0, 30, 60, 90, 120, 150];
export const RIDGE_CODE_LEN = RIDGE_CODE * RIDGE_CODE; // 6400

// ---------------------------------------------------------------------------
// base64 (hand-rolled: must work in Node parity harness AND Hermes, which
// has no atob/btoa guarantee)

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export const bytesToBase64 = (bytes: Uint8Array): string => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += B64[b0 >> 2];
    out += B64[((b0 & 3) << 4) | (b1 >> 4)];
    out += i + 1 < bytes.length ? B64[((b1 & 15) << 2) | (b2 >> 6)] : '=';
    out += i + 2 < bytes.length ? B64[b2 & 63] : '=';
  }
  return out;
};

const B64_REV: Record<string, number> = {};
for (let i = 0; i < B64.length; i++) B64_REV[B64[i]] = i;

export const base64ToBytes = (s: string): Uint8Array => {
  const clean = s.replace(/=+$/, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let o = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const b0 = B64_REV[clean[i]];
    const b1 = B64_REV[clean[i + 1]];
    const b2 = i + 2 < clean.length ? B64_REV[clean[i + 2]] : 0;
    const b3 = i + 3 < clean.length ? B64_REV[clean[i + 3]] : 0;
    out[o++] = (b0 << 2) | (b1 >> 4);
    if (i + 2 < clean.length) out[o++] = ((b1 & 15) << 4) | (b2 >> 2);
    if (i + 3 < clean.length) out[o++] = ((b2 & 3) << 6) | b3;
  }
  return out.subarray(0, o);
};

// ---------------------------------------------------------------------------
// §1 pipeline steps

/** 160x160x3 RGB (0..255) -> 80x80x3 float64 (2x2 block means). */
export const box2x2Rgb = (rgb: Float32Array, size = RIDGE_IN): Float64Array => {
  const half = size / 2;
  const out = new Float64Array(half * half * 3);
  for (let y = 0; y < half; y++) {
    for (let x = 0; x < half; x++) {
      for (let c = 0; c < 3; c++) {
        const i00 = ((2 * y) * size + 2 * x) * 3 + c;
        const i01 = i00 + 3;
        const i10 = ((2 * y + 1) * size + 2 * x) * 3 + c;
        const i11 = i10 + 3;
        out[(y * half + x) * 3 + c] =
          (rgb[i00] + rgb[i01] + rgb[i10] + rgb[i11]) / 4;
      }
    }
  }
  return out;
};

/** BT.601 luma, float64 — same weights as numpy side. */
export const rgbToGray = (rgb80: Float64Array): Float64Array => {
  const n = rgb80.length / 3;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = 0.299 * rgb80[i * 3] + 0.587 * rgb80[i * 3 + 1] + 0.114 * rgb80[i * 3 + 2];
  }
  return out;
};

/**
 * Our CLAHE spec (numpy twin: clahe_gray in generate-palm-ridge-codes.py).
 * Per-tile 256-bin histogram, float clip limit with proportional
 * redistribution, cdf LUT scaled 255/tileArea with HALF-UP rounding,
 * bilinear interpolation between tile LUTs (gx = x/tw - 0.5, clamped).
 * LUT lookup bin = the pixel's own gray level (floor, clamped).
 */
export const claheGray = (
  gray: Float64Array,
  size = RIDGE_CODE,
  grid = RIDGE_GRID,
  clip = RIDGE_CLIP,
): Float64Array => {
  const tw = size / grid; // 10
  const tileArea = tw * tw;
  const luts: Float64Array[] = new Array(grid * grid);

  for (let ty = 0; ty < grid; ty++) {
    for (let tx = 0; tx < grid; tx++) {
      const hist = new Float64Array(256);
      for (let y = 0; y < tw; y++) {
        for (let x = 0; x < tw; x++) {
          const v = gray[(ty * tw + y) * size + (tx * tw + x)];
          hist[Math.min(255, Math.max(0, Math.floor(v)))] += 1;
        }
      }
      const limit = (clip * tileArea) / 256.0;
      let excess = 0;
      for (let i = 0; i < 256; i++) {
        if (hist[i] > limit) {
          excess += hist[i] - limit;
          hist[i] = limit;
        }
      }
      const add = excess / 256.0;
      let cum = 0;
      const lut = new Float64Array(256);
      const scale = 255.0 / tileArea;
      for (let i = 0; i < 256; i++) {
        cum += hist[i] + add;
        lut[i] = Math.floor(cum * scale + 0.5); // half-up
      }
      luts[ty * grid + tx] = lut;
    }
  }

  const out = new Float64Array(size * size);
  for (let y = 0; y < size; y++) {
    let gy = y / tw - 0.5;
    gy = Math.min(grid - 1, Math.max(0, gy));
    const ty0 = Math.floor(gy);
    const ty1 = Math.min(ty0 + 1, grid - 1);
    const fy = gy - ty0;
    for (let x = 0; x < size; x++) {
      let gx = x / tw - 0.5;
      gx = Math.min(grid - 1, Math.max(0, gx));
      const tx0 = Math.floor(gx);
      const tx1 = Math.min(tx0 + 1, grid - 1);
      const fx = gx - tx0;
      const bin = Math.min(255, Math.max(0, Math.floor(gray[y * size + x])));
      const a = luts[ty0 * grid + tx0][bin];
      const b = luts[ty0 * grid + tx1][bin];
      const c = luts[ty1 * grid + tx0][bin];
      const d = luts[ty1 * grid + tx1][bin];
      out[y * size + x] =
        (1 - fx) * (1 - fy) * a + fx * (1 - fy) * b +
        (1 - fx) * fy * c + fx * fy * d;
    }
  }
  return out;
};

/** OpenCV getGaborKernel formula, psi=0, float64 (verified vs cv2 to 7e-8). */
export const gaborKernel = (
  thetaDeg: number,
  ksize = RIDGE_KSIZE,
  sigma = RIDGE_SIGMA,
  lam = RIDGE_LAMBDA,
  gamma = RIDGE_GAMMA,
): Float64Array => {
  const half = (ksize - 1) / 2;
  const theta = (thetaDeg * Math.PI) / 180;
  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);
  const k = new Float64Array(ksize * ksize);
  for (let y = 0; y < ksize; y++) {
    for (let x = 0; x < ksize; x++) {
      const xs = x - half;
      const ys = y - half;
      const xt = xs * cosT + ys * sinT;
      const yt = -xs * sinT + ys * cosT;
      k[y * ksize + x] =
        Math.exp(-(xt * xt + gamma * gamma * yt * yt) / (2 * sigma * sigma)) *
        Math.cos((2 * Math.PI * xt) / lam);
    }
  }
  return k;
};

const reflect101 = (i: number, n: number): number => {
  if (n === 1) return 0;
  const period = 2 * (n - 1);
  let v = ((i % period) + period) % period;
  return v < n ? v : period - v;
};

/** Correlation with BORDER_REFLECT_101, float64 (twin of conv_reflect101). */
export const convReflect101 = (
  img: Float64Array,
  size: number,
  kernel: Float64Array,
  ksize: number,
): Float64Array => {
  const pad = (ksize - 1) / 2;
  const ps = size + 2 * pad;
  const p = new Float64Array(ps * ps);
  for (let y = 0; y < ps; y++) {
    const sy = reflect101(y - pad, size);
    for (let x = 0; x < ps; x++) {
      p[y * ps + x] = img[sy * size + reflect101(x - pad, size)];
    }
  }
  const out = new Float64Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let acc = 0;
      for (let ky = 0; ky < ksize; ky++) {
        const prow = (y + ky) * ps + x;
        const krow = ky * ksize;
        for (let kx = 0; kx < ksize; kx++) {
          acc += p[prow + kx] * kernel[krow + kx];
        }
      }
      out[y * size + x] = acc;
    }
  }
  return out;
};

// Kernel bank built once (module init) — 6 orientations.
const KERNELS: Float64Array[] = RIDGE_THETAS.map((t) => gaborKernel(t));

/** CompCode: per-pixel argmax of |response| over the 6 orientations. */
export const compcode = (gray: Float64Array, size = RIDGE_CODE): Uint8Array => {
  const best = new Float64Array(size * size).fill(-Infinity);
  const code = new Uint8Array(size * size);
  for (let idx = 0; idx < KERNELS.length; idx++) {
    const resp = convReflect101(gray, size, KERNELS[idx], RIDGE_KSIZE);
    for (let i = 0; i < resp.length; i++) {
      const a = resp[i] < 0 ? -resp[i] : resp[i];
      if (a > best[i]) {
        best[i] = a;
        code[i] = idx;
      }
    }
  }
  return code;
};

/** Full §1 pipeline: 160x160 RGB bytes (0..255) -> 6400-byte CompCode. */
export const extractRidgeCode = (rgb160: Float32Array): Uint8Array => {
  const gray = rgbToGray(box2x2Rgb(rgb160));
  return compcode(claheGray(gray));
};

/** Normalized Hamming distance (mean mismatch) between two code maps. */
export const ridgeHamming = (a: Uint8Array, b: Uint8Array): number => {
  if (a.length !== b.length || a.length === 0) return 1;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) diff++;
  }
  return diff / a.length;
};

// ---------------------------------------------------------------------------
// debug view: green ridge overlay + zero-dependency PNG (stored deflate)

const gaussSigmaFor = (block: number): number => 0.3 * ((block - 1) * 0.5 - 1) + 0.8;

const gaussianBlur = (img: Float64Array, size: number, block: number): Float64Array => {
  const sigma = gaussSigmaFor(block);
  const half = (block - 1) / 2;
  const k = new Float64Array(block);
  let sum = 0;
  for (let i = 0; i < block; i++) {
    k[i] = Math.exp(-(i - half) * (i - half) / (2 * sigma * sigma));
    sum += k[i];
  }
  for (let i = 0; i < block; i++) k[i] /= sum;
  // separable blur with reflect101 edges
  const tmp = new Float64Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let acc = 0;
      for (let i = 0; i < block; i++) {
        acc += img[y * size + reflect101(x + i - half, size)] * k[i];
      }
      tmp[y * size + x] = acc;
    }
  }
  const out = new Float64Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let acc = 0;
      for (let i = 0; i < block; i++) {
        acc += tmp[reflect101(y + i - half, size) * size + x] * k[i];
      }
      out[y * size + x] = acc;
    }
  }
  return out;
};

export interface RidgeView {
  code: Uint8Array;
  /** RGBA bytes of the green ridge overlay (80x80) for the debug thumbnail. */
  rgba: Uint8Array;
}

/**
 * Extract the code AND build the neon-green overlay (mask pixels = 65% green
 * over 35% grayscale), mirroring palm-ridge-preprocess.green_overlay. The
 * overlay is display-only — never fed to the matcher.
 */
export const extractRidgeView = (rgb160: Float32Array): RidgeView => {
  const rgb80 = box2x2Rgb(rgb160);
  const gray = rgbToGray(rgb80);
  const norm = claheGray(gray);
  const code = compcode(norm);

  // ridge mask: adaptive (gaussian) threshold on min-max-normalized response
  const resp = new Float64Array(RIDGE_CODE * RIDGE_CODE).fill(-Infinity);
  for (const k of KERNELS) {
    const r = convReflect101(norm, RIDGE_CODE, k, RIDGE_KSIZE);
    for (let i = 0; i < r.length; i++) {
      const a = r[i] < 0 ? -r[i] : r[i];
      if (a > resp[i]) resp[i] = a;
    }
  }
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < resp.length; i++) {
    if (resp[i] < lo) lo = resp[i];
    if (resp[i] > hi) hi = resp[i];
  }
  const range = hi - lo || 1;
  const normU8 = new Float64Array(resp.length);
  for (let i = 0; i < resp.length; i++) normU8[i] = ((resp[i] - lo) / range) * 255;

  const block = 17; // 35 scaled from 160px to 80px, kept odd
  const blurred = gaussianBlur(normU8, RIDGE_CODE, block);
  const c = -8.0; // cv2 adaptiveThreshold C
  const mask = new Uint8Array(resp.length);
  for (let i = 0; i < resp.length; i++) {
    const t = blurred[i] + c;
    mask[i] = normU8[i] > t ? 1 : 0;
  }

  const rgba = new Uint8Array(RIDGE_CODE * RIDGE_CODE * 4);
  for (let i = 0; i < resp.length; i++) {
    const g = normU8[i];
    let r: number, gg: number, b: number;
    if (mask[i]) {
      r = g * 0.35 + 0 * 0.65;
      gg = g * 0.35 + 255 * 0.65;
      b = g * 0.35 + 0 * 0.65;
    } else {
      r = gg = b = g;
    }
    rgba[i * 4] = r;
    rgba[i * 4 + 1] = gg;
    rgba[i * 4 + 2] = b;
    rgba[i * 4 + 3] = 255;
  }
  return { code, rgba };
};

// --- minimal PNG encoder (8-bit RGBA, stored deflate — zero dependencies) ---

const CRC_TABLE: number[] = (() => {
  const t = new Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

const crc32 = (data: Uint8Array): number => {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

const adler32 = (data: Uint8Array): number => {
  let a = 1;
  let b = 0;
  for (let i = 0; i < data.length; i++) {
    a = (a + data[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
};

const u32be = (v: number): Uint8Array =>
  new Uint8Array([(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]);

const chunk = (type: string, data: Uint8Array): Uint8Array => {
  const out = new Uint8Array(12 + data.length);
  out.set(u32be(data.length), 0);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crc = crc32(out.subarray(4, 8 + data.length));
  out.set(u32be(crc), 8 + data.length);
  return out;
};

/** Encode RGBA pixels as a base64 PNG data URI (uncompressed deflate). */
export const rgbaToPngDataUri = (rgba: Uint8Array, width: number, height: number): string => {
  // raw scanlines with filter byte 0
  const raw = new Uint8Array(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    raw[y * (1 + width * 4)] = 0;
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (1 + width * 4) + 1);
  }
  // zlib stream with stored (uncompressed) deflate blocks
  const maxBlock = 65535;
  const nBlocks = Math.ceil(raw.length / maxBlock) || 1;
  const z = new Uint8Array(2 + raw.length + nBlocks * 5 + 4);
  let o = 0;
  z[o++] = 0x78;
  z[o++] = 0x01;
  for (let i = 0; i < nBlocks; i++) {
    const len = Math.min(maxBlock, raw.length - i * maxBlock);
    z[o++] = i === nBlocks - 1 ? 1 : 0; // BFINAL on last block, BTYPE=00 stored
    z[o++] = len & 255;
    z[o++] = (len >> 8) & 255;
    z[o++] = ~len & 255;
    z[o++] = (~len >> 8) & 255;
    z.set(raw.subarray(i * maxBlock, i * maxBlock + len), o);
    o += len;
  }
  const ad = adler32(raw);
  z[o++] = (ad >>> 24) & 255;
  z[o++] = (ad >>> 16) & 255;
  z[o++] = (ad >>> 8) & 255;
  z[o++] = ad & 255;

  const ihdr = new Uint8Array(13);
  ihdr.set(u32be(width), 0);
  ihdr.set(u32be(height), 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = [sig, chunk('IHDR', ihdr), chunk('IDAT', z.subarray(0, o)), chunk('IEND', new Uint8Array(0))];
  const total = parts.reduce((s, p) => s + p.length, 0);
  const png = new Uint8Array(total);
  let po = 0;
  for (const p of parts) {
    png.set(p, po);
    po += p.length;
  }
  return `data:image/png;base64,${bytesToBase64(png)}`;
};
