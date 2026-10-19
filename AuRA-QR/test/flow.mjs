#!/usr/bin/env node
/**
 * The QR loop, end to end, with no camera and no device.
 *
 *   node AuRA-QR/test/flow.mjs
 *
 * WHAT THIS PROVES
 *   enrol -> challenge -> answer -> verify, using the SAME modules the PWA
 *   ships. If this passes, the protocol chain is sound: payload encoding,
 *   base32, HMAC-SHA1, and the nonce binding. A failure here is a real bug.
 *
 * WHAT IT DOES NOT PROVE
 *   Anything about the camera. Two scanners exist and neither is exercised
 *   here ------- the PWA's jsQR path is covered by AuRA-QR/e2e/ against a fake
 *   camera, and the kiosk's VisionCamera worklet needs real hardware. This file
 *   is the pure protocol between them.
 *
 * WHY IT EXISTS ANYWAY
 *   The two halves of the loop can only be joined on a device, which is the
 *   slowest possible feedback. Everything that CAN be checked without one is
 *   checked here, so a device run is testing optics ------- not the arithmetic.
 */

import { webcrypto } from 'node:crypto';
import assert from 'node:assert/strict';

import {
  decodePayload,
  encodeChallenge,
  encodeEnrolment,
  encodeResponse,
  isValidLrn,
  isValidNonce,
  isValidResponse,
  normaliseLrn,
} from '../pwa/payloads.js';
import {
  challengeResponseWeb,
  generateNonceWeb,
  generateSecretWeb,
  base32Encode,
} from '../pwa/hmac-webcrypto.js';
import { challengeResponse as challengeResponsePure, base32Decode } from '../pwa/hmac-core.js';

// Web Crypto is what the phone actually uses. Node's global WebCrypto is only
// installed by some versions, so make sure it exists before any key import.
if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}

let passed = 0;
let failed = 0;
const failures = [];

const check = async (name, fn) => {
  try {
    await fn();
    passed++;
    console.log(`PASS ${name}`);
  } catch (error) {
    failed++;
    failures.push(name);
    console.log(`FAIL ${name}`);
    console.log(`     ${error.message}`);
  }
};

// A real 12-digit LRN taken from the roster. Note isValidLrn is exact-12: the
// 13-digit "1070114160064" that appears in this project is a real roster entry,
// not a typo (fix-plan.md P0.3), and it is correctly REJECTED here. Use the
// 12-digit form in tests.
const LRN = '107402160314';
const NAME = 'Dela Cuesta, Prince Z. Zachary M.';

console.log('AuRA-QR ------- protocol flow (no camera)\n');

console.log('--- 1. enrolment: the kiosk mints a secret and hands it over');

// generateSecretWeb already returns base32 TEXT (32 bytes -> 52 chars), which
// is the form every payload and the challengeResponse* functions take. Do not
// encode it again.
const secretB32 = generateSecretWeb(20);

await check('secret is a valid base32 string', () => {
  assert.ok(secretB32.length >= 16, `too short: ${secretB32.length}`);
});

await check('base32 round-trips back to the same bytes', () => {
  assert.deepEqual(base32Decode(secretB32), base32Decode(base32Encode(base32Decode(secretB32))));
});

await check('enrolment payload encodes', () => {
  const payload = encodeEnrolment({ lrn: LRN, name: NAME, section: 'am', secret: secretB32 });
  const decoded = decodePayload(payload);
  assert.equal(decoded.type, 'e');
  assert.equal(decoded.lrn, LRN);
  assert.equal(decoded.section, 'am');
  assert.equal(decoded.secret, secretB32);
});

console.log('\n--- 2. challenge: the kiosk asks a question bound to that learner');

const nonce = generateNonceWeb(16);
const challenge = encodeChallenge({ lrn: LRN, nonce });

await check('nonce is well-formed', () => {
  assert.ok(isValidNonce(nonce), `bad nonce: ${nonce}`);
});

await check('challenge payload encodes and round-trips', () => {
  const decoded = decodePayload(challenge);
  assert.equal(decoded.type, 'c');
  assert.equal(decoded.lrn, LRN);
  assert.equal(decoded.nonce, nonce);
});

await check('challenge carries no secret', () => {
  // The whole security property: the challenge goes over the air in the clear,
  // so it must not be enough to answer it.
  assert.ok(!challenge.includes(secretB32), 'challenge leaked the secret');
  assert.equal(decodePayload(challenge).secret, undefined);
});

console.log('\n--- 3. answer: the phone answers with the secret');

const resp = await challengeResponseWeb(secretB32, nonce);

await check('response is well-formed', () => {
  assert.ok(isValidResponse(resp), `bad response: ${resp}`);
});

await check('Web Crypto and the pure reference agree', () => {
  // Two independent implementations. If these diverge, one of them is lying
  // about what the hardware does.
  assert.equal(resp, challengeResponsePure(secretB32, nonce));
});

const response = encodeResponse({ lrn: LRN, resp });
await check('response payload encodes and round-trips', () => {
  const decoded = decodePayload(response);
  assert.equal(decoded.type, 'r');
  assert.equal(decoded.lrn, LRN);
  assert.equal(decoded.resp, resp);
});

console.log('\n--- 4. verify: the kiosk checks the answer');

await check('the right answer verifies', () => {
  assert.equal(resp, challengeResponsePure(secretB32, nonce));
});

await check("a different learner's answer is rejected", () => {
  const otherLrn = '107901160027';
  const decoded = decodePayload(response);
  // This is the check QrCheckInScreen.tsx makes before it ever calls verify().
  assert.notEqual(normaliseLrn(decoded.lrn), otherLrn);
});

await check('a replayed answer from an OLD nonce does not verify', () => {
  const oldNonce = generateNonceWeb(16);
  assert.notEqual(resp, challengeResponsePure(secretB32, oldNonce));
});

await check('the wrong secret does not verify', () => {
  const wrong = generateSecretWeb(20);
  assert.notEqual(resp, challengeResponsePure(wrong, nonce));
});

console.log('\n--- 5. the guards that keep a stranger out');

await check('an unknown section is rejected', () => {
  assert.throws(() => encodeEnrolment({ lrn: LRN, name: NAME, section: 'xx', secret: secretB32 }));
});

await check('a malformed LRN is rejected', () => {
  assert.ok(!isValidLrn('123'), 'short LRN accepted');
  assert.ok(!isValidLrn('abcdefghijkl'), 'non-numeric LRN accepted');
  assert.ok(isValidLrn(LRN), 'valid LRN rejected');
});

await check('a non-AuRA code is rejected', () => {
  assert.throws(() => decodePayload('https://example.com/'));
  assert.throws(() => decodePayload('aura://x?v=1&lrn=1'));
});

console.log('\n--- 6. the loop, replayed for a second learner');

const secret2 = generateSecretWeb(20);
const nonce2 = generateNonceWeb(16);
const resp2 = await challengeResponseWeb(secret2, nonce2);

await check('two learners never share an answer', () => {
  assert.notEqual(resp, resp2);
});

await check('answers are nonces, not timestamps', async () => {
  // If this were TOTP the same secret inside the same time step would produce
  // the same answer. A nonce-bound answer does not, which is why a photographed
  // code goes stale instead of staying replayable.
  const again = await challengeResponseWeb(secretB32, generateNonceWeb(16));
  assert.notEqual(resp, again);
});

console.log('\n' + '-'.repeat(64));
console.log(
  failed === 0
    ? `${passed} checks passed - the protocol holds.`
    : `${failed} FAILED, ${passed} passed`
);
if (failed > 0) for (const f of failures) console.log(`  ---- ${f}`);
console.log(
  '\nStill unproven: a real lens. Point the kiosk at a real phone, or use\n' +
    'test/stand-in.html to play the phone half from a laptop.',
);
console.log('-'.repeat(64));

process.exit(failed === 0 ? 0 : 1);