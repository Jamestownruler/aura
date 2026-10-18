/**
 * localStorage mirror of src/services/db.ts — same semantics, zero SQL:
 *  - students keyed by LRN with per-field template merge (upserting a palm
 *    never erases a face; the bench stores template PRESENCE flags instead
 *    of embeddings — biometrics are placeholders on the bench)
 *  - attendance keyed (lrn, school_date), latest-wins upsert, section column
 *  - settings kv (one JSON blob under 'app_settings', same as storageService)
 *  - one-time seed of both rosters guarded by a meta flag (never re-seeds)
 */

import { buildSeeds } from './seeds';
import type { CheckInMethod } from '../theme/tokens';

export type SectionId = string; // dynamic classes: class id ('am'/'pm' seeds, 'c_*' imports)
export type ThemeMode = 'light' | 'dark';
export type LayoutMode = 'phone' | 'tablet';

export interface ClassRecord {
  id: SectionId;
  name: string;
  /** Batch slot — drives the clock hint on Class Select and the default deadline mode. */
  period: 'am' | 'pm';
  mode: 'regular' | 'testing';
  createdAt: string;
}

export interface StoreStudent {
  lrn: string;
  name: string;
  gender: 'M' | 'F';
  section: SectionId;
  hasFace: boolean;
  hasPalm: boolean;
  createdAt: string;
  updatedAt: string;
  syncedAt?: string | null;
}

export interface AttendanceRow {
  lrn: string;
  name: string;
  gender: 'M' | 'F';
  school_date: string;
  timestamp: string;
  time: string;
  status: 'ON TIME' | 'LATE';
  method: CheckInMethod;
  confidence: number;
  verified: boolean;
  section: SectionId;
  syncedAt?: string | null;
}
export interface AppSettings {
  pinHash?: string;
  pinSalt?: string;
  pinIterations?: number;
  recoveryQuestion?: string;
  recoveryAnswerHash?: string;
  recoveryAnswerSalt?: string;
  recoveryAnswerIterations?: number;
  recoveryAttempts?: number;
  pinAttempts?: number;
  autoClearDate?: string;
  sf2ExportFormat?: 'daily' | 'monthly';
  themeMode?: ThemeMode;
  layoutMode?: LayoutMode;
  lastSection?: SectionId;
  welcomeShown?: boolean;
}

const KEY = 'aura-bench-v2'; // v2: attendance keyed with section

interface StoreShape {
  seededAt?: string;
  classes: Record<string, ClassRecord>;
  students: Record<string, StoreStudent>;
  attendance: Record<string, AttendanceRow>; // key `${lrn}|${school_date}`
  settings: AppSettings;
  /**
   * The QR factor: lrn -> the student's phone secret (Base32). Mirrors the
   * `qr_secrets` table in src/services/db.ts, and like it this is NOT part of
   * any export or sync bundle — it never leaves the device.
   */
  qr: Record<string, string>;
}

let cache: StoreShape | null = null;

function seedClasses(): Record<string, ClassRecord> {
  const now = new Date().toISOString();
  const mk = (id: string, name: string, period: 'am' | 'pm', mode: 'regular' | 'testing'): ClassRecord =>
    ({ id, name, period, mode, createdAt: now });
  return {
    am: mk('am', '10-Betelgeuse', 'am', 'regular'),
    pm: mk('pm', '10-Gumamela', 'pm', 'testing'),
  };
}

function load(): StoreShape {
  if (cache) return cache;
  const raw = localStorage.getItem(KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as StoreShape;
      // Older bench data predates dynamic classes — graft the seeds in.
      if (!parsed.classes) parsed.classes = seedClasses();
      // ...and predates the QR factor, which is simply absent until enrolled.
      if (!parsed.qr) parsed.qr = {};
      cache = parsed;
      return cache;
    } catch {
      /* corrupted — reseed below */
    }
  }
  cache = { classes: seedClasses(), students: {}, attendance: {}, settings: {}, qr: {} };
  for (const seed of buildSeeds()) {
    cache.students[seed.lrn] = {
      lrn: seed.lrn,
      name: seed.name,
      gender: seed.gender,
      section: seed.section,
      hasFace: seed.hasFace,
      hasPalm: seed.hasPalm,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  }
  cache.seededAt = new Date().toISOString();
  persist();
  return cache;
}

function persist(): void {
  if (cache) localStorage.setItem(KEY, JSON.stringify(cache));
}

export function resetBenchData(): void {
  localStorage.removeItem(KEY);
  cache = null;
  load();
}

// ---------------------------------------------------------------- classes

/** AM-batch classes first, then PM, then by creation — stable card order. */
export function getClasses(): ClassRecord[] {
  return Object.values(load().classes).sort((a, b) => {
    const rank = (c: ClassRecord) => (c.period === 'am' ? 0 : c.period === 'pm' ? 1 : 2);
    return rank(a) - rank(b) || a.createdAt.localeCompare(b.createdAt);
  });
}

export function getClass(id: SectionId): ClassRecord | undefined {
  return load().classes[id];
}

/** Insert-or-update by id; callers resolve name collisions (merge) first. */
export function upsertClass(record: ClassRecord): void {
  load().classes[record.id] = record;
  persist();
}

export function findClassByName(name: string): ClassRecord | undefined {
  const key = name.trim().toLowerCase();
  return getClasses().find((c) => c.name.trim().toLowerCase() === key);
}

export function newClassId(): string {
  return `c_${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
}

// ---------------------------------------------------------------- students

export function getAllStudents(): StoreStudent[] {
  return Object.values(load().students);
}

export function getStudentsForSection(section: SectionId): StoreStudent[] {
  return getAllStudents().filter((s) => s.section === section);
}

/**
 * Same merge contract as dbService.upsertStudent: absent fields keep their
 * current value, and a template that is already present is never erased.
 */
export function upsertStudent(
  lrn: string,
  patch: {
    name?: string;
    gender?: 'M' | 'F';
    section?: SectionId;
    hasFace?: boolean;
    hasPalm?: boolean;
    updatedAt?: string;
    syncedAt?: string | null;
  }
): void {
  const store = load();
  const existing = store.students[lrn];
  store.students[lrn] = {
    lrn,
    name: patch.name ?? existing?.name ?? '',
    gender: patch.gender ?? existing?.gender ?? 'M',
    section: patch.section ?? existing?.section ?? 'am',
    hasFace: existing?.hasFace || patch.hasFace || false,
    hasPalm: existing?.hasPalm || patch.hasPalm || false,
    createdAt: existing?.createdAt ?? new Date().toISOString(),
    updatedAt: patch.updatedAt ?? new Date().toISOString(),
    syncedAt: patch.syncedAt !== undefined ? patch.syncedAt : existing?.syncedAt ?? null,
  };
  persist();
}

export function deleteStudent(lrn: string): void {
  const store = load();
  delete store.students[lrn];
  // A deleted student must not keep a working phone factor behind them.
  delete store.qr[lrn];
  persist();
}

export function deleteAllStudents(): void {
  const store = load();
  store.students = {};
  store.qr = {};
  persist();
}

// ---------------------------------------------------------------- qr factor

/** A student's phone secret, or undefined when they have no QR factor yet. */
export function getQrSecret(lrn: string): string | undefined {
  return load().qr[lrn];
}

export function hasQrSecret(lrn: string): boolean {
  return typeof load().qr[lrn] === 'string';
}

/** Enrol or re-enrol: storing a new secret REPLACES the old phone's. */
export function setQrSecret(lrn: string, secret: string): void {
  const store = load();
  store.qr[lrn] = secret;
  persist();
}

export function deleteQrSecret(lrn: string): void {
  const store = load();
  delete store.qr[lrn];
  persist();
}

export function getQrSecretLrns(): string[] {
  return Object.keys(load().qr);
}

// ---------------------------------------------------------------- attendance

export function saveAttendanceRecord(record: Omit<AttendanceRow, 'school_date'> & { timestamp: string }): void {
  const store = load();
  const schoolDate = toLocalDateKeySafe(record.timestamp);
  // Section is part of the key: a learner checking into two classes in one
  // day must not erase the first class's record.
  const key = `${record.lrn}|${schoolDate}|${record.section}`;
  const existing = store.attendance[key];
  // Latest timestamp wins — same ON CONFLICT DO UPDATE as db.ts.
  if (existing && existing.timestamp > record.timestamp) return;
  store.attendance[key] = { ...record, school_date: schoolDate, syncedAt: null };
  persist();
}

/** Raw dump including sync marks — the backup bundle builder's input. */
export function getAllAttendanceRows(): AttendanceRow[] {
  return Object.values(load().attendance);
}

export function markAttendanceSynced(
  lrn: string,
  schoolDate: string,
  section: string,
  syncedAt: string
): void {
  const store = load();
  const row = store.attendance[`${lrn}|${schoolDate}|${section}`];
  if (row) {
    row.syncedAt = syncedAt;
    persist();
  }
}

export function markStudentsSynced(lrn: string, syncedAt: string): void {
  const store = load();
  const student = store.students[lrn];
  if (student) {
    student.syncedAt = syncedAt;
    persist();
  }
}

export function upsertAttendanceRow(row: AttendanceRow): void {
  const store = load();
  store.attendance[`${row.lrn}|${row.school_date}|${row.section}`] = row;
  persist();
}

function toLocalDateKeySafe(iso: string): string {
  const d = new Date(iso);
  const year = d.getFullYear();
  const month = `${d.getMonth() + 1}`.padStart(2, '0');
  const day = `${d.getDate()}`.padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getAttendanceByDate(date: string, section?: SectionId): AttendanceRow[] {
  return allAttendance().filter(
    (r) => r.school_date === date && (!section || r.section === section)
  );
}

export function getAttendanceByMonth(monthKey: string, section?: SectionId): AttendanceRow[] {
  return allAttendance()
    .filter((r) => r.school_date.startsWith(monthKey) && (!section || r.section === section))
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

function allAttendance(): AttendanceRow[] {
  return Object.values(load().attendance);
}

export function clearAllAttendance(): void {
  const store = load();
  store.attendance = {};
  persist();
}

export function deleteRecordsByLRN(lrn: string): void {
  const store = load();
  for (const key of Object.keys(store.attendance)) {
    if (store.attendance[key].lrn === lrn) delete store.attendance[key];
  }
  persist();
}

// ---------------------------------------------------------------- settings

export function loadSettings(): AppSettings {
  return { ...load().settings };
}

export function saveSettings(settings: AppSettings): void {
  load().settings = { ...settings };
  persist();
}

/** PIN hashing — web stand-in for utils/pinHash.ts (PBKDF there, SHA-256 here). */
export async function hashSecret(secret: string): Promise<{ hash: string; salt: string; iterations: number }> {
  const salt = crypto.randomUUID().replace(/-/g, '');
  const hash = await sha256(`${salt}:${secret}`);
  return { hash, salt, iterations: 1 };
}

export async function verifySecret(secret: string, record: { hash?: string; salt?: string }): Promise<boolean> {
  if (!record.hash || !record.salt) return false;
  const hash = await sha256(`${record.salt}:${secret}`);
  return hash === record.hash;
}

async function sha256(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes)).map((b) => b.toString(16).padStart(2, '0')).join('');
}
