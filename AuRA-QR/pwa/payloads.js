// AuRA-QR — payload schemas, step 2 of AuRA-QR/PWA-PLAN.md.
//
// Three URL-shaped payloads. The roster never travels in a QR — the kiosk owns
// it. Only the ENROLMENT payload is per-student; the challenge is generated
// fresh for every attempt.
//
//   ENROLMENT  aura://e?v=1&lrn=…&name=…&section=…&secret=…
//   CHALLENGE  aura://c?v=1&lrn=…&nonce=…
//   RESPONSE   aura://r?v=1&lrn=…&resp=…
//
// URL-shaped for three reasons: a payload can be pasted into a log and read by
// a human, it can be opened without a QR decoder while debugging, and
// `URLSearchParams` handles the percent-encoding — which matters because the
// roster is full of commas ("Docdocil, Mc Jovan V.") and Filipino diacritics
// (Niño, Añon) that must survive a round trip intact.
//
// The custom-scheme parser below is hand-rolled rather than `new URL()` on
// purpose. `new URL('aura://e?v=1')` treats `e` as a HOST and gives back a
// pathname of '/', which silently loses the message type. Getting that wrong
// would mean every scanned QR decodes as the wrong message type.

export const PAYLOAD_VERSION = 1;
export const PAYLOAD_SCHEME = 'aura';

/**
 * Guard against a corrupt or hostile QR making us allocate/parse something
 * absurd. Real payloads are ~100-200 chars; this leaves generous headroom
 * while refusing to process megabyte-sized input from a camera.
 */
export const MAX_PAYLOAD_CHARS = 1024;

/** Sections are a closed vocabulary, not free text. */
export const SECTIONS = ['am', 'pm'];

const REQUIRED = {
  e: ['lrn', 'name', 'section', 'secret'],
  c: ['lrn', 'nonce'],
  r: ['lrn', 'resp'],
};

export const PAYLOAD_TYPES = Object.keys(REQUIRED);

// --------------------------------------------------------------- encoding

/**
 * Build a payload string. Fields with undefined/null are omitted rather than
 * serialised as the string "undefined" — a payload that literally says
 * `secret=undefined` would decode as a valid-looking message and then fail
 * later, somewhere less obvious.
 */
export const encodePayload = (type, fields) => {
  const required = REQUIRED[type];
  if (!required) {
    throw new Error(`encode: unknown payload type "${type}"`);
  }

  const params = new URLSearchParams();
  params.set('v', String(PAYLOAD_VERSION));
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || value === null) continue;
    params.set(key, String(value));
  }

  const query = params.toString();
  return `${PAYLOAD_SCHEME}://${type}?${query}`;
};

// ---------------------------------------------------------------- decoding

/**
 * Parse and validate a payload.
 *
 * Throws on anything malformed rather than returning a partial object. A
 * partially-parsed payload that looks valid would fail deep in the check-in
 * flow with no useful message; failing here means the reason is right here.
 *
 * @returns {{type: string, v: number} & Record<string, string>}
 */
export const decodePayload = (raw) => {
  if (typeof raw !== 'string') {
    throw new Error('decode: payload is not a string');
  }
  if (raw.length > MAX_PAYLOAD_CHARS) {
    throw new Error(`decode: payload too long (${raw.length} chars)`);
  }

  const prefix = `${PAYLOAD_SCHEME}://`;
  if (!raw.startsWith(prefix)) {
    throw new Error(`decode: not an ${PAYLOAD_SCHEME} payload`);
  }

  const rest = raw.slice(prefix.length);
  const queryAt = rest.indexOf('?');
  if (queryAt === -1) {
    throw new Error('decode: payload has no query string');
  }

  const type = rest.slice(0, queryAt);
  if (!PAYLOAD_TYPES.includes(type)) {
    throw new Error(`decode: unknown payload type "${type}"`);
  }

  const params = new URLSearchParams(rest.slice(queryAt + 1));

  const version = Number(params.get('v'));
  if (version !== PAYLOAD_VERSION) {
    throw new Error(
      `decode: unsupported version ${params.get('v')} (this build speaks v${PAYLOAD_VERSION})`
    );
  }

  for (const key of REQUIRED[type]) {
    const value = params.get(key);
    if (value === null || value === '') {
      throw new Error(`decode: ${type} payload is missing "${key}"`);
    }
  }

  if (type === 'e') {
    const section = params.get('section').toLowerCase();
    if (!SECTIONS.includes(section)) {
      throw new Error(
        `decode: section must be one of ${SECTIONS.join('/')}, got "${params.get('section')}"`
      );
    }
    params.set('section', section);
  }

  // Nonce and response shapes are validated HERE, at the decode boundary.
  //
  // Without this, a non-hex or odd-length nonce passed decode and only failed
  // inside hexDecode(), which threw in the MIDDLE of the crypto step. app.js
  // caught that as a signing failure -- so a malformed QR told the student
  // "this browser blocked the signing step" instead of "that code is wrong".
  // isValidNonce/isValidResponse existed but were only ever used by tests.
  if (type === 'c' && !isValidNonce(params.get('nonce'))) {
    throw new Error(
      `decode: nonce must be 32 hex characters, got "${String(params.get('nonce')).slice(0, 40)}"`
    );
  }
  if (type === 'r' && !isValidResponse(params.get('resp'))) {
    throw new Error(
      `decode: resp must be 16 hex characters, got "${String(params.get('resp')).slice(0, 40)}"`
    );
  }

  // Spread FIRST, then pin `type`/`v`. `Object.fromEntries(params)` carries `v`
  // as the STRING "1", and letting it land after `v: version` would silently
  // downgrade the version to a string — so `decoded.v === 1` would be false for
  // a perfectly valid payload, and the app would reject every QR. Same reason
  // `type` is pinned: it is not a query param and must not be overridable.
  return { ...Object.fromEntries(params), type, v: version };
};

// ------------------------------------------------------------ constructors

/**
 * Enrolment payload. Kiosk → phone, once per student, shown in person.
 *
 * This is the ONLY payload containing a secret, and therefore the only one that
 * is a bearer token: whoever photographs it holds that student's factor until
 * it is re-issued. Never display it casually, never put it in a poster.
 */
/**
 * Enrolment payload. Kiosk -> phone, once per device.
 *
 * The section is validated here rather than only at decode time. encodeEnrolment
 * used to lowercase whatever it was given, so a kiosk holding a section like
 * "8A" would emit a QR that the phone's own decodePayload then rejected with
 * "section must be one of am/pm" -- the encoder could produce a payload its
 * decoder refused. Failing at the kiosk, where the mistake is visible and
 * correctable, is far better than failing on a student's phone mid-enrolment.
 */
export const encodeEnrolment = ({ lrn, name, section, secret }) => {
  const normalised = String(section).toLowerCase();
  if (!SECTIONS.includes(normalised)) {
    throw new Error(
      `encode: section must be one of ${SECTIONS.join(', ')}, got "${section}"`
    );
  }
  return encodePayload('e', { lrn, name, section: normalised, secret });
};

/**
 * Challenge payload. Kiosk → phone, once per check-in attempt.
 *
 * MUST NOT carry the secret. If it did, the phone would need no stored
 * enrolment at all and the whole factor would collapse to "any QR reader
 * passes" — the enrolment step exists precisely so the phone proves knowledge
 * of something the kiosk chose NOT to publish.
 */
export const encodeChallenge = ({ lrn, nonce }) => encodePayload('c', { lrn, nonce });

/**
 * Response payload. Phone → kiosk, once per attempt.
 *
 * `resp` is the truncated HMAC — see challengeResponse() in hmac-core.js.
 */
export const encodeResponse = ({ lrn, resp }) => encodePayload('r', { lrn, resp });

// ------------------------------------------------------------------ fields

/** Strips formatting from an LRN without rejecting odd input silently. */
export const normaliseLrn = (raw) => String(raw).replace(/\D/g, '');

/** A DepEd LRN is 12 digits. Placeholder ids are also 12 (9-prefixed). */
export const isValidLrn = (lrn) => /^\d{12}$/.test(String(lrn).trim());

export const isValidNonce = (nonce) => /^[0-9a-f]{32}$/i.test(String(nonce));

/** 16 hex chars = 8 bytes, the truncated response width. */
export const isValidResponse = (resp) => /^[0-9a-f]{16}$/i.test(String(resp));

/**
 * Base32 as TOTP/secret conventions render it.
 *
 * Two guards, both load-bearing, and both missing once.
 *
 * 1. The typeof check. String(secret) used to be applied first, and Base32's
 *    alphabet [A-Z2-7] contains EVERY LETTER, so the coerced values "undefined",
 *    "null", "NaN" and "Infinity" all validated. Anything that lost a secret in
 *    transit then produced a record that looked enrolled and would sign with
 *    the literal text "undefined" as key material.
 *
 * 2. The length floor. Even as real strings, "NaN", "undefined" and "Infinity"
 *    are nine-or-fewer legal Base32 characters, and a 3-character HMAC-SHA1 key
 *    is not a secret in any meaningful sense. 16 characters is the RFC 6238
 *    test seed's own length, so this rejects nothing legitimate; production
 *    secrets are 32 characters (160 bits) per PWA-PLAN step 6.
 */
export const MIN_SECRET_CHARS = 16;

export const isValidSecret = (secret) => {
  if (typeof secret !== 'string') return false;
  const trimmed = secret.trim();
  if (trimmed.length < MIN_SECRET_CHARS) return false;
  return /^[A-Z2-7]+=*$/.test(trimmed.toUpperCase());
};