// AuRA sync receiver — POST /api/push
//
// The kiosk pushes its outbox bundle (format `aura-sync-v1`) here. The bundle
// carries RECORDS ONLY — attendance, roster rows, class rows. It never carries
// biometric material: face templates, palm ridges and QR secrets stay on the
// device, and nothing in this file or in the D1 schema has a place to put them.
//
// AUTH
//   A bearer token in `Authorization`, compared against the `AURA_WRITE_TOKEN`
//   secret. The token is a random string the device is configured with; it is
//   NOT a student identifier and grants access to attendance rows only.
//
// MERGE
//   Mirrors the device's own semantics (docs/sync-outbox.md): attendance is
//   keyed (lrn, school_date, section) and the newer timestamp wins; students
//   merge by LRN on updated_at; classes by id on created_at. Rows are additive
//   and never deleted, so a re-push of the same bundle changes nothing.
//
// RESPONSE
//   { ok, received, applied, skipped }. The device clears its pending set only
//   after a 2xx, and clears exactly the rows its bundle carried — the server
//   holds those rows either way (applied now, or a newer version already
//   there), so clearing on a 2xx can never lose a record.

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' };

/** D1 caps statements per request; 50 keeps well under it. */
const BATCH_SIZE = 50;

/** Length-independent-enough compare for two fixed-length secrets. */
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

/** The bundle must be a small, well-formed object — not an arbitrary blob. */
function isBundle(value) {
  if (!value || typeof value !== 'object') return false;
  if (value.format !== 'aura-sync-v1') return false;
  if (!Array.isArray(value.attendance)) return false;
  if (!Array.isArray(value.students)) return false;
  if (!Array.isArray(value.classes)) return false;
  if (value.attendance.length > 20000) return false;
  if (value.students.length > 20000) return false;
  if (value.classes.length > 500) return false;
  return true;
}

const str = (v, max = 200) => (typeof v === 'string' && v.length > 0 ? v.slice(0, max) : null);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * Run statements in chunks and total the rows actually written.
 * `meta.changes` is 0 for a row the server already had in a newer version,
 * which is exactly the "this bundle carried nothing new" case.
 */
async function runAll(db, statements) {
  let changes = 0;
  for (let i = 0; i < statements.length; i += BATCH_SIZE) {
    const chunk = statements.slice(i, i + BATCH_SIZE);
    if (chunk.length === 0) continue;
    const results = await db.batch(chunk);
    for (const result of results) changes += Number(result?.meta?.changes ?? 0);
  }
  return changes;
}

export async function onRequestPost({ request, env }) {
  const auth = request.headers.get('authorization') ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!env.AURA_WRITE_TOKEN || !safeEqual(token, env.AURA_WRITE_TOKEN)) {
    return json({ ok: false, error: 'unauthorised' }, 401);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: 'body is not JSON' }, 400);
  }
  if (!isBundle(body)) {
    return json({ ok: false, error: 'not an aura-sync-v1 bundle' }, 400);
  }

  const deviceId = str(body.device_id, 64) ?? 'unknown';
  const receivedAt = new Date().toISOString();
  const db = env.AURA_DB;

  // A malformed row is skipped, not fatal: one bad row must not cost the
  // teacher the other 200 check-ins in the bundle. Skipped rows stay pending
  // on the device, so nothing is silently lost.
  const attendanceStatements = [];
  let attendanceSkipped = 0;
  for (const row of body.attendance) {
    const lrn = str(row.lrn, 32);
    const schoolDate = str(row.school_date, 32);
    if (!lrn || !schoolDate) {
      attendanceSkipped += 1;
      continue;
    }
    // section is part of the primary key. A NULL there would make every push
    // of the same row a NEW row, so it is normalised rather than left null.
    const section = str(row.section, 16) ?? 'unknown';
    attendanceStatements.push(
      db
        .prepare(
          `INSERT INTO attendance
             (lrn, name, gender, school_date, timestamp, time, status, method,
              confidence, verified, section, device_id, received_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(lrn, school_date, section) DO UPDATE SET
             name = excluded.name,
             gender = excluded.gender,
             timestamp = excluded.timestamp,
             time = excluded.time,
             status = excluded.status,
             method = excluded.method,
             confidence = excluded.confidence,
             verified = excluded.verified,
             device_id = excluded.device_id,
             received_at = excluded.received_at
           WHERE excluded.timestamp > attendance.timestamp`
        )
        .bind(
          lrn,
          str(row.name, 120) ?? '',
          str(row.gender, 8),
          schoolDate,
          str(row.timestamp, 64) ?? receivedAt,
          str(row.time, 32),
          str(row.status, 32),
          str(row.method, 32),
          num(row.confidence),
          row.verified ? 1 : 0,
          section,
          deviceId,
          receivedAt
        )
    );
  }

  const studentStatements = [];
  let studentsSkipped = 0;
  for (const row of body.students) {
    const lrn = str(row.lrn, 32);
    if (!lrn) {
      studentsSkipped += 1;
      continue;
    }
    studentStatements.push(
      db
        .prepare(
          `INSERT INTO students (lrn, name, gender, section, updated_at, device_id, received_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(lrn) DO UPDATE SET
             name = excluded.name,
             gender = excluded.gender,
             section = excluded.section,
             updated_at = excluded.updated_at,
             device_id = excluded.device_id,
             received_at = excluded.received_at
           WHERE excluded.updated_at > students.updated_at`
        )
        .bind(
          lrn,
          str(row.name, 120),
          str(row.gender, 8),
          str(row.section, 16),
          str(row.updated_at, 64) ?? receivedAt,
          deviceId,
          receivedAt
        )
    );
  }

  const classStatements = [];
  let classesSkipped = 0;
  for (const row of body.classes) {
    const id = str(row.id, 64);
    if (!id) {
      classesSkipped += 1;
      continue;
    }
    classStatements.push(
      db
        .prepare(
          `INSERT INTO classes (id, name, period, mode, created_at, device_id, received_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             period = excluded.period,
             mode = excluded.mode,
             created_at = excluded.created_at,
             device_id = excluded.device_id,
             received_at = excluded.received_at
           WHERE excluded.created_at > classes.created_at`
        )
        .bind(
          id,
          str(row.name, 120),
          str(row.period, 32),
          str(row.mode, 32),
          str(row.created_at, 64) ?? receivedAt,
          deviceId,
          receivedAt
        )
    );
  }

  const attendanceApplied = await runAll(db, attendanceStatements);
  const studentsApplied = await runAll(db, studentStatements);
  const classesApplied = await runAll(db, classStatements);

  await db
    .prepare(
      `INSERT INTO pushes (device_id, received_at, attendance, students, classes)
       VALUES (?, ?, ?, ?, ?)`
    )
    .bind(deviceId, receivedAt, attendanceApplied, studentsApplied, classesApplied)
    .run();

  return json({
    ok: true,
    received: {
      attendance: body.attendance.length,
      students: body.students.length,
      classes: body.classes.length,
    },
    applied: {
      attendance: attendanceApplied,
      students: studentsApplied,
      classes: classesApplied,
    },
    skipped: {
      attendance: attendanceSkipped,
      students: studentsSkipped,
      classes: classesSkipped,
    },
    received_at: receivedAt,
  });
}
