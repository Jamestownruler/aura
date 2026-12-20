// Bench QR factor - payload schemas and crypto primitives.
//
//   node --import ../tests/register-ts.mjs tests/qr-parity.mjs
//
// The wire format is a contract with the PHONE, so the round trips here go
// through the phone's OWN decoder (AuRA-QR/pwa/payloads.js) rather than a
// second copy of the kiosk's. A kiosk that encoded a payload only it could
// read would pass a self-consistent test and then fail every real student.
//
// This mirrors the native suite (kikodector-master/tests/qr-factor.test.js)
// for the subset the bench actually ships.

import * as qr from '../src/features/biometrics/qr/qrPayloads.ts';
import { challengeResponse, base32Decode } from '../src/features/biometrics/qr/hmacSha1.ts';
import {
  decodePayload as phoneDecode,
  encodeResponse as phoneEncodeResponse,
} from '../../../AuRA-QR/pwa/payloads.js';
import { base32Decode as phoneBase32Decode } from '../../../AuRA-QR/pwa/hmac-core.js';

let passed = 0;
let failed = 0;

const check = (name, condition, detail = '') => {
  if (condition) {
    passed++;
    console.log(`PASS ${name}${detail ? ` - ${detail}` : ''}`);
  } else {
    failed++;
    console.log(`FAIL ${name}${detail ? ` - ${detail}` : ''}`);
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

// ------------------------------------------------------- secret generation
console.log('\n=== secret generation ===\n');
{
  const secret = qr.generateSecret();
  check('generateSecret returns 32 Base32 chars', /^[A-Z2-7]{32}$/.test(secret), secret);
  check('generateSecret output is a valid secret', qr.isValidSecret(secret));
  check('generateSecret decodes to 20 bytes', base32Decode(secret).length === 20);
  check('the PHONE decodes the same secret', phoneBase32Decode(secret).length === 20);
  check('two generated secrets differ', qr.generateSecret() !== qr.generateSecret());
  check('nonce is 32 hex chars', /^[0-9a-f]{32}$/.test(qr.generateNonce()));
}

// ------------------------------------------------------------- validation
console.log('\n=== validation ===\n');
{
  check('normaliseLrn strips non-digits', qr.normaliseLrn('107-901 160027') === LRN);
  check('isValidLrn accepts 12 digits', qr.isValidLrn(LRN));
  check('isValidLrn rejects 11 digits', !qr.isValidLrn('10790116002'));
  check('isValidSecret rejects undefined', !qr.isValidSecret(undefined));
  check('isValidSecret rejects a short key', !qr.isValidSecret('GEZDGNBV'));
  check('isValidSecret accepts 16+ Base32', qr.isValidSecret('GEZDGNBVGY3TQOJQ'));
  check('isValidNonce case-insensitive', qr.isValidNonce('A'.repeat(32)));
  check('isValidResponse needs 16 hex', qr.isValidResponse('0123456789abcdef') && !qr.isValidResponse('0123'));
}

// --------------------------------------------------------- enrolment payload
console.log('\n=== enrolment payload ===\n');
{
  const secret = qr.generateSecret();
  const payload = qr.encodeEnrolment({ lrn: '107-901-160027', name: 'Santos, Ana', section: 'am', secret });
  check('enrolment starts with the scheme', payload.startsWith('aura://e?v=1&'));

  const decoded = phoneDecode(payload);
  check('the PHONE decodes the enrolment', decoded.type === 'e');
  check('LRN is normalised in the payload', decoded.lrn === LRN, String(decoded.lrn));
  check('name survives the round trip', decoded.name === 'Santos, Ana');
  check('section survives the round trip', decoded.section === 'am');
  check('secret survives the round trip', decoded.secret === secret);

  throws(
    () => qr.encodeEnrolment({ lrn: LRN, name: 'X', section: 'noon', secret }),
    'encodeEnrolment rejects an unknown section',
    'section must be one of'
  );
  throws(
    () => qr.encodeEnrolment({ lrn: LRN, name: 'X', section: 'pm', secret: 'short' }),
    'encodeEnrolment rejects a short secret',
    'not valid Base32'
  );
}

// --------------------------------------------------------- challenge payload
console.log('\n=== challenge payload ===\n');
{
  const nonce = qr.generateNonce();
  const payload = qr.encodeChallenge({ lrn: LRN, nonce });
  const decoded = phoneDecode(payload);
  check('the PHONE decodes the challenge', decoded.type === 'c');
  check('challenge LRN is normalised', decoded.lrn === LRN);
  check('challenge carries the nonce', decoded.nonce === nonce);
  check('challenge never carries a secret', !payload.includes('secret'));
  throws(() => qr.encodeChallenge({ lrn: LRN, nonce: 'xyz' }), 'encodeChallenge rejects a bad nonce', '32 hex');
}

// ---------------------------------------------------------- response verify
console.log('\n=== response verify ===\n');
{
  const secret = qr.generateSecret();
  const nonce = qr.generateNonce();
  const resp = challengeResponse(secret, nonce);

  check('response is 16 hex chars', /^[0-9a-f]{16}$/.test(resp), resp);
  check('verifyResponse accepts the matching response', qr.verifyResponse(secret, nonce, resp));
  check('verifyResponse is case-insensitive', qr.verifyResponse(secret, nonce, resp.toUpperCase()));
  check('verifyResponse rejects a different nonce', !qr.verifyResponse(secret, qr.generateNonce(), resp));
  check('verifyResponse rejects a different secret', !qr.verifyResponse(qr.generateSecret(), nonce, resp));
  check('verifyResponse rejects a tampered response', !qr.verifyResponse(secret, nonce, '0'.repeat(16)));
  check('verifyResponse rejects a malformed secret', !qr.verifyResponse('not-base32', nonce, resp));

  // The phone's own response encoder must agree with the kiosk decoder.
  const phonePayload = phoneEncodeResponse({ lrn: LRN, resp });
  const decoded = qr.decodePayload(phonePayload);
  check('kiosk decodes the PHONE response payload', decoded.type === 'r' && decoded.resp === resp);

  const challengePayload = qr.encodeChallenge({ lrn: LRN, nonce });
  const challengeDecoded = qr.decodePayload(challengePayload);
  check('kiosk round-trips its own challenge', challengeDecoded.nonce === nonce);
}

// ------------------------------------------------------------ decode refusals
console.log('\n=== decode refusals ===\n');
{
  throws(() => qr.decodePayload('not a payload'), 'decodePayload rejects a non-AuRA string', 'not an aura payload');
  throws(() => qr.decodePayload(`aura://x?v=1&lrn=${LRN}`), 'decodePayload rejects an unknown type', 'unknown payload type');
  throws(() => qr.decodePayload(`aura://r?v=2&lrn=${LRN}&resp=0123456789abcdef`), 'decodePayload rejects a wrong version', 'unsupported version');
  throws(() => qr.decodePayload(`aura://r?v=1&lrn=${LRN}`), 'decodePayload rejects a response with no resp', '16 hex');
  throws(
    () => qr.decodePayload(`aura://r?v=1&lrn=${LRN}&resp=zz`),
    'decodePayload rejects a bad response field',
    '16 hex'
  );
  throws(() => qr.decodePayload('x'.repeat(qr.MAX_PAYLOAD_CHARS + 1)), 'decodePayload rejects absurd input', 'too long');
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
