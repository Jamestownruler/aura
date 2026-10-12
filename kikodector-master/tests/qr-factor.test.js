// Kiosk QR factor — payload schemas and crypto primitives (steps 6b/6c).
//
//   node --import ./tests/register-ts.mjs tests/qr-factor.test.js
//
// The wire format is a contract with the PHONE, so the round trips here go
// through the phone's OWN decoder (AuRA-QR/pwa/payloads.js) rather than a
// second copy of the kiosk's. A kiosk that encoded a payload only it could read
// would pass a self-consistent test and then fail every real student — which is
// exactly the encoder/decoder-drift bug the phone's own suite already caught
// once (section lowercasing).

import * as qr from '../src/features/biometrics/qr/qrPayloads.ts';
import { challengeResponse as kioskResponse } from '../src/features/biometrics/qr/hmacSha1.ts';
import {
  challengeResponse as phoneResponse,
  base32Decode,
} from '../../AuRA-QR/pwa/hmac-core.js';
import {
  decodePayload as phoneDecode,
  encodeResponse as phoneEncodeResponse,
} from '../../AuRA-QR/pwa/payloads.js';

let passed = 0;
let failed = 0;
const failures = [];

const check = (name, condition, detail = '') => {
  if (condition) {
    passed++;
    console.log(`PASS ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    failed++;
    failures.push(name);
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
};

const throws = (fn, label, expectSubstring) => {
  try {
    fn();
    check(label, false, 'did NOT throw');
  } catch (error) {
    const ok = expectSubstring ? String(error.message).includes(expectSubstring) : true;
    check(label, ok, ok ? `"${error.message}"` : `wrong reason: ${error.message}`);
  }
};

const LRN = '107901160027';
const SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

// ------------------------------------------------------- secret generation
console.log('\n=== secret generation ===\n');
{
  const secret = qr.generateSecret();
  check('generateSecret returns 32 Base32 chars', /^[A-Z2-7]{32}$/.test(secret), secret);
  check('generateSecret output is a valid secret', qr.isValidSecret(secret));
  check('generateSecret decodes to 20 bytes via the PHONE decoder',
    base32Decode(secret).length === 20, `${base32Decode(secret).length} bytes`);
  check('two generated secrets differ', qr.generateSecret() !== qr.generateSecret());
}

// ------------------------------------- ENROLMENT: kiosk encode -> phone read
console.log('\n=== enrolment (kiosk -> phone) ===\n');
{
  const payload = qr.encodeEnrolment({
    lrn: LRN,
    name: 'Docdocil, Mc Jovan V.',
    section: 'am',
    secret: SECRET,
  });
  check('enrolment uses the aura://e scheme', payload.startsWith('aura://e?'), payload.slice(0, 26) + '…');
  check('enrolment percent-encodes the comma', payload.includes('Docdocil%2C'));

  const decoded = phoneDecode(payload);
  check('the PHONE decodes the kiosk enrolment', decoded.type === 'e');
  check('lrn/name/section/secret all survive to the phone',
    decoded.lrn === LRN &&
      decoded.name === 'Docdocil, Mc Jovan V.' &&
      decoded.section === 'am' &&
      decoded.secret === SECRET,
    `lrn=${decoded.lrn} section=${decoded.section}`);
  check('the phone sees a NUMBER version, not "1"',
    typeof decoded.v === 'number' && decoded.v === 1, `${typeof decoded.v}`);

  const names = ['Añon, Jr. Niño', "O'Brien, Sean", 'Dela Cruz, Maria & Rosa'];
  let ok = true;
  for (const name of names) {
    const p = qr.encodeEnrolment({ lrn: LRN, name, section: 'pm', secret: SECRET });
    if (phoneDecode(p).name !== name) {
      ok = false;
      console.log(`   lost: ${JSON.stringify(name)} -> ${JSON.stringify(phoneDecode(p).name)}`);
    }
  }
  check('diacritics / apostrophes / ampersands round trip through the phone decoder',
    ok, `${names.length} names`);
}

// ------------------------------------ CHALLENGE: kiosk encode -> phone read
console.log('\n=== challenge (kiosk -> phone) ===\n');
{
  const nonce = qr.generateNonce();
  check('generateNonce is 32 hex chars', /^[0-9a-f]{32}$/.test(nonce), nonce);

  const payload = qr.encodeChallenge({ lrn: LRN, nonce });
  const decoded = phoneDecode(payload);
  check('the PHONE decodes the kiosk challenge', decoded.type === 'c' && decoded.nonce === nonce);

  // THE security invariant: a challenge that carried a secret would collapse
  // the factor to "any QR reader passes".
  check('SECURITY: the challenge carries no secret field', !('secret' in decoded));
  check('SECURITY: the challenge text contains no "secret"', !payload.includes('secret'));

  const other = qr.encodeChallenge({ lrn: LRN, nonce: qr.generateNonce() });
  check('two challenges for one learner differ', payload !== other);
}

// ------------------------------------ RESPONSE: phone encode -> kiosk verify
console.log('\n=== response (phone -> kiosk) ===\n');
{
  const nonce = qr.generateNonce();
  const resp = phoneResponse(SECRET, nonce); // the PHONE computes this
  const payload = phoneEncodeResponse({ lrn: LRN, resp }); // the PHONE builds aura://r

  const decoded = qr.decodePayload(payload); // the KIOSK reads it
  check('the kiosk decodes the phone response',
    decoded.type === 'r' && decoded.lrn === LRN && decoded.resp === resp, payload);

  check('kiosk recomputes the same HMAC the phone produced',
    kioskResponse(SECRET, nonce) === resp);
  check('kiosk verifyResponse accepts the phone response',
    qr.verifyResponse(SECRET, nonce, resp));

  const tampered = resp.slice(0, -1) + (resp.endsWith('0') ? '1' : '0');
  check('a tampered response is rejected', !qr.verifyResponse(SECRET, nonce, tampered));
  check('a response replayed against a different nonce is rejected',
    !qr.verifyResponse(SECRET, qr.generateNonce(), resp));
  check('a response from a different secret is rejected',
    !qr.verifyResponse(qr.generateSecret(), nonce, resp));
}

// ---------------------------------------------------------- malformed input
console.log('\n=== malformed input is rejected ===\n');
{
  throws(
    () => qr.encodeEnrolment({ lrn: LRN, name: 'x', section: '8A', secret: SECRET }),
    'kiosk encoder rejects a section its own decoder refuses',
    'section'
  );
  throws(
    () => qr.encodeEnrolment({ lrn: LRN, name: 'x', section: 'am', secret: 'not-base32!' }),
    'kiosk encoder rejects an invalid secret',
    'secret'
  );
  throws(() => qr.encodeChallenge({ lrn: LRN, nonce: 'zzzz' }), 'encodeChallenge rejects a non-hex nonce', 'nonce');
  throws(() => qr.decodePayload('https://example.com/x'), 'kiosk decoder rejects a foreign URL', 'aura');
  throws(
    () => qr.decodePayload('aura://c?v=1&lrn=' + LRN + '&nonce=zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz'),
    'kiosk decoder rejects a malformed nonce',
    'nonce'
  );
  throws(
    () => qr.decodePayload('aura://r?v=1&lrn=' + LRN + '&resp=deadbeef'),
    'kiosk decoder rejects a short response',
    'resp'
  );
  throws(
    () => qr.decodePayload('aura://e?v=99&lrn=' + LRN + '&name=a&section=am&secret=' + SECRET),
    'kiosk decoder rejects an unsupported version',
    'version'
  );
  check('verifyResponse returns false, never throws, on a bad secret', (() => {
    try { return qr.verifyResponse('not-base32!', qr.generateNonce(), 'deadbeefdeadbeef') === false; }
    catch { return false; }
  })());
}

// ------------------------------------------------ isValidSecret regression
console.log('\n=== isValidSecret regression (same bug class as the phone) ===\n');
{
  check('isValidSecret rejects undefined', !qr.isValidSecret(undefined));
  check('isValidSecret rejects null', !qr.isValidSecret(null));
  check('isValidSecret rejects NaN', !qr.isValidSecret(NaN));
  check('isValidSecret rejects the string "undefined"', !qr.isValidSecret('undefined'));
  check('isValidSecret accepts the RFC 6238 seed length (16 chars)', qr.isValidSecret('GEZDGNBVGY3TQOJQ'));
}

// ------------------------------------------------------ timing-safe compare
console.log('\n=== timing-safe comparison ===\n');
{
  check('equal hex compares true', qr.timingSafeEqualHex('abc123', 'abc123'));
  check('differing last char compares false', !qr.timingSafeEqualHex('abc123', 'abc124'));
  check('different length compares false', !qr.timingSafeEqualHex('abc', 'abcd'));
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) {
  console.log('\nFAILURES:');
  for (const f of failures) console.log(`  - ${f}`);
}
process.exit(failed === 0 ? 0 : 1);
