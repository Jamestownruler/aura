// Payload schema conformance for AuRA-QR, step 2 of AuRA-QR/PWA-PLAN.md.
// Run: node AuRA-QR/payloads.test.js
//
// Emphasis on the cases that actually bite in production:
//   - roster names containing commas, ampersands, and Filipino diacritics
//   - the challenge must NOT contain a secret (the security-critical invariant)
//   - malformed input fails loudly rather than decoding to something plausible

import {
  decodePayload,
  encodeChallenge,
  encodeEnrolment,
  encodePayload,
  encodeResponse,
  isValidLrn,
  isValidNonce,
  isValidResponse,
  SECTIONS,
  isValidSecret,
  normaliseLrn,
  PAYLOAD_SCHEME,
  PAYLOAD_VERSION,
  PAYLOAD_TYPES,
} from './pwa/payloads.js';

let passed = 0;
let failed = 0;

const check = (name, condition, detail = '') => {
  if (condition) {
    passed++;
    console.log(`PASS ${name}${detail ? ' â€” ' + detail : ''}`);
  } else {
    failed++;
    console.log(`FAIL ${name}${detail ? ' â€” ' + detail : ''}`);
  }
};

const throws = (fn, label, expectSubstring) => {
  try {
    fn();
    check(label, false, 'did NOT throw');
  } catch (error) {
    const ok = expectSubstring
      ? String(error.message).includes(expectSubstring)
      : true;
    check(label, ok, ok ? `"${error.message}"` : `wrong reason: ${error.message}`);
  }
};

// ------------------------------------------------------------- round trips

console.log('=== enrolment round trip ===\n');
{
  const student = {
    lrn: '107901160027',
    name: 'Docdocil, Mc Jovan V.',
    section: 'am',
    secret: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
  };
  const payload = encodeEnrolment(student);
  check('scheme is aura://', payload.startsWith('aura://e?'), payload.slice(0, 24) + 'â€¦');

  const decoded = decodePayload(payload);
  check('type is e', decoded.type === 'e');
  check('lrn survives', decoded.lrn === student.lrn, decoded.lrn);
  check('name with a comma survives', decoded.name === student.name, decoded.name);
  check('section survives', decoded.section === 'am', decoded.section);
  check('secret survives', decoded.secret === student.secret);
  check('version is 1', decoded.v === PAYLOAD_VERSION);

  // `v` must be a NUMBER, not the string "1" that URLSearchParams yields. A
  // payload where `decoded.v === 1` is false would have every valid QR
  // rejected by a naive version check in the app â€” the kind of bug that only
  // shows up once a phone is pointed at a real screen.
  check(
    'version is a number, not a string',
    typeof decoded.v === 'number',
    `typeof = ${typeof decoded.v} (${JSON.stringify(decoded.v)})`
  );

  // The comma is the common case in this roster, not an edge case â€” every
  // entry is "Surname, Given".
  check('payload percent-encodes the comma', payload.includes('Docdocil%2C'), 'comma escaped');
}

// Diacritics. DepEd rosters are full of Ã± and Ã©; a mojibake here would show a
// student's name mangled in their own header.
console.log('\n=== names with diacritics and special characters ===\n');
{
  const names = [
    'AÃ±on, Jr. NiÃ±o',
    "O'Brien, Sean",
    'Dela Cruz, Maria & Rosa',
    'é™ˆ, ä¼Ÿæ˜Ž',
    'Smith, A. B.',
  ];
  let allOk = true;
  for (const name of names) {
    const payload = encodeEnrolment({
      lrn: '107901160027',
      name,
      section: 'pm',
      secret: 'GEZDGNBVGY3TQOJQ',
    });
    const got = decodePayload(payload).name;
    if (got !== name) {
      allOk = false;
      console.log(`   lost: ${JSON.stringify(name)} -> ${JSON.stringify(got)}`);
    }
  }
  check('all names round trip byte-for-byte', allOk, `${names.length} names`);
}

// --------------------------------------------------------------- challenge

console.log('\n=== challenge ===\n');
{
  const nonce = '4b81e0a1c2d3e4f5a6b7c8d9e0f1a2b3';
  const payload = encodeChallenge({ lrn: '107901160027', nonce });
  const decoded = decodePayload(payload);

  check('type is c', decoded.type === 'c');
  check('lrn survives', decoded.lrn === '107901160027');
  check('nonce survives', decoded.nonce === nonce);
  check('nonce is 32 hex chars', isValidNonce(decoded.nonce), decoded.nonce);

  // THE security invariant. If a challenge ever carried a secret, the phone
  // would need no enrolment and any QR reader would pass â€” the factor would
  // collapse. Asserted rather than trusted because it is invisible in review.
  check(
    'SECURITY: challenge carries NO secret field',
    !('secret' in decoded),
    `keys = ${Object.keys(decoded).join(',')}`
  );
  check('SECURITY: challenge payload text contains no "secret"', !payload.includes('secret'));

  // Two challenges for the same student must differ â€” that difference is the
  // entire anti-replay property.
  const other = encodeChallenge({ lrn: '107901160027', nonce: 'ffffffffffffffffffffffffffffffff' });
  check('two challenges for one student differ', payload !== other);
}

// ---------------------------------------------------------------- response

console.log('\n=== response ===\n');
{
  const payload = encodeResponse({ lrn: '107901160027', resp: '75cd74fde7d153ba' });
  const decoded = decodePayload(payload);
  check('type is r', decoded.type === 'r');
  check('resp survives', decoded.resp === '75cd74fde7d153ba', decoded.resp);
  check('resp is 16 hex chars', isValidResponse(decoded.resp));
  check('response carries no secret', !('secret' in decoded));
  check('response carries no nonce', !('nonce' in decoded));
}

// -------------------------------------------------------------- validation

console.log('\n=== malformed input is rejected ===\n');
{
  throws(() => decodePayload('not-a-payload'), 'rejects non-aura scheme', 'not an aura payload');
  throws(() => decodePayload('aura://e'), 'rejects payload with no query', 'no query string');
  throws(
    () => decodePayload('aura://x?v=1&lrn=1&name=a&section=am&secret=BASE32AAAAAAAAAAAA'),
    'rejects unknown type',
    'unknown payload type'
  );
  throws(
    () => decodePayload('aura://e?v=99&lrn=107901160027&name=A&section=am&secret=AAAAAAAA'),
    'rejects unsupported version',
    'unsupported version'
  );
  throws(
    () => decodePayload('aura://c?v=1&lrn=107901160027'),
    'rejects challenge with no nonce',
    'missing "nonce"'
  );
  throws(
    () => decodePayload('aura://e?v=1&lrn=107901160027&name=A&section=zz&secret=AAAAAAAA'),
    'rejects unknown section',
    'section must be one of'
  );
  throws(
    () => decodePayload('aura://e?v=1&lrn=107901160027&name=&section=am&secret=AAAAAAAA'),
    'rejects empty required field',
    'missing "name"'
  );
  throws(
    () => decodePayload('aura://c?v=1&lrn=1&nonce=' + 'a'.repeat(2000)),
    'rejects oversized payload',
    'too long'
  );
  throws(() => decodePayload(null), 'rejects non-string input');
  throws(() => encodePayload('zzz', { lrn: '1' }), 'rejects unknown type on encode');

  // Shape validation now happens at the decode boundary. Before this, these
  // passed decode and threw inside hexDecode() during the crypto step, where
  // app.js labelled them CRYPTO_UNAVAILABLE -- a wrong diagnosis shown to the
  // student.
  throws(
    () => decodePayload('aura://c?v=1&lrn=107901160027&nonce=' + 'z'.repeat(32)),
    'rejects a non-hex nonce',
    'nonce'
  );
  throws(
    () => decodePayload('aura://c?v=1&lrn=107901160027&nonce=abc'),
    'rejects an odd-length nonce',
    'nonce'
  );
  throws(
    () => decodePayload('aura://r?v=1&lrn=107901160027&resp=deadbeef'),
    'rejects a too-short response',
    'resp'
  );
}

// ----------------------------------------------------------- field helpers

console.log('\n=== field helpers ===\n');
{
  check('normaliseLrn strips formatting', normaliseLrn(' 1079-0116-0027 ') === '107901160027', normaliseLrn(' 1079-0116-0027 '));
  check('valid 12-digit LRN accepted', isValidLrn('107901160027'));
  check('placeholder 9-prefixed LRN accepted', isValidLrn('912345678901'));
  check('short LRN rejected', !isValidLrn('12345'));
  check('non-numeric LRN rejected', !isValidLrn('10790116002a'));
  check('uppercase secret accepted', isValidSecret('GEZDGNBVGY3TQOJQ'));
  check('lowercase secret accepted', isValidSecret('gezdgnbvgy3tqojq'));
  check('secret with digit 1 rejected (not base32)', !isValidSecret('GEZDGNBV1GY3TQ'));
  check('uppercase nonce accepted', isValidNonce('4B81E0A1C2D3E4F5A6B7C8D9E0F1A2B3'));
  check('short nonce rejected', !isValidNonce('deadbeef'));
  check('short response rejected', !isValidResponse('deadbeef'));
}

// ------------------------------------------------------ payload inventory

console.log('\n=== schema inventory ===\n');
{
  check('three payload types', PAYLOAD_TYPES.length === 3, PAYLOAD_TYPES.join(', '));
  check('scheme is aura', PAYLOAD_SCHEME === 'aura');

  // Every type must be buildable and parseable in one pass.
  const samples = {
    e: encodeEnrolment({ lrn: '107901160027', name: 'Test, T.', section: 'am', secret: 'GEZDGNBVGY3TQOJQ' }),
    c: encodeChallenge({ lrn: '107901160027', nonce: '4b81e0a1c2d3e4f5a6b7c8d9e0f1a2b3' }),
    r: encodeResponse({ lrn: '107901160027', resp: '75cd74fde7d153ba' }),
  };
  let ok = true;
  for (const type of PAYLOAD_TYPES) {
    try {
      if (decodePayload(samples[type]).type !== type) ok = false;
    } catch {
      ok = false;
    }
  }
  check('every type round trips', ok);

  // Payload length matters: it drives QR version and therefore scan
  // reliability at a distance.
  for (const type of PAYLOAD_TYPES) {
    console.log(`   ${type} = ${samples[type].length} chars`);
  }
}

// ROUND-TRIP INTEGRITY
//
// The round-trip check above only compares `.type`, which is too weak to catch
// the bug this block exists for: encodeEnrolment used to lowercase any section
// it was given, so it would happily emit `section=8a` for a kiosk holding "8A"
// and the phone's decodePayload would then reject it with "section must be one
// of am/pm". Encoder and decoder disagreed, every existing test still passed,
// and the failure would have surfaced on a student's phone mid-enrolment.
//
// So: assert the decoded FIELDS match what was encoded, and assert the encoder
// refuses values its own decoder would refuse.
{
  const input = {
    lrn: '107901160027',
    name: 'Test, T.',
    section: 'PM',
    secret: 'GEZDGNBVGY3TQOJQ',
  };
  const d = decodePayload(encodeEnrolment(input));

  check('enrolment round trips with fields intact',
    d.lrn === input.lrn && d.name === input.name && d.secret === input.secret,
    `lrn=${d.lrn} name=${d.name}`);
  check('section is normalised by the encoder and accepted by the decoder',
    d.section === 'pm', `got "${d.section}"`);

  let threw = null;
  try {
    encodeEnrolment({ ...input, section: '8A' });
  } catch (e) { threw = e; }
  check('encoder rejects a section its own decoder would reject',
    threw !== null, threw ? threw.message : 'encoded `section=8a`, which decodePayload refuses');

  // Every value the encoder accepts must survive its own decoder.
  for (const section of SECTIONS) {
    const s = encodeEnrolment({ ...input, section: section.toUpperCase() });
    let good = true;
    try { good = decodePayload(s).section === section; } catch { good = false; }
    check(`section "${section}" (upper-cased input) round trips`, good);
  }
}

// VALIDATOR REGRESSION -- isValidSecret accepted non-secrets.
//
// String(secret) was applied before the regex, and Base32's alphabet [A-Z2-7]
// contains every letter, so undefined/null/NaN/Infinity all validated as
// secrets. A storage layer that trusted this validator would store a record
// that looked enrolled and sign with the literal text "undefined" as key
// material -- and nothing would fail until the kiosk rejected every check-in.
{
  check('isValidSecret rejects undefined', !isValidSecret(undefined));
  check('isValidSecret rejects null', !isValidSecret(null));
  check('isValidSecret rejects NaN', !isValidSecret(NaN));
  check('isValidSecret rejects Infinity', !isValidSecret(Infinity));
  check('isValidSecret rejects an object', !isValidSecret({}));
  check('isValidSecret rejects a number', !isValidSecret(12345));
  check('isValidSecret rejects empty and whitespace', !isValidSecret('') && !isValidSecret('   '));

  // Even as genuine strings these are legal Base32 but absurd as HMAC keys.
  check('isValidSecret rejects a too-short string', !isValidSecret('NaN'));
  check('isValidSecret rejects "undefined"', !isValidSecret('undefined'));
  check('isValidSecret rejects "Infinity"', !isValidSecret('Infinity'));

  check('isValidSecret still accepts a real 160-bit secret',
    isValidSecret('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'), '32 chars');
  check('isValidSecret still accepts the RFC 6238 seed length',
    isValidSecret('GEZDGNBVGY3TQOJQ'), '16 chars');
  check('isValidSecret accepts padded base32', isValidSecret('MZXW6YTBOI======'));
  check('isValidSecret trims surrounding whitespace',
    isValidSecret('  GEZDGNBVGY3TQOJQ  '));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);