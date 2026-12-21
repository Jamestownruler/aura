/**
 * The kiosk's rotating-PIN factor.
 *
 * THE PIN IS NOT A NEW CREDENTIAL
 *   It is a TOTP over the SAME per-learner HMAC secret the QR factor uses, so
 *   a learner with a phone set up has both factors and proves the same thing
 *   either way: knowledge of one secret. There is no second enrolment, no
 *   second key and nothing extra to lose.
 *
 *   The phone shows the code; the student reads it out; the kiosk types it in.
 *   That is the QR factor with the camera taken out — for a glare-blasted
 *   screen, a cheap lens that cannot focus, or a phone whose camera is broken.
 *
 * WHAT THE KIOSK CHECKS
 *   1. the code matches one of the live time-steps (the clock-drift window),
 *   2. that time-step has not already been used for this learner (replay),
 *   3. the learner is not locked out.
 *
 *   The rules live in pinRules.ts, which is pure and Node-testable. This file
 *   is the I/O around it: the secret from the vault, the counters from the
 *   database.
 *
 * THE SECRET NEVER LEAVES THE DEVICE
 *   It is read from qr_secrets (sealed, AES-GCM, Keystore-backed) and used to
 *   compute expected codes. It is not written anywhere, not logged, and not
 *   included in any sync bundle.
 */

import { dbService } from '../../../services/db';
import { totpAtCounter } from '../qr/hmacSha1';
import { isValidSecret, normaliseLrn } from '../qr/qrPayloads';
import {
  INITIAL_PIN_STATE,
  PIN_DIGITS,
  PIN_DRIFT_STEPS,
  PIN_MAX_FAILS,
  PIN_PERIOD_SECONDS,
  attemptsLeft,
  checkPinCode,
  lockoutRemainingMs,
  nextStateAfterFailure,
  nextStateAfterSuccess,
  timeStep,
  type PinState,
} from './pinRules';

export interface PinVerifyResult {
  matched: boolean;
  /** A message for the screen. Empty on success. */
  reason: string;
  /** How long the learner is locked out for, in ms. 0 when not locked. */
  lockedForMs: number;
  /** Wrong attempts left before the next lockout. */
  attemptsLeft: number;
}

/**
 * Read the learner's counters, or the initial state for a learner we have never
 * seen.
 *
 * THE LRN IS NORMALISED HERE, ONCE, FOR EVERY CALL.
 *   The `qr_secrets` and `pin_state` keys are digits-stripped, because
 *   qrFactorService.enrol() normalises before it writes. Every lookup here has
 *   to normalise too, or a roster LRN with a stray space would find no
 *   secret - and the student would be told, wrongly, that they had no phone
 *   set up.
 */
const readState = async (lrn: string): Promise<PinState> => {
  const row = await dbService.getPinState(normaliseLrn(lrn));
  if (!row) return { ...INITIAL_PIN_STATE };
  return {
    lastCounter: row.lastCounter,
    fails: row.fails,
    lockedUntil: row.lockedUntil,
    lockoutMs: row.lockoutMs,
  };
};

export const pinFactorService = {
  /** True when the learner has a secret, which is what the PIN factor needs. */
  async hasFactor(lrn: string): Promise<boolean> {
    const secret = await dbService.getQrSecret(normaliseLrn(lrn));
    return Boolean(secret);
  },

  /** How many wrong attempts the learner has left before a lockout. */
  async attemptsRemaining(lrn: string): Promise<number> {
    const state = await readState(lrn);
    return attemptsLeft(state);
  },

  /** How long the learner is locked out for, in ms. 0 when not locked. */
  async lockedForMs(lrn: string): Promise<number> {
    const state = await readState(lrn);
    return lockoutRemainingMs(state, Date.now());
  },

  /**
   * Check a typed code.
   *
   * Never throws: a bad code, a missing secret and a locked learner are all
   * ordinary outcomes that the screen renders, not errors.
   *
   * @param lrn    the learner the kiosk has selected
   * @param code   what the student typed
   * @param nowMs  the current time in milliseconds; injected so the rules stay
   *               pure and testable
   */
  async verify(lrn: string, code: string, nowMs: number = Date.now()): Promise<PinVerifyResult> {
    const key = normaliseLrn(lrn);
    const state = await readState(key);

    const secret = await dbService.getQrSecret(key);
    if (!secret || !isValidSecret(secret)) {
      return {
        matched: false,
        reason: 'This student has no phone set up yet. Ask your teacher.',
        lockedForMs: 0,
        attemptsLeft: attemptsLeft(state),
      };
    }

    const attempt = checkPinCode(
      code,
      (step) => totpAtCounter(secret, step, PIN_DIGITS),
      state,
      nowMs,
      { drift: PIN_DRIFT_STEPS, period: PIN_PERIOD_SECONDS }
    );

    if (attempt.ok) {
      await dbService.setPinState(key, nextStateAfterSuccess(state, attempt.counter));
      return { matched: true, reason: '', lockedForMs: 0, attemptsLeft: PIN_MAX_FAILS };
    }

    if (attempt.reason === 'locked') {
      // The state is NOT touched: a locked learner must not extend their own
      // lockout by typing at it.
      return {
        matched: false,
        reason: 'Too many wrong codes. Wait a moment and try again.',
        lockedForMs: attempt.lockedForMs,
        attemptsLeft: 0,
      };
    }

    if (attempt.reason === 'replay') {
      // The code was right, but it has already been used. It does NOT count as
      // a wrong attempt — the student did nothing wrong, they read a code that
      // had expired. Counting it would punish a student for a slow teacher.
      return {
        matched: false,
        reason: 'That code has already been used. Read the new one.',
        lockedForMs: 0,
        attemptsLeft: attemptsLeft(state),
      };
    }

    // ONE CLOCK, EVERYWHERE. The lock CHECK used the injected nowMs, but the
    // deadline that got WRITTEN and the countdown that got SHOWN came from
    // Date.now(). With the default they are the same instant, so nothing was
    // visibly wrong - but the parameter exists to be injected, and a caller
    // that injected a different clock would have the lockout expire at a
    // moment unrelated to the decision that made it.
    const next = nextStateAfterFailure(state, nowMs);
    await dbService.setPinState(key, next);
    const remaining = attemptsLeft(next);
    const locked = next.lockedUntil > nowMs;
    return {
      matched: false,
      reason: locked
        ? // The lockout message is the one place worth spending words on.
          //
          // A PIN rejection is INDISTINGUISHABLE from a mistyped digit: the
          // kiosk only knows the code did not match, and it cannot tell a
          // student who typed it wrong from a phone that was enrolled against
          // a different secret (a re-enrolment, or a phone set up for another
          // class). The QR factor has no lockout, so a stale phone there just
          // fails once and the teacher re-enrols. Here it would burn five
          // attempts and lock the student out for a minute, with no clue why.
          //
          // So the lockout message says what to do about it.
          'Too many wrong codes. Wait a moment. If this keeps happening, ask your teacher to set your phone up again.'
        : `That code is not right. ${remaining} ${remaining === 1 ? 'try' : 'tries'} left.`,
      lockedForMs: lockoutRemainingMs(next, nowMs),
      attemptsLeft: remaining,
    };
  },

  /**
   * The live time-steps, for the screen's "what does the phone show now"
   * display. The codes themselves are NEVER returned — only the step, so the
   * kiosk can show a countdown without becoming a second authenticator.
   */
  async currentStep(nowSeconds: number = Math.floor(Date.now() / 1000)): Promise<{
    step: number;
    secondsLeft: number;
  }> {
    const step = timeStep(nowSeconds, PIN_PERIOD_SECONDS);
    const secondsLeft = PIN_PERIOD_SECONDS - (nowSeconds % PIN_PERIOD_SECONDS);
    return { step, secondsLeft };
  },
};
