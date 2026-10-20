/**
 * The kiosk's QR second-factor service (AuRA-QR/PWA-PLAN.md step 6c).
 *
 * Ties the pure payload/crypto logic (qrPayloads.ts, hmacSha1.ts) to storage
 * (db.ts `qr_secrets`). The three jobs:
 *
 *   enrol()     generate a secret, store it sealed, return the enrolment QR
 *               payload for the phone to scan
 *   challenge() issue a fresh single-use nonce as a challenge QR payload
 *   verify()    recompute the HMAC for the nonce we issued and compare
 *
 * The secret never leaves the device except once, inside the enrolment payload,
 * shown in person. A replaced phone is the normal case: enrol() rotates the
 * secret, so the old phone's responses stop verifying.
 *
 * Nonce handoff: challenge() returns BOTH the payload and the nonce it used —
 * verification is only meaningful against the exact nonce that was displayed,
 * so the screen must carry it from challenge to verify rather than regenerating.
 */

import { dbService } from '../../../services/db';
import {
  encodeChallenge,
  encodeEnrolment,
  generateNonce,
  generateSecret,
  isValidLrn,
  normaliseLrn,
  verifyResponse,
  type Section,
} from './qrPayloads';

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

export const qrFactorService = {
  /** True when this learner already has a QR factor (vault presence only). */
  async hasFactor(lrn: string): Promise<boolean> {
    return dbService.hasQrSecret(normaliseLrn(lrn));
  },

  /** LRNs holding a factor — for the enrolment list / counts. */
  async factorLrns(): Promise<string[]> {
    return dbService.getQrSecretLrns();
  },

  /**
   * Issue (or re-issue) a learner's secret and return the enrolment payload.
   * Re-issuing ROTATES the secret — the previous phone stops verifying.
   */
  async enrol(input: { lrn: string; name: string; section: Section }): Promise<QrEnrolment> {
    const lrn = normaliseLrn(input.lrn);
    if (!isValidLrn(lrn)) {
      throw new Error(`qr: "${input.lrn}" is not a valid 12-digit LRN`);
    }
    const secret = generateSecret();
    await dbService.setQrSecret(lrn, secret);

    // The PIN factor rides on this secret, so its state goes with it: the
    // replay counter is meaningless against a new key, and a student who was
    // locked out has just been re-enrolled — leaving them locked out would
    // be a lockout with no way out.
    await dbService.deletePinState(lrn);

    return {
      lrn,
      name: input.name,
      section: input.section,
      payload: encodeEnrolment({ lrn, name: input.name, section: input.section, secret }),
    };
  },

  /**
   * Build a challenge for a learner who has a secret. Throws when they do not:
   * a challenge for an un-enrolled learner could never be answered, and failing
   * loudly at the kiosk beats a student scanning a code that cannot work.
   */
  async challenge(lrn: string): Promise<QrChallenge> {
    const normalised = normaliseLrn(lrn);
    const secret = await dbService.getQrSecret(normalised);
    if (!secret) {
      throw new Error('qr: no secret for this learner — enrol them first');
    }
    const nonce = generateNonce();
    return { lrn: normalised, nonce, payload: encodeChallenge({ lrn: normalised, nonce }) };
  },

  /**
   * Verify a scanned response against the secret and the nonce THIS kiosk
   * issued. Returns false (never throws) on a missing secret, so a bad scan or
   * an un-enrolled learner is an ordinary reject, not a crash.
   */
  async verify(lrn: string, nonce: string, resp: string): Promise<boolean> {
    const normalised = normaliseLrn(lrn);
    const secret = await dbService.getQrSecret(normalised);
    if (!secret) return false;
    return verifyResponse(secret, nonce, resp);
  },

  /** Forget a learner's factor (re-enrolment or "delete student data"). */
  async revoke(lrn: string): Promise<void> {
    await dbService.deleteQrSecret(normaliseLrn(lrn));
  },
};
