/**
 * Local SQLite database for AURA (expo-sqlite, SDK 57).
 *
 * Owns three concerns the old AsyncStorage blobs couldn't:
 *   - attendance history: one row per (student, school day) instead of a
 *     single latest-per-LRN blob that erased previous days
 *   - enrollments: per-row encrypted templates + `section` slot for the
 *     upcoming AM/PM batch feature
 *   - sync-ready writes: `synced_at IS NULL` marks rows the future
 *     outbox layer still has to push
 *
 * Migration of legacy AsyncStorage data happens once, inside a transaction,
 * and never deletes the old keys (non-destructive rollback).
 */

import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { encryptPayload, decryptPayload, isVaultEnvelope } from '../utils/templateVault';
import { toLocalDateKey } from '../utils/timeUtils';
import { GUMAMELA_ROSTER } from '../config/gumamelaRoster';
import { LOCAL_STUDENTS } from '../config/localStudents';
import type { ClassRecord, SectionId } from '../config/sections';

const DB_NAME = 'aura.db';
// v6 (2026-09-15): students.ridge_vault + students_deleted tombstones.
// v7 (2026-10-12): qr_secrets — the AuRA QR second factor's per-learner HMAC
//   secret (AuRA-QR/PWA-PLAN.md step 6). Sealed with the same vault as
//   biometrics and deliberately kept OUT of sync bundles; see the v7 block.
// v8 (2026-10-20): pin_state — the rotating PIN factor's per-learner replay
//   and lockout counters. It holds NO secret: the PIN is a TOTP over the same
//   secret as the QR factor, so there is nothing here worth sealing and
//   nothing here worth syncing either.
// MUST stay in lockstep with the migration blocks below — a version bump
// without its block (or the reverse) is exactly the fresh-install-vs-upgrade
// split that broke v1→v2 installs before (docs/HANDOFF-2026-09-13.md §6).
const DB_VERSION = 8;

// Legacy AsyncStorage keys — kept in sync with the pre-SQLite services.
const LEGACY_ENROLLMENTS_KEY = '@aura_local_enrollments';
const LEGACY_ATTENDANCE_KEY = '@aura_attendance_records';
const LEGACY_SETTINGS_KEY = '@aura_settings';

/**
 * Settings key for the research-server access token.
 *
 * The token is the device's only credential for the sync server, so it is
 * stored sealed (see dbService.setSyncToken) rather than as a bare string.
 */
const SYNC_TOKEN_SETTING_KEY = 'sync_server_token';

/** One learner's PIN counters. Mirrors the PinState shape in pinRules.ts. */
export interface PinStateRow {
  lastCounter: number;
  fails: number;
  lockedUntil: number;
  lockoutMs: number;
}

/** The same thing as the database stores it: snake_case columns. */
interface PinStateDbRow {
  last_counter: number;
  fails: number;
  locked_until: number;
  lockout_ms: number;
}

export interface StoredEnrollment {
  name: string;
  gender?: 'M' | 'F';
  section?: string;
  faceEmbedding?: number[];
  palmTemplate?: number[];
  /**
   * 1.7-2 base64 CompCode reference, paired with `palmTemplate` (v6). Absent
   * = ridge fusion skips = documented plain-1.7 behaviour. Never exported in
   * sync bundles — biometric material does not leave the device.
   */
  ridgeCode?: string;
}

let dbPromise: Promise<SQLiteDatabase> | null = null;

export function getDb(): Promise<SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = openDatabaseAsync(DB_NAME)
      .then(async (db) => {
        await db.execAsync('PRAGMA journal_mode = WAL');
        await migrate(db);
        await seedGumamela(db);
        // Import INSIDE the cached promise: every concurrent first caller
        // (theme, roster, attendance startup loads) then awaits the same
        // completion and can never read pre-import (empty) data.
        await importLegacyAsyncStorage(db);
        return db;
      })
      .catch((error) => {
        dbPromise = null; // a failed open must not be cached
        throw error;
      });
  }
  return dbPromise;
}

async function migrate(db: SQLiteDatabase): Promise<void> {
  const versionRow = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const currentVersion = versionRow?.user_version ?? 0;
  if (currentVersion >= DB_VERSION) return;

  if (currentVersion === 0) {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY NOT NULL,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS students (
        lrn TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        gender TEXT NOT NULL DEFAULT 'M',
        section TEXT,
        face_vault TEXT,
        palm_vault TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS attendance (
        lrn TEXT NOT NULL,
        name TEXT NOT NULL,
        gender TEXT NOT NULL DEFAULT 'M',
        school_date TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        time TEXT NOT NULL,
        status TEXT NOT NULL,
        method TEXT NOT NULL,
        confidence REAL NOT NULL,
        verified INTEGER NOT NULL,
        section TEXT,
        synced_at TEXT,
        PRIMARY KEY (lrn, school_date)
      );

      CREATE INDEX IF NOT EXISTS idx_attendance_school_date
        ON attendance(school_date);

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY NOT NULL,
        value TEXT NOT NULL
      );
    `);
  }
  // Future migrations: if (currentVersion === 1) { ... }
  if (currentVersion === 1) {
    // v2: sections land on attendance (class-select-plan.md). Existing rows
    // are the AM pilot class — backfill 'am'.
    await db.execAsync(`
      ALTER TABLE attendance ADD COLUMN section TEXT;
      UPDATE attendance SET section = 'am' WHERE section IS NULL;
    `);
  }
  if (currentVersion <= 2) {
    // v3: classes become data (enroll-new-class-plan.md). The two pilot
    // classes seed with ids 'am'/'pm' so existing students.section /
    // attendance.section values remain valid class ids.
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS classes (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        period TEXT NOT NULL,
        mode TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      INSERT OR IGNORE INTO classes (id, name, period, mode, created_at) VALUES
        ('am', '10-Betelgeuse', 'am', 'regular', datetime('now')),
        ('pm', '10-Gumamela', 'pm', 'testing', datetime('now'));
    `);
  }
  if (currentVersion <= 3) {
    // v4: sync outbox marks (docs/sync-outbox.md). synced_at NULL = "has not
    // left this device"; applyBundle re-marks on touch, markPushed clears.
    await db.execAsync('ALTER TABLE students ADD COLUMN synced_at TEXT;');
  }
  if (currentVersion <= 4) {
    // v5: (a) attendance key gains `section` — a learner checking into two
    // classes in one day must not erase the first class's record (fix-round
    // 2026-09-13, Gemini audit item 4). (b) The bundled 10-Betelgeuse roster
    // seeds into `students` so backups/restore include it — it previously
    // existed only in memory (audit item 5). Rows keep vaults NULL: bundled
    // asset templates still match via getMatcherCandidates, and the
    // enrollment-session list unions bundled template presence.
    await db.execAsync("UPDATE attendance SET section = 'am' WHERE section IS NULL OR section = '';");
    await db.execAsync(`
      CREATE TABLE attendance_v5 (
        lrn TEXT NOT NULL,
        name TEXT NOT NULL,
        gender TEXT NOT NULL DEFAULT 'M',
        school_date TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        time TEXT NOT NULL,
        status TEXT NOT NULL,
        method TEXT NOT NULL,
        confidence REAL NOT NULL,
        verified INTEGER NOT NULL,
        section TEXT NOT NULL DEFAULT 'am',
        synced_at TEXT,
        PRIMARY KEY (lrn, school_date, section)
      );
      INSERT INTO attendance_v5
        (lrn, name, gender, school_date, timestamp, time, status, method, confidence, verified, section, synced_at)
      SELECT lrn, name, gender, school_date, timestamp, time, status, method, confidence, verified, section, synced_at
        FROM attendance;
      DROP TABLE attendance;
      ALTER TABLE attendance_v5 RENAME TO attendance;
      CREATE INDEX IF NOT EXISTS idx_attendance_school_date ON attendance(school_date);
    `);
    for (const student of LOCAL_STUDENTS) {
      await db.runAsync(
        `INSERT INTO students (lrn, name, gender, section, face_vault, palm_vault, created_at, updated_at, synced_at)
         VALUES (?, ?, ?, 'am', NULL, NULL, ?, ?, NULL)
         ON CONFLICT(lrn) DO NOTHING`,
        [student.lrn, student.name, student.gender, nowIso(), nowIso()]
      );
    }
  }

  if (currentVersion <= 7) {
    // v8 (2026-10-20): the rotating PIN factor's per-learner state.
    //
    // NO SECRET HERE. The PIN is a TOTP over the SAME per-learner HMAC secret
    // as the QR factor, so this table holds only the machinery that makes a
    // time-based code safe to accept:
    //
    //   last_counter  the highest time-step already accepted, so the same code
    //                 cannot be used twice. Without it, a code read out loud
    //                 would be good for the whole minute it lives for.
    //   fails         wrong attempts since the last success.
    //   locked_until  when the lockout ends.
    //   lockout_ms    how long the NEXT lockout will be; it doubles each round.
    //
    // Kept OUT of sync bundles, like qr_secrets: a lockout counter is device
    // state, and shipping it to another device would let one device's lockout
    // be sidestepped by checking in elsewhere.
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS pin_state (
        lrn TEXT PRIMARY KEY NOT NULL,
        last_counter INTEGER NOT NULL DEFAULT -1,
        fails INTEGER NOT NULL DEFAULT 0,
        locked_until INTEGER NOT NULL DEFAULT 0,
        lockout_ms INTEGER NOT NULL DEFAULT 60000,
        updated_at TEXT NOT NULL
      );
    `);
  }

  if (currentVersion <= 6) {
    // v7 (step 6a, AuRA-QR/PWA-PLAN.md): one HMAC secret per learner, shown
    // once as an enrolment QR. Sealed with sealString/openString (AES-GCM, key
    // in the Android Keystore) — a bare secret in the clear would be the only
    // unprotected credential in the database.
    //
    // NO synced_at column, and buildBundle() never reads this table: every
    // other factor already stays on-device, and a routine attendance backup
    // that carried each student's check-in secret would be a far larger blast
    // radius. Recovery from a wipe is the separate, teacher-handled factors
    // export (PWA-PLAN §7 option C), not the outbox.
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS qr_secrets (
        lrn TEXT PRIMARY KEY NOT NULL,
        secret_vault TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  }

  if (currentVersion <= 5) {
    // v6 (docs/bugfix-round-2.md):
    //  (a) students.ridge_vault — the PalmNet 1.7-2 ridge/CompCode reference.
    //      Before this, the code could ONLY come from the bundled asset JSON,
    //      so `fuseRidgeBorderline` silently skipped for every learner enrolled
    //      on the device. Nullable on purpose: NULL = fusion skips = the
    //      documented plain-1.7 behaviour (docs/palm-1_7-2-plan.md §8).
    //  (b) students_deleted — tombstones. LOCAL_STUDENTS is re-merged into
    //      matcher candidates on every load, so deleting a bundled learner's
    //      row alone resurrected them, templates and all. A tombstone is what
    //      makes "Delete student data" true for the pilot cohort.
    await db.execAsync(`
      ALTER TABLE students ADD COLUMN ridge_vault TEXT;
      CREATE TABLE IF NOT EXISTS students_deleted (
        lrn TEXT PRIMARY KEY NOT NULL,
        deleted_at TEXT NOT NULL
      );
    `);
  }

  await db.execAsync(`PRAGMA user_version = ${DB_VERSION}`);
}

// ---------------------------------------------------------------- helpers

/**
 * TWO POLICIES, AND THE DIFFERENCE IS THE WHOLE POINT
 *
 * BIOMETRIC MATERIAL (a face template, a palm ridge code) falls back to
 * plaintext. The vault's stated policy is "must not break attendance", and
 * that is right: a device whose Keystore is broken should still be able to
 * take a check-in. The fallback is now LOUD - `didFallBackToPlaintext()`
 * reports it and the app can say so - but it is still a fallback.
 *
 * A CREDENTIAL (the QR secret, the research-server token) does NOT. Those
 * are not "biometrics we would rather keep": the QR secret is what lets
 * somebody check in as that learner, for as long as it is valid. Writing one
 * in plaintext means anyone holding the database file can check in as that
 * student until the secret is rotated.
 *
 * So `sealCredential` returns null when the vault is unavailable and the
 * caller REFUSES. `setQrSecret` already had that check - an
 * `if (!sealed) throw` - and it could never fire, because the helper had
 * already fallen back to plaintext underneath it. That is what "the
 * encrypting was not actually working" was.
 */

/** AES-GCM envelope (templateVault) or null when no vault is available. */
async function sealTemplate(plain: number[] | undefined): Promise<string | null> {
  if (!plain || plain.length === 0) return null;
  const sealed = await encryptPayload(JSON.stringify(plain));
  return sealed ?? JSON.stringify(plain); // legacy plaintext fallback
}

/** Decrypts a vault envelope back to a float array; null when absent/invalid. */
async function openTemplate(vault: string | null): Promise<number[] | undefined> {
  if (!vault) return undefined;
  try {
    const parsed: unknown = JSON.parse(vault);
    if (isVaultEnvelope(parsed)) {
      const decrypted = await decryptPayload(vault);
      if (!decrypted) return undefined;
      const arr = JSON.parse(decrypted);
      return Array.isArray(arr) ? arr : undefined;
    }
    return Array.isArray(parsed) ? (parsed as number[]) : undefined;
  } catch {
    return undefined;
  }
}

/** Seal/open for string-valued biometric material (the base64 ridge code). */
async function sealString(plain: string | undefined | null): Promise<string | null> {
  if (!plain) return null;
  const sealed = await encryptPayload(plain);
  return sealed ?? JSON.stringify(plain); // legacy plaintext fallback
}

/**
 * Seal a CREDENTIAL. No plaintext fallback, ever.
 *
 * Returns null when the vault is unavailable, and the caller must refuse to
 * store. See the note above the two policies: a credential in plaintext is
 * not a degraded biometric, it is a check-in that anyone can forge.
 */
async function sealCredential(plain: string | undefined | null): Promise<string | null> {
  if (!plain) return null;
  return encryptPayload(plain);
}

async function openString(vault: string | null): Promise<string | undefined> {
  if (!vault) return undefined;
  try {
    const parsed: unknown = JSON.parse(vault);
    if (isVaultEnvelope(parsed)) {
      const decrypted = await decryptPayload(vault);
      return decrypted ?? undefined;
    }
    return typeof parsed === 'string' ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function nowIso(): string {
  return new Date().toISOString();
}

// ---------------------------------------------------------------- legacy import

interface LegacyEnrollmentValue {
  name?: string;
  gender?: 'M' | 'F';
  faceEmbedding?: number[];
  palmTemplate?: number[];
  embedding?: number[];
}

/**
 * One-time import of the pre-SQLite AsyncStorage blobs. Runs inside a
 * transaction so a mid-import crash leaves the DB untouched. Old keys are
 * intentionally NOT removed — keeps rollback to the previous app version safe.
 */
async function importLegacyAsyncStorage(db: SQLiteDatabase): Promise<void> {
  const flag = await db.getFirstAsync<{ value: string }>(
    'SELECT value FROM meta WHERE key = ?',
    'legacy_import_done'
  );
  if (flag) return;

  await db.withExclusiveTransactionAsync(async (txn) => {
    // enrollments
    try {
      const raw = await AsyncStorage.getItem(LEGACY_ENROLLMENTS_KEY);
      if (raw) {
        let parsed: unknown = JSON.parse(raw);
        if (isVaultEnvelope(parsed)) {
          const decrypted = await decryptPayload(raw);
          parsed = decrypted ? JSON.parse(decrypted) : null;
        }
        if (parsed && typeof parsed === 'object') {
          for (const [lrn, value] of Object.entries(parsed as Record<string, unknown>)) {
            if (!value || typeof value !== 'object') continue;
            const record = value as LegacyEnrollmentValue;
            const face = record.faceEmbedding ?? record.embedding;
            await txn.runAsync(
              `INSERT INTO students (lrn, name, gender, face_vault, palm_vault, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(lrn) DO NOTHING`,
              [
                lrn,
                typeof record.name === 'string' ? record.name : '',
                record.gender === 'F' ? 'F' : 'M',
                await sealTemplate(face),
                await sealTemplate(record.palmTemplate),
                nowIso(),
                nowIso(),
              ]
            );
          }
        }
      }
    } catch (error) {
      console.warn('Legacy enrollment import skipped:', error);
    }

    // attendance
    try {
      const raw = await AsyncStorage.getItem(LEGACY_ATTENDANCE_KEY);
      if (raw) {
        const records = JSON.parse(raw) as {
          lrn?: string;
          name?: string;
          gender?: 'M' | 'F';
          timestamp?: string;
          time?: string;
          status?: string;
          method?: string;
          confidence?: number;
          verified?: boolean;
        }[];
        if (Array.isArray(records)) {
          for (const record of records) {
            const lrn = record.lrn;
            const timestamp = record.timestamp;
            if (!lrn || !timestamp) continue;
            await txn.runAsync(
              `INSERT INTO attendance
                 (lrn, name, gender, school_date, timestamp, time, status, method, confidence, verified, synced_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
               ON CONFLICT(lrn, school_date) DO NOTHING`,
              [
                lrn,
                record.name ?? '',
                record.gender === 'F' ? 'F' : 'M',
                toLocalDateKey(new Date(timestamp)),
                timestamp,
                record.time ?? '',
                record.status ?? 'ON TIME',
                record.method ?? 'face',
                typeof record.confidence === 'number' ? record.confidence : 0,
                record.verified ? 1 : 0,
              ]
            );
          }
        }
      }
    } catch (error) {
      console.warn('Legacy attendance import skipped:', error);
    }

    // settings (still JSON-shaped; kept whole to preserve the AppSettings
    // migration logic in storageService)
    try {
      const raw = await AsyncStorage.getItem(LEGACY_SETTINGS_KEY);
      if (raw) {
        await txn.runAsync(
          'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING',
          ['app_settings', raw]
        );
      }
    } catch (error) {
      console.warn('Legacy settings import skipped:', error);
    }

    await txn.runAsync(
      "INSERT INTO meta (key, value) VALUES ('legacy_import_done', ?)",
      [nowIso()]
    );
  });
}

// ---------------------------------------------------------------- section seed

/**
 * One-time seed of the 10-Gumamela placeholder roster (PM). Guarded by a meta
 * flag: never re-seeds after a wipe (a wiped classroom re-imports its real
 * roster), and never overwrites rows that exist (idempotent per LRN).
 */
async function seedGumamela(db: SQLiteDatabase): Promise<void> {
  const flag = await db.getFirstAsync<{ value: string }>(
    'SELECT value FROM meta WHERE key = ?',
    'gumamela_seed_done'
  );
  if (flag) return;

  for (const student of GUMAMELA_ROSTER) {
    await db.runAsync(
      `INSERT INTO students (lrn, name, gender, section, face_vault, palm_vault, created_at, updated_at)
       VALUES (?, ?, ?, 'pm', NULL, NULL, ?, ?)
       ON CONFLICT(lrn) DO NOTHING`,
      [student.lrn, student.name, student.gender, nowIso(), nowIso()]
    );
  }
  await db.runAsync(
    "INSERT INTO meta (key, value) VALUES ('gumamela_seed_done', ?)",
    [nowIso()]
  );
}

// ---------------------------------------------------------------- classes

/** AM-batch classes first, then PM, then by creation — stable card order. */
async function getClasses(): Promise<ClassRecord[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ id: string; name: string; period: string; mode: string; created_at: string }>(
    `SELECT id, name, period, mode, created_at FROM classes
     ORDER BY CASE period WHEN 'am' THEN 0 WHEN 'pm' THEN 1 ELSE 2 END, created_at ASC`
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    period: row.period === 'pm' ? 'pm' : row.period === 'am' ? 'am' : 'pm',
    mode: row.mode === 'testing' ? 'testing' : 'regular',
    createdAt: row.created_at,
  }));
}

async function getClass(id: SectionId): Promise<ClassRecord | undefined> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ id: string; name: string; period: string; mode: string; created_at: string }>(
    'SELECT id, name, period, mode, created_at FROM classes WHERE id = ?',
    id
  );
  if (!row) return undefined;
  return {
    id: row.id,
    name: row.name,
    period: row.period === 'am' ? 'am' : 'pm',
    mode: row.mode === 'testing' ? 'testing' : 'regular',
    createdAt: row.created_at,
  };
}

/** Insert-or-update by id; callers resolve name collisions (merge) first. */
async function upsertClass(record: ClassRecord): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT INTO classes (id, name, period, mode, created_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, period = excluded.period, mode = excluded.mode`,
    [record.id, record.name, record.period, record.mode, record.createdAt]
  );
}

async function findClassByName(name: string): Promise<ClassRecord | undefined> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ id: string }>(
    'SELECT id FROM classes WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) LIMIT 1',
    name
  );
  return row ? getClass(row.id) : undefined;
}

// ---------------------------------------------------------------- api

export const dbService = {
  /** Opens (once) and returns the shared database handle. */
  async getDb(): Promise<SQLiteDatabase> {
    return getDb();
  },

  getClasses,
  getClass,
  upsertClass,
  findClassByName,

  newClassId(): string {
    return `c_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
  },

  /**
   * Enrolls or merges one student. Biometric templates merge per-field —
   * enrolling a palm must never erase an existing face template (same
   * contract as the old AsyncStorage implementation).
   */
  async upsertStudent(
    lrn: string,
    data: {
      name?: string;
      gender?: 'M' | 'F';
      section?: string;
      faceEmbedding?: number[];
      palmTemplate?: number[];
      ridgeCode?: string;
    }
  ): Promise<void> {
    const db = await getDb();
    const existing = await db.getFirstAsync<{
      name: string;
      gender: string;
      section: string | null;
      face_vault: string | null;
      palm_vault: string | null;
      ridge_vault: string | null;
    }>(
      'SELECT name, gender, section, face_vault, palm_vault, ridge_vault FROM students WHERE lrn = ?',
      lrn
    );

    const faceVault =
      data.faceEmbedding && data.faceEmbedding.length > 0
        ? await sealTemplate(data.faceEmbedding)
        : existing?.face_vault ?? null;
    const palmReplaced = Boolean(data.palmTemplate && data.palmTemplate.length > 0);
    const palmVault = palmReplaced
      ? await sealTemplate(data.palmTemplate)
      : existing?.palm_vault ?? null;

    // B1 (docs/bugfix-round-2.md): the ridge code must be paired with the palm
    // template that is actually in use. A device capture replaces the bundled
    // reference — with the freshly extracted code when the caller has one,
    // otherwise with NOTHING. Keeping a stale Python-generated code against a
    // new device template makes fusion change decisions (spurious rejects)
    // instead of skipping them.
    const ridgeVault =
      data.ridgeCode && data.ridgeCode.length > 0
        ? await sealString(data.ridgeCode)
        : palmReplaced
          ? null
          : existing?.ridge_vault ?? null;

    await db.runAsync(
      `INSERT INTO students (lrn, name, gender, section, face_vault, palm_vault, ridge_vault, created_at, updated_at, synced_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
       ON CONFLICT(lrn) DO UPDATE SET
         name = excluded.name,
         gender = excluded.gender,
         section = COALESCE(excluded.section, students.section),
         face_vault = excluded.face_vault,
         palm_vault = excluded.palm_vault,
         ridge_vault = excluded.ridge_vault,
         updated_at = excluded.updated_at,
         synced_at = NULL`,
      [
        lrn,
        data.name || existing?.name || '',
        data.gender ?? (existing?.gender === 'F' ? 'F' : 'M'),
        data.section ?? existing?.section ?? null,
        faceVault,
        palmVault,
        ridgeVault,
        nowIso(),
        nowIso(),
      ]
    );

    // B7: any write un-suppresses — re-enrolling or re-importing a learner is
    // the documented recovery path after a delete.
    await db.runAsync('DELETE FROM students_deleted WHERE lrn = ?', lrn);
  },

  /**
   * Delete one learner. B7 (docs/bugfix-round-2.md): tombstone FIRST. For the
   * bundled pilot cohort the row is re-merged from LOCAL_STUDENTS on every
   * load, so deleting the row alone resurrected the learner with their face
   * and palm still matchable — the "Delete student data" button lied.
   */
  async deleteStudent(lrn: string): Promise<void> {
    const db = await getDb();
    await db.runAsync(
      'INSERT INTO students_deleted (lrn, deleted_at) VALUES (?, ?) ON CONFLICT(lrn) DO UPDATE SET deleted_at = excluded.deleted_at',
      lrn,
      nowIso()
    );
    await db.runAsync('DELETE FROM students WHERE lrn = ?', lrn);
    // Delete the learner's QR factor too. "Delete student data" must be true
    // for the QR factor the same way it is for the tombstoned biometrics.
    await db.runAsync('DELETE FROM qr_secrets WHERE lrn = ?', lrn);
    // And the PIN factor's state. It is keyed by the same LRN, and it holds
    // the replay counter and the lockout - so leaving it behind meant the
    // wipe was not a wipe, and a deleted learner's LRN still sat in the
    // database.
    await db.runAsync('DELETE FROM pin_state WHERE lrn = ?', lrn);
  },

  /**
   * Delete everything. Tombstones the bundled cohort too: their templates are
   * compile-time assets no DELETE can remove from the binary, so suppression
   * is the only way a wipe actually empties the roster and stops matching.
   */
  async deleteAllStudents(): Promise<void> {
    const db = await getDb();
    await db.runAsync('DELETE FROM students');
    await db.runAsync('DELETE FROM qr_secrets');
    // The PIN factor's state as well. A wipe that leaves the replay counters
    // and the lockouts behind is not a wipe: the LRNs are still in the
    // database, and a re-enrolled student would start locked out.
    await db.runAsync('DELETE FROM pin_state');
    for (const student of LOCAL_STUDENTS) {
      await db.runAsync(
        'INSERT INTO students_deleted (lrn, deleted_at) VALUES (?, ?) ON CONFLICT(lrn) DO NOTHING',
        student.lrn,
        nowIso()
      );
    }
  },

  /** Tombstoned LRNs (B7) — excluded from every roster and matcher surface. */
  async getSuppressedStudentLrns(): Promise<Set<string>> {
    const db = await getDb();
    const rows = await db.getAllAsync<{ lrn: string }>('SELECT lrn FROM students_deleted');
    return new Set(rows.map((row) => row.lrn));
  },

  /** Decrypted enrollment map keyed by LRN (same shape as the old blob). */
  async loadEnrollmentMap(): Promise<Record<string, StoredEnrollment>> {
    const db = await getDb();
    const rows = await db.getAllAsync<{
      lrn: string;
      name: string;
      gender: string;
      section: string | null;
      face_vault: string | null;
      palm_vault: string | null;
      ridge_vault: string | null;
    }>('SELECT lrn, name, gender, section, face_vault, palm_vault, ridge_vault FROM students');

    const map: Record<string, StoredEnrollment> = {};
    for (const row of rows) {
      const faceEmbedding = await openTemplate(row.face_vault);
      const palmTemplate = await openTemplate(row.palm_vault);
      if (!faceEmbedding && !palmTemplate && !row.name) continue;
      map[row.lrn] = {
        name: row.name,
        gender: row.gender === 'F' ? 'F' : 'M',
        section: row.section ?? undefined,
        faceEmbedding,
        palmTemplate,
        ridgeCode: await openString(row.ridge_vault),
      };
    }
    return map;
  },

  /** Same, scoped to one class section (class-select scoping). No section = all. */
  async loadEnrollmentMapForSection(section: SectionId): Promise<Record<string, StoredEnrollment>> {
    const db = await getDb();
    const rows = section
      ? await db.getAllAsync<{
          lrn: string;
          name: string;
          gender: string;
          section: string | null;
          face_vault: string | null;
          palm_vault: string | null;
          ridge_vault: string | null;
        }>(
          'SELECT lrn, name, gender, section, face_vault, palm_vault, ridge_vault FROM students WHERE section = ?',
          section
        )
      : await db.getAllAsync<{
          lrn: string;
          name: string;
          gender: string;
          section: string | null;
          face_vault: string | null;
          palm_vault: string | null;
          ridge_vault: string | null;
        }>('SELECT lrn, name, gender, section, face_vault, palm_vault, ridge_vault FROM students');

    const map: Record<string, StoredEnrollment> = {};
    for (const row of rows) {
      const faceEmbedding = await openTemplate(row.face_vault);
      const palmTemplate = await openTemplate(row.palm_vault);
      if (!faceEmbedding && !palmTemplate && !row.name) continue;
      map[row.lrn] = {
        name: row.name,
        gender: row.gender === 'F' ? 'F' : 'M',
        section: row.section ?? undefined,
        faceEmbedding,
        palmTemplate,
        ridgeCode: await openString(row.ridge_vault),
      };
    }
    return map;
  },

  /**
   * Enrollment counts for the class cards: how many students in the section
   * have at least one biometric template vs. total roster rows.
   */
  async getSectionEnrollmentCounts(section: SectionId): Promise<{ enrolled: number; total: number }> {
    const db = await getDb();
    const row = await db.getFirstAsync<{ total: number; enrolled: number }>(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN face_vault IS NOT NULL OR palm_vault IS NOT NULL THEN 1 ELSE 0 END) AS enrolled
       FROM students WHERE section = ?`,
      section
    );
    return { enrolled: row?.enrolled ?? 0, total: row?.total ?? 0 };
  },

  /**
   * Per-student enrollment states for the session list — vault PRESENCE only,
   * envelopes are never decrypted here (templates open only inside the
   * capture pipeline). Bundled-roster students (not yet in the DB) are the
   * caller's responsibility to merge.
   */
  async getSectionEnrollmentStates(section: SectionId): Promise<EnrollmentStateRow[]> {
    const db = await getDb();
    const rows = await db.getAllAsync<{
      lrn: string;
      name: string;
      gender: string;
      hasFace: number;
      hasPalm: number;
    }>(
      `SELECT lrn, name, gender,
         face_vault IS NOT NULL AS hasFace,
         palm_vault IS NOT NULL AS hasPalm
       FROM students WHERE section = ?`,
      section
    );
    return rows.map((row) => ({
      lrn: row.lrn,
      name: row.name,
      gender: row.gender === 'F' ? 'F' : 'M',
      hasFace: Boolean(row.hasFace),
      hasPalm: Boolean(row.hasPalm),
    }));
  },

  /**
   * One check-in per (student, school day) — latest timestamp wins. This is
   * the database-enforced version of fix-plan P2.10 with the day dimension
   * restored (the old blob keyed by LRN alone and silently dropped history).
   */
  async saveAttendanceRecord(record: {
    lrn: string;
    name: string;
    gender: 'M' | 'F';
    section: SectionId;
    timestamp: string; // ISO
    time: string; // display
    status: string;
    method: string;
    confidence: number;
    verified: boolean;
  }): Promise<void> {
    const db = await getDb();
    await db.runAsync(
      `INSERT INTO attendance
         (lrn, name, gender, school_date, timestamp, time, status, method, confidence, verified, section, synced_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
       ON CONFLICT(lrn, school_date, section) DO UPDATE SET
         timestamp = excluded.timestamp,
         time = excluded.time,
         status = excluded.status,
         method = excluded.method,
         confidence = excluded.confidence,
         verified = excluded.verified,
         section = excluded.section,
         synced_at = NULL`,
      [
        record.lrn,
        record.name,
        record.gender,
        toLocalDateKey(new Date(record.timestamp)),
        record.timestamp,
        record.time,
        record.status,
        record.method,
        record.confidence,
        record.verified ? 1 : 0,
        record.section,
      ]
    );
  },

  async getAllAttendance(): Promise<AttendanceRow[]> {
    const db = await getDb();
    return db.getAllAsync<AttendanceRow>(
      'SELECT lrn, name, gender, timestamp, time, status, method, confidence, verified, section FROM attendance ORDER BY timestamp DESC'
    );
  },

  async getAttendanceBySchoolDate(schoolDate: string, section?: SectionId): Promise<AttendanceRow[]> {
    const db = await getDb();
    if (section) {
      return db.getAllAsync<AttendanceRow>(
        'SELECT lrn, name, gender, timestamp, time, status, method, confidence, verified, section FROM attendance WHERE school_date = ? AND section = ? ORDER BY timestamp DESC',
        schoolDate,
        section
      );
    }
    return db.getAllAsync<AttendanceRow>(
      'SELECT lrn, name, gender, timestamp, time, status, method, confidence, verified, section FROM attendance WHERE school_date = ? ORDER BY timestamp DESC',
      schoolDate
    );
  },

  async getAttendanceByMonth(monthKey: string, section?: SectionId): Promise<AttendanceRow[]> {
    const db = await getDb();
    if (section) {
      return db.getAllAsync<AttendanceRow>(
        `SELECT lrn, name, gender, timestamp, time, status, method, confidence, verified, section
         FROM attendance WHERE school_date LIKE ? AND section = ? ORDER BY timestamp ASC`,
        `${monthKey}%`,
        section
      );
    }
    return db.getAllAsync<AttendanceRow>(
      `SELECT lrn, name, gender, timestamp, time, status, method, confidence, verified, section
       FROM attendance WHERE school_date LIKE ? ORDER BY timestamp ASC`,
      `${monthKey}%`
    );
  },

  async clearAllAttendance(): Promise<void> {
    const db = await getDb();
    await db.runAsync('DELETE FROM attendance');
  },

  async deleteAttendanceByLRN(lrn: string): Promise<void> {
    const db = await getDb();
    await db.runAsync('DELETE FROM attendance WHERE lrn = ?', lrn);
  },

  // ---------------------------------------------------------------- QR factor

  /**
   * The stored HMAC secret for one learner, decrypted; undefined when absent.
   *
   * Returns undefined (never throws) on a vault that will not open: a learner
   * with no recoverable secret must re-enrol, and a check-in attempt needs to
   * say so rather than crash the screen.
   */
  async getQrSecret(lrn: string): Promise<string | undefined> {
    const db = await getDb();
    const row = await db.getFirstAsync<{ secret_vault: string | null }>(
      'SELECT secret_vault FROM qr_secrets WHERE lrn = ?',
      lrn
    );
    if (!row) return undefined;
    return openString(row.secret_vault);
  },

  /**
   * Store or replace a learner's HMAC secret (Base32, 160-bit).
   *
   * Replace-on-conflict on purpose: a replaced phone is the normal case, and
   * re-issuing must rotate the secret (the old phone's responses stop
   * verifying), not append a second one (PWA-PLAN §4).
   */
  async setQrSecret(lrn: string, secretBase32: string): Promise<void> {
    const db = await getDb();
    // A CREDENTIAL. No plaintext fallback: this check used to be dead code,
    // because sealString fell back to plaintext underneath it, so the secret
    // was stored in the clear while the code believed it was protected.
    const sealed = await sealCredential(secretBase32);
    if (!sealed) throw new Error('qr: no vault available, secret not stored');
    await db.runAsync(
      `INSERT INTO qr_secrets (lrn, secret_vault, created_at, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(lrn) DO UPDATE SET
         secret_vault = excluded.secret_vault,
         updated_at = excluded.updated_at`,
      lrn,
      sealed,
      nowIso(),
      nowIso()
    );
  },

  /** Vault PRESENCE only — never decrypts (same rule as the biometric states). */
  async hasQrSecret(lrn: string): Promise<boolean> {
    const db = await getDb();
    const row = await db.getFirstAsync<{ n: number }>(
      'SELECT 1 AS n FROM qr_secrets WHERE lrn = ?',
      lrn
    );
    return Boolean(row);
  },

  /** LRNs that hold a QR factor, for the enrolment list. */
  async getQrSecretLrns(): Promise<string[]> {
    const db = await getDb();
    const rows = await db.getAllAsync<{ lrn: string }>('SELECT lrn FROM qr_secrets');
    return rows.map((row) => row.lrn);
  },

  async deleteQrSecret(lrn: string): Promise<void> {
    const db = await getDb();
    await db.runAsync('DELETE FROM qr_secrets WHERE lrn = ?', lrn);
    // The PIN factor rides on this secret, so its state goes with it. Leaving
    // the replay counter behind would mean a re-enrolled learner started with
    // a step already used, and a locked-out learner stayed locked out after
    // the teacher removed the enrolment.
    await db.runAsync('DELETE FROM pin_state WHERE lrn = ?', lrn);
  },

  /**
   * The one-time repairs, run at startup.
   *
   * Call this AFTER the first getDb() has resolved. It is deliberately
   * fire-and-forget: a repair must never hold the app on the splash screen,
   * and a failure here must never stop the app from booting.
   */
  async runStartupRepairs(): Promise<void> {
    try {
      const repaired = await dbService.resealPlaintextQrSecrets();
      if (repaired > 0) {
        console.log(`vault: re-sealed ${repaired} secret(s) that had been stored in the clear`);
      }
    } catch (error) {
      console.warn('vault: startup repair did not finish', error);
    }
  },

  /**
   * Re-seal any QR secret that was written in the clear.
   *
   * WHY THIS IS NEEDED, AND WHY IT EXISTS AT ALL
   *   For a while the device had no CSPRNG, so the vault could not create its
   *   key, so every enrolment fell back to plaintext. The app stored the
   *   learner's HMAC secret in the clear and believed it was protected.
   *
   *   The CSPRNG is fixed, so the vault works now - but the rows already on
   *   disk are still plaintext, and nothing would ever rewrite them: a secret
   *   is only written on enrolment. This is the sweep that closes that gap.
   *
   *   It is a REPAIR, not a migration: the rows are valid either way, and
   *   reading them still works, because `openString` understands both.
   *
   * @returns how many secrets were re-sealed
   */
  async resealPlaintextQrSecrets(): Promise<number> {
    const db = await getDb();
    const rows = await db.getAllAsync<{ lrn: string; secret_vault: string }>(
      'SELECT lrn, secret_vault FROM qr_secrets',
    );

    let repaired = 0;
    for (const row of rows) {
      let isEnvelope = false;
      try {
        isEnvelope = isVaultEnvelope(JSON.parse(row.secret_vault));
      } catch {
        isEnvelope = false;
      }
      if (isEnvelope) continue;

      // openString reads the legacy plaintext, and sealCredential writes the
      // envelope. Between them, the row goes from readable-in-the-clear to
      // encrypted, with no change to what it means.
      const plain = await openString(row.secret_vault);
      if (!plain) continue;
      const sealed = await sealCredential(plain);
      if (!sealed) break; // the vault is unavailable; stop rather than spin
      await db.runAsync(
        'UPDATE qr_secrets SET secret_vault = ?, updated_at = ? WHERE lrn = ?',
        sealed,
        nowIso(),
        row.lrn,
      );
      repaired += 1;
    }
    return repaired;
  },

  // -------------------------------------------------------------- pin state

  /**
   * The PIN factor's per-learner counters: the last accepted time-step, the
   * wrong-attempt count and the lockout.
   *
   * These live in the database rather than in memory on purpose. A lockout
   * that a restart wipes is not a lockout — a student could wait out the
   * timeout by asking the teacher to reopen the app, and a machine trying
   * 10,000 codes could too.
   */
  async getPinState(lrn: string): Promise<PinStateRow | null> {
    const db = await getDb();
    const row = await db.getFirstAsync<PinStateDbRow>(
      'SELECT last_counter, fails, locked_until, lockout_ms FROM pin_state WHERE lrn = ?',
      lrn
    );
    if (!row) return null;
    return {
      lastCounter: Number(row.last_counter),
      fails: Number(row.fails),
      lockedUntil: Number(row.locked_until),
      lockoutMs: Number(row.lockout_ms),
    };
  },

  async setPinState(lrn: string, state: PinStateRow): Promise<void> {
    const db = await getDb();
    await db.runAsync(
      `INSERT INTO pin_state (lrn, last_counter, fails, locked_until, lockout_ms, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(lrn) DO UPDATE SET
         last_counter = excluded.last_counter,
         fails = excluded.fails,
         locked_until = excluded.locked_until,
         lockout_ms = excluded.lockout_ms,
         updated_at = excluded.updated_at`,
      lrn,
      state.lastCounter,
      state.fails,
      state.lockedUntil,
      state.lockoutMs,
      nowIso()
    );
  },

  /** Forget a learner's PIN counters — used when their phone is re-enrolled. */
  async deletePinState(lrn: string): Promise<void> {
    const db = await getDb();
    await db.runAsync('DELETE FROM pin_state WHERE lrn = ?', lrn);
  },

  // -------------------------------------------------------------- settings kv

  async getSetting(key: string): Promise<string | null> {
    const db = await getDb();
    const row = await db.getFirstAsync<{ value: string }>(
      'SELECT value FROM settings WHERE key = ?',
      key
    );
    return row?.value ?? null;
  },

  async setSetting(key: string, value: string): Promise<void> {
    const db = await getDb();
    await db.runAsync(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      key,
      value
    );
  },

  async deleteSetting(key: string): Promise<void> {
    const db = await getDb();
    await db.runAsync('DELETE FROM settings WHERE key = ?', key);
  },

  // --------------------------------------------------------- research sync token

  /**
   * The access token for the research server.
   *
   * SEALED, like every other secret in this database. The token grants write
   * access to the attendance table on the server, so it is stored with the
   * same AES-GCM envelope (key in the Android Keystore) as biometric material.
   * A bare token in the settings table would be the only unprotected
   * credential in the app.
   *
   * It is deliberately NOT in the repository and NOT in the bundle: the
   * teacher types it in once, on the device, and it never leaves the device
   * except as an Authorization header.
   */
  async getSyncToken(): Promise<string | undefined> {
    const stored = await this.getSetting(SYNC_TOKEN_SETTING_KEY);
    if (!stored) return undefined;
    return (await openString(stored)) ?? undefined;
  },

  async setSyncToken(token: string): Promise<void> {
    // A CREDENTIAL, for the same reason as the QR secret: a token in
    // plaintext on disk is a token anyone with the file can use.
    const sealed = await sealCredential(token);
    if (!sealed) {
      throw new Error('sync: no vault available, token not stored');
    }
    await this.setSetting(SYNC_TOKEN_SETTING_KEY, sealed);
  },

  async clearSyncToken(): Promise<void> {
    await this.deleteSetting(SYNC_TOKEN_SETTING_KEY);
  },

  async clearAllSettings(): Promise<void> {
    const db = await getDb();
    await db.runAsync('DELETE FROM settings');
  },
};

export interface AttendanceRow {
  lrn: string;
  name: string;
  gender: string;
  timestamp: string;
  time: string;
  status: string;
  method: string;
  confidence: number;
  verified: number;
  section?: string | null;
}

export interface EnrollmentStateRow {
  lrn: string;
  name: string;
  gender: 'M' | 'F';
  hasFace: boolean;
  hasPalm: boolean;
}
