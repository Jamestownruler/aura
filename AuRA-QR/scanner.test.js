// Scanner tests â€” step 3 of AuRA-QR/PWA-PLAN.md.
// Run: node scanner.test.js
//
// Split deliberately:
//   PURE  scanFrame + downscale, tested with QR images synthesised here and
//         decoded by the vendored jsQR. Runs under plain node, no browser.
//   LIFECYCLE  createScanner driven with fake camera/canvas/rAF, so the iOS
//         failure modes from COMPATIBILITY.md can be reproduced on demand
//         instead of requiring a phone in a classroom.
//
// The pure half is the one that matters for correctness: if it is right, the
// only remaining variables are environmental.

import qrcode from './pwa/vendor/qrcode-generator.esm.js';
import { jsQRDecode } from './pwa/jsqr-adapter.mjs';

import {
  createScanner,
  DEFAULT_OPTIONS,
  downscaleRgba,
  scanFrame,
  QrScannerError,
  ScannerState,
} from './pwa/scanner.mjs';

import { decodePayload, encodeChallenge, encodeEnrolment } from './pwa/payloads.js';
import { OTHER_NONCE, SAMPLE_NONCE, SEED_BASE32 } from './pwa/vectors.js';

let passed = 0;
let failed = 0;
const failures = [];

const check = (name, condition, detail = '') => {
  if (condition) { passed++; console.log(`PASS ${name}${detail ? ' â€” ' + detail : ''}`); }
  else {
    failed++;
    failures.push(`${name}${detail ? ' â€” ' + detail : ''}`);
    console.log(`FAIL ${name}${detail ? ' â€” ' + detail : ''}`);
  }
};

// ------------------------------------------------------------- helpers

/**
 * Render a QR code to an RGBA buffer the way a camera frame arrives: with a
 * quiet zone, a border, and optional rotation. jsQR is rotation-invariant, so
 * the rotation cases here are a real test rather than a formality.
 */
const renderQr = (text, { scale = 4, margin = 4, rotate = 0, negate = false } = {}) => {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();

  const count = qr.getModuleCount();
  const size = (count + margin * 2) * scale;
  const rgba = new Uint8ClampedArray(size * size * 4).fill(255);

  const at = (modX, modY) => {
    let x = modX, y = modY;
    if (rotate === 90) { const t = x; x = y; y = count - 1 - t; }
    else if (rotate === 180) { x = count - 1 - x; y = count - 1 - y; }
    else if (rotate === 270) { const t = x; x = count - 1 - y; y = t; }
    return qr.isDark(x, y);
  };

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const mx = Math.floor(px / scale) - margin;
      const my = Math.floor(py / scale) - margin;
      const inside = mx >= 0 && my >= 0 && mx < count && my < count;
      let dark = inside ? at(mx, my) : false;
      if (negate) dark = !dark;
      const i = (py * size + px) * 4;
      const v = dark ? 0 : 255;
      rgba[i] = v; rgba[i + 1] = v; rgba[i + 2] = v; rgba[i + 3] = 255;
    }
  }
  return { rgba, width: size, height: size };
};

const enrollmentPayload = encodeEnrolment({
  lrn: '107901160027',
  name: 'Docdocil, Mc Jovan V.',
  section: 'am',
  secret: SEED_BASE32,
});

// ====================================================== 1. PURE DECODE

console.log('=== 1. pure frame decoding ===\n');

{
  const img = renderQr(enrollmentPayload);
  const text = scanFrame(img.rgba, img.width, img.height);
  check('decodes an enrolment payload', text === enrollmentPayload,
    text ? `got ${text.slice(0, 44)}â€¦` : 'nothing decoded');
}

{
  // Every real payload shape must survive a camera frame.
  const payloads = {
    enrolment: enrollmentPayload,
    challenge: encodeChallenge({ lrn: '107901160027', nonce: SAMPLE_NONCE }),
    response: encodeChallenge({ lrn: '107901160027', nonce: OTHER_NONCE }).replace('aura://c', 'aura://r'),
  };
  let allOk = true;
  for (const [name, p] of Object.entries(payloads)) {
    const img = renderQr(p);
    if (scanFrame(img.rgba, img.width, img.height) !== p) { allOk = false; console.log(`   failed: ${name}`); }
  }
  check('all three payload types survive a camera frame', allOk, 'enrolment, challenge, response');
}

{
  // jsQR is rotation-invariant and the student will hold their phone at any
  // angle. This is the single most valuable real-world property here.
  const results = [0, 90, 180, 270].map((rotate) => {
    const img = renderQr(enrollmentPayload, { rotate });
    return scanFrame(img.rgba, img.width, img.height);
  });
  check('decodes at 0/90/180/270 degrees',
    results.every((r) => r === enrollmentPayload),
    'phone held at any angle');
}

{
  // The iPhone screen is bright and the QR is displayed on it. Inverted codes
  // appear when a phone applies a light-on-dark filter.
  const img = renderQr(enrollmentPayload, { negate: true });
  const text = scanFrame(img.rgba, img.width, img.height, { inversionAttempts: 'attemptBoth' });
  check('decodes an inverted (light-on-dark) code with attemptBoth',
    text === enrollmentPayload, text ? 'decoded' : 'not decoded');
}

{
  // REGRESSION: the test above passed while jsqr-adapter.mjs was DISCARDING its
  // options argument entirely. jsQR's own default is 'attemptBoth', so dropping
  // the argument happened to produce the right answer for this input and hid
  // the bug completely.
  //
  // The only way to prove the adapter forwards options is to ask for the
  // opposite behaviour and require the opposite result: dontInvert MUST fail on
  // an inverted code. If options are ever dropped again, this goes null-on-null
  // and fails loudly, where the test above would keep passing.
  const img = renderQr(enrollmentPayload, { negate: true });

  const noInvert = jsQRDecode(img.rgba, img.width, img.height, { inversionAttempts: 'dontInvert' });
  check('adapter FORWARDS options â€” dontInvert rejects an inverted code',
    noInvert === null, noInvert ? `unexpectedly decoded: ${noInvert.data}` : 'null, as required');

  const viaScanFrame = scanFrame(img.rgba, img.width, img.height, { inversionAttempts: 'dontInvert' });
  check('scanFrame forwards dontInvert through to jsQR',
    viaScanFrame === null, viaScanFrame ? `unexpectedly decoded` : 'null, as required');

  // LANDMINE, verified against the vendored jsQR 1.4.0: 'onlyInvert' is not
  // merely useless, it THROWS. It crashes in locate() with
  //   "Cannot read properties of undefined (reading 'height')"
  // on every input tried, including an ordinary upright QR that decodes fine
  // under dontInvert. So it is a crash, not a missed decode -- which means a
  // single frame in that mode takes down the scan loop on a real device.
  //
  // Asserted rather than avoided so that if jsQR is ever upgraded and this is
  // fixed, the failure is a prompt to revisit the default rather than silence.
  let threw = null;
  try {
    jsQRDecode(img.rgba, img.width, img.height, { inversionAttempts: 'onlyInvert' });
  } catch (e) {
    threw = e;
  }
  check("jsQR 1.4.0 'onlyInvert' throws â€” do not configure it",
    threw !== null, threw ? `throws: ${threw.message}` : 'no longer throws (jsQR upgraded? revisit DEFAULT_OPTIONS)');

  check('DEFAULT_OPTIONS never selects the throwing mode',
    DEFAULT_OPTIONS.inversionAttempts !== 'onlyInvert', DEFAULT_OPTIONS.inversionAttempts);
}

{
  // Random noise must return null, NOT a garbage string that then hits
  // decodePayload. Silent garbage is how a scanner "works" on the wrong thing.
  const noise = new Uint8ClampedArray(240 * 240 * 4);
  let seed = 12345;
  for (let i = 0; i < noise.length; i++) {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    noise[i] = (seed >> 8) & 0xff;
  }
  check('random noise returns null, not garbage', scanFrame(noise, 240, 240) === null);
}

{
  // A QR that is not ours must be reported as found-but-invalid, never
  // silently accepted. decodePayload is the gate.
  const foreign = renderQr('https://example.com/not-aura');
  const text = scanFrame(foreign.rgba, foreign.width, foreign.height);
  let rejected = false;
  try { decodePayload(text); } catch { rejected = true; }
  check('a foreign QR decodes but fails payload validation', text !== null && rejected,
    text ? `"${text.slice(0, 32)}" rejected by decodePayload` : 'not decoded at all');
}

{
  // Truncated buffers must not throw â€” a short frame happens on camera start.
  let threw = false;
  try { scanFrame(new Uint8ClampedArray(10), 100, 100); } catch { threw = true; }
  check('short frame returns null rather than throwing', !threw);
}

// ==================================================== 2. DOWNSCALE

console.log('\n=== 2. downscale ===\n');

{
  const src = new Uint8ClampedArray(4 * 4 * 4);
  for (let i = 0; i < 16; i++) {
    src[i * 4] = i * 16; src[i * 4 + 1] = 0; src[i * 4 + 2] = 0; src[i * 4 + 3] = 255;
  }
  const out = downscaleRgba(src, 4, 4, 2, 2);
  check('downscale produces the requested dimensions',
    out.length === 2 * 2 * 4, `${out.length / 4} pixels`);
  check('downscale forces alpha opaque', out.every((_, i) => i % 4 !== 3 || out[i] === 255));

  const big = renderQr(enrollmentPayload, { scale: 6, margin: 4 });
  const small = downscaleRgba(big.rgba, big.width, big.height, Math.floor(big.width / 2), Math.floor(big.height / 2));
  const text = scanFrame(small, Math.floor(big.width / 2), Math.floor(big.height / 2));
  check('a downscaled QR still decodes', text === enrollmentPayload,
    `${big.width}px -> ${Math.floor(big.width / 2)}px`);

  // Scale invariance across a range: the real camera resolution varies by 5x
  // across the device matrix.
  let sizesOk = true;
  for (const scale of [3, 4, 5, 8]) {
    const img = renderQr(enrollmentPayload, { scale });
    if (scanFrame(img.rgba, img.width, img.height) !== enrollmentPayload) { sizesOk = false; break; }
  }
  check('decodes at 3x/4x/5x/8x module scale', sizesOk, 'device resolution spread');
}

// ==================================================== 3. LIFECYCLE

console.log('\n=== 3. scanner lifecycle (fake camera) ===\n');

/** Build a fake video + ctx that yields a given QR frame. */
const makeDeps = ({ frame, width = 320, height = 320, hash = '' } = {}) => {
  const video = {
    videoWidth: width, videoHeight: height,
    srcObject: null, muted: false, playsInline: false,
    play: async () => {},
  };
  const ctx = {
    drawImage: () => {},
    getImageData: () => ({ data: frame ?? new Uint8ClampedArray(width * height * 4).fill(255) }),
  };
  let clock = 0;
  const rafQueue = [];
  return {
    video, ctx,
    getUserMedia: async () => ({ getTracks: () => [{ stopped: false, stop() { this.stopped = true; } }] }),
    requestAnimationFrame: (cb) => { rafQueue.push(cb); return rafQueue.length; },
    now: () => (clock += 200),   // every frame is "late enough" to decode
    initialHash: hash,
    pump(n = 1) { for (let i = 0; i < n && rafQueue.length; i++) rafQueue.shift()(clock); },
    setHash: (h) => { globalThis.location.hash = h; },
  };
};

{
  // Blank frame so start() is observable BEFORE any decode. The block below
  // covers the hit-and-stop path.
  const blank = new Uint8ClampedArray(320 * 320 * 4).fill(255);
  const deps = makeDeps({ frame: blank, width: 320, height: 320 });
  const scanner = createScanner(deps).onResult(() => {});

  await scanner.start();
  check('start() moves to SCANNING', scanner.state === ScannerState.SCANNING, scanner.state);

  deps.pump(1);
  check('a blank frame does not stop the scanner', scanner.isRunning === true);
  scanner.stop();
  delete globalThis.location;
}

{
  // The hit path: a real QR decodes, the stream is released, and the decoded
  // TEXT reaches the caller. Verifying the callback matters as much as the
  // count â€” a scanner that decodes and drops the result is useless.
  const img = renderQr(enrollmentPayload, { scale: 3 });
  const deps = makeDeps({ frame: img.rgba, width: img.width, height: img.height });
  let received = null;
  const scanner = createScanner(deps).onResult((t) => { received = t; });

  await scanner.start();

  check('scanner resolved without hanging', true);
  check('scanner stops itself after a hit', !scanner.isRunning, 'stream released');
  check('state is STOPPED after a hit', scanner.state === ScannerState.STOPPED, scanner.state);
  check('the QR was decoded on the first frame', scanner.decodeCount >= 1,
    `${scanner.decodeCount} decodes`);
  check('the decoded text reaches onResult', received === enrollmentPayload,
    received ? received.slice(0, 44) + 'â€¦' : 'nothing received');

  delete globalThis.location;
}

{
  // Permission denial must be a distinct, actionable state â€” not a silent
  // failure the student stares at.
  const deps = makeDeps({});
  deps.getUserMedia = async () => { const e = new Error('denied'); e.name = 'NotAllowedError'; throw e; };
  const scanner = createScanner(deps);
  let code = null;
  try { await scanner.start(); } catch (e) { code = e.code; }
  check('permission denial is reported, not swallowed',
    scanner.state === ScannerState.DENIED && code === 'PERMISSION_DENIED', `${scanner.state}/${code}`);
  delete globalThis.location;
}

{
  // The iOS bug: the stream resolves but frames never arrive. Detected by
  // videoWidth === 0, which is the ONLY reliable signal (WebKit 252465).
  // A LIVE stream (non-zero width) must NOT be torn down and restarted --
  // otherwise every resume cycle needlessly re-prompts for the camera.
  const blank = new Uint8ClampedArray(320 * 320 * 4).fill(255);
  const deps = makeDeps({ frame: blank, width: 320, height: 320 });
  const scanner = createScanner(deps).onResult(() => {});
  await scanner.start();

  check('a live stream is not treated as dead', (await scanner.resumeIfDead()) === false);
  check('and the scanner keeps running', scanner.isRunning === true);
  scanner.stop();
  delete globalThis.location;
}

{
  // After a background/resume cycle the video reports 0 width. resumeIfDead
  // must re-acquire rather than leave a black rectangle on screen.
  const img = renderQr(enrollmentPayload, { scale: 3 });
  const deps = makeDeps({ frame: img.rgba, width: img.width, height: img.height });
  const scanner = createScanner(deps).onResult(() => {});
  await scanner.start();

  deps.video.videoWidth = 0;          // dead stream, promise already resolved
  let reacquired = false;
  try { reacquired = await scanner.resumeIfDead(); } catch { /* re-start may throw in the fake */ }
  check('a dead stream is detected and re-acquired', reacquired === true,
    `videoWidth=${deps.video.videoWidth}`);
  delete globalThis.location;
}

{
  // stop() must ALWAYS release the tracks, even called twice. A self-test that
  // leaves the camera indicator lit on a shared classroom tablet is a real
  // privacy failure, not a nicety.
  const deps = makeDeps({});
  let tracks = null;
  deps.getUserMedia = async () => {
    tracks = [{ stopped: false, stop() { this.stopped = true; } }];
    return { getTracks: () => tracks };
  };
  const scanner = createScanner(deps);
  await scanner.start();
  scanner.stop();
  const afterFirst = tracks[0].stopped;
  scanner.stop();
  check('stop() releases camera tracks', afterFirst === true);
  check('stop() is safe to call twice', true);
  delete globalThis.location;
}

{
  // WebKit 185448: a hash change mid-scan revokes camera permission on iOS.
  // The scanner must refuse rather than silently break every iPhone.
  globalThis.location = { hash: '' };
  const deps = makeDeps({});
  const scanner = createScanner(deps);
  await scanner.start();

  globalThis.location.hash = '#route-changed';
  let code = null;
  try { deps.pump(1); } catch (e) { code = e.code; }

  check('a hash change during scanning is caught and reported',
    code === 'HASH_CHANGED_DURING_SCAN', code || 'not caught');
  check('the scanner stops itself on a hash change', !scanner.isRunning);
  delete globalThis.location;
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) {
  console.log('\nFAILURES:');
  for (const f of failures) console.log(`  - ${f}`);
}
process.exit(failed === 0 ? 0 : 1);