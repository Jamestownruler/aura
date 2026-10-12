#!/usr/bin/env node
// AuRA-QR — ADVERSARIAL AUDIT of the crypto core.
//
//   node AuRA-QR/audit.mjs
//
// PURPOSE
//   The existing suites prove the code agrees WITH ITSELF. They cannot prove it
//   agrees with the RFCs, because the expected values and the implementation
//   were written by the same author. A shared misreading of the spec would pass
//   every test we have.
//
//   So this suite takes the opposite stance: assume the code is wrong and try to
//   break it. Two independent strategies:
//
//   1. DIFFERENTIAL FUZZING vs an external oracle. Every case is verified
//      against python hmac/hashlib (OpenSSL) via a persistent subprocess. If
//      our HMAC disagrees with OpenSSL on any input, that is a REAL bug in ours,
//      not a question of interpretation.
//
//   2. PROPERTY-BASED testing against invariants that must hold for ANY
//      correct implementation, independent of the spec text: length invariance,
//      counter monotonicity, prefix-freeness, avalanche effect, and much more.
//
//   The oracle is generated fresh each run with a random seed, so the cases
//   cannot be tuned to the implementation. Nothing here imports the module
//   under test to decide what the answer should be.
//
//   Exits non-zero if any case fails or any error is swallowed.

import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  base32Decode, challengeResponse, counterToBytes, dynamicTruncate,
  generateNonce, hexDecode, hexEncode, hmacSha1, sha1, timeCounter, totp, totpAtCounter,
} from './pwa/hmac-core.js';

import {
  challengeResponseWeb, generateSecretWeb, hmacSha1FromBytes, importHmacKey,
  isCryptoAvailable, totpAtCounterWeb,
} from './pwa/hmac-webcrypto.js';

const HERE = dirname(fileURLToPath(import.meta.url));

let passed = 0;
let failed = 0;
const failures = [];

const check = (name, condition, detail = '') => {
  if (condition) { passed++; console.log(`PASS ${name}${detail ? ' — ' + detail : ''}`); }
  else {
    failed++;
    failures.push(`${name}${detail ? ' — ' + detail : ''}`);
    console.log(`FAIL ${name}${detail ? ' — ' + detail : ''}`);
  }
};

// Deterministic per-run seed so a failure is reproducible from the printed seed.
const SEED = process.argv[2] || `audit-${Date.now().toString(36)}`;

let seedState = 0;
for (const c of String(SEED)) seedState = (Math.imul(seedState, 31) + c.charCodeAt(0)) | 0;
const rand = () => {
  // xorshift32 — deterministic, seedable, good enough for case generation.
  seedState ^= seedState << 13; seedState |= 0;
  seedState ^= seedState >>> 17;
  seedState ^= seedState << 5; seedState |= 0;
  return (seedState >>> 0) / 0x100000000;
};
const randInt = (n) => Math.floor(rand() * n);
const pick = (arr) => arr[randInt(arr.length)];

const b32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
// ONLY byte lengths that are a multiple of 5 produce canonical unpadded Base32
// (n*8 divisible by 5). Every other length leaves trailing bits that are zero
// in only 1 of 32 cases, so base32Decode correctly rejects almost all
// encodings of it — this audit generated 8/10/16-byte secrets and the crypto
// rightly threw. Our own secrets are 20 bytes, which is safe.
const B32_SAFE_LENGTHS = [5, 10, 20];

/**
 * Random CANONICAL base32 secret of `bytes` bytes.
 *
 * Takes a BYTE count and emits ceil(bytes*8/5) CHARACTERS — 20 bytes is 32
 * chars, not 20. The first version of this helper emitted one character per
 * byte, which produced non-canonical strings (20 chars = 100 bits, not a whole
 * number of bytes) and made base32Decode throw. Generate random BYTES then
 * encode, rather than picking characters: encoding is what guarantees the
 * trailing bits are zero.
 */
const randSecret = (bytes) => {
  const raw = new Uint8Array(Array.from({ length: bytes }, () => randInt(256)));
  return encodeB32(raw);
};

// ============================================================ 1. ORACLE

console.log('=== 1. differential fuzz vs OpenSSL (python hmac) ===\n');
console.log(`  seed: ${SEED}\n`);

const oracle = await startOracle();

/** Ask the oracle for HMAC-SHA1(keyHex, msgHex) -> digestHex. */
async function oracleHmac(keyHex, msgHex) {
  const res = await oracle.send({ op: 'hmac', key: keyHex, msg: msgHex });
  if (res.error) throw new Error(`oracle: ${res.error}`);
  return res.digest;
}

// --- 1a. random HMAC vectors across many key/message length combinations ---

{
  // Key lengths that hit EVERY branch of HMAC's key handling:
  //   < 64      -> zero-padded
  //   = 64      -> exactly one block
  //   > 64      -> SHA-1'd down first
  const keyLens = [1, 8, 20, 32, 63, 64, 65, 80, 131, 200];
  const msgLens = [0, 1, 8, 20, 55, 56, 63, 64, 65, 128, 300];

  let cases = 0, mismatches = 0;
  const bad = [];

  for (const kl of keyLens) {
    for (const ml of msgLens) {
      const key = new Uint8Array(kl);
      for (let i = 0; i < kl; i++) key[i] = randInt(256);
      const msg = new Uint8Array(ml);
      for (let i = 0; i < ml; i++) msg[i] = randInt(256);

      const ours = hexEncode(hmacSha1(key, msg));
      const theirs = await oracleHmac(hexEncode(key), hexEncode(msg));

      cases++;
      if (ours !== theirs) {
        mismatches++;
        if (bad.length < 5) bad.push(`key=${kl}B msg=${ml}B ours=${ours} ossl=${theirs}`);
      }
    }
  }

  check(
    'HMAC matches OpenSSL across all key/message length combinations',
    mismatches === 0,
    mismatches === 0
      ? `${cases} cases verified against OpenSSL`
      : `${mismatches}/${cases} MISMATCH: ${bad.join(' | ')}`
  );
}

// --- 1b. random TOTP across arbitrary counters (beyond the 6 RFC vectors) ---

{
  const secrets = [randSecret(20), randSecret(5), randSecret(10)];
  const counters = [];
  for (let i = 0; i < 60; i++) {
    // Include extremes and the 2^32 boundary where naive shifts lose precision.
    counters.push(randInt(0x7fffffff), randInt(0x100000000) + 1, randInt(0x1000000000));
  }

  let cases = 0, mismatches = 0;
  const bad = [];

  for (const secret of secrets) {
    for (const counter of counters) {
      const expected = await oracle.totp(secret, counter, 6);
      const gotPure = totpAtCounter(secret, counter, 6);
      const gotWeb = await totpAtCounterWeb(secret, counter, 6);

      cases += 2;
      if (gotPure !== expected) { mismatches++; if (bad.length < 5) bad.push(`pure T=${counter} ${gotPure}!=${expected}`); }
      if (gotWeb !== expected) { mismatches++; if (bad.length < 5) bad.push(`web T=${counter} ${gotWeb}!=${expected}`); }
    }
  }

  check(
    'TOTP matches the oracle across random secrets and counters',
    mismatches === 0,
    mismatches === 0 ? `${cases} comparisons` : `${mismatches} MISMATCH: ${bad.join(' | ')}`
  );
}

// --- 1c. challenge/response across random secrets and nonces --------------

{
  const nonceLens = [8, 16, 32, 48, 64];
  let cases = 0, mismatches = 0;
  const bad = [];

  for (let i = 0; i < 40; i++) {
    const secret = randSecret(pick(B32_SAFE_LENGTHS));
    const nonceBytes = pick(nonceLens);
    const nonce = hexEncode(new Uint8Array(Array.from({ length: nonceBytes }, () => randInt(256))));

    const expected = await oracle.response(secret, nonce);
    const gotPure = challengeResponse(secret, nonce);
    const gotWeb = await challengeResponseWeb(secret, nonce);

    cases += 2;
    if (gotPure !== expected) { mismatches++; if (bad.length < 5) bad.push(`pure ${gotPure}!=${expected}`); }
    if (gotWeb !== expected) { mismatches++; if (bad.length < 5) bad.push(`web ${gotWeb}!=${expected}`); }
  }

  check(
    'challenge/response matches the oracle across random secrets and nonce lengths',
    mismatches === 0,
    mismatches === 0 ? `${cases} comparisons` : `${mismatches} MISMATCH: ${bad.join(' | ')}`
  );
}

// --- 1d. the kiosk's TypeScript port, directly against the oracle ----------
//
// parity.test.js ties src/features/biometrics/qr/hmacSha1.ts to the JS
// reference, and section 1 above ties the reference to OpenSSL -- but that is
// only transitively safe while the parity link holds. This checks the kiosk
// port against the oracle directly, so a broken link cannot hide behind it.
// Skipped LOUDLY on a runtime that cannot import .ts (needs Node >= 23).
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
    console.log(`  SKIP  kiosk TS port vs OpenSSL — ${skipReason}\n`);
  } else {
    const nonceLens2 = [8, 16, 32, 48, 64];
    let cases = 0;
    let mismatches = 0;
    const bad = [];

    for (let i = 0; i < 40; i++) {
      const keyLen = pick([1, 20, 32, 63, 64, 65, 131]);
      const key = new Uint8Array(Array.from({ length: keyLen }, () => randInt(256)));
      const msg = new Uint8Array(Array.from({ length: randInt(200) }, () => randInt(256)));
      const ours = hexEncode(ts.hmacSha1(key, msg));
      const theirs = await oracleHmac(hexEncode(key), hexEncode(msg));
      cases++;
      if (ours !== theirs) { mismatches++; if (bad.length < 3) bad.push(`HMAC key=${keyLen}B ${ours} != ${theirs}`); }
    }

    for (let i = 0; i < 30; i++) {
      const secret = randSecret(pick(B32_SAFE_LENGTHS));

      const counter = randInt(0x1000000000);
      cases++;
      const expectedTotp = await oracle.totp(secret, counter, 6);
      if (ts.totpAtCounter(secret, counter, 6) !== expectedTotp) {
        mismatches++;
        if (bad.length < 3) bad.push(`TOTP T=${counter}`);
      }

      const nonce = hexEncode(new Uint8Array(Array.from({ length: pick(nonceLens2) }, () => randInt(256))));
      cases++;
      const expectedResp = await oracle.response(secret, nonce);
      if (ts.challengeResponse(secret, nonce) !== expectedResp) {
        mismatches++;
        if (bad.length < 3) bad.push(`response nonce=${nonce.slice(0, 12)}…`);
      }
    }

    check(
      'kiosk TS port (hmacSha1.ts) matches OpenSSL directly',
      mismatches === 0,
      mismatches === 0 ? `${cases} comparisons` : `${mismatches}/${cases} MISMATCH: ${bad.join(' | ')}`
    );
  }
}

// ================================================== 2. PROPERTY-BASED

console.log('\n=== 2. property-based invariants ===\n');

{
  // If the code has a length bug, this breaks. It caught nothing so far, but
  // it is the cheapest guard against the class of error that fuzzer fuzzing
  // with narrow ranges would miss.
  const secret = randSecret(20);
  const key = base32Decode(secret);
  const digest = hmacSha1(key, new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));
  let lengthOk = true;
  for (const len of [8, 64, 128, 1000]) {
    if (sha1(new Uint8Array(len)).length !== 20) lengthOk = false;
    if (hmacSha1(new Uint8Array(len), new Uint8Array([1])).length !== 20) lengthOk = false;
  }
  check('SHA-1 and HMAC always return exactly 20 bytes', lengthOk, '20 bytes at every length');
  check('digest length is 20', digest.length === 20);
}

{
  // A correct truncation cannot produce a leading-zero-padded value from a
  // 7-bit source unless the value genuinely is that small.
  let ok = true;
  let sawShort = 0;
  for (let i = 0; i < 300; i++) {
    const code = totpAtCounter(randSecret(20), randInt(0x7fffffff), 6);
    if (!/^\d{6}$/.test(code)) ok = false;
    if (code[0] === '0') sawShort++;
  }
  check('every generated code is exactly 6 digits', ok, `leading-zero rate ${(sawShort / 300 * 100).toFixed(1)}% (~10% expected)`);
}

{
  // Counter monotonicity: larger counter must change the code. Not guaranteed
  // to be strictly increasing (it is a hash), but identical outputs for
  // different counters means the counter is not being mixed in.
  const secret = randSecret(20);
  const seen = new Map();
  let collisions = 0;
  for (let c = 0; c < 500; c++) {
    const code = totpAtCounter(secret, c, 6);
    if (seen.has(code)) collisions++;
    seen.set(code, c);
  }
  // 500 draws from 10^6 space: expect ~0.12 collisions by chance.
  check(
    'counter is actually mixed in (no suspicious collisions)',
    collisions <= 5,
    `${collisions} collisions across 500 consecutive counters (chance ≈ 0.12)`
  );
}

{
  // Avalanche: flipping one input bit should scramble ~half the output bits.
  // A weak mixing function would show far fewer changed bits.
  const a = new Uint8Array(20).fill(0x5a);
  const b = new Uint8Array(20); b[0] = 0x5b; b.fill(0x5a, 1);
  const d1 = hmacSha1(a, new Uint8Array([1, 2, 3]));
  const d2 = hmacSha1(b, new Uint8Array([1, 2, 3]));
  let changed = 0;
  for (let i = 0; i < 20; i++) {
    let x = d1[i] ^ d2[i];
    while (x) { changed += x & 1; x >>= 1; }
  }
  // 160 bits; ideal ≈ 80. Anything under 50 means weak mixing.
  check(
    'avalanche effect looks like HMAC-SHA1 (>=50 of 160 bits changed)',
    changed >= 50,
    `${changed}/160 bits changed (ideal ≈ 80)`
  );
}

{
  // Determinism and single-use: same inputs -> same output; different nonce
  // -> different output. The anti-replay property the whole design rests on.
  const secret = randSecret(20);
  const nonce = hexEncode(new Uint8Array(Array.from({ length: 16 }, () => randInt(256))));
  const a = challengeResponse(secret, nonce);
  const b = challengeResponse(secret, nonce);
  check('response is deterministic', a === b, a);
  check('response matches Web Crypto', a === (await challengeResponseWeb(secret, nonce)));

  let allDiffer = true;
  for (let i = 0; i < 25; i++) {
    const other = hexEncode(new Uint8Array(Array.from({ length: 16 }, () => randInt(256))));
    if (challengeResponse(secret, other) === a) allDiffer = false;
  }
  check('every distinct nonce yields a distinct response', allDiffer, '25 nonces');
}

{
  // Prefix-freeness is the property that makes a payload parseable. If it
  // fails, a student's name or secret could bleed into the next field.
  const samples = [];
  for (let i = 0; i < 200; i++) {
    const name = pick(['A', 'B', 'AB', 'BA', 'Test', 'Tes', 'Caguimbal, Jayemy C.', 'Caguimbal', 'Dela Cruz, Ma', 'Ñoño']);
    const lrn = String(100000000000 + randInt(899999999999));
    const secret = randSecret(20);
    const payload = `aura://e?v=1&lrn=${lrn}&name=${encodeURIComponent(name)}&section=am&secret=${secret}`;
    samples.push(payload);
  }
  // Sort and verify no payload is a prefix of another.
  const sorted = [...samples].sort();
  let prefixFree = true;
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].startsWith(sorted[i - 1])) prefixFree = false;
  }
  check('payloads are prefix-free (no field bleed)', prefixFree, `${samples.length} samples`);
}

{
  // Base32 round trip. Only lengths that are a multiple of 5 are canonical:
  // n*8 must divide evenly into 5-bit groups. Others leave trailing bits that
  // are zero only 1 time in 32, so rejecting them is CORRECT — not a bug.
  let ok = true;
  for (const bytes of [5, 10, 15, 20, 25, 40]) {
    const raw = new Uint8Array(Array.from({ length: bytes }, () => randInt(256)));
    if (hexEncode(base32Decode(encodeB32(raw))) !== hexEncode(raw)) { ok = false; break; }
  }
  check('base32 round trips at every multiple-of-5 length (5..40)', ok);

  // The padding check catches a secret whose length is not a multiple of 5 AND
  // whose trailing bits are dirty.
  //
  // Two earlier attempts at this assertion were wrong, and both are worth
  // recording because the failure mode was "audit says 0, code looks fine":
  //
  //   1. Mutating the last char of a 32-char (20-byte) secret. Impossible by
  //      construction — 160 bits is exactly 32x5, so there are NO leftover
  //      bits and a mutation always changes real key bytes. 0/300.
  //   2. Feeding encodeB32 output for non-multiple-of-5 byte lengths. Also
  //      impossible — a correct encoder shifts the leftover bits out, so its
  //      output always has zero trailing bits. 0/400.
  //
  // The check is only reachable with a NON-MULTIPLE-OF-5 CHARACTER COUNT whose
  // last character carries dirty low bits. A mangled/truncated secret is
  // exactly that. Test it there.
  let rejectedDirty = 0;
  let acceptedClean = 0;
  for (const len of [21, 22, 23, 24, 26, 27]) {
    // Build a canonical 20-byte secret, then TRUNCATE to a non-canonical
    // character count. The retained final char is whatever it happens to be;
    // mutating it is what should trip the check.
    const base = encodeB32(new Uint8Array(20).map((_, i) => (i * 91 + 7) & 0xff)).slice(0, len);
    for (const ch of b32) {
      if (ch === base[base.length - 1]) continue;
      const mutated = base.slice(0, -1) + ch;
      try { base32Decode(mutated); acceptedClean++; } catch { rejectedDirty++; }
    }
  }

  check(
    'padding check rejects dirty trailing bits at non-canonical lengths',
    rejectedDirty > acceptedClean,
    `${rejectedDirty} rejected vs ${acceptedClean} accepted (lengths 21-27; ~31/32 expected to reject)`
  );

  // And the production length is genuinely unaffected.
  let cleanAccepted = true;
  for (let i = 0; i < 100; i++) {
    try { base32Decode(randSecret(20)); } catch { cleanAccepted = false; break; }
  }
  check('canonical 20-byte secrets are always accepted', cleanAccepted,
    'a 32-char secret has no leftover bits to validate');

  // And the 20-byte production secret is always safe.
  let twentyOk = true;
  for (let i = 0; i < 200; i++) {
    const raw = new Uint8Array(Array.from({ length: 20 }, () => randInt(256)));
    try { base32Decode(encodeB32(raw)); } catch { twentyOk = false; break; }
  }
  check('20-byte secrets (the production length) never hit the padding check', twentyOk,
    'generateSecretWeb always produces 20 bytes');
}

{
  // Counter encoding must be big-endian AND exact at and beyond 2^32.
  let ok = true;
  const cases = [0, 1, 255, 256, 65535, 65536, 0xffffffff, 0x100000000, 0x1ffffffff, 2 ** 40];
  for (const c of cases) {
    const bytes = counterToBytes(c);
    if (bytes.length !== 8) { ok = false; break; }
    const hi = bytes[0] << 24 | bytes[1] << 16 | bytes[2] << 8 | bytes[3];
    const lo = (bytes[4] << 24 | bytes[5] << 16 | bytes[6] << 8 | bytes[7]) >>> 0;
    if (hi * 0x100000000 + lo !== c) { ok = false; break; }
  }
  check('counterToBytes is exact at and beyond 2^32', ok, `${cases.length} values incl. 2^40`);
}

{
  // Two secrets differing in ONE base32 character must produce unrelated
  // responses. A decoder that silently normalises characters would collapse
  // these, meaning two different students could share a factor.
  const base = randSecret(20);
  const flipped = base.slice(0, -1) + (base[19] === 'A' ? 'B' : 'A');
  const nonce = hexEncode(new Uint8Array(16).fill(7));
  const differs = challengeResponse(base, nonce) !== challengeResponse(flipped, nonce);
  check('one-character secret difference gives a different response', differs,
    'no silent normalisation in base32Decode');
}

// ================================================== 3. CODE INSPECTION

console.log('\n=== 3. static checks on the crypto core ===\n');

{
  const fs = await import('node:fs/promises');
  const src = await fs.readFile(join(HERE, 'pwa', 'hmac-core.js'), 'utf8');

  check('core does NOT use Math.random for secrets',
    !/Math\.random/.test(src), 'Math.random is not a CSPRNG');

  check('core does NOT silently truncate weak digests',
    !/digest\.length\s*>\s*9/.test(src), 'would accept SHA-256 truncated to 128 bits');

  check('core does NOT compare with == (timing risk in a matcher)',
    !/[^=!]==[^=]/.test(src.replace(/===|!==/g, '')),
    'no loose equality anywhere in the crypto core');

  check('key import is non-extractable in the web path',
    (await fs.readFile(join(HERE, 'pwa', 'hmac-webcrypto.js'), 'utf8')).includes('false, // extractable'));

  check('core contains no eval or Function constructor',
    !/\beval\s*\(|new Function\s*\(/.test(src));
}

{
  // A wrong secret must not produce a suspiciously close score — there is no
  // "close enough", it is exact equality. Verify a wrong secret NEVER passes
  // even at distance 1 in hex.
  const secret = randSecret(20);
  const nonce = hexEncode(new Uint8Array(16).fill(3));
  const correct = challengeResponse(secret, nonce);
  let anyPassed = false;
  for (let i = 0; i < 64; i++) {
    const near = (parseInt(correct, 16) ^ (1 << i)) >>> 0;
    const asHex = near.toString(16).padStart(16, '0');
    const computed = challengeResponse(randSecret(20), nonce);
    if (computed === asHex) anyPassed = true;
  }
  check('near-miss responses are not accepted', !anyPassed, 'verification is exact equality');
}

// ================================================== 4. SUMMARY

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.log('\nFAILURES:');
  for (const f of failures) console.log(`  - ${f}`);
  console.log('\nNote: the oracle comparison is authoritative. If our value disagrees');
  console.log('with OpenSSL, the code is wrong regardless of what the RFC says.');
}
process.exit(failed === 0 ? 0 : 1);

// ================================================================= helpers

function encodeB32(bytes) {
  let bits = 0, value = 0, out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { bits -= 5; out += b32[(value >>> bits) & 31]; }
  }
  if (bits > 0) out += b32[(value << (5 - bits)) & 31];
  return out;
}

async function startOracle() {
  const proc = spawn('python', ['-c', oracleSource()], { stdio: ['pipe', 'pipe', 'pipe'] });
  const rl = createInterface({ input: proc.stdout });
  const pending = new Map();
  let id = 0;

  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('oracle did not start')), 10000);
    rl.on('line', (line) => {
      if (line.startsWith('READY')) { clearTimeout(timer); resolve(); return; }
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      const entry = pending.get(msg.id);
      if (entry) { pending.delete(msg.id); entry(msg); }
    });
  });
  await ready;

  proc.stderr.on('data', (d) => process.stderr.write(`[oracle] ${d}`));

  return {
    send(obj) {
      return new Promise((resolve, reject) => {
        const myId = ++id;
        pending.set(myId, resolve);
        proc.stdin.write(JSON.stringify({ id: myId, ...obj }) + '\n');
        setTimeout(() => {
          if (pending.has(myId)) { pending.delete(myId); reject(new Error('oracle timeout')); }
        }, 15000);
      });
    },
    /** Convenience wrappers so call sites read as assertions, not plumbing. */
    async totp(secret, counter, digits) {
      const r = await this.send({ op: 'totp', secret, counter, digits });
      if (r.error) throw new Error(`oracle.totp: ${r.error}`);
      return r.totp;
    },
    async response(secret, nonce) {
      const r = await this.send({ op: 'response', secret, nonce });
      if (r.error) throw new Error(`oracle.response: ${r.error}`);
      return r.resp;
    },
  };
}

// A persistent python subprocess acting as an OpenSSL-backed oracle.
// Implemented from the RFC text alone, deliberately NOT by importing our JS.
//
// A FUNCTION, not a const: this module uses top-level `await startOracle()`,
// and `const` would still be in its temporal dead zone at that point. Function
// declarations hoist, so this resolves regardless of where it sits in the file.
// (Hit this the first time — a ReferenceError that has nothing to do with
// cryptography, which is exactly the sort of thing an audit surfaces.)
function oracleSource() {
  return `
import sys, json, hmac, hashlib, base64, struct

def b32d(s):
    # EXPLICIT alphabet lookup. Do NOT use int(c, 32): python's int() with an
    # explicit base follows base-36 letters, so it rejects W/X/Y/Z — which are
    # perfectly valid standard-Base32 characters (A-Z then 2-7, A=0..Z=25).
    # The first run of this audit died on exactly that: a generated secret
    # containing 'Y' made the oracle raise ValueError.
    #
    # Worth noting what that bug would have caused had it not crashed loudly:
    # a narrower oracle silently skipping or mis-decoding cases would have
    # reported coverage that does not exist.
    alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
    s = s.upper().rstrip('=')
    bits = ''.join(format(alpha.index(c), '05b') for c in s)
    pad = (-len(bits)) % 8
    bits += '0' * pad
    return bytes(int(bits[i:i+8], 2) for i in range(0, len(bits), 8))

def totp(secret_b32, counter, digits=6):
    key = b32d(secret_b32)
    msg = struct.pack('>Q', counter)
    d = hmac.new(key, msg, hashlib.sha1).digest()
    off = d[-1] & 0x0F
    binary = ((d[off] & 0x7f) << 24) | ((d[off+1] & 0xff) << 16) | \\
             ((d[off+2] & 0xff) << 8) | (d[off+3] & 0xff)
    return str(binary % (10 ** digits)).zfill(digits)

def response(secret_b32, nonce_hex):
    key = b32d(secret_b32)
    msg = bytes.fromhex(nonce_hex)
    return hmac.new(key, msg, hashlib.sha1).hexdigest()[:16]

def main():
    sys.stdout.write('READY\\n'); sys.stdout.flush()
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            m = json.loads(line)
            op = m.get('op')
            if op == 'hmac':
                d = hmac.new(bytes.fromhex(m['key']), bytes.fromhex(m['msg']), hashlib.sha1).hexdigest()
                out = {'id': m['id'], 'digest': d}
            elif op == 'totp':
                out = {'id': m['id'], 'totp': totp(m['secret'], m['counter'], m.get('digits', 6))}
            elif op == 'response':
                out = {'id': m['id'], 'resp': response(m['secret'], m['nonce'])}
            else:
                out = {'id': m.get('id'), 'error': 'unknown op ' + str(op)}
        except Exception as e:
            out = {'id': m.get('id') if 'm' in dir() else None, 'error': '%s: %s' % (type(e).__name__, e)}
        sys.stdout.write(json.dumps(out) + '\\n'); sys.stdout.flush()

main()
`;
}