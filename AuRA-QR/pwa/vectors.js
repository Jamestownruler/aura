// Single source of truth for every AuRA-QR test vector.
//
// THREE implementations get checked against these:
//   1. hmac-core.js       — pure JS, the reference
//   2. hmac-webcrypto.js  — crypto.subtle, what the PWA actually runs
//   3. the browser selftest — real Safari/Chrome on a real phone
//
// They live in one module because a vector duplicated across suites is a
// vector that can drift, and a drifted vector makes a broken implementation
// look correct. The RFC 2202 long-key constant here was itself wrong once
// (it is the HMAC-MD5 value); every constant below was cross-checked against
// an independent oracle rather than written from memory.

import { hexDecode } from './hmac-core.js';

/** RFC 6238 Appendix B seed: the ASCII string "12345678901234567890". */
export const SEED_ASCII = '12345678901234567890';
export const SEED_BASE32 = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

/**
 * RFC 6238 Appendix B, SHA-1 row.
 *
 * PERIOD is 30 seconds — the RFC's own time step. Our product uses 60s
 * (PWA-PLAN.md §4), which is a deliberate choice and NOT the RFC value. Any
 * conformance test must pass the period explicitly or every vector fails.
 */
export const RFC6238_PERIOD = 30;

/** Our production period. */
export const PRODUCT_PERIOD = 60;

export const RFC6238_VECTORS = [
  { t: 59, expected: '94287082', utc: '1970-01-01 00:00:59' },
  { t: 1111111109, expected: '07081804', utc: '2005-03-18 01:58:29' },
  { t: 1111111111, expected: '14050471', utc: '2005-03-18 01:58:31' },
  { t: 1234567890, expected: '89005924', utc: '2009-02-13 23:31:30' },
  { t: 2000000000, expected: '69279037', utc: '2033-05-18 03:33:20' },
  { t: 20000000000, expected: '65353130', utc: '2603-10-11 11:33:20' },
];

/** A second, unrelated secret — proves the factor is per-student. */
export const OTHER_SECRET_BASE32 = 'KRSXG5CTMVRXEZLUKNNWG23T';

/** 16 bytes / 32 hex chars, the challenge nonce width. */
export const SAMPLE_NONCE = '4b81e0a1c2d3e4f5a6b7c8d9e0f1a2b3';

/** A second nonce, for proving the challenge is single-use. */
export const OTHER_NONCE = 'ffffffffffffffffffffffffffffffff';

/** Real roster names. Every entry is "Surname, Given"; several carry
 *  Filipino diacritics. These are the common case, not edge cases. */
export const SAMPLE_NAMES = [
  'Antiola, Alexander B.',
  'Docdocil, Mc Jovan V.',
  'Caguimbal, Jayemy Chloe F.',
  'Añon, Jr. Niño',
  "O'Brien, Sean",
  'Dela Cruz, Maria & Rosa',
];

const ascii = (s) => Uint8Array.from([...s].map((c) => c.charCodeAt(0)));

/**
 * RFC 2202 HMAC-SHA1 known answers, independent of any TOTP logic. These
 * catch an error in the SHA-1/HMAC core that the TOTP vectors could mask.
 *
 * Case 6 exercises the hash-the-key branch (131-byte key > 64-byte block).
 * Its digest was initially written from memory as the HMAC-MD5 value and was
 * wrong; the implementation was correct.
 */
export const RFC2202_HMAC_SHA1 = [
  {
    label: 'case 1 (20-byte key)',
    key: hexDecode('0b'.repeat(20)),
    data: ascii('Hi There'),
    expected: 'b617318655057264e28bc0b6fb378c8ef146be00',
  },
  {
    label: 'case 2 (short ASCII key)',
    key: ascii('Jefe'),
    data: ascii('what do ya want for nothing?'),
    expected: 'effcdf6ae5eb2fa2d27416d5f184df9c259a7c79',
  },
  {
    label: 'case 6 (131-byte key, hashed down)',
    key: hexDecode('aa'.repeat(131)),
    data: ascii('Test Using Larger Than Block-Size Key - Hash Key First'),
    expected: '90d0dace1c1bdc957339307803160335bde6df2b',
  },
];

/** Windows aligned to a 60s boundary — the rotation test's base. */
export const ROTATION_BASE = Math.floor(1757600000 / PRODUCT_PERIOD) * PRODUCT_PERIOD;