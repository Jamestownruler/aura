// The rotating-PIN factor's rules.
//
// RUN
//   node --import ./tests/register-ts.mjs tests/pin-factor.test.js
//
// WHY THESE ARE PURE-LOGIC TESTS
//   The lockout and replay rules are the whole security argument for a
//   4-digit code, and they live in pinRules.ts precisely so they can be
//   tested without a database. If the rules cannot be exercised here, a
//   10,000-guessing attack is one refactor away from working.
//
// WHAT IS CHECKED AGAINST WHAT
//   The expected codes come from the KIOSK's TOTP (hmacSha1.ts), and the
//   phone's code is checked against the PHONE's TOTP (hmac-core.js) in the
//   parity suite. The two agreeing is what makes "the number on the phone"
//   and "the number the kiosk expects" the same number.

import {
  INITIAL_PIN_STATE,
  PIN_DIGITS,
  PIN_DRIFT_STEPS,
  PIN_FIRST_LOCKOUT_MS,
  PIN_MAX_FAILS,
  attemptsLeft,
  checkPinCode,
  isValidPinCode,
  lockoutRemainingMs,
  nextStateAfterFailure,
  nextStateAfterSuccess,
  timeStep,
} from '../src/features/biometrics/pin/pinRules.ts';
import { totpAtCounter } from '../src/features/biometrics/qr/hmacSha1.ts';
import { totpAtCounter as totpAtCounterPhone } from '../../AuRA-QR/pwa/hmac-core.js';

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

const SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const NOW_MS = 1_760_000_000_000; // a fixed instant in ms, so the tests never race the clock
const NOW = Math.floor(NOW_MS / 1000); // the same instant in seconds, for the TOTP step

// The code for a step, computed the way the kiosk computes it.
const kioskCode = (step) => totpAtCounter(SECRET, step, PIN_DIGITS);
// The same, computed the way the PHONE computes it. If these ever disagree,
// the student is reading a number the kiosk will never accept.
const phoneCode = (step) => totpAtCounterPhone(SECRET, step, PIN_DIGITS);

// ---------------------------------------------------------------- the basics

check('a code is four digits', isValidPinCode('1234') === true);
check('three digits is not a code', isValidPinCode('123') === false);
check('five digits is not a code', isValidPinCode('12345') === false);
check('letters are not a code', isValidPinCode('12a4') === false);
check('an empty string is not a code', isValidPinCode('') === false);
check('a number is not a code', isValidPinCode(1234) === false);

check('the kiosk and the phone compute the same code',
  kioskCode(timeStep(NOW)) === phoneCode(timeStep(NOW)),
  `${kioskCode(timeStep(NOW))} vs ${phoneCode(timeStep(NOW))}`);

check('a code is four characters long', String(kioskCode(timeStep(NOW))).length === 4);

// --------------------------------------------------------------- the window

{
  const step = timeStep(NOW);
  const state = { ...INITIAL_PIN_STATE };

  const now = await checkPinCode(kioskCode(step), kioskCode, state, NOW_MS);
  check('the current step verifies', now.ok === true, `counter ${now.counter}`);

  const prev = await checkPinCode(kioskCode(step - 1), kioskCode, state, NOW_MS);
  check('the previous step verifies (clock drift)', prev.ok === true);

  const next = await checkPinCode(kioskCode(step + 1), kioskCode, state, NOW_MS);
  check('the next step verifies (clock drift)', next.ok === true);

  const old = await checkPinCode(kioskCode(step - 2), kioskCode, state, NOW_MS);
  check('two steps back does NOT verify', old.ok === false, `reason ${old.reason}`);

  const ahead = await checkPinCode(kioskCode(step + 2), kioskCode, state, NOW_MS);
  check('two steps ahead does NOT verify', ahead.ok === false);

  const wrong = await checkPinCode('9999', kioskCode, state, NOW_MS);
  check('a wrong code does not verify', wrong.ok === false && wrong.reason === 'wrong-code');

  check('the drift window is one step', PIN_DRIFT_STEPS === 1);
}

// ------------------------------------------------------------------ replay

{
  const step = timeStep(NOW);
  const state = { ...INITIAL_PIN_STATE };

  const first = checkPinCode(kioskCode(step), kioskCode, state, NOW_MS);
  check('the first use of a code verifies', first.ok === true);

  const afterUse = nextStateAfterSuccess(state, first.counter);
  check('the accepted step is remembered', afterUse.lastCounter === step);

  const replay = checkPinCode(kioskCode(step), kioskCode, afterUse, NOW_MS);
  check('the SAME code does not verify a second time',
    replay.ok === false && replay.reason === 'replay',
    `reason ${replay.reason}`);

  // A code OLDER than one already accepted is refused too. That is the same
  // rule seen from the other side: a learner who has already checked in this
  // minute must not be able to check in again with the code they read a
  // moment earlier.
  const older = checkPinCode(kioskCode(step - 1), kioskCode, afterUse, NOW_MS);
  check('an OLDER code is refused once a newer one is used',
    older.ok === false && older.reason === 'replay',
    `reason ${older.reason}`);

  // A learner whose phone clock is a minute behind reads the PREVIOUS step's
  // code. That has to work — on its own, before anything has been accepted.
  const slowPhone = checkPinCode(kioskCode(step - 1), kioskCode, { ...INITIAL_PIN_STATE }, NOW_MS);
  check('a phone with a slow clock still works', slowPhone.ok === true);
}

// ----------------------------------------------------------------- lockout

{
  let state = { ...INITIAL_PIN_STATE };
  const nowMs = NOW * 1000;

  for (let i = 1; i < PIN_MAX_FAILS; i++) {
    state = nextStateAfterFailure(state, nowMs);
    check(`attempt ${i} does not lock yet`, lockoutRemainingMs(state, nowMs) === 0);
    check(`attempt ${i} leaves ${PIN_MAX_FAILS - i} tries`, attemptsLeft(state) === PIN_MAX_FAILS - i);
  }

  state = nextStateAfterFailure(state, nowMs);
  const locked = lockoutRemainingMs(state, nowMs);
  check(`the ${PIN_MAX_FAILS}th attempt locks the learner out`, locked === PIN_FIRST_LOCKOUT_MS * 2,
    `${locked}ms`);
  // The round resets when the lockout starts: the next chance the learner
  // gets is a fresh set of tries, not the leftovers of this one. The SERVICE
  // reports 0 tries while locked, because "tries left" is meaningless then.
  check('the failed round resets', state.fails === 0);

  const during = checkPinCode(kioskCode(timeStep(NOW)), kioskCode, state, NOW_MS);
  check('a CORRECT code is refused while locked out',
    during.ok === false && during.reason === 'locked',
    `reason ${during.reason}`);

  // After the lockout expires, the current code works again — the lockout is a
  // delay, not a ban, and it must not eat a legitimate student's turn. The
  // code is the one for the step AT THAT MOMENT, because the old one has
  // rolled out of the window by then.
  const laterMs = nowMs + PIN_FIRST_LOCKOUT_MS * 2 + 1000;
  const laterSeconds = Math.floor(laterMs / 1000);
  const after = checkPinCode(kioskCode(timeStep(laterSeconds)), kioskCode, state, laterMs);
  check('the code works again once the lockout has passed', after.ok === true,
    `reason ${after.reason}`);
}

{
  // The lockout doubles each round, so a machine grinding through 10,000 codes
  // gets five tries a minute at first and one every quarter of an hour soon
  // after. It is also capped, so it cannot grow without bound.
  let state = { ...INITIAL_PIN_STATE };
  const nowMs = NOW * 1000;
  const lengths = [];
  for (let round = 0; round < 6; round++) {
    for (let i = 0; i < PIN_MAX_FAILS; i++) state = nextStateAfterFailure(state, nowMs);
    lengths.push(state.lockoutMs);
  }
  const grows = lengths.every((len, i) => i === 0 || len >= lengths[i - 1]);
  check('the lockout never shrinks', grows, lengths.join(', '));
  check('the lockout is capped', Math.max(...lengths) <= 15 * 60_000, `${Math.max(...lengths)}ms`);
  check('the lockout grows at least twice overall',
    lengths[lengths.length - 1] >= PIN_FIRST_LOCKOUT_MS * 4);
}

{
  // A wrong guess must not move the replay position, or a student could lock
  // themselves out of their own code by mistyping.
  const state = { ...INITIAL_PIN_STATE, lastCounter: 100 };
  const after = nextStateAfterFailure(state, NOW * 1000);
  check('a wrong guess does not advance the replay position', after.lastCounter === 100);
}

// ------------------------------------------------------------- no secret yet

{
  const state = { ...INITIAL_PIN_STATE };
  const none = checkPinCode('1234', () => null, state, NOW_MS);
  check('a learner with no secret cannot pass', none.ok === false);
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) {
  console.log('\nFAILURES:');
  for (const f of failures) console.log(`  - ${f}`);
}
process.exit(failed === 0 ? 0 : 1);
