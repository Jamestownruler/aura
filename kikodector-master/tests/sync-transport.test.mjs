// The sync transport, exercised against the LIVE receiver.
//
// WHY THIS HITS THE REAL SERVER
//   The interesting failures in a transport are the ones a mocked fetch cannot
//   produce: a 401 from a wrong token, a body that is not the bundle format,
//   a row that is already newer on the server. All of those live in the
//   receiver, not in this file.
//
//   The test pushes a bundle under a throwaway device id and then removes its
//   rows, so the research dataset stays clean. If the receiver is unreachable
//   the live leg SKIPS rather than fails: the receiver needs a token that is
//   not in the repository, and a machine without it must still be able to run
//   the suite.
//
// RUN
//   AURA_SYNC_TEST_WRITE_TOKEN=<write token> AURA_SYNC_TEST_READ_TOKEN=<read token>
//   node --import ./tests/register-ts.mjs tests/sync-transport.test.js
//
//   Without those env vars the live leg is skipped and the offline leg still
//   runs.

import { pushBundle } from '../src/services/syncTransport.ts';

const ENDPOINT = 'https://aura-qr.pages.dev/api/push';
const RECORDS = 'https://aura-qr.pages.dev/api/records';

const writeToken = process.env.AURA_SYNC_TEST_WRITE_TOKEN;
const readToken = process.env.AURA_SYNC_TEST_READ_TOKEN;

let passed = 0;
let failed = 0;
let skipped = 0;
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

const skip = (name, why) => {
  skipped++;
  console.log(`SKIP ${name} (${why})`);
};

// A row under a device id that is obviously test data, removed afterwards.
// The account and database ids are not secrets — the Cloudflare token is, and
// it is only needed for the cleanup leg.
const CF_ACCOUNT_ID = '2809f2969ee053a962b0d1e6393f1938';
const CF_DB_ID = 'b710f987-db23-4c4b-9bc7-ce05e6f67d17';
const CF_TOKEN = process.env.CLOUDFLARE_API_TOKEN;

const TEST_DEVICE = 'test-transport-device';
const TEST_LRN = '999999999998';

/**
 * The timestamp has to be FRESH on every run.
 *
 * The receiver is append-only and keyed (lrn, school_date, section), so a
 * re-push of the same timestamp applies nothing — which is the correct
 * behaviour, but it would make this test pass for the wrong reason on the
 * second run. A newer timestamp updates the row in place, so `applied` is 1
 * every time AND only one test row ever exists.
 */
const freshStamp = () => new Date().toISOString();

/** Remove the test rows so the research dataset stays clean. */
async function purgeTestRows() {
  if (!CF_TOKEN) return false;
  const sql = `DELETE FROM attendance WHERE lrn='${TEST_LRN}'; DELETE FROM students WHERE lrn='${TEST_LRN}';`;
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT_ID}/d1/database/${CF_DB_ID}/query`,
    {
      method: 'POST',
      headers: { authorization: `Bearer ${CF_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ sql }),
    }
  );
  return response.ok;
}

const bundle = (timestamp) => ({
  format: 'aura-sync-v1',
  device_id: TEST_DEVICE,
  generated_at: timestamp,
  counts: { attendance: 1, students: 1, classes: 0 },
  attendance: [
    {
      lrn: TEST_LRN,
      name: 'Transport, Test',
      gender: 'M',
      school_date: '2026-10-20',
      timestamp,
      time: '09:00',
      status: 'present',
      method: 'qr',
      confidence: 1,
      verified: true,
      section: 'am',
    },
  ],
  students: [
    {
      lrn: TEST_LRN,
      name: 'Transport, Test',
      gender: 'M',
      section: 'am',
      updated_at: timestamp,
    },
  ],
  classes: [],
});

async function main() {
  // ------------------------------------------------------------- offline leg

  // A wrong token must NOT be reported as success, and must not throw.
  const wrongToken = await pushBundle(
    ENDPOINT,
    'not-a-real-token',
    JSON.stringify(bundle('2026-10-20T10:00:00.000Z'))
  );
  check(
    'a wrong token is rejected, not thrown',
    wrongToken.ok === false && wrongToken.status === 401,
    JSON.stringify(wrongToken)
  );

  // A malformed bundle must be refused by the server, not accepted.
  const malformed = await pushBundle(ENDPOINT, writeToken ?? 'placeholder', JSON.stringify({ format: 'wrong' }));
  check('a malformed bundle is refused', malformed.ok === false, JSON.stringify(malformed));

  // An unreachable host must come back as a failure, not an exception.
  const unreachable = await pushBundle(
    'https://127.0.0.1:9/api/push',
    'token',
    JSON.stringify(bundle('2026-10-20T10:00:00.000Z'))
  );
  check(
    'an unreachable host is a failure, not an exception',
    unreachable.ok === false && typeof unreachable.error === 'string',
    JSON.stringify(unreachable)
  );

  // --------------------------------------------------------------- live leg

  if (!writeToken || !readToken) {
    skip('live push applies the bundle', 'no AURA_SYNC_TEST_WRITE_TOKEN in the environment');
    skip('a re-push applies nothing new', 'no AURA_SYNC_TEST_WRITE_TOKEN in the environment');
    skip('the pushed row is readable back', 'no AURA_SYNC_TEST_READ_TOKEN in the environment');
  } else {
    // The SAME bundle twice: the first applies, the second applies nothing.
    // Idempotency is the point — a re-push must not double-count a check-in.
    const stamp = freshStamp();
    const first = await pushBundle(ENDPOINT, writeToken, JSON.stringify(bundle(stamp)));
    check(
      'live push applies the bundle',
      first.ok === true && first.applied?.attendance === 1,
      JSON.stringify(first)
    );

    const second = await pushBundle(ENDPOINT, writeToken, JSON.stringify(bundle(stamp)));
    check(
      'a re-push applies nothing new',
      second.ok === true && second.applied?.attendance === 0,
      JSON.stringify(second)
    );

    const read = await fetch(RECORDS, { headers: { authorization: `Bearer ${readToken}` } });
    const text = await read.text();
    check('the pushed row is readable back', read.ok === true && text.includes(TEST_LRN), `status ${read.status}`);

    // Clean up: the receiver has no DELETE endpoint (deliberately — it is
    // append-only and additive), so the rows are removed through the D1 API.
    const purged = await purgeTestRows();
    check(
      'the test rows are removed again',
      purged,
      purged ? '' : 'no CLOUDFLARE_API_TOKEN in the environment'
    );
  }

  console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped`);
  if (failed) {
    console.log('\nFAILURES:');
    for (const f of failures) console.log(`  - ${f}`);
  }
  process.exit(failed === 0 ? 0 : 1);
}

main();
