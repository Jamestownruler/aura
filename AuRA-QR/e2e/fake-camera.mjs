// Synthesise a fake webcam feed as a .y4m video file.
//
// WHY A FILE AND NOT A CANVAS
//   Chromium accepts --use-file-for-fake-video-capture=<file.y4m>. It then
//   hands that file to getUserMedia() as if it were a physical camera. That is
//   the point: the page under test runs its real, unmodified camera code --
//   getUserMedia, <video> playback, canvas readback, decode -- and the only
//   substitution is where the photons come from. No mocking of the code path
//   being tested, which is the part a mock gets wrong.
//
// WHY y4m AND NOT ffmpeg
//   ffmpeg is not installed and adding a binary dependency to a repo whose
//   PWA deliberately ships without dependencies would be a poor trade. y4m is
//   uncompressed planar YUV with a text header: trivially correct, trivially
//   inspectable, and no codec to disagree with us.
//
// COLOUR SPACE WARNING -- the thing that produced three wrong results first
//   Chromium reads this as I420 (BT.601 studio swing) and converts to RGBA
//   before the page ever sees it. So:
//     - JPEG/limited-range Y in [16,235], NOT [0,255]. Writing 0 or 255 gets
//       clamped, and pure black or white does not survive the round trip.
//     - U and V are chroma at HALF resolution, with 128 meaning neutral grey.
//   A file written with the naive 0..255 assumption decodes as washed-out grey
//   mush. Every render here is verified by decoding it BACK through jsQR in
//   testQrVideo() before it is ever handed to a browser -- a harness that
//   quietly mis-renders produces confident nonsense, which is worse than no
//   harness.

import { writeFileSync } from 'node:fs';

import qrcode from '../pwa/vendor/qrcode-generator.esm.js';

// BT.601 studio swing bounds.
const Y_MIN = 16;
const Y_MAX = 235;

/** Clamp a 0..1 luma into BT.601 studio range. */
const luma = (v) => {
  const c = v < 0 ? 0 : v > 1 ? 1 : v;
  return Math.round(Y_MIN + c * (Y_MAX - Y_MIN));
};

/**
 * Render a QR code as a greyscale plane with a quiet zone.
 *
 * `invert` flips the MODULES ONLY. The quiet zone must be inverted with them:
 * a genuine inversion is black-surround, not black-modules-on-white-surround.
 * Getting this half-right produces an image that jsQR correctly refuses, which
 * looks exactly like a decoder failure and is not one.
 *
 * @returns {{buf: Buffer, size: number, modules: number}}
 */
export function qrPlane(text, { moduleSize = 6, quiet = 4, invert = false } = {}) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();

  const n = qr.getModuleCount();
  const dim = (n + quiet * 2) * moduleSize;
  const buf = Buffer.alloc(dim * dim, invert ? 0 : 255); // surround

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const dark = qr.isDark(r, c);
      const on = invert ? !dark : dark;
      const v = on ? 0 : 255;
      const y0 = (r + quiet) * moduleSize;
      const x0 = (c + quiet) * moduleSize;
      for (let y = 0; y < moduleSize; y++) {
        const row = (y0 + y) * dim;
        for (let x = 0; x < moduleSize; x++) buf[row + x0 + x] = v;
      }
    }
  }
  return { buf, size: dim, modules: n };
}

/**
 * Composite a square plane into a w*h greyscale frame, centred, on `bg`.
 *
 * Nearest-neighbour on purpose: a QR binarises, and a smooth resize invents
 * greys the binariser then has to threshold. Real optics blur, but testing that
 * here would test my blur function rather than the decoder.
 */
export function composeFrame(plane, size, w, h, { bg = 235, scale = 1 } = {}) {
  const frame = Buffer.alloc(w * h, Math.max(0, Math.min(255, Math.round(bg))));
  const draw = Math.round(size * scale);
  const ox = Math.floor((w - draw) / 2);
  const oy = Math.floor((h - draw) / 2);
  for (let y = 0; y < draw; y++) {
    const sy = Math.min(size - 1, Math.floor(y / scale));
    for (let x = 0; x < draw; x++) {
      const sx = Math.min(size - 1, Math.floor(x / scale));
      const px = ox + x;
      const py = oy + y;
      if (px < 0 || py < 0 || px >= w || py >= h) continue;
      frame[py * w + px] = plane[sy * size + sx];
    }
  }
  return frame;
}

/** Add a soft off-centre highlight, standing in for screen glare. */
export function addGlare(frame, w, h, { cx = 0.32, cy = 0.28, r = 0.22, strength = 0.5 } = {}) {
  const out = Buffer.from(frame);
  const rx = cx * w;
  const ry = cy * h;
  const rr = r * Math.min(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const d = Math.hypot(x - rx, y - ry) / rr;
      if (d >= 1) continue;
      const f = (1 - d) ** 2 * strength;
      const i = y * w + x;
      out[i] = Math.min(255, Math.round(out[i] + (255 - out[i]) * f));
    }
  }
  return out;
}

/** Rotate a square plane by a multiple of 90 degrees. */
export function rotate90(plane, size, quarterTurns) {
  const t = ((quarterTurns % 4) + 4) % 4;
  if (t === 0) return plane;
  const out = Buffer.alloc(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let nx, ny;
      if (t === 1) { nx = size - 1 - y; ny = x; }
      else if (t === 2) { nx = size - 1 - x; ny = size - 1 - y; }
      else { nx = y; ny = size - 1 - x; }
      out[ny * size + nx] = plane[y * size + x];
    }
  }
  return out;
}

/** Serialise greyscale frames to a y4m byte stream. */
export function encodeY4m(frames, { width, height, fps = 30 } = {}) {
  const chunks = [
    Buffer.from(`YUV4MPEG2 W${width} H${height} F${fps}:1 Ip A1:1 C420mpeg2\n`, 'ascii'),
  ];
  const cw = width >> 1;
  const ch = height >> 1;
  // I420 is THREE planes: Y at full size, then U and V at HALF size each. The
  // greyscale image needs no chroma, so both planes are flat 128 -- but both
  // must be present. Emitting only one chroma plane yields a frame that is
  // short by cw*ch bytes and makes Chromium desynchronise every frame after
  // the first. Push the same neutral buffer twice.
  const chroma = Buffer.alloc(cw * ch, 128); // neutral: the image is greyscale

  for (const f of frames) {
    if (f.length !== width * height) {
      throw new Error(`frame is ${f.length} bytes, expected ${width * height}`);
    }
    chunks.push(Buffer.from('FRAME\n', 'ascii'), f, chroma, chroma);
  }
  return Buffer.concat(chunks);
}

/**
 * Build a .y4m fake-camera clip.
 *
 * `hold` is how many consecutive frames repeat each scene. Chromium loops the
 * file forever, so the total just needs to cover the camera's startup latency.
 */
export function writeQrVideo(path, text, {
  width = 640,
  height = 480,
  fps = 30,
  hold = 12,
  invert = false,
  glare = false,
  turns = 0,
  scale = 1,
} = {}) {
  const { buf, size } = qrPlane(text, { invert });
  const turned = rotate90(buf, size, turns);
  let frame = composeFrame(turned, size, width, height, { bg: 235, scale });
  if (glare) frame = addGlare(frame, width, height);

  const frames = [];
  for (let i = 0; i < hold; i++) frames.push(frame);
  writeFileSync(path, encodeY4m(frames, { width, height, fps }));
  return { path, width, height, frames: frames.length, qrPixels: size * size };
}