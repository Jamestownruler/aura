/**
 * QR payload schemas + the check-in primitives the kiosk generates/reads
 * (AuRA-QR/PWA-PLAN.md steps 2 and 6c).
 *
 * This is the kiosk counterpart of AuRA-QR/pwa/payloads.js, and it is kept
 * PURITY-ONLY (no db, no React) so it runs under plain node. The wire format is
 * the contract with the phone, so it is tested against the PHONE'S OWN decoder
 * (tests/qr-factor.test.js imports both) — a kiosk that encoded a payload its
 * own decoder would refuse, let alone the phone's, is the exact class of bug
 * that would only surface on a student's screen.
 *
 *   ENROLMENT  aura://e?v=1&lrn=…&name=…&section=…&secret=…   (kiosk → phone)
 *   CHALLENGE  aura://c?v=1&lrn=…&nonce=…                     (kiosk → phone)
 *   RESPONSE   aura://r?v=1&lrn=…&resp=…                      (phone → kiosk)
 *
 * The roster never travels in a QR. Only the ENROLMENT payload carries a
 * secret, and therefore it is the only bearer token here — shown in person,
 * once, and never displayed casually.
 */

import { challengeResponse, base32Encode, hexEncode, hmacSha1, base32Decode, counterToBytes, dynamicTruncate } from './hmacSha1';

export const PAYLOAD_VERSION = 1;
export const PAYLOAD_SCHEME = 'aura';
/** Refuse to parse absurd camera input; real payloads are ~100-200 chars. */
export const MAX_PAYLOAD_CHARS = 1024;
export const SECTIONS = ['am', 'pm'] as const;
export type Section = (typeof SECTIONS)[number];

export const PAYLOAD_TYPES = ['e', 'c', 'r'] as const;
export type PayloadType = (typeof PAYLOAD_TYPES)[number];

const REQUIRED: Record<PayloadType, string[]> = {
  e: ['lrn', 'name', 'section', 'secret'],
  c: ['lrn', 'nonce'],
  r: ['lrn', 'resp'],
};

export const normaliseLrn = (raw: unknown): string => String(raw).replace(/\D/g, '');
export const isValidLrn = (lrn: unknown): boolean => /^\d{12}$/.test(String(lrn).trim());
export const isValidNonce = (nonce: unknown): boolean => /^[0-9a-f]{32}$/i.test(String(nonce));
/** 16 hex chars = 8 bytes, the truncated response width. */
export const isValidResponse = (resp: unknown): boolean => /^[0-9a-f]{16}$/i.test(String(resp));

/**
 * Base32 as TOTP/secret conventions render it. Two guards, both load-bearing
 * (mirrors payloads.js — String(undefined) is legal Base32 otherwise):
 *  1. the typeof check, because [A-Z2-7] contains every letter, so the coerced
 *     values "undefined"/"null"/"NaN"/"Infinity" all validate;
 *  2. a 16-char floor, so a truncated 3-char HMAC key is never treated as a
 *     secret. Production secrets are 32 chars (160 bits).
 */
export const MIN_SECRET_CHARS = 16;
export const isValidSecret = (secret: unknown): boolean => {
  if (typeof secret !== 'string') return false;
  const trimmed = secret.trim();
  if (trimmed.length < MIN_SECRET_CHARS) return false;
  return /^[A-Z2-7]+=*$/.test(trimmed.toUpperCase());
};

// ----------------------------------------------------------------- encoding

type Fields = Record<string, string | number | undefined | null>;

const encode = (type: PayloadType, fields: Fields): string => {
  const parts = [`v=${PAYLOAD_VERSION}`];
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || value === null) continue;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  }
  return `${PAYLOAD_SCHEME}://${type}?${parts.join('&')}`;
};

/**
 * Enrolment payload — the ONE payload carrying a secret. Section is validated
 * at the kiosk: failing here, where the mistake is visible and correctable, is
 * far better than failing on a student's phone mid-enrolment.
 */
export const encodeEnrolment = (input: {
  lrn: string;
  name: string;
  section: string;
  secret: string;
}): string => {
  const section = String(input.section).toLowerCase();
  if (!SECTIONS.includes(section as Section)) {
    throw new Error(`encode: section must be one of ${SECTIONS.join(', ')}, got "${input.section}"`);
  }
  if (!isValidSecret(input.secret)) {
    throw new Error('encode: secret is not valid Base32');
  }
  return encode('e', {
    lrn: normaliseLrn(input.lrn),
    name: input.name,
    section,
    secret: input.secret,
  });
};

/** Challenge payload — fresh per attempt; MUST NOT carry the secret. */
export const encodeChallenge = (input: { lrn: string; nonce: string }): string => {
  if (!isValidNonce(input.nonce)) throw new Error('encode: nonce must be 32 hex characters');
  return encode('c', { lrn: normaliseLrn(input.lrn), nonce: input.nonce.toLowerCase() });
};

/** Response payload — phone → kiosk. Built by the phone; here for completeness. */
export const encodeResponse = (input: { lrn: string; resp: string }): string =>
  encode('r', { lrn: normaliseLrn(input.lrn), resp: input.resp.toLowerCase() });

// ----------------------------------------------------------------- decoding

export interface DecodedPayload {
  type: PayloadType;
  v: number;
  [key: string]: string | number;
}

/**
 * Parse + validate a payload. Throws on anything malformed rather than
 * returning a partial object (same contract as the phone's decodePayload).
 */
export const decodePayload = (raw: unknown): DecodedPayload => {
  if (typeof raw !== 'string') throw new Error('decode: payload is not a string');
  if (raw.length > MAX_PAYLOAD_CHARS) {
    throw new Error(`decode: payload too long (${raw.length} chars)`);
  }

  const prefix = `${PAYLOAD_SCHEME}://`;
  if (!raw.startsWith(prefix)) throw new Error(`decode: not an ${PAYLOAD_SCHEME} payload`);

  const rest = raw.slice(prefix.length);
  const queryAt = rest.indexOf('?');
  if (queryAt === -1) throw new Error('decode: payload has no query string');

  const type = rest.slice(0, queryAt) as PayloadType;
  if (!PAYLOAD_TYPES.includes(type)) {
    throw new Error(`decode: unknown payload type "${type}"`);
  }

  const params = parseQuery(rest.slice(queryAt + 1));

  const version = Number(params.get('v'));
  if (version !== PAYLOAD_VERSION) {
    throw new Error(`decode: unsupported version ${params.get('v')} (this build speaks v${PAYLOAD_VERSION})`);
  }

  for (const key of REQUIRED[type]) {
    const value = params.get(key);
    if (value === null || value === '') throw new Error(`decode: ${type} payload is missing "${key}"`);
  }

  if (type === 'c' && !isValidNonce(params.get('nonce'))) {
    throw new Error('decode: nonce must be 32 hex characters');
  }
  if (type === 'r' && !isValidResponse(params.get('resp'))) {
    throw new Error('decode: resp must be 16 hex characters');
  }

  const fields: Record<string, string> = {};
  params.forEach((value, key) => {
    fields[key] = value;
  });
  // Spread first, then pin type/v: the query string's `v` is a STRING and must
  // not silently downgrade the numeric version.
  return { ...fields, type, v: version };
};

// ---------------------------------------------------------------- primitives

/**
 * A fresh 160-bit secret as Base32 (20 random bytes = the RFC 4226 width).
 * A missing CSPRNG is a hard error: an HMAC key from Math.random is not a
 * secret, and this is the one place that would silently make it one.
 */
export const generateSecret = (byteLength = 20): string => {
  const bytes = new Uint8Array(byteLength);
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj || typeof cryptoObj.getRandomValues !== 'function') {
    throw new Error('qr: no CSPRNG available (globalThis.crypto.getRandomValues)');
  }
  cryptoObj.getRandomValues(bytes);
  return base32Encode(bytes);
};

/** A fresh single-use nonce, 16 bytes / 32 hex chars. */
export const generateNonce = (): string => {
  const bytes = new Uint8Array(16);
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj || typeof cryptoObj.getRandomValues !== 'function') {
    throw new Error('qr: no CSPRNG available (globalThis.crypto.getRandomValues)');
  }
  cryptoObj.getRandomValues(bytes);
  return hexEncode(bytes);
};

/**
 * Length-constant comparison. The values are hex HMAC outputs, not secrets, so
 * a timing leak here is not the classic risk — but a comparison that returns
 * early on the first differing character is a habit worth not forming.
 */
export const timingSafeEqualHex = (a: string, b: string): boolean => {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};

/**
 * Verify the phone's response against the stored secret and the nonce this
 * kiosk issued. Exact equality; there is no "close enough" for an HMAC.
 */
export const verifyResponse = (
  secretBase32: string,
  nonceHex: string,
  expectedResp: string
): boolean => {
  if (!isValidSecret(secretBase32)) return false;
  if (!isValidNonce(nonceHex) || !isValidResponse(expectedResp)) return false;
  const computed = challengeResponse(secretBase32, nonceHex);
  return timingSafeEqualHex(computed, String(expectedResp).toLowerCase());
};

// -------------------------------------------------------------- TOTP (PIN factor)

/**
 * Time-step TOTP.
 *
 * USED FOR THE PIN FACTOR, NOT FOR THE QR CHECK-IN.
 *   The QR check-in is challenge/response: the kiosk issues a nonce and the
 *   phone answers it, so a captured response is worthless. TOTP has no such
 *   protection — the same code is valid for the whole step — so it is not used
 *   for the QR factor (see QR-PLAN.md §replay).
 *
 *   It IS the PIN factor: the student reads the rotating code off their phone
 *   and types it into the kiosk. The kiosk then does three things this
 *   function does not: it checks the code against the live time-steps, it
 *   refuses a code from a step it has already accepted, and it locks the
 *   learner out after a few wrong tries. Those live in
 *   features/biometrics/pin/pinRules.ts, which is pure and tested.
 *
 *   Same secret as the QR factor: one enrolment, two ways to prove it.
 */
export const totpCode = (secretBase32: string, unixSeconds: number, digits = 6): string => {
  const counter = Math.floor(unixSeconds / 60);
  const digest = hmacSha1(base32Decode(secretBase32), counterToBytes(counter));
  return dynamicTruncate(digest, digits);
};

// -------------------------------------------------------------- query parser

/**
 * Minimal application/x-www-form-urlencoded parser, matching URLSearchParams
 * semantics ('+' = space, percent-decoding, first value wins). Implemented
 * locally rather than relying on a global URLSearchParams, whose availability
 * varies across React Native engines.
 */
const parseQuery = (query: string): Map<string, string> => {
  const out = new Map<string, string>();
  if (!query) return out;
  for (const pair of query.split('&')) {
    if (!pair) continue;
    const eq = pair.indexOf('=');
    const rawKey = eq === -1 ? pair : pair.slice(0, eq);
    const rawValue = eq === -1 ? '' : pair.slice(eq + 1);
    const key = decodeComponent(rawKey);
    if (!out.has(key)) out.set(key, decodeComponent(rawValue));
  }
  return out;
};

const decodeComponent = (value: string): string => {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '));
  } catch {
    return value;
  }
};
