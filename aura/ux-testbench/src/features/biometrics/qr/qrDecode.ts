/**
 * Bench QR decoding.
 *
 * Browser port of the pure half of src/features/biometrics/qr/qrDecode.ts.
 * The native version decodes a camera Y-plane; the web camera hands us RGBA
 * pixels from a canvas instead, so only the final jsQR call is shared. The
 * vendored decoder is the SAME jsQR build the phone uses (Apache-2.0), which
 * keeps both ends of the handshake agreeing on what a code looks like.
 */

import jsQR from './vendor/jsQR.esm.js';

export const DEFAULT_DECODE_OPTIONS = {
  /**
   * The jsQR default is 'attemptBoth'; we read a bright phone screen, so a
   * normal code is expected. NEVER use 'onlyInvert' — jsQR 1.4.0 THROWS on
   * every input in that mode (see AuRA-QR scanner.test.js).
   */
  inversionAttempts: 'dontInvert' as const,
};

/** Decode a QR from RGBA pixels. Returns the payload text, or null. */
export const decodeRgba = (
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: { inversionAttempts?: 'dontInvert' | 'onlyInvert' | 'attemptBoth' } = {}
): string | null => {
  if (!rgba || width <= 0 || height <= 0 || rgba.length < width * height * 4) return null;
  const result = jsQR(rgba, width, height, {
    inversionAttempts: options.inversionAttempts ?? DEFAULT_DECODE_OPTIONS.inversionAttempts,
  });
  return result ? result.data : null;
};
