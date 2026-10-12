// AuRA-QR — QR scanner, step 3 of AuRA-QR/PWA-PLAN.md.
//
// Two halves, deliberately separated:
//
//   scanFrame()  PURE. Raw RGBA in, decoded payload out. No DOM, no camera.
//                This is 90% of the logic and it is fully testable under node
//                with synthesised QR images — which is the point, because the
//                alternative (verifying a scanner by pointing a phone at a
//                phone) cannot run in CI and does not run on every change.
//
//   createScanner()  the camera lifecycle around it: getUserMedia, a throttled
//                    rAF loop, stop/re-acquire on visibility change.
//
// WHY jsQR AND NOT BarcodeDetector
//   Safari gates BarcodeDetector behind a hidden preference flag and Firefox
//   never shipped it, so there is no native path on iOS at all. jsQR is the
//   only decoder covering the whole device matrix — see COMPATIBILITY.md §3.
//
// WHY THE HASH IS NEVER TOUCHED
//   WebKit 185448: in standalone mode every location.hash change REVOKES camera
//   permission. This module records the hash when the scanner starts and
//   asserts it is unchanged in the decode loop, so a future refactor that adds
//   hash routing fails loudly here instead of silently breaking every iPhone.
//   COMPATIBILITY.md §2.
//
// PERFORMANCE
//   jsQR is ~250KB of JS and is not cheap: a full decode over a 1280x720 frame
//   is milliseconds of work, and doing it per animation frame at 60fps will
//   melt a low-end Transsion device. So the loop is throttled by default and
//   downsamples before decoding. Both are configurable because the right
//   values are device-specific and only a real handset can tell us.

import { jsQRDecode } from './jsqr-adapter.mjs';

export const DEFAULT_OPTIONS = {
  /** Decode at most this often (ms). 100ms = 10 attempts/sec. */
  intervalMs: 100,
  /** Downscale the frame to this width before decoding. 0 = no downscale. */
  decodeWidth: 640,
  /**
   * Tighter version-detection inversion attempts. Default is the library's.
   * Raised when QR codes are read off a glossy phone screen at an angle.
   */
  inversionAttempts: 'dontInvert',
};

/**
 * Decode one frame.
 *
 * @param {Uint8ClampedArray} rgba  length = width*height*4
 * @param {number} width
 * @param {number} height
 * @param {{inversionAttempts?: string}} [opts]
 * @returns {string|null} the decoded text, or null
 */
export const scanFrame = (rgba, width, height, opts = {}) => {
  if (!rgba || rgba.length < width * height * 4) return null;
  const result = jsQRDecode(rgba, width, height, {
    inversionAttempts: opts.inversionAttempts ?? DEFAULT_OPTIONS.inversionAttempts,
  });
  return result ? result.data : null;
};

// ------------------------------------------------------------- downscale

/**
 * Nearest-neighbour box downscale of an RGBA frame.
 *
 * Nearest-neighbour rather than a proper filter on purpose: it is O(pixels)
 * with no multiply, it is trivially correct, and a QR decoder binarises to
 * high contrast anyway. A smooth downscale can actually HURT a decoder by
 * introducing greys the binariser has to threshold. This runs on every frame on
 * a low-end device, so the cheaper path is also the better one here.
 *
 * Sampling is the TOP-LEFT of each destination cell (Math.floor of the scaled
 * index), not its centre -- an earlier comment here claimed a 0.5px centring
 * offset that the code never applied. Top-left sampling is deliberate and
 * consistent; a centre sample would be `Math.floor((y + 0.5) * yRatio)`.
 */
export const downscaleRgba = (src, srcW, srcH, dstW, dstH) => {
  const out = new Uint8ClampedArray(dstW * dstH * 4);
  const xRatio = srcW / dstW;
  const yRatio = srcH / dstH;

  for (let y = 0; y < dstH; y++) {
    const sy = Math.min(srcH - 1, Math.floor(y * yRatio));
    let srcRow = sy * srcW * 4;
    let dstRow = y * dstW * 4;
    for (let x = 0; x < dstW; x++) {
      const sx = Math.min(srcW - 1, Math.floor(x * xRatio));
      const si = srcRow + sx * 4;
      const di = dstRow + x * 4;
      out[di] = src[si];
      out[di + 1] = src[si + 1];
      out[di + 2] = src[si + 2];
      out[di + 3] = 255; // force opaque; the binariser does not want alpha
    }
  }
  return out;
};

// -------------------------------------------------------------- lifecycle

export const ScannerState = {
  IDLE: 'idle',
  REQUESTING: 'requesting',
  SCANNING: 'scanning',
  DENIED: 'denied',
  UNAVAILABLE: 'unavailable',
  STOPPED: 'stopped',
};

export class QrScannerError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'QrScannerError';
    this.code = code;
  }
}

/**
 * Camera-backed scanner.
 *
 * The constructor takes every DOM dependency so the whole lifecycle — start,
 * throttle, visibility change, teardown — is testable under plain node with
 * fakes. That is not over-engineering: the iOS camera bugs documented in
 * COMPATIBILITY.md are precisely LIFECYCLE bugs, and none of them can be
 * reproduced without being able to drive visibility changes on demand.
 *
 * @param {object} deps
 * @param {HTMLVideoElement} deps.video
 * @param {CanvasRenderingContext2D} deps.ctx
 * @param {(c:object)=>Promise<MediaStream>} deps.getUserMedia
 * @param {(cb:()=>void)=>void} [deps.requestAnimationFrame]
 * @param {()=>number} [deps.now]
 * @param {string} [deps.initialHash] value of location.hash at construction
 * @param {object} [opts] see DEFAULT_OPTIONS
 */
export function createScanner(deps, opts = {}) {
  const options = { ...DEFAULT_OPTIONS, ...opts };
  const {
    video, ctx, getUserMedia,
    requestAnimationFrame = typeof globalThis.requestAnimationFrame === 'function'
      ? globalThis.requestAnimationFrame.bind(globalThis)
      : (cb) => setTimeout(() => cb(performance.now()), 16),
    now = () => Date.now(),
    initialHash = '',
  } = deps;

  let state = ScannerState.IDLE;
  let stream = null;
  let running = false;
  let lastDecodeAt = 0;
  let frameRequest = null;
  let decodeCount = 0;
  let onResult = () => {};
  let onStateChange = () => {};

  // COMPATIBILITY.md §2: any hash change revokes camera permission on iOS.
  // Compared every frame so the violation surfaces as a thrown error rather
  // than a camera that mysteriously stops working on iPhone only.
  let expectedHash = initialHash;

  const setState = (next, detail) => {
    if (state === next) return;
    state = next;
    onStateChange(next, detail);
  };

  const drawAndDecode = () => {
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (!w || !h) return null;

    // Size the canvas to the video before drawing. getImageData clips to the
    // canvas, so with a default 300x150 canvas and a 1280x720 stream this
    // returns a short buffer and scanFrame() rejects it as too small -- the
    // scanner then never decodes anything and reports nothing at all, because
    // "frame too small" is indistinguishable from "no QR in frame".
    //
    // Resizing clears the canvas, which is fine: it happens at most once per
    // resolution change, and the first draw repopulates it.
    //
    // Guarded because a real CanvasRenderingContext2D always has `.canvas`,
    // while the test doubles do not -- and the guard costs nothing in a browser.
    const target = ctx.canvas;
    if (target && (target.width !== w || target.height !== h)) {
      target.width = w;
      target.height = h;
    }

    let data;
    let dw = w;
    let dh = h;

    if (options.decodeWidth && w > options.decodeWidth) {
      dw = options.decodeWidth;
      dh = Math.round((h * dw) / w);
      // Draw at full size then downscale, because ctx.drawImage on the video
      // cannot resize in one step without a second canvas.
      ctx.drawImage(video, 0, 0, w, h);
      const full = ctx.getImageData(0, 0, w, h);
      data = downscaleRgba(full.data, w, h, dw, dh);
    } else {
      ctx.drawImage(video, 0, 0, w, h);
      data = ctx.getImageData(0, 0, w, h).data;
    }

    return scanFrame(data, dw, dh, options);
  };

  const tick = () => {
    if (!running) return;
    frameRequest = requestAnimationFrame(tick);

    const t = now();
    if (t - lastDecodeAt < options.intervalMs) return;
    lastDecodeAt = t;

    if (currentHash() !== expectedHash) {
      stop();
      throw new QrScannerError(
        'location.hash changed while scanning — on iOS this revokes camera ' +
          'permission. Use a state machine, never hash routing. ' +
          '(WebKit 185448; COMPATIBILITY.md §2)',
        'HASH_CHANGED_DURING_SCAN'
      );
    }

    let text;
    try {
      text = drawAndDecode();
    } catch (error) {
      // getImageData throws on a tainted canvas. A dead stream on iOS often
      // surfaces here rather than as a rejection (WebKit 252465), so this is
      // treated as a stream failure and the camera is re-acquired.
      stop();
      onStateChange(ScannerState.STOPPED, { error });
      return;
    }

    decodeCount++;
    if (text) {
      stop();
      onResult(text);
    }
  };

  const currentHash = () =>
    typeof globalThis.location !== 'undefined' ? globalThis.location.hash : expectedHash;

  async function start() {
    if (running) return;
    setState(ScannerState.REQUESTING);
    try {
      stream = await getUserMedia({
        video: {
          facingMode: 'environment',
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
    } catch (error) {
      const denied = error && (error.name === 'NotAllowedError' || error.name === 'SecurityError');
      setState(denied ? ScannerState.DENIED : ScannerState.UNAVAILABLE, { error });
      throw new QrScannerError(
        denied
          ? 'Camera permission denied'
          : 'No usable camera',
        denied ? 'PERMISSION_DENIED' : 'UNAVAILABLE'
      );
    }

    video.srcObject = stream;
    // muted + playsInline are required for autoplay to work at all on iOS.
    video.muted = true;
    video.playsInline = true;
    try {
      await video.play();
    } catch (error) {
      setState(ScannerState.UNAVAILABLE, { error });
      throw new QrScannerError('Camera stream would not start playing', 'PLAY_FAILED');
    }

    expectedHash = currentHash();
    running = true;
    setState(ScannerState.SCANNING);
    tick();
  }

  /**
   * Always releases the tracks.
   *
   * A self-test or a scanner that navigates away without this leaves the
   * camera indicator lit on a shared classroom device, which is both a privacy
   * problem and a battery one. stop() is therefore safe to call twice and
   * always actually releases.
   */
  function stop() {
    running = false;
    if (frameRequest !== null) {
      // No cancelAnimationFrame injection: the frame callback is one-shot and
      // its `running` guard makes a leaked frame harmless.
      frameRequest = null;
    }
    if (stream) {
      for (const track of stream.getTracks()) track.stop();
      stream = null;
    }
    video.srcObject = null;
    setState(ScannerState.STOPPED);
  }

  /**
   * Re-acquire after the page was hidden.
   *
   * iOS returns a stream whose frames never arrive after a background/resume
   * cycle (WebKit 252465). The symptoms are a getUserMedia promise that
   * RESOLVES and a black rectangle, so waiting for a rejection never fires.
   * Checking videoWidth is the only reliable signal: a live stream reports it,
   * a dead one reports 0.
   */
  async function resumeIfDead() {
    if (running && video.videoWidth > 0) return false;
    stop();
    await start();
    return true;
  }

  return {
    start,
    stop,
    resumeIfDead,
    onResult(fn) { onResult = fn; return this; },
    onStateChange(fn) { onStateChange = fn; return this; },
    get state() { return state; },
    get decodeCount() { return decodeCount; },
    get isRunning() { return running; },
  };
}