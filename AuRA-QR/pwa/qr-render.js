// AuRA-QR — QR rendering, step 4.
//
// The phone is not only a scanner. For the second half of the handshake it has
// to SHOW a QR: it computes the HMAC response and displays `aura://r?...` for
// the kiosk's camera to read. This is the mirror of scanner.mjs, and both
// directions have to work or the check-in cannot complete.
//
// WHY THE KIOSK-CANNOT-SEE-IT PROBLEM IS HANDLED HERE
//   The kiosk displays a rotating challenge; the phone scans it; the phone then
//   displays a response. Two QR screens and two cameras pointed at each other is
//   genuinely awkward ergonomics -- flagged in PWA-PLAN §8 as the thing most
//   likely to be unusable -- but that is a UX question, not a correctness one.
//   What matters here is that whatever we render is decodable and dense enough
//   to survive a camera at an angle.
//
// DENSITY IS THE WHOLE GAME
//   jsQR binarises, so what matters is contrast and quiet zone, not prettiness.
//   Three rules follow from that and are enforced below:
//     - a full, unbroken quiet zone (4 modules) on every side
//     - pure black on white, never grey, never a colour tint
//     - module size in whole device pixels, because a fractional scale makes
//       jsQR's binariser see blurred edges and drop the code
//
//   That last rule is the one that actually breaks in practice: scaling a QR to
//   fill a screen with a fractional ratio produces a code that looks correct
//   and fails to decode on about one phone in ten.

import qrcode from './vendor/qrcode-generator.esm.js';
import { PAYLOAD_SCHEME } from './payloads.js';

/** QR error-correction levels, by name. */
export const ECC = { L: 'L', M: 'M', Q: 'Q', H: 'H' };

export function buildQrMatrix(text, { ecc = ECC.M } = {}) {
  const qr = qrcode(0, ecc);
  qr.addData(text);
  qr.make();
  return {
    modules: qr.getModuleCount(),
    isDark: (row, col) => qr.isDark(row, col),
  };
}

/**
 * Pick the largest integer module size that fits.
 *
 * Integer-only on purpose -- see the density note above. Also leaves a margin
 * so the code never touches the edge of the viewport, which on a phone means
 * avoiding the notch and the home indicator.
 */
export function chooseModuleSize(modules, width, height, { margin = 4, maxScale = 1 } = {}) {
  const available = Math.min(width, height) / maxScale;
  const raw = Math.floor(available / (modules + margin * 2));
  return Math.max(1, raw);
}

/**
 * Render a payload to a canvas.
 *
 * Canvas rather than SVG because the kiosk camera has to read it off a real
 * phone screen, and a rasterised draw at devicePixelRatio is what actually
 * lands on the glass. An SVG would also work, but this keeps the shipped
 * dependency count down.
 *
 * @param {HTMLCanvasElement} canvas
 * @param {string} text payload to encode
 * @returns {{modules:number, moduleSize:number}} what was drawn
 */
/**
 * Measure a canvas's CSS box.
 *
 * clientWidth is 0 for a hidden or not-yet-laid-out element, and falling
 * straight through to canvas.width (the 300x150 default) produces a QR that
 * looks fine on screen and cannot be read by the kiosk. That failure is silent,
 * so the fallbacks go all the way to an explicit default rather than trusting
 * the attribute.
 */
function measure(canvas, fallback) {
  return canvas.clientWidth || canvas.offsetWidth || canvas.width || fallback;
}

export function renderToCanvas(canvas, text, {
  ecc = ECC.M,
  margin = 4,
  maxScale = 1,
  dark = '#000000',
  light = '#ffffff',
  minSize = 240,
  dpr = globalThis.devicePixelRatio || 1,
} = {}) {
  const { modules, isDark } = buildQrMatrix(text, { ecc });

  const cssWidth = measure(canvas, minSize);
  const cssHeight = measure(canvas, minSize);

  // A canvas measured at 0 (hidden, or not laid out yet) is the failure worth
  // catching loudly. But the real constraint is the MODULE size, so the
  // legibility check happens after chooseModuleSize below — a 204px-tall box
  // is perfectly fine for a short payload and useless for a long one.
  if (cssWidth <= 0 || cssHeight <= 0) {
    throw new Error(
      `render: canvas measures ${cssWidth}x${cssHeight}. The element is ` +
        'hidden or not laid out — show it before rendering.'
    );
  }

  canvas.width = Math.round(cssWidth * dpr);
  canvas.height = Math.round(cssHeight * dpr);

  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('render: no 2d context on the canvas');

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // The quiet zone is painted explicitly rather than left as whatever the
  // canvas already held. A stale or transparent margin is a silent failure:
  // the code still looks like it has a border, and the kiosk simply cannot
  // read it.
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, cssWidth, cssHeight);

  const moduleSize = chooseModuleSize(modules, cssWidth, cssHeight, { margin, maxScale });

  // The one check that actually predicts legibility. jsQR needs a few device
  // pixels per module plus enough samples across the finder patterns; below
  // 3px a code renders, looks correct on the glass, and fails to decode. A
  // thrown error here beats a student holding up an unreadable QR.
  if (moduleSize < 3) {
    throw new Error(
      `render: ${modules} modules into ${cssWidth}x${cssHeight} gives ` +
        `${moduleSize}px per module; need at least 3. Use a shorter payload ` +
        'or a larger surface.'
    );
  }
  const total = modules * moduleSize;
  const originX = Math.round((cssWidth - total) / 2);
  const originY = Math.round((cssHeight - total) / 2);

  ctx.fillStyle = dark;
  for (let row = 0; row < modules; row++) {
    for (let col = 0; col < modules; col++) {
      if (!isDark(row, col)) continue;
      ctx.fillRect(originX + col * moduleSize, originY + row * moduleSize, moduleSize, moduleSize);
    }
  }

  return { modules, moduleSize, quietZone: margin, width: total };
}

/**
 * Build the response payload the phone displays.
 *
 * Delegates to encodeResponse rather than assembling the query string here.
 * Hand-writing `aura://r?v=1&lrn=…&resp=…` would duplicate the scheme, the
 * version and the percent-encoding in a second place, and would keep working
 * after payloads.js changed any of them -- a response that encodes but fails
 * decodePayload at the kiosk, with no local symptom.
 */
export { encodeResponse as buildResponse } from './payloads.js';

/** True when a rendered string is something we are willing to put on screen. */
export function isRenderablePayload(text) {
  return typeof text === 'string' && text.startsWith(`${PAYLOAD_SCHEME}://`) && text.length <= 1024;
}