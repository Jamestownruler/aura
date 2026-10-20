/**
 * Sync outbox — durable backup bundles for one-device classrooms
 * (docs/sync-outbox.md).
 *
 * Stance: biometric vaults NEVER leave the device — bundles carry records
 * only (attendance, roster rows, classes). Transport is a plain JSON file
 * the teacher moves by USB/share; merge semantics mirror the database's own
 * (latest timestamp wins, additive — never delete).
 *
 * The pending set is a query, not a table: every write marks synced_at NULL
 * (db.ts), applyBundle re-marks on touch, and markPushed clears exactly the
 * rows a successful export carried.
 */

import { dbService } from './db';
import { mergeAttendanceRow, mergeStudentRow, validateBundle } from './syncMerge';

export interface PendingCounts {
  attendance: number;
  students: number;
}

export interface ApplyResult {
  attendanceApplied: number;
  attendanceSkipped: number;
  studentsApplied: number;
  studentsSkipped: number;
  classesApplied: number;
}

export interface BuiltBundle {
  json: string;
  generatedAt: string;
  /** Exactly the rows the bundle carries — the only rows a successful push may mark synced. */
  rowKeys: {
    attendance: { lrn: string; school_date: string }[];
    students: string[];
  };
}

const DEVICE_ID_KEY = 'device_id';

/** Stable per-install id, kept in the meta table. */
export async function getDeviceId(): Promise<string> {
  const db = await dbService.getDb();
  const row = await db.getFirstAsync<{ value: string }>(
    'SELECT value FROM meta WHERE key = ?',
    DEVICE_ID_KEY
  );
  if (row?.value) return row.value;
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  const id = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  await db.runAsync(
    'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    DEVICE_ID_KEY,
    id
  );
  return id;
}

/** Everything flagged as "has not left this device yet". */
export async function getPendingCounts(): Promise<PendingCounts> {
  const db = await dbService.getDb();
  const attendance = await db.getFirstAsync<{ n: number }>(
    'SELECT COUNT(*) AS n FROM attendance WHERE synced_at IS NULL'
  );
  const students = await db.getFirstAsync<{ n: number }>(
    'SELECT COUNT(*) AS n FROM students WHERE synced_at IS NULL'
  );
  return { attendance: attendance?.n ?? 0, students: students?.n ?? 0 };
}

/** Gather all pending records into a versioned JSON bundle (records only — no vaults). */
export async function buildBundle(): Promise<BuiltBundle> {
  const db = await dbService.getDb();
  const classes = await dbService.getClasses();
  const studentRows = await db.getAllAsync<{
    lrn: string;
    name: string;
    gender: string;
    section: string | null;
    updated_at: string;
  }>('SELECT lrn, name, gender, section, updated_at FROM students WHERE synced_at IS NULL');
  const attendanceRows = await db.getAllAsync<{
    lrn: string;
    name: string;
    gender: string;
    school_date: string;
    timestamp: string;
    time: string;
    status: string;
    method: string;
    confidence: number;
    verified: number;
    section: string | null;
  }>(`SELECT lrn, name, gender, school_date, timestamp, time, status, method, confidence, verified, section
      FROM attendance WHERE synced_at IS NULL`);
  const device_id = await getDeviceId();
  const generatedAt = new Date().toISOString();

  const bundle = {
    format: 'aura-sync-v1' as const,
    device_id,
    generated_at: generatedAt,
    counts: {
      attendance: attendanceRows.length,
      students: studentRows.length,
      classes: classes.length,
    },
    attendance: attendanceRows.map((r) => ({ ...r, verified: Boolean(r.verified) })),
    students: studentRows,
    classes: classes.map((c) => ({
      id: c.id,
      name: c.name,
      period: c.period,
      mode: c.mode,
      created_at: c.createdAt,
    })),
  };

  return {
    json: JSON.stringify(bundle, null, 2),
    generatedAt,
    rowKeys: {
      attendance: attendanceRows.map((r) => ({ lrn: r.lrn, school_date: r.school_date })),
      students: studentRows.map((r) => r.lrn),
    },
  };
}

/** Clear the pending flag for exactly the rows a completed push carried. */
export async function markPushed(
  rowKeys: BuiltBundle['rowKeys'],
  syncedAt: string
): Promise<void> {
  const db = await dbService.getDb();
  await db.withExclusiveTransactionAsync(async (txn) => {
    for (const key of rowKeys.attendance) {
      await txn.runAsync(
        'UPDATE attendance SET synced_at = ? WHERE lrn = ? AND school_date = ?',
        syncedAt,
        key.lrn,
        key.school_date
      );
    }
    for (const lrn of rowKeys.students) {
      await txn.runAsync('UPDATE students SET synced_at = ? WHERE lrn = ?', syncedAt, lrn);
    }
  });
}

/**
 * Merge a pushed bundle into this device. Idempotent: older or equal rows
 * are skipped, so re-importing the same file changes nothing. Imported rows
 * are re-marked pending (synced_at NULL) so a third tablet can receive them.
 * Student templates are never touched — a merged-in learner simply has no
 * local biometrics until they re-enroll here.
 */
export async function applyBundle(raw: unknown): Promise<ApplyResult> {
  const validated = validateBundle(raw);
  if (!validated.ok) throw new Error(validated.error);
  const bundle = validated.bundle;
  const db = await dbService.getDb();
  const result: ApplyResult = {
    attendanceApplied: 0,
    attendanceSkipped: 0,
    studentsApplied: 0,
    studentsSkipped: 0,
    classesApplied: 0,
  };

  await db.withExclusiveTransactionAsync(async (txn) => {
    for (const cls of bundle.classes as {
      id?: unknown;
      name?: unknown;
      period?: unknown;
      mode?: unknown;
      created_at?: unknown;
      createdAt?: unknown;
    }[]) {
      if (typeof cls?.id !== 'string' || !cls.id || typeof cls.name !== 'string' || !cls.name) {
        continue;
      }
      // Bundles normalize on created_at (snake); createdAt (camel) is accepted
      // from pre-normalization bundles. Stale rows are skipped so an old
      // bundle can never clobber a newer local rename.
      const createdAt =
        typeof cls.created_at === 'string' && cls.created_at
          ? cls.created_at
          : typeof cls.createdAt === 'string' && cls.createdAt
            ? cls.createdAt
            : new Date().toISOString();
      const existingCls = await txn.getFirstAsync<{ created_at: string }>(
        'SELECT created_at FROM classes WHERE id = ?',
        cls.id
      );
      if (existingCls && !(createdAt > existingCls.created_at)) {
        continue; // equal or older — nothing to merge
      }
      await txn.runAsync(
        `INSERT INTO classes (id, name, period, mode, created_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name, period = excluded.period, mode = excluded.mode`,
        [
          cls.id,
          cls.name,
          cls.period === 'am' ? 'am' : 'pm',
          cls.mode === 'testing' ? 'testing' : 'regular',
          createdAt,
        ]
      );
      result.classesApplied++;
    }

    for (const a of bundle.attendance as Array<Record<string, unknown>>) {
      const lrn = typeof a.lrn === 'string' ? a.lrn : '';
      const schoolDate = typeof a.school_date === 'string' ? a.school_date : '';
      const timestamp = typeof a.timestamp === 'string' ? a.timestamp : '';
      if (!lrn || !schoolDate || !timestamp) {
        result.attendanceSkipped++;
        continue;
      }
      const section = typeof a.section === 'string' && a.section ? a.section : 'am';
      const existing = await txn.getFirstAsync<{ timestamp: string }>(
        'SELECT timestamp FROM attendance WHERE lrn = ? AND school_date = ? AND section = ?',
        lrn,
        schoolDate,
        section
      );
      if (mergeAttendanceRow(existing?.timestamp ?? null, timestamp) === 'skip') {
        result.attendanceSkipped++;
        continue;
      }
      await txn.runAsync(
        `INSERT INTO attendance
           (lrn, name, gender, school_date, timestamp, time, status, method, confidence, verified, section, synced_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT(lrn, school_date) DO UPDATE SET
           name = excluded.name, gender = excluded.gender, timestamp = excluded.timestamp,
           time = excluded.time, status = excluded.status, method = excluded.method,
           confidence = excluded.confidence, verified = excluded.verified,
           section = excluded.section, synced_at = NULL`,
        [
          lrn,
          typeof a.name === 'string' ? a.name : '',
          a.gender === 'F' ? 'F' : 'M',
          schoolDate,
          timestamp,
          typeof a.time === 'string' ? a.time : '',
          a.status === 'LATE' ? 'LATE' : 'ON TIME',
          // The method is carried through, not collapsed. Collapsing it to
          // face/palm would mean a 'qr' or 'pin' check-in left the device
          // labelled as a face check-in — in the merged rows, and therefore in
          // the research data, with nothing to notice.
          a.method === 'palm' || a.method === 'qr' || a.method === 'pin' ? a.method : 'face',
          typeof a.confidence === 'number' ? a.confidence : 0,
          a.verified ? 1 : 0,
          typeof a.section === 'string' ? a.section : null,
        ]
      );
      result.attendanceApplied++;
    }

    for (const s of bundle.students as Array<Record<string, unknown>>) {
      const lrn = typeof s.lrn === 'string' ? s.lrn : '';
      const updatedAt = typeof s.updated_at === 'string' ? s.updated_at : '';
      if (!lrn || !updatedAt) {
        result.studentsSkipped++;
        continue;
      }
      const existing = await txn.getFirstAsync<{ updated_at: string }>(
        'SELECT updated_at FROM students WHERE lrn = ?',
        lrn
      );
      if (mergeStudentRow(existing?.updated_at ?? null, updatedAt) === 'skip') {
        result.studentsSkipped++;
        continue;
      }
      // Vaults are intentionally absent from the INSERT — a merged learner
      // keeps whatever local templates it already has (conflict path) or
      // none (fresh insert) and can re-enroll.
      await txn.runAsync(
        `INSERT INTO students (lrn, name, gender, section, face_vault, palm_vault, created_at, updated_at, synced_at)
         VALUES (?, ?, ?, ?, NULL, NULL, ?, ?, NULL)
         ON CONFLICT(lrn) DO UPDATE SET
           name = excluded.name, gender = excluded.gender,
           section = COALESCE(excluded.section, students.section),
           updated_at = excluded.updated_at, synced_at = NULL`,
        [
          lrn,
          typeof s.name === 'string' ? s.name : '',
          s.gender === 'F' ? 'F' : 'M',
          typeof s.section === 'string' ? s.section : null,
          updatedAt,
          updatedAt,
        ]
      );
      result.studentsApplied++;
    }
  });

  return result;
}
