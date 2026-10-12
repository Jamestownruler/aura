// AuRA-QR — HMAC core, step 1 of AuRA-QR/PWA-PLAN.md
//
// Pure maths, no UI, no camera, no browser dependency. The browser port lives
// in pwa/app.js and is asserted against the SAME vectors, so a regression on
// either side shows up as a failing vector rather than a QR that silently
// scans wrong.
//
// RFC 6238 (TOTP) over RFC 4226 (HOTP): HMAC-SHA1 of a moving counter,
// dynamically truncated to 6 digits (8 in the test vectors).
//
// The truncation is the part people get wrong, so it is spelled out rather
// than abstracted: the LAST byte's low nibble selects which 4-byte window of
// the digest to read. That is the whole trick, and getting it off-by-one
// produces plausible-looking but wrong codes.

// ---------------------------------------------------------------- constants

const DIGITS_DEFAULT = 6;
const PERIOD_SECONDS = 60; // QR-PLAN.md §2: 60s period, NOT 180s.

/**
 * Base32 (RFC 4648, uppercase, no padding) -> bytes.
 * TOTP secrets are conventionally distributed as Base32, so both sides must
 * decode it identically. Standard alphabet only; `=` padding is stripped but
 * interior padding is rejected rather than silently ignored.
 */
export const base32Decode = (input) => {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = String(input).toUpperCase().replace(/=+$/, '');
  if (!clean) throw new Error('base32: empty secret');

  const bytes = [];
  let bits = 0;
  let value = 0;

  for (const char of clean) {
    const index = alphabet.indexOf(char);
    if (index === -1) {
      throw new Error(`base32: invalid character ${JSON.stringify(char)}`);
    }
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >>> bits) & 0xff);
    }
  }

  // Validate padding BEFORE draining `value`.
  //
  // The original order was: drain a byte (consuming the top 8 of `bits`),
  // THEN check `value & ((1 << bits) - 1)`. For a 32-char secret — 20 bytes,
  // the length generateSecretWeb produces — 160 bits is exactly divisible by 5,
  // so `bits` is 0, the whole condition short-circuits, and the check never
  // ran. It was dead code for the only secret length that matters. The audit
  // found this by mutating the last character 300 times and getting 0
  // rejections.
  //
  // Draining first is still required for the mask to be correct: the leftover
  // bits are the LOW bits of `value`, and they only mean padding once the
  // consumed bytes have been removed.
  const leftoverBits = bits;
  const leftoverValue = bits > 0 ? value & ((1 << bits) - 1) : 0;

  if (bits > 0 && leftoverValue !== 0) {
    throw new Error('base32: non-zero padding bits (malformed secret)');
  }

  // Remaining bits are always < 8 after draining, but guard anyway: emitting a
  // byte from bits < 8 would push undefined high bits into the key.
  if (bits >= 8) {
    throw new Error('base32: internal error — unconsumed bits');
  }

  return Uint8Array.from(bytes);
};

// ------------------------------------------------------------------- bytes

/**
 * Big-endian 64-bit counter as 8 bytes.
 *
 * Hand-rolled rather than DataView/Buffer because the offset matters at
 * exactly 2^53: `Number(counter)` silently loses precision there, and the
 * TOTP epoch rolls into that range in the year 287396. Doing the high/low
 * split explicitly means the 8-byte big-endian representation is correct for
 * every value a JS number can hold.
 */
const counterToBytes = (counter) => {
  const high = Math.floor(counter / 0x100000000);
  const low = counter >>> 0; // forces unsigned 32-bit
  return Uint8Array.from([
    (high >>> 24) & 0xff,
    (high >>> 16) & 0xff,
    (high >>> 8) & 0xff,
    high & 0xff,
    (low >>> 24) & 0xff,
    (low >>> 16) & 0xff,
    (low >>> 8) & 0xff,
    low & 0xff,
  ]);
};

// -------------------------------------------------------------------- HMAC

/**
 * HMAC-SHA1 (RFC 2104), pure JS so the vectors can run under plain `node`
 * with no Web Crypto dependency.
 *
 * Used by the test harness and as the reference implementation the browser
 * port is checked against. The PWA itself uses `crypto.subtle` — see
 * app.js — because the browser path is the one that ships.
 *
 * @param {Uint8Array} key
 * @param {Uint8Array} message
 * @returns {Uint8Array} 20-byte digest
 */
export const hmacSha1 = (key, message) => {
  const BLOCK_SIZE = 64;

  // Keys longer than the block are hashed down; shorter are zero-padded.
  // Both branches are part of RFC 2104 and both are reachable in practice
  // (a 160-bit TOTP secret is exactly one block short of 64 bytes).
  const normalisedKey =
    key.length > BLOCK_SIZE ? sha1(key) : key;

  let padded = new Uint8Array(BLOCK_SIZE);
  padded.set(normalisedKey);

  const innerPad = new Uint8Array(BLOCK_SIZE);
  const outerPad = new Uint8Array(BLOCK_SIZE);
  for (let i = 0; i < BLOCK_SIZE; i++) {
    innerPad[i] = padded[i] ^ 0x36;
    outerPad[i] = padded[i] ^ 0x5c;
  }

  const inner = sha1(concat(innerPad, message));
  return sha1(concat(outerPad, inner));
};

// ------------------------------------------------------------------ SHA-1

/**
 * SHA-1, straightforward implementation.
 *
 * SHA-1 is cryptographically BROKEN for collision resistance. It is used here
 * solely because RFC 6238 specifies HMAC-SHA1 for interoperability with
 * authenticator apps — HMAC's security does not rest on the hash's collision
 * resistance the way a bare digest signature does. This is a protocol-
 * compatibility requirement, not a security preference.
 */
export const sha1 = (message) => {
  const h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];

  // Pre-processing: append 0x80, zero-pad to 56 mod 64, append 64-bit bit length.
  const bits = message.length * 8;
  const paddedLength = (((message.length + 8) >>> 6) + 1) << 6;
  const padded = new Uint8Array(paddedLength);
  padded.set(message);
  padded[message.length] = 0x80;

  // 64-bit big-endian bit length. Split across two 32-bit words because the
  // length is written as 8 bytes but only the low word can exceed 2^32.
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLength - 8, Math.floor(bits / 0x100000000), false);
  view.setUint32(paddedLength - 4, bits >>> 0, false);

  const w = new Uint32Array(80);
  const rotl = (x, n) => ((x << n) | (x >>> (32 - n))) >>> 0;

  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 80; i++) {
      w[i] = rotl(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    }

    let [a, b, c, d, e] = h;

    for (let i = 0; i < 80; i++) {
      let f, k;
      if (i < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }
      const temp = (rotl(a, 5) + (f >>> 0) + e + k + w[i]) >>> 0;
      e = d;
      d = c;
      c = rotl(b, 30);
      b = a;
      a = temp;
    }

    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
  }

  const out = new Uint8Array(20);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 5; i++) outView.setUint32(i * 4, h[i], false);
  return out;
};

// ------------------------------------------------------------------ helpers

const concat = (a, b) => {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
};

/**
 * RFC 4226 dynamic truncation: the low nibble of the digest's LAST byte picks
 * a 4-byte offset; read those 4 bytes big-endian, mask the sign bit, mod 10^n.
 */
export const dynamicTruncate = (digest, digits) => {
  if (digest.length < 20) throw new Error('truncate: expected a 20-byte SHA-1 digest');
  const offset = digest[digest.length - 1] & 0x0f;

  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);

  return String(binary % 10 ** digits).padStart(digits, '0');
};

// -------------------------------------------------------------------- TOTP

/**
 * Time-step counter: floor(unixSeconds / period).
 *
 * @param {number} unixSeconds
 * @param {number} period
 */
export const timeCounter = (unixSeconds, period = PERIOD_SECONDS) =>
  Math.floor(unixSeconds / period);

/**
 * TOTP code for an explicit counter. Core of the RFC 6238 test vectors.
 *
 * @param {string} secretBase32
 * @param {number} counter
 * @param {number} digits
 */
export const totpAtCounter = (secretBase32, counter, digits = DIGITS_DEFAULT) => {
  const key = base32Decode(secretBase32);
  const digest = hmacSha1(key, counterToBytes(counter));
  return dynamicTruncate(digest, digits);
};

/**
 * TOTP code for a point in time. The counter is passed in rather than read
 * from the clock so this function stays pure and testable — the caller owns
 * "now", which is what makes drift testing possible.
 */
export const totp = (secretBase32, unixSeconds, digits = DIGITS_DEFAULT, period = PERIOD_SECONDS) =>
  totpAtCounter(secretBase32, timeCounter(unixSeconds, period), digits);

/**
 * Challenge/response for the check-in flow.
 *
 * This is what the PHONE computes and the KIOSK recomputes. Kept separate from
 * `totp()` deliberately: the challenge nonce is random and single-use, not a
 * time step. Time-step TOTP has a replay window (see QR-PLAN.md §replay);
 * a random nonce has none.
 *
 * Both sides must derive identical bytes, so the nonce is hex-encoded and
 * decoded as raw bytes on each side — not treated as a string. HMAC-ing the
 * ASCII characters vs the bytes they denote gives different results, which
 * would surface as "every check-in fails" and no obvious cause.
 *
 * @param {string} secretBase32
 * @param {string} nonceHex even-length hex, 16 bytes (32 chars) recommended
 * @returns {string} hex-encoded HMAC-SHA1, truncated to 16 hex chars (8 bytes)
 */
export const challengeResponse = (secretBase32, nonceHex) => {
  const key = base32Decode(secretBase32);
  const message = hexDecode(nonceHex);
  const digest = hmacSha1(key, message);
  // 8 bytes is 64 bits of response — ample against brute force for a nonce
  // that dies in seconds, and short enough to read comfortably in a QR.
  return hexEncode(digest.slice(0, 8));
};

/** Cryptographically random hex nonce, 16 bytes. */
export const generateNonce = (randomBytes = defaultRandom) => {
  const bytes = new Uint8Array(16);
  randomBytes(bytes);
  return hexEncode(bytes);
};

// -------------------------------------------------------------- hex helpers

const HEX = '0123456789abcdef';

export const hexEncode = (bytes) => {
  let out = '';
  for (const byte of bytes) out += HEX[byte >> 4] + HEX[byte & 0x0f];
  return out;
};

export const hexDecode = (hex) => {
  const clean = String(hex).toLowerCase();
  if (clean.length % 2 !== 0) {
    throw new Error('hex: odd-length string');
  }
  if (!/^[0-9a-f]*$/.test(clean)) {
    throw new Error('hex: invalid character');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.substr(i * 2, 2), 16);
  }
  return out;
};

const defaultRandom = (bytes) => {
  const webCrypto = globalThis.crypto;
  if (webCrypto && typeof webCrypto.getRandomValues === 'function') {
    webCrypto.getRandomValues(bytes);
    return;
  }
  throw new Error('no CSPRNG available; pass randomBytes explicitly');
};

// ---------------------------------------------------------------- constants

export const PERIOD = PERIOD_SECONDS;
export const DIGITS = DIGITS_DEFAULT;
export { counterToBytes };