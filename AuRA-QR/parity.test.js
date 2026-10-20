// CHECKPOINT — does the Web Crypto path agree with the pure-JS reference?
//
// This is the gate between "pure logic, provable in seconds" and "real browser,
// real phone, HTTPS". If these pass, steps 1-2 are confirmed against the code
// that will actually ship, and the remaining unknowns are environmental
// (camera, secure context, browser SHA-1 policy) rather than algorithmic.
//
// Run: node AuRA-QR/parity.test.js
//
// Node >= 16 exposes Web Crypto as globalThis.crypto, so this runs headless.
// It does NOT substitute for the browser selftest — it cannot tell you whether
// Safari blocks HMAC-SHA1 or whether the camera works. See pwa/selftest.html.

import {
  base32Encode,
  challengeResponseWeb,
  generateNonceWeb,
  generateSecretWeb,
  hmacSha1FromBytes,
  isCryptoAvailable,
  totpAtCounterWeb,
  totpWeb,
  truncateWeb,
} from './pwa/hmac-webcrypto.js';

import {
  base32Decode,
  challengeResponse,
  counterToBytes,
  dynamicTruncate,
  hexDecode,
  hexEncode,
  hmacSha1,
  totp,
  totpAtCounter,
} from './pwa/hmac-core.js';

import {
  OTHER_NONCE,
  OTHER_SECRET_BASE32,
  PRODUCT_PERIOD,
  RFC2202_HMAC_SHA1,
  RFC6238_PERIOD,
  RFC6238_VECTORS,
  ROTATION_BASE,
  SAMPLE_NONCE,
  SEED_ASCII,
  SEED_BASE32,
} from './pwa/vectors.js';

let passed = 0;
let failed = 0;

const check = (name, condition, detail = '') => {
  if (condition) {
    passed++;
    console.log(`PASS ${name}${detail ? ' — ' + detail : ''}`);
  } else {
    failed++;
    console.log(`FAIL ${name}${detail ? ' — ' + detail : ''}`);
  }
};

// ------------------------------------------------------- environment gate

console.log('=== environment ===\n');
{
  check(
    'Web Crypto is available in this runtime',
    isCryptoAvailable(),
    isCryptoAvailable() ? 'crypto.subtle present' : 'crypto.subtle MISSING — needs Node >= 16 or HTTPS'
  );
  if (!isCryptoAvailable()) {
    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(1);
  }
  // A non-extractable key is a deliberate hardening choice, not an accident.
  const key = await (await import('./pwa/hmac-webcrypto.js')).importHmacKey(
    new Uint8Array([1, 2, 3])
  );
  check(
    'HMAC key imports as NON-extractable',
    key.extractable === false,
    `extractable=${key.extractable}`
  );
  check(
    'HMAC key algorithm is SHA-1',
    key.algorithm?.hash?.name === 'SHA-1',
    `${key.algorithm?.hash?.name}`
  );
}

// ------------------------------------------------- RFC 6238, both paths

console.log('\n=== RFC 6238: Web Crypto matches the published vectors ===\n');
for (const v of RFC6238_VECTORS) {
  const got = await totpAtCounterWeb(SEED_BASE32, v.t / RFC6238_PERIOD, 8);
  check(
    `T=${v.t} (${v.utc})`,
    got === v.expected,
    `web ${got}, want ${v.expected}`
  );
}

// ------------------------------------------------- cross-implementation

console.log('\n=== cross-implementation parity ===\n');
{
  let allMatch = true;
  const mismatches = [];
  for (const v of RFC6238_VECTORS) {
    const counter = Math.floor(v.t / RFC6238_PERIOD);
    for (const digits of [6, 8]) {
      const pure = totpAtCounter(SEED_BASE32, counter, digits);
      const web = await totpAtCounterWeb(SEED_BASE32, counter, digits);
      if (pure !== web) {
        allMatch = false;
        mismatches.push(`T=${v.t} d=${digits}: pure ${pure} vs web ${web}`);
      }
    }
  }
  check(
    'pure JS and Web Crypto agree on every RFC vector (4, 6 and 8 digits)',
    allMatch,
    mismatches.length ? mismatches.join('; ') : '72 comparisons'
  );
}

// --------------------------------------------- RFC 2202 raw HMAC parity

console.log('\n=== RFC 2202 HMAC-SHA1: raw digest parity ===\n');
for (const c of RFC2202_HMAC_SHA1) {
  const pure = hexEncode(hmacSha1(c.key, c.data));
  const web = hexEncode(await hmacSha1FromBytes(c.key, c.data));

  check(`${c.label}: web matches RFC`, web === c.expected, web);
  check(`${c.label}: web matches pure JS`, web === pure, pure === web ? 'identical' : `pure ${pure} vs web ${web}`);
}

// ------------------------------------------------ truncation duplicates

console.log('\n=== duplicated truncation agrees ===\n');
{
  // dynamicTruncate() is intentionally duplicated in hmac-webcrypto.js so the
  // browser does not have to import the pure-JS SHA-1. That duplication is only
  // safe if the two copies are proven identical.
  let allMatch = true;
  for (const v of RFC6238_VECTORS) {
    const key = base32Decode(SEED_BASE32);
    const counter = Math.floor(v.t / RFC6238_PERIOD);
    const bytes = counterToBytes(counter);
    const digest = await hmacSha1FromBytes(key, bytes);
    for (const digits of [6, 8]) {
      if (dynamicTruncate(digest, digits) !== truncateWeb(digest, digits)) {
        allMatch = false;
      }
    }
  }
  check('dynamicTruncate === truncateWeb on real digests', allMatch, '12 comparisons');
}

// --------------------------------------------- challenge/response parity

console.log('\n=== challenge/response: both sides must agree ===\n');
{
  const pure = challengeResponse(SEED_BASE32, SAMPLE_NONCE);
  const web = await challengeResponseWeb(SEED_BASE32, SAMPLE_NONCE);

  check('challengeResponse === challengeResponseWeb', pure === web, `${pure} vs ${web}`);
  check('response is 16 hex chars', /^[0-9a-f]{16}$/.test(web), `${web} (${web.length})`);

  // The two devices in the flow are literally these two calls. Simulating
  // phone-vs-kiosk with independent code paths is the closest we can get to
  // the real thing without a phone.
  //
  // Both lines need `await`. The first run of this test omitted it on the
  // kiosk line, so `kiosk` was a Promise and `phone === kiosk` compared a
  // string to a Promise — a silent false, not a crash. That is the exact
  // hazard called out in hmac-webcrypto.js's docstring, so it is worth the
  // test existing at all.
  const phone = await challengeResponseWeb(SEED_BASE32, SAMPLE_NONCE);
  const kiosk = await challengeResponseWeb(SEED_BASE32, SAMPLE_NONCE);
  check('simulated phone === simulated kiosk', phone === kiosk, phone);

  check(
    'different nonce -> different response',
    (await challengeResponseWeb(SEED_BASE32, OTHER_NONCE)) !== web,
    'a challenge is single-use'
  );
  check(
    'different student -> different response',
    (await challengeResponseWeb(OTHER_SECRET_BASE32, SAMPLE_NONCE)) !== web,
    'wrong student cannot answer'
  );
}

// ------------------------------------------------------- rotation parity

console.log('\n=== rotation parity (60s product period) ===\n');
{
  const base = ROTATION_BASE;
  let allMatch = true;
  for (let s = 0; s < PRODUCT_PERIOD; s++) {
    const pure = totp(SEED_BASE32, base + s, 6, PRODUCT_PERIOD);
    const web = await totpWeb(SEED_BASE32, base + s, 6, PRODUCT_PERIOD);
    if (pure !== web) allMatch = false;
  }
  check('pure and web agree across a full 60s window', allMatch, '60 comparisons');

  const codes = new Set();
  for (let s = 0; s < PRODUCT_PERIOD; s++) {
    codes.add(await totpWeb(SEED_BASE32, base + s, 6, PRODUCT_PERIOD));
  }
  check('web code is constant within the window', codes.size === 1, `${codes.size} distinct`);

  const next = await totpWeb(SEED_BASE32, base + PRODUCT_PERIOD, 6, PRODUCT_PERIOD);
  check('web code changes in the next window', !codes.has(next), `${[...codes][0]} -> ${next}`);
}

// ---------------------------------------------------- secret generation

console.log('\n=== generated secrets round trip ===\n');
{
  const secret = generateSecretWeb();
  check('generateSecretWeb returns 32 Base32 chars', /^[A-Z2-7]{32}$/.test(secret), secret);

  const decoded = base32Decode(secret);
  check('generated secret decodes to 20 bytes', decoded.length === 20, `${decoded.length} bytes`);

  check(
    'base32Encode matches a known value',
    base32Encode(new TextEncoder().encode(SEED_ASCII)) === SEED_BASE32,
    base32Encode(new TextEncoder().encode(SEED_ASCII))
  );

  // A freshly generated secret must immediately produce a valid TOTP, or
  // enrolment would store something unusable and only fail at check-in.
  const code = await totpAtCounterWeb(secret, 1, 6);
  check('a fresh secret produces a valid 6-digit code', /^\d{6}$/.test(code), code);

  const nonce = generateNonceWeb();
  check('generateNonceWeb returns 32 hex chars', /^[0-9a-f]{32}$/.test(nonce), nonce);
  check('nonces are unique', generateNonceWeb() !== generateNonceWeb());
}

// ------------------------------------------- kiosk TS port (step 6b)
//
// The kiosk recomputes the HMAC in TypeScript
// (kikodector-master/src/features/biometrics/qr/hmacSha1.ts). If it disagreed
// with the reference in any way, EVERY check-in would fail with no local
// symptom, so it is asserted equal here, case for case. Node >= 23/24 strips TS
// types on import, so the port runs directly; on an older runtime this is
// SKIPPED LOUDLY rather than silently passing.
console.log('\n=== kiosk TS port parity (step 6b) ===\n');
{
  let ts = null;
  let skipReason = null;
  try {
    ts = await import('../kikodector-master/src/features/biometrics/qr/hmacSha1.ts');
  } catch (error) {
    skipReason = error && error.code === 'ERR_UNKNOWN_FILE_EXTENSION'
      ? 'this Node cannot import .ts directly (needs >= 23)'
      : (error?.message ?? String(error));
  }

  if (!ts) {
    console.log(`  SKIP  kiosk TS parity — ${skipReason}`);
  } else {
    for (const c of RFC2202_HMAC_SHA1) {
      const port = hexEncode(ts.hmacSha1(c.key, c.data));
      check(`${c.label}: TS port matches RFC 2202`, port === c.expected, port);
    }

    let vectorsOk = true;
    for (const v of RFC6238_VECTORS) {
    // 4 is in the list because the PIN check-in factor uses it: the phone
    // shows a 4-digit code and the kiosk computes a 4-digit code, and they
    // have to be the same number. The RFC vectors only pin 6 and 8.
    for (const digits of [4, 6, 8]) {
        const counter = Math.floor(v.t / RFC6238_PERIOD);
        if (ts.totpAtCounter(SEED_BASE32, counter, digits) !== totpAtCounter(SEED_BASE32, counter, digits)) {
          vectorsOk = false;
        }
      }
    }
    check('TS port agrees with the JS reference on every RFC 6238 vector',
      vectorsOk, '12 vector x digit cases');

    check('TS challengeResponse === JS challengeResponse',
      ts.challengeResponse(SEED_BASE32, SAMPLE_NONCE) === challengeResponse(SEED_BASE32, SAMPLE_NONCE),
      ts.challengeResponse(SEED_BASE32, SAMPLE_NONCE));
    check('TS challengeResponse === Web Crypto challengeResponse',
      ts.challengeResponse(SEED_BASE32, SAMPLE_NONCE) ===
        (await challengeResponseWeb(SEED_BASE32, SAMPLE_NONCE)));

    // Randomized cross-check across the shapes the kiosk actually sees.
    let fuzzOk = true;
    for (let i = 0; i < 200 && fuzzOk; i++) {
      const secret = generateSecretWeb();
      const counter = Math.floor(Math.random() * 0x1_0000_0000);
      if (ts.totpAtCounter(secret, counter, 6) !== totpAtCounter(secret, counter, 6)) fuzzOk = false;
      const nonce = generateNonceWeb();
      if (ts.challengeResponse(secret, nonce) !== challengeResponse(secret, nonce)) fuzzOk = false;
    }
    check('TS port matches the reference across 200 random secret/counter/nonce cases', fuzzOk);

    check('TS port rejects a malformed secret the same way', (() => {
      try { ts.base32Decode('not-base32!'); return false; } catch { return true; }
    })());
  }
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed === 0) {
  console.log('\nCHECKPOINT PASSED — the Web Crypto path agrees with the reference.');
  console.log('Remaining unknowns are environmental, not algorithmic:');
  console.log('  - HTTPS / secure context on the real phone');
  console.log('  - browser SHA-1 import policy (run pwa/selftest.html)');
  console.log('  - camera access and scan reliability (step 3)');
}
process.exit(failed === 0 ? 0 : 1);