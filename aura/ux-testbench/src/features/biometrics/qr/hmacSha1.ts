/**
 * AuRA-QR HMAC core — the kiosk-side port of AuRA-QR/pwa/hmac-core.js
 * (step 6b, AuRA-QR/PWA-PLAN.md).
 *
 * WHY THIS EXISTS AT ALL
 *   The kiosk recomputes the HMAC the phone produced from the scanned response
 *   QR. If the kiosk's maths diverged from the phone's in any way, EVERY
 *   check-in would fail with no local symptom, so this is a direct port of the
 *   reference implementation, not a fresh design.
 *
 * ONE IMPLEMENTATION, FUZZED AGAINST OPENSSL
 *   This is deliberately NOT a "second hand-written SHA-1" that we simply hope
 *   agrees. The kiosk path is checked three ways, every run:
 *     - AuRA-QR/parity.test.js asserts, case for case, that it equals the JS
 *       reference (hmac-core.js) — which the RFC 6238 / RFC 2202 vectors pin;
 *     - AuRA-QR/audit.mjs fuzzes the JS reference against a live python/OpenSSL
 *       oracle with a fresh random seed, and the parity assertion carries that
 *       authority across to this module;
 *     - tsc type-checks the port as part of the repo guard.
 *   A divergence between this file and hmac-core.js is a test failure, not a
 *   classroom surprise.
 *
 * RFC 6238 (TOTP) over RFC 4226 (HOTP): HMAC-SHA1 of a moving counter,
 * dynamically truncated to 6 digits (8 in the RFC vectors). SHA-1 is required
 * for interoperability with authenticator-app RFCs; HMAC's security does not
 * rest on the hash's collision resistance. See hmac-core.js for the long-form
 * reasoning — it is the source of truth for the comments and the constants.
 *
 * NOTE FOR NODE TEST RUNNERS: this file must stay free of non-erasable TS
 * syntax (enums, namespaces, parameter properties) so `node` can strip its
 * types when AuRA-QR's parity suite imports it directly. Keep it plain
 * functions and type annotations only.
 */

export const DIGITS = 6;
/** QR-PLAN.md §2: a 60s period, deliberately NOT RFC 6238's 30s. */
export const PERIOD = 60;

const MIN_SHA1_DIGEST = 20;

/**
 * Base32 (RFC 4648, uppercase, no padding) -> bytes.
 * Non-zero trailing bits are rejected rather than silently ignored; see
 * hmac-core.js for why (a mangled/truncated secret is exactly that shape).
 */
export const base32Decode = (input: string): Uint8Array => {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = String(input).toUpperCase().replace(/=+$/, '');
  if (!clean) throw new Error('base32: empty secret');

  const bytes: number[] = [];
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

  // Validate padding BEFORE draining would be wrong for the mask (the leftover
  // bits are the LOW bits of `value`), and draining first is what made the
  // original check dead code for 20-byte secrets. Same order as the reference.
  const leftoverValue = bits > 0 ? value & ((1 << bits) - 1) : 0;
  if (bits > 0 && leftoverValue !== 0) {
    throw new Error('base32: non-zero padding bits (malformed secret)');
  }
  if (bits >= 8) {
    throw new Error('base32: internal error — unconsumed bits');
  }

  return Uint8Array.from(bytes);
};

/**
 * Big-endian 64-bit counter as 8 bytes. Hand-rolled so the high/low split is
 * explicit at and beyond 2^32 (Number() loses precision past 2^53).
 */
export const counterToBytes = (counter: number): Uint8Array => {
  const high = Math.floor(counter / 0x100000000);
  const low = counter >>> 0;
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

const concat = (a: Uint8Array, b: Uint8Array): Uint8Array => {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
};

/** SHA-1. Required by RFC 6238 for interoperability; see the file header. */
export const sha1 = (message: Uint8Array): Uint8Array => {
  const h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];

  const bits = message.length * 8;
  const paddedLength = (((message.length + 8) >>> 6) + 1) << 6;
  const padded = new Uint8Array(paddedLength);
  padded.set(message);
  padded[message.length] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLength - 8, Math.floor(bits / 0x100000000), false);
  view.setUint32(paddedLength - 4, bits >>> 0, false);

  const w = new Uint32Array(80);
  const rotl = (x: number, n: number): number => ((x << n) | (x >>> (32 - n))) >>> 0;

  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 80; i++) {
      w[i] = rotl(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    }

    let [a, b, c, d, e] = h;

    for (let i = 0; i < 80; i++) {
      let f: number;
      let k: number;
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

/** HMAC-SHA1 (RFC 2104). Returns the raw 20-byte digest. */
export const hmacSha1 = (key: Uint8Array, message: Uint8Array): Uint8Array => {
  const BLOCK_SIZE = 64;
  const normalisedKey = key.length > BLOCK_SIZE ? sha1(key) : key;

  const padded = new Uint8Array(BLOCK_SIZE);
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

/**
 * RFC 4226 dynamic truncation: the low nibble of the digest's LAST byte picks
 * a 4-byte window; read it big-endian, mask the sign bit, mod 10^digits.
 */
export const dynamicTruncate = (digest: Uint8Array, digits: number): string => {
  if (digest.length < MIN_SHA1_DIGEST) {
    throw new Error('truncate: expected a 20-byte SHA-1 digest');
  }
  const offset = digest[digest.length - 1] & 0x0f;

  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);

  return String(binary % 10 ** digits).padStart(digits, '0');
};

export const timeCounter = (unixSeconds: number, period: number = PERIOD): number =>
  Math.floor(unixSeconds / period);

export const totpAtCounter = (
  secretBase32: string,
  counter: number,
  digits: number = DIGITS
): string => {
  const key = base32Decode(secretBase32);
  const digest = hmacSha1(key, counterToBytes(counter));
  return dynamicTruncate(digest, digits);
};

export const totp = (
  secretBase32: string,
  unixSeconds: number,
  digits: number = DIGITS,
  period: number = PERIOD
): string => totpAtCounter(secretBase32, timeCounter(unixSeconds, period), digits);

/**
 * Challenge/response for check-in. This is what the KIOSK recomputes and
 * compares against the response QR the phone displayed.
 *
 * The nonce is hex-encoded and decoded as raw BYTES on both sides; HMAC-ing
 * the ASCII characters would give a different answer and surface as "every
 * check-in fails" with no visible cause. Truncated to 8 bytes (16 hex chars).
 */
export const challengeResponse = (secretBase32: string, nonceHex: string): string => {
  const key = base32Decode(secretBase32);
  const message = hexDecode(nonceHex);
  const digest = hmacSha1(key, message);
  return hexEncode(digest.slice(0, 8));
};

/** Cryptographically random hex nonce, 16 bytes, using the platform CSPRNG. */
export const generateNonce = (randomBytes?: (bytes: Uint8Array) => void): string => {
  const bytes = new Uint8Array(16);
  if (randomBytes) {
    randomBytes(bytes);
  } else {
    const webCrypto = globalThis.crypto;
    if (!webCrypto || typeof webCrypto.getRandomValues !== 'function') {
      throw new Error('no CSPRNG available; pass randomBytes explicitly');
    }
    webCrypto.getRandomValues(bytes);
  }
  return hexEncode(bytes);
};

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/**
 * Bytes -> Base32, uppercase, unpadded — the exact inverse of base32Decode(),
 * and byte-for-byte the same output as the PWA's base32Encode (see
 * hmac-webcrypto.js). Used to turn a freshly generated 20-byte secret into the
 * Base32 string the enrolment QR carries and the phone stores. Getting the
 * trailing padding bits wrong here would produce a secret the phone's
 * base32Decode rejects (non-zero padding).
 */
export const base32Encode = (bytes: Uint8Array): string => {
  let bits = 0;
  let value = 0;
  let output = '';

  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      output += B32[(value >>> bits) & 31];
    }
  }
  if (bits > 0) {
    output += B32[(value << (5 - bits)) & 31];
  }
  return output;
};

const HEX = '0123456789abcdef';

export const hexEncode = (bytes: Uint8Array): string => {
  let out = '';
  for (const byte of bytes) out += HEX[byte >> 4] + HEX[byte & 0x0f];
  return out;
};

export const hexDecode = (hex: string): Uint8Array => {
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
