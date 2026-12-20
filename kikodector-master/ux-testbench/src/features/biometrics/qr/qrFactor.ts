/**
 * Bench-side QR second-factor service.
 *
 * Browser port of src/features/biometrics/qr/qrFactorService.ts. The pure
 * payload/crypto logic is shared verbatim (qrPayloads.ts, hmacSha1.ts); only
 * storage differs: the native service talks to the SQLite `qr_secrets` table
 * through dbService, and the bench talks to its localStorage mirror in
 * src/data/db.ts.
 *
 * Same three jobs, same guarantees:
 *   enrol()     generate a secret, store it, return the enrolment QR payload
 *   challenge() issue a fresh single-use nonce as a challenge QR payload
 *   verify()    recompute the HMAC for the nonce we issued and compare
 *
 * The secret never leaves the device except once, inside the enrolment payload,
 * shown in person. Re-enrolling ROTATES the secret, so the old phone stops
 * verifying.
 *
 * Calls are synchronous here because localStorage is; the native signatures are
 * async. Keep the same names and return shapes so screens port 1:1.
 */

import {
  deleteQrSecret,
  getQrSecret,
  getQrSecretLrns,
  hasQrSecret,
  loadSettings,
  saveSettings,
  setQrSecret,
} from '../../../data/db';
import {
  encodeChallenge,
  encodeEnrolment,
  generateNonce,
  generateSecret,
  isValidLrn,
  normaliseLrn,
  verifyResponse,
} from './qrPayloads';
import type { Section } from './qrPayloads';

export interface QrEnrolment {
  lrn: string;
  name: string;
  section: Section;
  /** `aura://e?...` — show this ONCE, in person. It is a bearer token. */
  payload: string;
}

export interface QrChallenge {
  lrn: string;
  /** 32 hex chars — single-use; keep it to verify the response. */
  nonce: string;
  /** `aura://c?...` — display for the phone to scan. */
  payload: string;
}

export const qrFactor = {
  /** True when this learner already has a QR factor (presence only). */
  hasFactor(lrn: string): boolean {
    return hasQrSecret(normaliseLrn(lrn));
  },

  /** LRNs holding a factor — for the enrolment list / counts. */
  factorLrns(): string[] {
    return getQrSecretLrns();
  },

  /**
   * Issue (or re-issue) a learner's secret and return the enrolment payload.
   * Re-issuing ROTATES the secret — the previous phone stops verifying.
   */
  enrol(input: { lrn: string; name: string; section: Section }): QrEnrolment {
    const lrn = normaliseLrn(input.lrn);
    if (!isValidLrn(lrn)) {
      throw new Error(`qr: "${input.lrn}" is not a valid 12-digit LRN`);
    }
    const secret = generateSecret();
    setQrSecret(lrn, secret);

    // The PIN factor rides on this secret: a new key makes the replay counter
    // meaningless, and a re-enrolled learner must not stay locked out.
    const settings = loadSettings();
    if (settings.pinAttempts) saveSettings({ ...settings, pinAttempts: 0 });

    return {
      lrn,
      name: input.name,
      section: input.section,
      payload: encodeEnrolment({ lrn, name: input.name, section: input.section, secret }),
    };
  },

  /**
   * Build a challenge for a learner who has a secret. Throws when they do not:
   * a challenge for an un-enrolled learner could never be answered.
   */
  challenge(lrn: string): QrChallenge {
    const normalised = normaliseLrn(lrn);
    const secret = getQrSecret(normalised);
    if (!secret) throw new Error('qr: no secret for this learner — enrol them first');
    const nonce = generateNonce();
    return { lrn: normalised, nonce, payload: encodeChallenge({ lrn: normalised, nonce }) };
  },

  /**
   * Verify a scanned response against the secret and the nonce THIS kiosk
   * issued. Returns false (never throws) on a missing secret.
   */
  verify(lrn: string, nonce: string, resp: string): boolean {
    const secret = getQrSecret(normaliseLrn(lrn));
    if (!secret) return false;
    return verifyResponse(secret, nonce, resp);
  },

  /** Forget a learner's factor (re-enrolment or "delete student data"). */
  revoke(lrn: string): void {
    deleteQrSecret(normaliseLrn(lrn));
  },
};
