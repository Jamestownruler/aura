// AuRA-QR — enrolment storage, step 4 of AuRA-QR/PWA-PLAN.md.
//
// One record per LRN, in localStorage. The record holds the shared HMAC secret,
// so this file is the boundary between "a QR we were shown" and "a factor we
// will later sign with".
//
// THE ONLY WAY IN IS AN ENROLMENT PAYLOAD.
//
// saveEnrolment takes a raw decoded payload string and re-validates it through
// decodePayload rather than accepting a pre-parsed object. That ordering is the
// whole point of this module: a caller that assembled `{lrn, secret}` by hand
// could store anything, whereas a caller holding a payload string is holding
// something that either passed the schema or never existed. The single entry
// point cannot be bypassed by accident.
//
// WHY localStorage, AND WHY THAT IS ACCEPTABLE HERE
//   PWA-PLAN §4 specifies localStorage, and the honest tradeoff is that it is
//   synchronous and readable by any script running on the page. That is only
//   acceptable because this PWA ships ZERO third-party scripts, makes no network
//   calls, and has no analytics, login, or remote content -- the XSS surface is
//   exactly the code in this directory, which is also what it is audited for.
//   Adding any third-party script to index.html voids that argument, and
//   scripts/quality-control.mjs asserts the absence of remote script tags for that
//   reason. If the PWA ever gains remote content, this file has to move to
//   IndexedDB with the key held outside page scope.
//
// RE-ENROLMENT IS THE NORMAL CASE
//   Replacing a phone is routine, not exceptional, so saveEnrolment overwrites
//   by LRN and there is no "add" path distinct from "replace". A replaced phone
//   means the kiosk re-issues the secret; the old phone's record stops working
//   the moment the kiosk rotates it, because the response no longer verifies.

import { decodePayload, isValidLrn, isValidSecret, normaliseLrn } from './payloads.js';

export const STORAGE_PREFIX = 'aura.qr.v1.enrolment.';
export const STORAGE_INDEX = 'aura.qr.v1.index';

/**
 * Storage is injected, not imported from globalThis.
 *
 * The PWA passes window.localStorage; the tests pass a Map. That keeps this
 * module runnable under plain node with no browser, which is the reason the
 * rest of the QR code is testable at all.
 */
const memoryBackend = () => {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    key: (i) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
  };
};

export function createStore({ backend } = {}) {
  const store = backend ?? globalThis.localStorage ?? memoryBackend();
  return new EnrolmentStore(store);
}

export class EnrolmentStore {
  #backend;

  constructor(backend) {
    this.#backend = backend;
  }

  #key(lrn) {
    return `${STORAGE_PREFIX}${lrn}`;
  }

  /**
   * Persist an enrolment from a raw `aura://e?...` payload string.
   *
   * @returns the stored record
   * @throws on a payload that is not a valid enrolment, so a bad scan can never
   *   overwrite a working enrolment with garbage.
   */
  save(payloadText) {
    const decoded = decodePayload(payloadText);

    if (decoded.type !== 'e') {
      throw new Error(
        `enrol: expected an enrolment payload, got type "${decoded.type}". ` +
          'A challenge or response must never be stored as an enrolment.'
      );
    }

    const lrn = normaliseLrn(decoded.lrn);
    if (!isValidLrn(lrn)) {
      throw new Error(`enrol: "${decoded.lrn}" is not a valid LRN`);
    }
    if (!isValidSecret(decoded.secret)) {
      throw new Error('enrol: secret is not valid Base32');
    }

    const record = {
      lrn,
      name: decoded.name,
      section: decoded.section,
      secret: decoded.secret,
      enrolledAt: new Date().toISOString(),
    };

    this.#backend.setItem(this.#key(lrn), JSON.stringify(record));
    // The key is now in the keyspace; #index() reconciles from it and persists.
    this.#index();
    return record;
  }

  /** @returns the record, or null when absent OR unreadable. */
  get(lrn) {
    const key = this.#key(normaliseLrn(lrn));
    const raw = this.#backend.getItem(key);
    if (raw === null) return null;

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // Corrupt entry (truncated write, hand-edited devtools value, storage
      // from an older build). Treat as absent rather than throwing: the phone
      // falls back to "Not enrolled" and the student can re-scan. Crashing here
      // would strand a working device over one bad byte.
      this.#backend.removeItem(key);
      this.#index();
      return null;
    }

    // Shape-check too. A record that parses but is missing the secret would
    // otherwise produce an HMAC attempt with `undefined` as the key material,
    // which fails later with an inscrutable crypto error.
    if (!parsed || typeof parsed !== 'object' ||
        !isValidLrn(parsed.lrn) || !isValidSecret(parsed.secret)) {
      this.#backend.removeItem(this.#key(lrn));
      this.#index().delete(normaliseLrn(lrn));
      return null;
    }

    return parsed;
  }

  has(lrn) {
    return this.get(lrn) !== null;
  }

  /** Every enrolled LRN, sorted, so a picker cannot reshuffle between reads. */
  list() {
    return [...this.#index()].sort();
  }

  records() {
    return this.list().map((lrn) => this.get(lrn)).filter(Boolean);
  }

  remove(lrn) {
    const key = this.#key(normaliseLrn(lrn));
    this.#backend.removeItem(key);
    // The key is gone from the keyspace; #index() reconciles it away.
    this.#index();
  }

  clear() {
    for (const lrn of this.list()) this.#backend.removeItem(this.#key(lrn));
    this.#backend.removeItem(STORAGE_INDEX);
  }

  /**
   * The index is a convenience, not the source of truth.
   *
   * It exists so `list()` does not have to enumerate every localStorage key,
   * which on a shared device would also pick up unrelated keys. But a lost or
   * stale index must never hide a real enrolment, so it is rebuilt from the
   * actual keys whenever it is empty or disagrees with them.
   */
  #index() {
    const index = new Set(
      (() => {
        try {
          const raw = this.#backend.getItem(STORAGE_INDEX);
          const parsed = raw ? JSON.parse(raw) : [];
          return Array.isArray(parsed) ? parsed : [];
        } catch {
          return [];
        }
      })()
    );

    // The keyspace is the source of truth, so reconcile UNCONDITIONALLY.
    //
    // This used to be guarded by `if (found.size > 0 || index.size === 0)`,
    // which skipped the reconcile in exactly the case that needed it: a stale
    // index entry with no matching key -- the last enrolment removed, or a
    // record whose JSON was corrupt and got cleaned up by get(). Both bugs in
    // the old versions collided on the last record:
    //   1. the guard skipped when the keyspace was empty but the index was not;
    //   2. the returned Set was mutated by callers (.add/.delete) AFTER it had
    //      already been persisted, so those mutations were silently lost.
    // list() then reported a phantom LRN forever while has()/get() said false,
    // and app.js picks its state from list().length -- so the phone landed in
    // ENROLLED with an empty student list and a "Not enrolled" badge.
    //
    // The guard existed to avoid wiping a good index when the backend cannot be
    // enumerated, so THAT is what is checked instead. save()/remove() change the
    // key BEFORE calling this, so the reconcile carries their change; there is
    // no separate add/delete left to lose.
    const canEnumerate =
      typeof this.#backend.key === 'function' && typeof this.#backend.length === 'number';
    if (canEnumerate) {
      const found = new Set();
      for (let i = 0; i < this.#backend.length; i++) {
        const key = this.#backend.key(i);
        if (typeof key === 'string' && key.startsWith(STORAGE_PREFIX)) {
          found.add(key.slice(STORAGE_PREFIX.length));
        }
      }
      for (const lrn of index) if (!found.has(lrn)) index.delete(lrn);
      for (const lrn of found) index.add(lrn);
    }

    this.#backend.setItem(STORAGE_INDEX, JSON.stringify([...index].sort()));
    return index;
  }
}