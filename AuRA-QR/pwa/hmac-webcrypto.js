// AuRA-QR — Web Crypto HMAC, the path the PWA actually runs.
//
// hmac-core.js is the reference implementation (pure JS, sync, testable under
// bare node). This one is what ships in the browser, using crypto.subtle.
//
// THE API IS ASYNC. That is not cosmetic: crypto.subtle.sign() returns a
// Promise, so every function here returns a Promise where the pure-JS version
// returns a value. Forgetting to await produces `undefined` HMACs that fail as
// "every check-in is wrong" with no exception thrown — so the shape is
// deliberate and every caller must await.
//
// SHA-1 is required by RFC 6238 for interoperability with authenticator apps.
// It is cryptographically broken for collision resistance, but HMAC's security
// does not rest on that property the way a bare digest signature does. This is
// protocol compatibility, not a security preference.
//
// If HMAC-SHA1 import is ever blocked by a browser policy, the correct response
// is to say so loudly at startup — not to silently fall back to the pure-JS
// path and hope nobody notices the difference.

import { base32Decode, counterToBytes, hexDecode, hexEncode } from './hmac-core.js';

/** Detects a missing/partial Web Crypto surface with an actionable message. */
export const assertCryptoAvailable = () => {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error(
      'crypto.subtle is unavailable. Serve this page over HTTPS or localhost — ' +
        'a plain-HTTP origin has no Web Crypto, and neither TOTP nor the QR ' +
        'factor can work there.'
    );
  }
  if (typeof subtle.importKey !== 'function') {
    throw new Error('crypto.subtle exists but importKey is missing.');
  }
  return subtle;
};

export const isCryptoAvailable = () => {
  const subtle = globalThis.crypto?.subtle;
  return Boolean(subtle && typeof subtle.importKey === 'function');
};

/**
 * Imports a raw secret as an HMAC-SHA1 key.
 *
 * `extractable: false` — the key cannot be read back out of the CryptoKey. The
 * secret already lives in localStorage, so extractability buys nothing and a
 * non-extractable key is strictly safer against a scripting compromise.
 */
export const importHmacKey = async (keyBytes) => {
  const subtle = assertCryptoAvailable();
  return subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-1' },
    false, // extractable
    ['sign'] // usages
  );
};

/** HMAC-SHA1. Returns the raw 20-byte digest. */
export const hmacSha1Web = async (key, message) => {
  const subtle = assertCryptoAvailable();
  const signature = await subtle.sign('HMAC', key, message);
  return new Uint8Array(signature);
};

/** Convenience: raw secret bytes in, digest out. */
export const hmacSha1FromBytes = async (secretBytes, message) =>
  hmacSha1Web(await importHmacKey(secretBytes), message);

/**
 * TOTP for an explicit counter.
 *
 * Mirrors totpAtCounter() in hmac-core.js, but async and using Web Crypto.
 * parity.test.js asserts the two agree on every RFC vector — that equivalence
 * is the whole checkpoint.
 *
 * @param {string} secretBase32
 * @param {number} counter
 * @param {number} digits
 */
export const totpAtCounterWeb = async (secretBase32, counter, digits = 6) => {
  const key = await importHmacKey(base32Decode(secretBase32));
  const digest = await hmacSha1Web(key, counterToBytes(counter));
  return truncateWeb(digest, digits);
};

/** TOTP for a point in time. */
export const totpWeb = async (secretBase32, unixSeconds, digits = 6, period = 60) =>
  totpAtCounterWeb(secretBase32, Math.floor(unixSeconds / period), digits);

/**
 * RFC 4226 dynamic truncation — the low nibble of the LAST byte selects a
 * 4-byte window, masked, then mod 10^digits.
 *
 * Duplicated from hmac-core.js on purpose: the browser bundle should not have
 * to import the pure-JS SHA-1 just for this. parity.test.js asserts the two
 * copies agree.
 */
export const truncateWeb = (digest, digits) => {
  if (digest.length < 20) throw new Error('truncate: expected a 20-byte SHA-1 digest');
  const offset = digest[digest.length - 1] & 0x0f;

  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);

  return String(binary % 10 ** digits).padStart(digits, '0');
};

/**
 * Challenge/response — the check-in primitive.
 *
 * The phone and the kiosk BOTH call this with the same inputs and must get
 * identical output. That is the entire security property: the kiosk chose the
 * nonce, withheld the secret, and now checks whether the phone could prove
 * knowledge of it.
 *
 * Truncated to 8 bytes (16 hex chars) — 64 bits is ample against brute force
 * for a nonce that dies in seconds, and short enough to read comfortably in a
 * QR at a distance.
 */
export const challengeResponseWeb = async (secretBase32, nonceHex) => {
  const key = await importHmacKey(base32Decode(secretBase32));
  const digest = await hmacSha1Web(key, hexDecode(nonceHex));
  return hexEncode(digest.slice(0, 8));
};

/** Cryptographically random hex nonce, 16 bytes. */
export const generateNonceWeb = (byteLength = 16) => {
  const bytes = new Uint8Array(byteLength);
  globalThis.crypto.getRandomValues(bytes);
  return hexEncode(bytes);
};

/**
 * Generates a fresh TOTP secret as Base32.
 *
 * 20 random bytes = 160 bits, the RFC 4226 recommended width, which is the
 * exact length of the RFC's own test seed.
 */
export const generateSecretWeb = (byteLength = 20) => {
  const bytes = new Uint8Array(byteLength);
  globalThis.crypto.getRandomValues(bytes);
  return base32Encode(bytes);
};

// ------------------------------------------------------------------ base32

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** Bytes -> Base32 without padding, matching base32Decode() in hmac-core.js. */
export const base32Encode = (bytes) => {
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