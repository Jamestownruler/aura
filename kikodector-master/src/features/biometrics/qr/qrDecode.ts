/**
 * Kiosk QR decoding — the PURE half of step 6d (AuRA-QR/PWA-PLAN.md).
 *
 * VisionCamera's useLiveTracking already streams YUV frames. A QR decoder only
 * needs LUMINANCE, and the Y plane is exactly that, so there is no colour
 * conversion to do: replicate Y across R/G/B and decode. This mirrors the
 * phone's scanner.mjs split — the decode itself is pure (luma in, payload out),
 * fully testable under node with synthesised QR images, and the camera/worklet
 * lifecycle around it is a separate, device-only concern.
 *
 * WHY jsQR (same library as the phone)
 *   BarcodeDetector does not exist in the RN/Hermes runtime, and using the same
 *   decoder as the phone means both ends of the handshake agree on what a code
 *   looks like. jsQR is vendored (pwa/vendor/jsQR.esm.js, Apache-2.0) rather
 *   than required, because its UMD wrapper mis-detects an ESM environment.
 */

import jsQR from './vendor/jsQR.esm.js';

export const DEFAULT_DECODE_OPTIONS = {
  /**
   * Tighter version-detection inversion attempts. The jsQR default is
   * 'attemptBoth'; we read a bright phone screen on a dark kiosk, so a normal
   * code is expected. NEVER use 'onlyInvert' — jsQR 1.4.0 THROWS on every
   * input in that mode (see AuRA-QR scanner.test.js). Asserted in the tests.
   */
  inversionAttempts: 'dontInvert' as const,
  /** Downscale the frame to this width before decoding. 0 = no downscale. */
  decodeWidth: 640,
};

export interface DecodeOptions {
  inversionAttempts?: 'dontInvert' | 'onlyInvert' | 'attemptBoth';
  decodeWidth?: number;
  /**
   * Row stride of the luma plane in BYTES. Camera Y planes are row-padded
   * (FramePlane.bytesPerRow >= width), and decoding a padded buffer as if it
   * were tightly packed shears the image progressively down the rows -- the
   * code looks present and never decodes. Omit for tightly packed input.
   */
  bytesPerRow?: number;
}

/**
 * Luma (Y plane) -> grayscale RGBA. Alpha is forced opaque: the binariser does
 * not want alpha, and a transparent frame binarises unpredictably.
 */
export const lumaToRgba = (luma: Uint8Array | Uint8ClampedArray, width: number, height: number): Uint8ClampedArray => {
  const pixels = width * height;
  const out = new Uint8ClampedArray(pixels * 4);
  for (let i = 0; i < pixels; i++) {
    const y = luma[i];
    out[i * 4] = y;
    out[i * 4 + 1] = y;
    out[i * 4 + 2] = y;
    out[i * 4 + 3] = 255;
  }
  return out;
};

/**
 * Nearest-neighbour box downscale of an RGBA frame — the same deliberate
 * choice as the phone's scanner.mjs (cheap, and a smooth filter can HURT a
 * binarising decoder). Samples the top-left of each destination cell.
 */
export const downscaleRgba = (
  src: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): Uint8ClampedArray => {
  const out = new Uint8ClampedArray(dstW * dstH * 4);
  const xRatio = srcW / dstW;
  const yRatio = srcH / dstH;
  for (let y = 0; y < dstH; y++) {
    const sy = Math.min(srcH - 1, Math.floor(y * yRatio));
    const srcRow = sy * srcW * 4;
    const dstRow = y * dstW * 4;
    for (let x = 0; x < dstW; x++) {
      const sx = Math.min(srcW - 1, Math.floor(x * xRatio));
      const si = srcRow + sx * 4;
      const di = dstRow + x * 4;
      out[di] = src[si];
      out[di + 1] = src[si + 1];
      out[di + 2] = src[si + 2];
      out[di + 3] = 255;
    }
  }
  return out;
};

/** Decode a QR from RGBA pixels. Returns the payload text, or null. */
export const decodeRgba = (
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: DecodeOptions = {}
): string | null => {
  if (!rgba || width <= 0 || height <= 0 || rgba.length < width * height * 4) return null;
  const result = jsQR(rgba, width, height, {
    inversionAttempts: options.inversionAttempts ?? DEFAULT_DECODE_OPTIONS.inversionAttempts,
  });
  return result ? result.data : null;
};

/**
 * Drop row padding from a luma plane. Returns the input unchanged when it is
 * already tightly packed, so the common case costs nothing.
 */
export const stripStride = (
  luma: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  bytesPerRow: number
): Uint8Array | Uint8ClampedArray => {
  if (!bytesPerRow || bytesPerRow === width) return luma;
  const packed = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const from = y * bytesPerRow;
    packed.set(luma.subarray(from, from + width), y * width);
  }
  return packed;
};

/**
 * Decode a QR straight from a luma plane, downscaling first when the frame is
 * wider than `decodeWidth`. This is the entry point the camera pipeline calls
 * with a Y-plane slice.
 */
export const decodeLuma = (
  luma: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  options: DecodeOptions = {}
): string | null => {
  if (!luma || width <= 0 || height <= 0) return null;

  const stride = options.bytesPerRow && options.bytesPerRow > width ? options.bytesPerRow : width;
  if (luma.length < stride * (height - 1) + width) return null;

  const packed = stripStride(luma, width, height, stride);
  let rgba: Uint8ClampedArray = lumaToRgba(packed, width, height);
  let w = width;
  let h = height;

  const targetWidth = options.decodeWidth ?? DEFAULT_DECODE_OPTIONS.decodeWidth;
  if (targetWidth && width > targetWidth) {
    w = targetWidth;
    h = Math.max(1, Math.round((height * targetWidth) / width));
    rgba = downscaleRgba(rgba, width, height, w, h);
  }

  return decodeRgba(rgba, w, h, options);
};
