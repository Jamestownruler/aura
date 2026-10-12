// Verify the fake camera renders something a decoder can actually read.
//
// This is the gate that stops the harness lying. A .y4m can be malformed, have
// its quiet zone wrong, be written at the wrong luma range, or be scaled into
// something undecodable -- and in every one of those cases Chromium will
// happily accept the file and hand the page a frame that never decodes. The
// symptom would be a failing browser test, and the cause would be four steps
// away in a file the browser never inspects.
//
// So: render, decode the PNG-equivalent greyscale back through the REAL
// vendored jsQR, and refuse to continue unless it round-trips. Run this before
// launching a browser.

import { readFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { jsQRDecode } from '../pwa/jsqr-adapter.mjs';
import { addGlare, composeFrame, qrPlane, rotate90, writeQrVideo } from './fake-camera.mjs';

let pass = 0;
let fail = 0;

const check = (name, ok, detail = '') => {
  if (ok) { pass++; console.log(`  ok    ${name}${detail ? ` — ${detail}` : ''}`); }
  else { fail++; console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
  return ok;
};

/**
 * Decode a greyscale plane by widening it to RGBA.
 *
 * jsQR wants RGBA. Reusing the scanner's real decode path (rather than calling
 * jsQR directly) means this also proves the adapter's options forwarding works
 * on real rendered data, not just on synthetic cases.
 */
function decodePlane(plane, size, opts) {
  const rgba = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = plane[i];
    rgba[i * 4 + 3] = 255;
  }
  return jsQRDecode(rgba, size, size, opts);
}

const PAYLOAD = 'aura://e?v=1&lrn=107901160027&name=Dela%20Cruz&sec=8A';

console.log('\nfake-camera self-check');
console.log('  Rendering a QR and reading it back through the vendored jsQR.');
console.log('  If this fails, do not trust any browser test that follows.\n');

{
  const { buf, size, modules } = qrPlane(PAYLOAD);
  const r = decodePlane(buf, size, { inversionAttempts: 'dontInvert' });
  check('upright QR round-trips through the real decoder',
    r?.data === PAYLOAD, `${modules}x${modules} modules, ${size}px, ${r ? 'decoded' : 'no read'}`);
}

{
  const { buf, size } = qrPlane(PAYLOAD, { invert: true });
  const r = decodePlane(buf, size, { inversionAttempts: 'attemptBoth' });
  check('inverted QR round-trips (quiet zone inverted WITH the modules)',
    r?.data === PAYLOAD, r ? 'decoded' : 'no read');
}

{
  // Control: the INVERTED image under dontInvert must fail. Without this the
  // "inverted round-trips" test above is unfalsifiable -- a decoder that never
  // inverted anything would also pass it.
  const { buf, size } = qrPlane(PAYLOAD, { invert: true });
  const r = decodePlane(buf, size, { inversionAttempts: 'dontInvert' });
  check('inverted image is rejected under dontInvert (control)',
    r === null, r ? 'false positive — inversion is not being tested' : 'null, as expected');
}

for (const t of [0, 1, 2, 3]) {
  const { buf, size } = qrPlane(PAYLOAD);
  const turned = rotate90(buf, size, t);
  const r = decodePlane(turned, size, { inversionAttempts: 'dontInvert' });
  check(`rotated ${t * 90} deg round-trips`, r?.data === PAYLOAD,
    r ? 'decoded' : 'no read');
}

for (const scale of [0.5, 1, 1.5]) {
  const { buf, size } = qrPlane(PAYLOAD, { moduleSize: 8 });
  const frame = composeFrame(buf, size, 640, 480, { scale });
  const rgba = new Uint8ClampedArray(640 * 480 * 4);
  for (let i = 0; i < 640 * 480; i++) {
    rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = frame[i];
    rgba[i * 4 + 3] = 255;
  }
  const r = jsQRDecode(rgba, 640, 480, { inversionAttempts: 'dontInvert' });
  check(`composited at scale ${scale} decodes`, r?.data === PAYLOAD,
    r ? 'decoded' : 'no read');
}

{
  const { buf, size } = qrPlane(PAYLOAD, { moduleSize: 8 });
  const glared = addGlare(composeFrame(buf, size, 640, 480), 640, 480);
  const rgba = new Uint8ClampedArray(640 * 480 * 4);
  for (let i = 0; i < 640 * 480; i++) {
    rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = glared[i];
    rgba[i * 4 + 3] = 255;
  }
  const r = jsQRDecode(rgba, 640, 480, { inversionAttempts: 'dontInvert' });
  check('survives an off-centre glare highlight', r?.data === PAYLOAD,
    r ? 'decoded' : 'no read');
}

// --- the actual file Chromium will be handed ---------------------------

{
  const path = join(tmpdir(), 'aura-fake-cam-selfcheck.y4m');
  const info = writeQrVideo(path, PAYLOAD, { hold: 3 });
  const bytes = readFileSync(path);
  const header = bytes.subarray(0, bytes.indexOf(0x0a)).toString('ascii');

  check('y4m header is well formed', /^YUV4MPEG2 W\d+ H\d+ F\d+:1 Ip A1:1 C420/.test(header),
    header);
  check('file size matches width*height*1.5 per frame',
    bytes.length === Buffer.byteLength(header) + 1 + 3 * (6 + info.width * info.height * 1.5),
    `${bytes.length} bytes`);

  const firstFrame = bytes.subarray(bytes.indexOf(0x0a) + 7 + 6, bytes.indexOf(0x0a) + 7 + 6 + info.width * info.height);
  const rgba = new Uint8ClampedArray(info.width * info.height * 4);
  for (let i = 0; i < info.width * info.height; i++) {
    rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = firstFrame[i];
    rgba[i * 4 + 3] = 255;
  }
  const r = jsQRDecode(rgba, info.width, info.height, { inversionAttempts: 'dontInvert' });
  check('the Y plane of the real file decodes', r?.data === PAYLOAD,
    r ? 'decoded' : 'no read');

  unlinkSync(path);
}

console.log(`\n${fail === 0 ? 'SELF-CHECK PASSED' : 'SELF-CHECK FAILED'} — ${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);