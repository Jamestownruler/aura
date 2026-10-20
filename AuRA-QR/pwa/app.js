// AuRA-QR — state machine, step 4 of AuRA-QR/PWA-PLAN.md.
//
//   unenrolled → enrolled → checking → result
//
// WHY THE STATE MACHINE EXISTS RATHER THAN A SCREEN ROUTER
//   The handshake is two cameras pointed at each other, and it fails in more
//   ways than it succeeds: permission denied, a dead stream on iOS, a QR that
//   decodes but is for the wrong student, a student who photographs the
//   challenge and walks away. If each of those is handled by whoever happens to
//   be rendering at the time, the failure modes get handled inconsistently and
//   some of them get handled by nobody.
//
//   Here every transition is explicit and total, and every terminal state has a
//   way out. PWA-PLAN §5 inherits docs/kiosk-mode.md's rule for the phone side
//   too: "no silent dead-ends, ever". A student staring at a frozen camera is
//   the failure this file exists to prevent.
//
// THE ONE TRANSITION THAT MATTERS MOST
//   checking → enrolled on an INVALID payload. A QR that decodes but fails
//   decodePayload is the common case, not an edge case: a poster, another
//   school's kiosk, the student's own enrolment QR photographed from the
//   previous year. If that path leaves the app spinning, or silently returns to
//   a blank scanner with no message, the student has no idea whether to retry or
//   ask for help. So it always produces a reason, and always lands somewhere
//   they can act from.

import { decodePayload, encodeResponse, normaliseLrn } from './payloads.js';
import { challengeResponseWeb, totpWeb } from './hmac-webcrypto.js';

export const AppState = {
  UNENROLLED: 'unenrolled',
  ENROLLED: 'enrolled',
  CHECKING: 'checking',
  RESULT: 'result',
};

export const ResultKind = {
  OK: 'ok',
  ENROLLED: 'enrolled',
  INVALID_PAYLOAD: 'invalid-payload',
  WRONG_STUDENT: 'wrong-student',
  CRYPTO_UNAVAILABLE: 'crypto-unavailable',
  CAMERA_DENIED: 'camera-denied',
  CAMERA_UNAVAILABLE: 'camera-unavailable',
};

/**
 * The rotating code, for the PIN check-in factor.
 *
 * THE SAME SECRET AS THE QR FACTOR
 *   The code is a TOTP over the enrolled student's secret, so it is the same
 *   proof the QR factor makes, just spelled out in four digits instead of a
 *   QR. The student reads it off this screen and types it into the kiosk,
 *   which is the way in when the kiosk's camera cannot read the screen.
 *
 *   The secret never leaves this function: only the derived code does.
 */
export const PIN_DIGITS = 4;
export const PIN_PERIOD_SECONDS = 60;

const TERMINAL_STATES = new Set([AppState.RESULT, AppState.UNENROLLED]);

/**
 * @param {object} deps
 * @param {import('./storage.js').EnrolmentStore} deps.store
 * @param {(secret:string, nonce:string)=>Promise<string>} [deps.challengeResponse]
 * @param {(state:string)=>void} [deps.onChange]
 */
export function createApp({ store, challengeResponse = challengeResponseWeb, onChange = () => {} } = {}) {
  if (!store) throw new Error('createApp: a store is required');

  let state = AppState.UNENROLLED;
  let current = null;         // the enrolment being checked
  let result = null;          // last ResultKind
  let lastError = null;       // human-readable reason, always set with a result
  let responsePayload = null; // what the phone must now show the kiosk

  const emit = () => onChange(snapshot());

  function snapshot() {
    return {
      state,
      current,
      result,
      lastError,
      // Must be here, not just on the getter. drawResult() renders from the
      // snapshot it receives from onChange, and without this field it saw
      // undefined, skipped rendering entirely, and left the response canvas at
      // its 300x150 default — the student held up a blank screen with a
      // "show this to the tablet" message and no QR.
      responsePayload,
      enrolments: store.list(),
    };
  }

  /**
   * A student must be chosen before scanning starts.
   *
   * With zero enrolments there is nothing to prove knowledge of, so the app sits
   * in UNENROLLED — an explicit empty state, never a blank screen.
   */
  function setState(next) {
    if (state === next) return;
    state = next;
    emit();
  }

  function select(lrn) {
    const record = store.get(lrn);
    if (!record) {
      current = null;
      setState(AppState.UNENROLLED);
      emit();
      return null;
    }
    current = record;
    result = null;
    lastError = null;
    // setState() returns early when the state is unchanged, so it does NOT
    // emit. Selecting a second student while already ENROLLED would
    // therefore not redraw the header or the rotating code, which are
    // derived from `current`. So the emit is explicit here.
    setState(AppState.ENROLLED);
    emit();
    return record;
  }

  /**
   * Recompute state from storage.
   *
   * Used after a re-enrolment, and after another tab has changed storage.
   * UNENROLLED means "no student selected", which covers both an empty store
   * and a selection that has been removed -- the header reads "Not enrolled"
   * either way, which is what the plan asks for.
   *
   * THE SELECTION IS RESTORED, AND IT HAS TO BE
   *   The enrolment lives in storage. WHICH STUDENT this phone is checking in
   *   as lives in memory. Before this, a relaunch left `current` null, so
   *   refresh() put the app back into the Not-enrolled state even though the
   *   enrolment was sitting in localStorage the whole time -- and a student
   *   who swiped the app away and came back was told they had been
   *   de-enrolled. Nothing had been lost. The app had just not looked.
   *
   *   So: one enrolment on the phone means the answer is obvious, and it is
   *   selected. Several enrolments means the student has to pick, and no
   *   selection is made for them -- guessing here would sign a check-in as
   *   the wrong person.
   */
  function refresh() {
    if (current && !store.has(current.lrn)) current = null;

    const enrolments = store.list();
    if (!current && enrolments.length === 1) {
      // store.list() returns LRNs; the RECORD is what `current` has to be,
      // because the header reads current.name and current.section off it.
      current = store.get(enrolments[0]) ?? null;
      result = null;
      lastError = null;
    }

    if (!current && enrolments.length === 0) {
      setState(AppState.UNENROLLED);
    } else {
      setState(AppState.ENROLLED);
    }
    emit();
    return snapshot();
  }

  /**
   * Feed a decoded QR string into the machine.
   *
   * Every branch ends in an explicit state. There is no path from here that
   * leaves the app without saying what happened.
   */
  async function onScanned(text) {
    // An enrolment payload is the only thing that ever mutates stored state,
    // and it is handled before anything else so re-enrolment works from any
    // state without needing a separate flow.
    let decoded;
    try {
      decoded = decodePayload(text);
    } catch (error) {
      result = ResultKind.INVALID_PAYLOAD;
      lastError = `That QR is not an AuRA code. (${error.message})`;
      setState(AppState.RESULT);
      return snapshot();
    }

    if (decoded.type === 'e') {
      try {
        current = store.save(text);
        result = ResultKind.ENROLLED;
        lastError = null;
        setState(AppState.ENROLLED);
      } catch (error) {
        result = ResultKind.INVALID_PAYLOAD;
        lastError = `Enrolment failed: ${error.message}`;
        setState(AppState.RESULT);
      }
      return snapshot();
    }

    if (decoded.type === 'c') {
      if (!current) {
        result = ResultKind.INVALID_PAYLOAD;
        lastError = 'Scan the tablet first, then choose your name.';
        setState(AppState.RESULT);
        return snapshot();
      }
      if (normalise(decoded.lrn) !== current.lrn) {
        // Not an error in the student's terms -- it is the wrong tablet, or the
        // wrong student holding the phone. Both are recoverable by re-pointing.
        result = ResultKind.WRONG_STUDENT;
        lastError = `That challenge is for ${decoded.lrn}, not ${current.lrn}. Point the camera at your own tablet.`;
        setState(AppState.RESULT);
        return snapshot();
      }
      return await answer(decoded.nonce);
    }

    // A response arriving at the phone is meaningless -- responses travel
    // kiosk-ward. Treat it as invalid rather than half-processing it.
    result = ResultKind.INVALID_PAYLOAD;
    lastError = 'That is a response code, not a challenge. Point the camera at your tablet.';
    setState(AppState.RESULT);
    return snapshot();
  }

  /** Compute the HMAC and move to RESULT carrying the response payload. */
  async function answer(nonce) {
    setState(AppState.CHECKING);
    let resp;
    try {
      resp = await challengeResponse(current.secret, nonce);
    } catch (error) {
      result = ResultKind.CRYPTO_UNAVAILABLE;
      lastError = `This browser blocked the signing step: ${error.message}`;
      setState(AppState.RESULT);
      return snapshot();
    }
    result = ResultKind.OK;
    lastError = null;
    responsePayload = encodeResponse({ lrn: current.lrn, resp });
    setState(AppState.RESULT);
    return snapshot();
  }

  /** Back to a usable state from anywhere. The "no silent dead-end" escape. */
  function reset() {
    responsePayload = null;
    if (current && store.has(current.lrn)) {
      result = null;
      lastError = null;
      setState(AppState.ENROLLED);
    } else {
      current = null;
      result = null;
      lastError = null;
      setState(store.list().length > 0 ? AppState.ENROLLED : AppState.UNENROLLED);
    }
    return snapshot();
  }

  /**
   * A camera failure is not a scanned payload, so it needs its own entry
   * point rather than being smuggled through onScanned().
   *
   * index.html used to call onScanned('') on permission denial, which
   * decodePayload rejected as "not an AuRA code" -- telling the student to
   * re-point a camera they were never allowed to use. CAMERA_DENIED and
   * CAMERA_UNAVAILABLE were defined but never produced anywhere; this is what
   * produces them.
   */
  function cameraError(kind, message) {
    result = kind === ResultKind.CAMERA_DENIED ? ResultKind.CAMERA_DENIED : ResultKind.CAMERA_UNAVAILABLE;
    lastError = message ?? 'Camera unavailable. Check browser permissions.';
    setState(AppState.RESULT);
    return snapshot();
  }

  /**
   * The current rotating code for the enrolled student.
   *
   * Called by the UI on a timer rather than pushed on every tick, because the
   * code changes on a wall clock, not on an app state change. The secret stays
   * in this closure: what comes out is four digits.
   *
   * @returns {Promise<{code: string, secondsLeft: number, period: number} | null>}
   *          null when nobody is enrolled.
   */
  async function totpNow(unixSeconds = Math.floor(Date.now() / 1000)) {
    if (!current || !current.secret) return null;
    try {
      const code = await totpWeb(current.secret, unixSeconds, PIN_DIGITS, PIN_PERIOD_SECONDS);
      const secondsLeft = PIN_PERIOD_SECONDS - (unixSeconds % PIN_PERIOD_SECONDS);
      return { code, secondsLeft, period: PIN_PERIOD_SECONDS };
    } catch (error) {
      // No Web Crypto means no code. The screen shows nothing rather than
      // showing a broken one.
      console.warn('Could not compute the rotating code:', error);
      return null;
    }
  }

  return {
    get state() { return state; },
    get result() { return result; },
    get lastError() { return lastError; },
    get current() { return current; },
    get responsePayload() { return responsePayload; },
    get isTerminal() { return TERMINAL_STATES.has(state); },
    snapshot,
    select,
    refresh,
    onScanned,
    cameraError,
    totpNow,
    reset,
  };
}

const normalise = (lrn) => String(lrn).replace(/\D/g, '');

export { normaliseLrn };