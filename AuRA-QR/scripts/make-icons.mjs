/**
 * Generate the PWA's launcher icons.
 *
 * WHY THIS IS A SCRIPT AND NOT A COMMITTED BINARY
 *   The manifest had `"icons": []`. Chrome will not offer "Install app" for a
 *   web app with no icons, so on Android the only option was "Add to home
 *   screen" - a shortcut with browser chrome, not an app. The icons are three
 *   small squares in three sizes; keeping them generated means the palette can
 *   be changed in one place and the binaries rebuilt, instead of editing a PNG
 *   in a paint program and hoping the sizes stay in step.
 *
 * WHY A HAND-ROLLED PNG ENCODER
 *   Node has zlib built in, and a PNG is a signature, three chunks and a CRC.
 *   That is less code than adding an image library to a project whose whole
 *   point is that its deployed PWA has no dependencies.
 *
 * THE DESIGN
 *   Three QR finder squares and one green disc. The finder squares say
 *   "QR" at 48px; the green disc is the app's success colour (--ok) and says
 *   "this one worked". Deep navy ground, no gradient, no rounded container -
 *   the launcher applies its own shape and a pre-rounded icon would show a
 *   second border.
 *
 * RUN
 *   node scripts/make-icons.mjs
 */

import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ICON_DIR = join(ROOT, 'pwa', 'icons');

// The app's palette, from pwa/index.html :root, and the kiosk's theme file.
//
// Aurora 600 (#5B5BD6) for the ground and white for the mark: flat, no
// gradient, no gloss. The launcher icon and the app's hero tile are the same
// mark in the same treatment, and the kiosk's icon is being brought onto the
// same system.
const BG = [0x5b, 0x5b, 0xd6];
const INK = [0xff, 0xff, 0xff];

/** Supersampling factor. 4 means edges are averaged over 16 samples. */
const SS = 4;

// ------------------------------------------------------------------- PNG out

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([length, typeBuf, data, crcBuf]);
}

/** Encode raw RGBA pixels as a PNG. */
function encodePng(width, height, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: truecolour with alpha
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // adaptive filtering
  ihdr[12] = 0; // no interlace

  // Each scanline is prefixed with its filter type; 0 (none) is fine and keeps
  // the encoder simple.
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }

  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ------------------------------------------------------------------- drawing

/**
 * The glyph, in normalised 0..1 coordinates, before any per-variant scaling.
 *
 * The QR finder pattern: three rounded-square outlines, in the places a QR
 * code puts them (top-left, top-right, bottom-left). It is the thing this app
 * is about, and it is the same mark the PWA's own hero tile draws, so the
 * launcher icon and the app agree.
 *
 * FLAT, ON AURORA, NO GLOSS.
 *   The kiosk's icon was a glossy white "A" on azure #399DFC - a blue that is
 *   not in the app's palette at all, with a shine that contradicts the theme
 *   file's "one light source" rule. These are siblings of that: a flat Aurora
 *   ground, a white mark, no gradient, no highlight.
 */
const FINDER = [
  { x: 0.13, y: 0.13 },
  { x: 0.57, y: 0.13 },
  { x: 0.13, y: 0.57 },
];
const FINDER_SIZE = 0.30;
const STROKE = 0.072;

/** Signed-distance test for a point inside a rounded-square outline. */
function inFinderOutline(px, py, f) {
  const x0 = f.x;
  const y0 = f.y;
  const x1 = f.x + FINDER_SIZE;
  const y1 = f.y + FINDER_SIZE;
  const inner = FINDER_SIZE - STROKE;

  const insideOuter = px >= x0 && px <= x1 && py >= y0 && py <= y1;
  if (!insideOuter) return false;
  const insideInner = px >= x0 + STROKE && px <= x1 - STROKE && py >= y0 + STROKE && py <= y1 - STROKE;
  return !insideInner;
}

/**
 * Render one icon.
 *
 * @param {number} size    pixel size of the square
 * @param {number} scale   glyph scale about the canvas centre. The maskable
 *                         variant needs a smaller glyph: the launcher crops it
 *                         to a circle, and anything outside the inner 80% can
 *                         be cut off.
 */
function renderIcon(size, scale) {
  const rgba = Buffer.alloc(size * size * 4);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = BG[0];
      let g = BG[1];
      let b = BG[2];
      let a = 255;

      // Accumulate coverage over the supersample grid.
      let hits = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const px = (x + (sx + 0.5) / SS) / size;
          const py = (y + (sy + 0.5) / SS) / size;
          // Scale the glyph about the canvas centre.
          const gx = 0.5 + (px - 0.5) / scale;
          const gy = 0.5 + (py - 0.5) / scale;
          if (gx < 0 || gx > 1 || gy < 0 || gy > 1) continue;
          if (FINDER.some((f) => inFinderOutline(gx, gy, f))) hits++;
        }
      }

      if (hits > 0) {
        const coverage = hits / (SS * SS);
        r = Math.round(BG[0] + (INK[0] - BG[0]) * coverage);
        g = Math.round(BG[1] + (INK[1] - BG[1]) * coverage);
        b = Math.round(BG[2] + (INK[2] - BG[2]) * coverage);
        // The background is opaque; a partly covered pixel keeps full alpha so
        // the launcher never shows a dark halo around the glyph.
        a = 255;
      }

      const i = (y * size + x) * 4;
      rgba[i] = r;
      rgba[i + 1] = g;
      rgba[i + 2] = b;
      rgba[i + 3] = a;
    }
  }

  return encodePng(size, size, rgba);
}

// --------------------------------------------------------------------- write

const outputs = [
  { file: 'icon-192.png', size: 192, scale: 1 },
  { file: 'icon-512.png', size: 512, scale: 1 },
  // Maskable: the launcher masks this one, so the glyph must survive a circular
  // crop. 0.75 keeps every corner inside the inner 80% safe circle.
  { file: 'icon-maskable-512.png', size: 512, scale: 0.75 },
  { file: 'apple-touch-icon.png', size: 180, scale: 0.86 },
];

for (const out of outputs) {
  const png = renderIcon(out.size, out.scale);
  writeFileSync(join(ICON_DIR, out.file), png);
  console.log(`  ${out.file}  ${out.size}x${out.size}  ${(png.length / 1024).toFixed(1)} KB`);
}

console.log(`\nwrote ${outputs.length} icons to pwa/icons/`);
