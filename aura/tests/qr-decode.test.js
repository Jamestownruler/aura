// Kiosk QR decode core (step 6d) — luma -> RGBA -> jsQR, pure and off-device.
//
//   node --import ./tests/register-ts.mjs tests/qr-decode.test.js
//
// The camera/worklet LIFECYCLE only runs on a device, but the decode itself is
// pure: a luma plane in, a payload out. That is the part that silently breaks,
// so it is tested here with synthesised QR frames and the SAME payload shapes
// the phone will actually display.

import qrcode from '../../AuRA-QR/node_modules/qrcode-generator/dist/qrcode.mjs';
import {
  DEFAULT_DECODE_OPTIONS,
  decodeLuma,
  decodeRgba,
  downscaleRgba,
  lumaToRgba,
} from '../src/features/biometrics/qr/qrDecode.ts';
import { encodeChallenge, encodeEnrolment, encodeResponse } from '../../AuRA-QR/pwa/payloads.js';

let passed = 0;
let failed = 0;
const failures = [];

const check = (name, condition, detail = '') => {
  if (condition) {
    passed++;
    console.log(`PASS ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    failed++;
    failures.push(name);
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
};

/**
 * Render a QR to a grayscale (luma) plane with a quiet zone and optional
 * rotation — the way a Y plane arrives from the camera.
 */
const renderLuma = (text, { scale = 4, margin = 4, rotate = 0 } = {}) => {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();

  const count = qr.getModuleCount();
  const size = (count + margin * 2) * scale;
  const luma = new Uint8Array(size * size).fill(255);

  const at = (mx, my) => {
    let x = mx;
    let y = my;
    if (rotate === 90) {
      const t = x;
      x = y;
      y = count - 1 - t;
    } else if (rotate === 180) {
      x = count - 1 - x;
      y = count - 1 - y;
    } else if (rotate === 270) {
      const t = x;
      x = count - 1 - y;
      y = t;
    }
    return qr.isDark(x, y);
  };

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const mx = Math.floor(px / scale) - margin;
      const my = Math.floor(py / scale) - margin;
      const inside = mx >= 0 && my >= 0 && mx < count && my < count;
      luma[py * size + px] = inside && at(mx, my) ? 0 : 255;
    }
  }
  return { luma, width: size, height: size };
};

const enrolment = encodeEnrolment({
  lrn: '107901160027',
  name: 'Docdocil, Mc Jovan V.',
  section: 'am',
  secret: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
});

console.log('\n=== luma conversion ===\n');
{
  const luma = new Uint8Array([0, 128, 255, 42]);
  const rgba = lumaToRgba(luma, 2, 2);
  check('luma -> rgba has 4 bytes per pixel', rgba.length === 16);
  check('luma value is replicated across R/G/B',
    rgba[0] === 0 && rgba[1] === 0 && rgba[2] === 0 &&
      rgba[4] === 128 && rgba[5] === 128 && rgba[6] === 128 &&
      rgba[8] === 255 && rgba[9] === 255 && rgba[10] === 255);
  check('alpha is forced opaque', rgba[3] === 255 && rgba[7] === 255 && rgba[15] === 255);
}

console.log('\n=== decode from luma ===\n');
{
  const img = renderLuma(enrolment);
  const text = decodeLuma(img.luma, img.width, img.height);
  check('decodes an enrolment payload from a luma plane',
    text === enrolment, text ? `${text.slice(0, 34)}…` : 'nothing decoded');
}

{
  // Every payload shape the handshake uses must survive a frame.
  const payloads = {
    enrolment,
    challenge: encodeChallenge({ lrn: '107901160027', nonce: '4b81e0a1c2d3e4f5a6b7c8d9e0f1a2b3' }),
    response: encodeResponse({ lrn: '107901160027', resp: '75cd74fde7d153ba' }),
  };
  let ok = true;
  for (const [name, p] of Object.entries(payloads)) {
    const img = renderLuma(p);
    if (decodeLuma(img.luma, img.width, img.height) !== p) {
      ok = false;
      console.log(`   failed: ${name}`);
    }
  }
  check('all three payload types decode from luma', ok, 'enrolment, challenge, response');
}

{
  // jsQR is rotation-invariant, and the phone will be held at any angle.
  const results = [0, 90, 180, 270].map((rotate) => {
    const img = renderLuma(enrolment, { rotate });
    return decodeLuma(img.luma, img.width, img.height);
  });
  check('decodes at 0/90/180/270 degrees', results.every((r) => r === enrolment));
}

{
  // Downscaling first must still decode — the worklet runs on a smaller frame.
  // decodeWidth is deliberately BELOW the rendered width so the downscale path
  // is actually taken (an earlier version used a target wider than the image,
  // so it decoded without downscaling at all and proved nothing).
  const img = renderLuma(enrolment, { scale: 8, margin: 4 });
  const target = 200;
  const text = decodeLuma(img.luma, img.width, img.height, { decodeWidth: target });
  check('a downscaled frame still decodes', text === enrolment,
    `${img.width}px -> ${target}px (downscale taken: ${img.width > target})`);
}

{
  // ROW PADDING. Camera Y planes are row-padded (bytesPerRow >= width), and
  // decoding a padded buffer as if it were tightly packed SHEARS the image
  // progressively down the rows -- the code is present and never decodes.
  // A padded buffer must decode with the stride supplied and fail without it.
  const img = renderLuma(enrolment, { scale: 4, margin: 4 });
  const pad = 37; // odd on purpose: any row misalignment is visible
  const stride = img.width + pad;
  const padded = new Uint8Array(stride * img.height);
  for (let y = 0; y < img.height; y++) {
    padded.set(img.luma.subarray(y * img.width, (y + 1) * img.width), y * stride);
    // padding bytes stay 0 (black) so a mis-read is not a lucky accident
  }

  const withStride = decodeLuma(padded, img.width, img.height, { bytesPerRow: stride });
  check('a row-padded luma plane decodes when bytesPerRow is supplied',
    withStride === enrolment, `stride ${img.width}+${pad}`);

  const withoutStride = decodeLuma(padded, img.width, img.height);
  check('the same padded plane does NOT decode when the stride is ignored',
    withoutStride === null, withoutStride ? 'unexpectedly decoded' : 'null, as required');
}

{
  // Downscale geometry: dimensions requested are what come back.
  const src = new Uint8ClampedArray(4 * 4 * 4);
  const out = downscaleRgba(src, 4, 4, 2, 2);
  check('downscaleRgba returns the requested dimensions', out.length === 2 * 2 * 4);
  check('downscaleRgba forces alpha opaque', out[3] === 255 && out[7] === 255);
}

console.log('\n=== hostile / degenerate input ===\n');
{
  const noise = new Uint8Array(240 * 240);
  let seed = 12345;
  for (let i = 0; i < noise.length; i++) {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    noise[i] = (seed >> 8) & 0xff;
  }
  check('random noise returns null, not garbage', decodeLuma(noise, 240, 240) === null);
  check('a short luma plane returns null rather than throwing',
    decodeLuma(new Uint8Array(10), 100, 100) === null);
  check('a zero-dimension frame returns null rather than throwing',
    decodeLuma(new Uint8Array(0), 0, 0) === null);
  check('a short RGBA buffer returns null rather than throwing',
    decodeRgba(new Uint8ClampedArray(10), 100, 100) === null);
}

console.log('\n=== decoder configuration ===\n');
{
  check("DEFAULT_DECODE_OPTIONS never selects the throwing 'onlyInvert' mode",
    DEFAULT_DECODE_OPTIONS.inversionAttempts !== 'onlyInvert',
    DEFAULT_DECODE_OPTIONS.inversionAttempts);

  // Landmine, verified against vendored jsQR 1.4.0: 'onlyInvert' THROWS on
  // every input. Asserted so an upgrade surfaces as a decision, not silence.
  const img = renderLuma(enrolment);
  const rgba = lumaToRgba(img.luma, img.width, img.height);
  let threw = null;
  try {
    decodeRgba(rgba, img.width, img.height, { inversionAttempts: 'onlyInvert' });
  } catch (error) {
    threw = error;
  }
  check("jsQR 1.4.0 'onlyInvert' throws — do not configure it", threw !== null,
    threw ? `throws: ${threw.message}` : 'no longer throws (jsQR upgraded? revisit options)');
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) {
  console.log('\nFAILURES:');
  for (const f of failures) console.log(`  - ${f}`);
}
process.exit(failed === 0 ? 0 : 1);
