// Enrolment storage + state machine, step 4 of AuRA-QR/PWA-PLAN.md.
//
// Runs under plain node: the store takes its backend by injection and the app
// takes its challenge-response function by injection, so no browser is involved.
// The browser-only half of step 4 (the scanner wiring, and rendering a response
// the kiosk can actually read) is covered by e2e/browser.test.mjs.

import {
  createStore,
  STORAGE_PREFIX,
  EnrolmentStore,
} from './pwa/storage.js';
import { createApp, AppState, ResultKind } from './pwa/app.js';
import {
  encodeChallenge,
  encodeEnrolment,
  encodeResponse,
  decodePayload,
} from './pwa/payloads.js';

let passed = 0;
let failed = 0;

const check = (name, condition, detail = '') => {
  if (condition) {
    passed++;
    console.log(`PASS ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    failed++;
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
};

const SECRET = 'GEZDGNBVGY3TQOJQ';
const LRN = '107901160027';

const enrol = (over = {}) =>
  encodeEnrolment({ lrn: LRN, name: 'Dela Cruz', section: 'am', secret: SECRET, ...over });

/** In-memory localStorage stand-in with the same surface. */
function fakeLocalStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    key: (i) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
    _map: map,
  };
}

const newStore = () => createStore({ backend: fakeLocalStorage() });

// ---------------------------------------------------------------- storage

console.log('\n=== storage ===');
{
  const store = newStore();
  const rec = store.save(enrol());

  check('saves an enrolment payload', rec.lrn === LRN, rec.lrn);
  check('round trips the record', store.get(LRN)?.secret === SECRET);
  check('lists the enrolled LRN', store.list().length === 1, store.list().join(','));
  check('has() agrees with get()', store.has(LRN) === true);
}

{
  // The single entry point must not be bypassable by handing it the wrong type.
  const store = newStore();
  store.save(enrol());

  let threw = false;
  try { store.save(encodeChallenge({ lrn: LRN, nonce: 'a'.repeat(32) })); }
  catch { threw = true; }
  check('refuses to store a challenge as an enrolment', threw);

  threw = false;
  try { store.save(encodeResponse({ lrn: LRN, resp: '75cd74fde7d153ba' })); }
  catch { threw = true; }
  check('refuses to store a response as an enrolment', threw);

  threw = false;
  try { store.save('https://example.com/not-aura'); }
  catch { threw = true; }
  check('refuses to store a foreign URL', threw);
}

{
  const store = newStore();
  store.save(enrol());
  const before = store.get(LRN);

  // A failed save must not damage an existing working enrolment.
  try { store.save(enrol({ secret: 'not-base32!' })); } catch { /* expected */ }
  check('a rejected save leaves the existing enrolment intact',
    store.get(LRN)?.secret === before.secret, store.get(LRN)?.secret);
}

{
  const store = newStore();
  store.save(enrol({ lrn: '107901160027' }));
  store.save(enrol({ lrn: '107402160314', name: 'Santos, R.', section: 'pm' }));

  check('keeps separate enrolments per LRN', store.list().length === 2, store.list().join(','));
  check('isolates one student from another',
    store.get('107901160027').name === 'Dela Cruz' &&
    store.get('107402160314').name === 'Santos, R.');
  check('does not leak one student secret to another',
    store.get('107402160314').secret === SECRET);

  store.remove('107901160027');
  check('remove deletes exactly one', store.list().length === 1, store.list().join(','));
  check('removed LRN reads as absent', store.get('107901160027') === null);
}

{
  // Re-enrolment is the normal case (a replaced phone), not an error path.
  const store = newStore();
  store.save(enrol());
  store.save(enrol({ secret: 'MZXW6YTBOI======' }));

  check('re-enrolment overwrites rather than duplicating', store.list().length === 1);
  check('re-enrolment replaces the secret', store.get(LRN).secret === 'MZXW6YTBOI======');
}

{
  // A lost index must never hide a real enrolment.
  const backend = fakeLocalStorage();
  const store = createStore({ backend });
  store.save(enrol());
  backend.removeItem('aura.qr.v1.index');

  check('rebuilds a lost index from the keyspace', store.list().length === 1, store.list().join(','));
}

{
  const backend = fakeLocalStorage();
  const store = createStore({ backend });
  store.save(enrol());

  // Truncated write / hand-edited value.
  backend.setItem(`${STORAGE_PREFIX}${LRN}`, '{"lrn":"107');

  check('corrupt JSON reads as absent rather than throwing', store.get(LRN) === null);
  check('corrupt entry is cleaned up', backend.getItem(`${STORAGE_PREFIX}${LRN}`) === null);
}

{
  const backend = fakeLocalStorage();
  const store = createStore({ backend });
  store.save(enrol());

  // Parses fine, but is missing the secret: would produce an HMAC attempt with
  // undefined key material and an inscrutable crypto error later.
  backend.setItem(`${STORAGE_PREFIX}${LRN}`, JSON.stringify({ lrn: LRN, name: 'X' }));

  check('a record without a secret reads as absent', store.get(LRN) === null);
}

{
  const store = newStore();
  store.save(enrol({ lrn: '107901160027' }));
  store.save(enrol({ lrn: '107402160314' }));
  store.clear();
  check('clear removes everything', store.list().length === 0);
  check('clear is safe on an empty store', newStore().clear() === undefined);
}

// REGRESSION: #index() used to reconcile only when the keyspace was non-empty,
// and the Set it returned was mutated by callers AFTER being persisted, so the
// mutation was lost. Both bugs collided on the LAST record: removing it (or
// cleaning up a corrupt one) left a phantom LRN that list() reported forever
// while has()/get() said false. app.js derives its state from list().length, so
// the phone landed in ENROLLED with an empty student list.
//
// The pre-existing "remove deletes exactly one" test above removes one of TWO
// records, which masks the bug, and clear() removes the whole index key.
{
  const backend = fakeLocalStorage();
  const store = createStore({ backend });
  store.save(enrol());
  store.remove(LRN);
  check('removing the last record leaves no phantom in list()',
    store.list().length === 0 && store.records().length === 0, store.list().join(','));
  check('and the persisted index is empty',
    backend.getItem('aura.qr.v1.index') === '[]', backend.getItem('aura.qr.v1.index'));
}
{
  const backend = fakeLocalStorage();
  const store = createStore({ backend });
  store.save(enrol());
  backend.setItem(`${STORAGE_PREFIX}${LRN}`, '{"lrn":"107');
  store.get(LRN); // reads as absent and cleans up the corrupt key
  check('cleaning up the last corrupt record leaves no phantom in list()',
    store.list().length === 0, store.list().join(','));
}

// ------------------------------------------------------------ state machine

console.log('\n=== state machine ===');
{
  const store = newStore();
  const app = createApp({ store, challengeResponse: async () => '75cd74fde7d153ba' });

  check('starts UNENROLLED with nothing stored', app.state === AppState.UNENROLLED);
  check('nothing is enrolled yet', store.list().length === 0);

  // A challenge before any student is chosen. The phone cannot know which
  // secret to use, and must say so rather than failing opaquely.
  await app.onScanned(encodeChallenge({ lrn: LRN, nonce: '4b81e0a1c2d3e4f5a6b7c8d9e0f1a2b3' }));

  check('a challenge with no selection does not proceed', app.responsePayload === null);
  check('and explains what to do first',
    /scan the tablet first|choose your name/i.test(app.lastError), app.lastError);
  check('and never stores anything', store.list().length === 0);
}

{
  const store = newStore();
  const app = createApp({ store, challengeResponse: async () => '75cd74fde7d153ba' });

  await app.onScanned('https://example.com/not-aura');
  check('a foreign URL yields INVALID_PAYLOAD', app.result === ResultKind.INVALID_PAYLOAD);
  check('and always carries a reason the student can read',
    typeof app.lastError === 'string' && app.lastError.length > 0, app.lastError);
  check('and lands somewhere recoverable', app.state === AppState.RESULT);

  app.reset();
  check('reset always returns to a usable state', app.state === AppState.UNENROLLED);
}

{
  const store = newStore();
  const app = createApp({ store, challengeResponse: async () => '75cd74fde7d153ba' });

  await app.onScanned(enrol());
  check('scanning an enrolment stores it', store.has(LRN));
  check('and selects the student', app.state === AppState.ENROLLED && app.current.lrn === LRN);
  check('with ENROLLED as the result kind', app.result === ResultKind.ENROLLED);
}

{
  const store = newStore();
  const app = createApp({ store, challengeResponse: async () => '75cd74fde7d153ba' });
  await app.onScanned(enrol());

  const nonce = '4b81e0a1c2d3e4f5a6b7c8d9e0f1a2b3';
  await app.onScanned(encodeChallenge({ lrn: LRN, nonce }));

  check('a matching challenge produces a response', app.result === ResultKind.OK);
  check('the response is a valid payload', (() => {
    try { return decodePayload(app.responsePayload).type === 'r'; } catch { return false; }
  })(), app.responsePayload);
  check('the response carries the right LRN',
    decodePayload(app.responsePayload).lrn === LRN);
  check('RESULT is terminal', app.isTerminal === true);

  // Regression: the response lived only on a getter and never made it into
  // snapshot(). The view renders from the snapshot onChange delivers, so it saw
  // undefined, skipped rendering, and left the student holding a blank canvas
  // under a "show this to the tablet" message.
  {
    const seen = [];
    const app2 = createApp({
      store,
      challengeResponse: async () => '75cd74fde7d153ba',
      onChange: (s) => seen.push(s),
    });
    app2.select(LRN);
    await app2.onScanned(encodeChallenge({ lrn: LRN, nonce }));
    const delivered = seen.filter((s) => s.responsePayload);
    check('onChange delivers the response payload in its snapshot',
      delivered.length > 0, delivered.length ? delivered[0].responsePayload.slice(0, 34) + '…' : 'never seen');
    check('the snapshot matches the getter',
      delivered.length > 0 && delivered[0].responsePayload === app2.responsePayload);
  }

  app.reset();
  check('reset returns to ENROLLED after a result', app.state === AppState.ENROLLED);
  check('reset clears the response payload', app.responsePayload === null);
}

{
  // The common failure: the phone points at the wrong tablet.
  const store = newStore();
  const app = createApp({ store, challengeResponse: async () => '75cd74fde7d153ba' });
  await app.onScanned(enrol());

  await app.onScanned(encodeChallenge({ lrn: '107402160314', nonce: '4b81e0a1c2d3e4f5a6b7c8d9e0f1a2b3' }));

  check('a challenge for another student is rejected', app.result === ResultKind.WRONG_STUDENT);
  check('and explains what to do instead', /wrong tablet|own tablet/i.test(app.lastError),
    app.lastError);
  check('and does not sign anything', app.responsePayload === null);
}

{
  // A response arriving at the phone is nonsense and must not be half-processed.
  const store = newStore();
  const app = createApp({ store, challengeResponse: async () => '75cd74fde7d153ba' });
  await app.onScanned(enrol());
  await app.onScanned(encodeResponse({ lrn: LRN, resp: '75cd74fde7d153ba' }));

  check('a response sent to the phone is rejected', app.result === ResultKind.INVALID_PAYLOAD);
}

{
  // Web Crypto blocked: the PWA-PLAN gotcha. Must be a visible state, never a
  // silent hang, because the app has no fallback for this.
  const store = newStore();
  const app = createApp({
    store,
    challengeResponse: async () => { throw new Error('HMAC-SHA1 not permitted'); },
  });
  await app.onScanned(enrol());
  await app.onScanned(encodeChallenge({ lrn: LRN, nonce: '4b81e0a1c2d3e4f5a6b7c8d9e0f1a2b3' }));

  check('a blocked crypto step surfaces as its own result',
    app.result === ResultKind.CRYPTO_UNAVAILABLE, app.result);
  check('and names the reason', /not permitted/.test(app.lastError), app.lastError);
  check('and produces no response rather than a wrong one', app.responsePayload === null);
}

{
  // REGRESSION: a malformed nonce is an INVALID payload, not a crypto failure.
  // decodePayload did not validate the nonce shape, so hexDecode threw inside
  // challengeResponse and answer()'s catch labelled it CRYPTO_UNAVAILABLE --
  // telling the student their browser was broken when the QR was simply wrong.
  const store = newStore();
  const app = createApp({ store, challengeResponse: async () => 'deadbeefdeadbeef' });
  await app.onScanned(enrol());
  await app.onScanned('aura://c?v=1&lrn=' + LRN + '&nonce=' + 'z'.repeat(32));
  check('a malformed nonce is INVALID_PAYLOAD, not a crypto failure',
    app.result === ResultKind.INVALID_PAYLOAD, app.result);
  check('and says the nonce is the problem, not the browser',
    /nonce/i.test(app.lastError), app.lastError);
}

{
  // Camera denial is not a scanned payload, so it has its own entry point.
  // Before cameraError existed, index.html fed '' through onScanned() and the
  // student saw "That QR is not an AuRA code" for a permission prompt they
  // never got to answer.
  const app = createApp({ store: newStore(), challengeResponse: async () => 'x' });
  app.cameraError(ResultKind.CAMERA_DENIED, 'Camera permission denied.');
  check('cameraError lands in RESULT with a camera result kind',
    app.state === AppState.RESULT && app.result === ResultKind.CAMERA_DENIED, app.result);
  check('and carries the camera reason', /permission denied/i.test(app.lastError), app.lastError);
}

{
  const store = newStore();
  const seen = [];
  const app = createApp({
    store,
    challengeResponse: async () => '75cd74fde7d153ba',
    onChange: (s) => seen.push(s.state),
  });
  await app.onScanned(enrol());
  await app.onScanned(encodeChallenge({ lrn: LRN, nonce: '4b81e0a1c2d3e4f5a6b7c8d9e0f1a2b3' }));

  check('every transition is announced', seen.length >= 2, seen.join(' -> '));
  check('CHECKING is announced on the way through', seen.includes(AppState.CHECKING));
  check('RESULT is announced at the end', seen[seen.length - 1] === AppState.RESULT);
}

{
  // Re-enrolment from RESULT must work without a separate flow.
  const store = newStore();
  const app = createApp({ store, challengeResponse: async () => '75cd74fde7d153ba' });
  await app.onScanned(enrol());
  await app.onScanned(encodeChallenge({ lrn: LRN, nonce: '4b81e0a1c2d3e4f5a6b7c8d9e0f1a2b3' }));
  await app.onScanned(enrol({ secret: 'MZXW6YTBOI======' }));

  check('re-enrol works from a terminal state', app.state === AppState.ENROLLED);
  check('and replaces the secret', store.get(LRN).secret === 'MZXW6YTBOI======');
  check('still only one enrolment', store.list().length === 1);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);