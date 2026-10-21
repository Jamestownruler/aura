/**
 * The rules for the rotating PIN factor — pure decisions, no I/O.
 *
 * WHY A PIN AT ALL
 *   The QR factor is a camera. Cameras fail: glare, a cracked screen, a cheap
 *   handset that cannot focus, a student holding the phone at the wrong angle.
 *   The PIN is the same credential with the camera taken out — the student
 *   READS the rotating code off their phone and TYPES it.
 *
 * ONE SECRET, TWO PROOFS
 *   The PIN is a TOTP over the SAME per-learner secret the QR factor uses.
 *   There is no second enrolment and no second key: a learner with a phone set
 *   up has both factors, and they prove the same thing either way. That is why
 *   nothing here touches a secret — the caller supplies the code for a step,
 *   already computed from the vault.
 *
 * WHY TOTP, WITH THE REPLAY PROBLEM TAKEN SERIOUSLY
 *   A time-based code is valid for a whole step, so the same 4 digits work for
 *   up to 60 seconds. Anyone who sees the student read the number out can type
 *   it too. Two things push back:
 *
 *     1. REPLAY PROTECTION. The kiosk remembers the last time-step it accepted
 *        for that learner, and refuses a code from a step it has already used.
 *        A code is good for exactly one check-in, not for a whole minute.
 *     2. LOCKOUT. 10,000 possible codes is nothing to a machine, so a learner
 *        gets a small number of tries and then a wait that doubles each round.
 *
 *   The clock-drift window widens the live window to three steps (180s). That
 *   is the price of tolerating phones whose clock is a minute out, and it is
 *   why the replay check matters: the WINDOW is generous, the REUSE is not.
 *
 * PURE ON PURPOSE
 *   No db, no React, no timers — so it runs under plain node and can be
 *   tested against the phone's own TOTP implementation. A lockout rule that
 *   cannot be tested is a lockout rule that does not work.
 */

/** Digits in the code. Four, as chosen: readable aloud, quick to type. */
export const PIN_DIGITS = 4;

/** Seconds per time-step. The QR plan already uses 60, not RFC 6238's 30. */
export const PIN_PERIOD_SECONDS = 60;

/**
 * How many steps either side of "now" are accepted.
 *
 * 1 means the current step plus the one before and the one after: three live
 * windows. Phone clocks drift, and a student standing at the kiosk with a
 * 30-second-old code should not be turned away.
 */
export const PIN_DRIFT_STEPS = 1;

/** Wrong attempts before a learner is locked out. */
export const PIN_MAX_FAILS = 5;

/** The first lockout. Each further round doubles it. */
export const PIN_FIRST_LOCKOUT_MS = 60_000;

/** The lockout never grows past this. */
export const PIN_MAX_LOCKOUT_MS = 15 * 60_000;

/** A typed code: exactly four digits. */
export const isValidPinCode = (code: unknown): boolean =>
  typeof code === 'string' && /^[0-9]{4}$/.test(code);

/** The state the kiosk keeps per learner between attempts. */
export interface PinState {
  /** The highest time-step already accepted. -1 = nothing accepted yet. */
  lastCounter: number;
  /** Wrong attempts since the last success. */
  fails: number;
  /** When the lockout ends, in ms since the epoch. 0 = not locked. */
  lockedUntil: number;
  /** How long the NEXT lockout will be. */
  lockoutMs: number;
}

export const INITIAL_PIN_STATE: PinState = {
  lastCounter: -1,
  fails: 0,
  lockedUntil: 0,
  lockoutMs: PIN_FIRST_LOCKOUT_MS,
};

/** The time-step a point in time falls in. */
export const timeStep = (unixSeconds: number, period: number = PIN_PERIOD_SECONDS): number =>
  Math.floor(unixSeconds / period);

/** Why an attempt failed, and what the screen should say. */
export type PinFailureReason = 'wrong-code' | 'replay' | 'locked' | 'no-secret';

export interface PinAttempt {
  ok: boolean;
  /** The time-step the code belongs to. -1 when nothing matched. */
  counter: number;
  reason: 'ok' | PinFailureReason;
  /** How long the lockout lasts, in ms. 0 when not locked. */
  lockedForMs: number;
}

/**
 * Verify a typed code against the live steps, and refuse a replay.
 *
 * @param typedCode       what the student typed
 * @param expectedForStep (step) => the code for that step, or null if the
 *                        secret is unavailable. The caller owns the secret; this
 *                        function never sees it.
 * @param state           the learner's current state
 * @param nowMs           the current time in MILLISECONDS.
 *
 * ONE CLOCK, IN MILLISECONDS. The lockout is stored in milliseconds and the
 * TOTP step is derived from the same value. Passing seconds here once made a
 * learner permanently locked out, because 1.7e12 ms is always greater than
 * 1.7e9 seconds: the lockout check could never expire.
 */
export const checkPinCode = (
  typedCode: string,
  expectedForStep: (step: number) => string | null,
  state: PinState,
  nowMs: number,
  options: { drift?: number; period?: number } = {}
): PinAttempt => {
  const drift = options.drift ?? PIN_DRIFT_STEPS;
  const period = options.period ?? PIN_PERIOD_SECONDS;

  const lock = lockoutRemainingMs(state, nowMs);
  if (lock > 0) {
    return { ok: false, counter: -1, reason: 'locked', lockedForMs: lock };
  }

  if (!isValidPinCode(typedCode)) {
    return { ok: false, counter: -1, reason: 'wrong-code', lockedForMs: 0 };
  }

  const nowSeconds = Math.floor(nowMs / 1000);
  const current = timeStep(nowSeconds, period);
  let matched = -1;

  for (let offset = -drift; offset <= drift; offset++) {
    const step = current + offset;
    if (step < 0) continue;
    const expected = expectedForStep(step);
    if (expected === null || expected === undefined) continue;
    if (expected === typedCode) {
      matched = step;
      break;
    }
  }

  if (matched === -1) {
    return { ok: false, counter: -1, reason: 'wrong-code', lockedForMs: 0 };
  }

  // The replay check. A code is good for ONE check-in, not for the rest of the
  // step. Without this, a shoulder-surfer who saw the number read out has a
  // full window to use it.
  if (matched <= state.lastCounter) {
    return { ok: false, counter: matched, reason: 'replay', lockedForMs: 0 };
  }

  return { ok: true, counter: matched, reason: 'ok', lockedForMs: 0 };
};

/**
 * The state after a wrong attempt.
 *
 * The lockout doubles each round, so a machine trying all 10,000 codes gets
 * five tries a minute at first and one every quarter of an hour soon after.
 * The replay counter is left alone on failure: a wrong guess must not advance
 * the replay position, or a student could lock themselves out of their own
 * code by mistyping.
 */
export const nextStateAfterFailure = (state: PinState, nowMs: number): PinState => {
  const fails = state.fails + 1;
  if (fails < PIN_MAX_FAILS) {
    return { ...state, fails, lockedUntil: 0 };
  }
  // THIS lockout lasts state.lockoutMs; the NEXT one is double.
  //
  // It used to double FIRST and then serve the doubled value, which made the
  // first lockout two minutes instead of one - the whole sequence was shifted
  // by a doubling. The spec is "5 tries, then 1 min, then doubling", and a
  // test written against the code instead of against the spec is what let it
  // through.
  const lockoutMs = state.lockoutMs;
  const nextLockoutMs = Math.min(lockoutMs * 2, PIN_MAX_LOCKOUT_MS);
  return {
    lastCounter: state.lastCounter,
    fails: 0,
    lockedUntil: nowMs + lockoutMs,
    lockoutMs: nextLockoutMs,
  };
};

/** The state after a successful attempt. */
export const nextStateAfterSuccess = (state: PinState, counter: number): PinState => ({
  lastCounter: counter,
  fails: 0,
  lockedUntil: 0,
  lockoutMs: PIN_FIRST_LOCKOUT_MS,
});

/** How long the learner is still locked out for, in ms. 0 when not locked. */
export const lockoutRemainingMs = (state: PinState, nowMs: number): number =>
  state.lockedUntil > nowMs ? state.lockedUntil - nowMs : 0;

/** How many attempts are left before the next lockout. */
export const attemptsLeft = (state: PinState): number => Math.max(0, PIN_MAX_FAILS - state.fails);
