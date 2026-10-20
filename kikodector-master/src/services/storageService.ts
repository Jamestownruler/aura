import { AttendanceRecord } from '../types/storage';
import { hashSecret, normalizeRecoveryAnswer } from '../utils/pinHash';
import { toLocalDateKey } from '../utils/timeUtils';
import { ThemeMode } from '../constants/theme';
import { dbService, AttendanceRow } from './db';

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
  autoClearDate?: string; // YYYY-MM-DD — end of school year / auto-wipe date
  sf2ExportFormat?: 'daily' | 'monthly'; // SF2 export layout — default 'monthly' (the real form); 'daily' = demo single-day log
  themeMode?: ThemeMode; // light/dark appearance — default 'light'
  layoutMode?: 'phone' | 'tablet'; // GUI adaptation for tablet aspect ratios — default 'phone'
  lastSection?: string; // last class id used — pre-highlights Class Select, never skips it
  welcomeShown?: boolean; // first-touch onboarding seen — skip Welcome on relaunch
}

const SETTINGS_KEY = 'app_settings';

export function hasPin(settings: AppSettings): boolean {
  return Boolean(settings.pinHash && settings.pinSalt);
}

export function hasRecovery(settings: AppSettings): boolean {
  return Boolean(settings.recoveryQuestion && settings.recoveryAnswerHash && settings.recoveryAnswerSalt);
}

/**
 * One check-in per student: latest record per LRN wins (fix-plan.md P2.10).
 * The database now enforces this per (lrn, school_date) — see db.ts — so this
 * helper only remains for in-memory display lists, which are per-day anyway.
 */
export function dedupeByStudentLRN<T extends { lrn?: string; id?: string; timestamp?: string }>(
  records: T[]
): T[] {
  const latest = new Map<string, T>();
  for (const record of records) {
    const key = record.lrn || record.id || '';
    const prev = latest.get(key);
    if (!prev || (record.timestamp ?? '') >= (prev.timestamp ?? '')) {
      latest.set(key, record);
    }
  }
  return [...latest.values()];
}

  /**
   * The column is free TEXT, so an unrecognised value must NOT be folded into
   * 'face': a QR check-in read back as FACE would be a silent lie in the export
   * and on the summary screen. Every known value is matched by name, and
   * anything genuinely unknown still falls back to 'face' — the one value
   * every pre-QR record means, and the only one the type allows.
   */
function toMethod(raw: string): AttendanceRecord['method'] {
  const value = raw.toLowerCase();
  // Every method is named explicitly. The fallback used to be 'face' for
  // anything unrecognised, which meant a 'pin' check-in was written to the
  // attendance record AS A FACE CHECK-IN — silently wrong, in the data the
  // research is built on, with nothing to notice it. An unknown method is
  // now 'face' only because that is the one every old record means; 'pin' is
  // a real method and must survive the round trip.
  if (value === 'palm' || value === 'qr' || value === 'pin') return value;
  return 'face';
}

function rowToRecord(row: AttendanceRow): AttendanceRecord {
  return {
    lrn: row.lrn,
    name: row.name,
    gender: row.gender === 'F' ? 'F' : 'M',
    section: row.section ?? undefined,
    timestamp: row.timestamp,
    time: row.time,
    status: row.status === 'LATE' ? 'LATE' : 'ON TIME',
    method: toMethod(row.method),
    confidence: row.confidence,
    verified: Boolean(row.verified),
  };
}

export const storageService = {
  /**
   * Upsert one check-in: one row per (lrn, school_date), latest wins.
   */
  async saveAttendance(record: AttendanceRecord): Promise<void> {
    try {
      await dbService.saveAttendanceRecord({
        lrn: record.lrn,
        name: record.name,
        gender: record.gender,
        section: record.section ?? 'am',
        timestamp: record.timestamp,
        time: record.time,
        status: record.status,
        method: record.method,
        confidence: record.confidence,
        verified: record.verified,
      });
      console.log('Attendance saved successfully:', record.name, record.lrn);
    } catch (error) {
      console.error('Failed to save attendance:', error);
      throw error;
    }
  },

  /**
   * Load all attendance history (every school day) from SQLite.
   */
  async loadAttendance(): Promise<AttendanceRecord[]> {
    try {
      const rows = await dbService.getAllAttendance();
      console.log('Loaded', rows.length, 'attendance records from storage');
      return rows.map(rowToRecord);
    } catch (error) {
      console.error('Failed to load attendance:', error);
      return [];
    }
  },

  /**
   * Get attendance records for a specific date (YYYY-MM-DD, local time),
   * optionally scoped to one class section.
   */
  async getAttendanceByDate(date: string, section?: string): Promise<AttendanceRecord[]> {
    try {
      const rows = await dbService.getAttendanceBySchoolDate(date, section);
      return rows.map(rowToRecord);
    } catch (error) {
      console.error('Failed to get attendance by date:', error);
      return [];
    }
  },

  /**
   * Get attendance records for a whole month (YYYY-MM, local school days),
   * optionally scoped to one class section.
   */
  async getAttendanceByMonth(monthKey: string, section?: string): Promise<AttendanceRecord[]> {
    try {
      const rows = await dbService.getAttendanceByMonth(monthKey, section);
      return rows.map(rowToRecord);
    } catch (error) {
      console.error('Failed to get attendance by month:', error);
      return [];
    }
  },

  /**
   * Clear all attendance records
   */
  async clearAttendance(): Promise<void> {
    try {
      await dbService.clearAllAttendance();
      console.log('Cleared all attendance records');
    } catch (error) {
      console.error('Failed to clear attendance records:', error);
      throw error;
    }
  },

  /**
   * Clear attendance records older than specified days
   */
  async clearOldAttendance(daysToKeep: number = 30): Promise<void> {
    try {
      const cutoff = new Date();
      cutoff.setDate(cutoff.getDate() - daysToKeep);
      const db = await dbService.getDb();
      const result = await db.runAsync(
        'DELETE FROM attendance WHERE school_date < ?',
        toLocalDateKey(cutoff)
      );
      console.log(`Cleared old attendance records (${result.changes} deleted)`);
    } catch (error) {
      console.error('Failed to clear old attendance:', error);
      throw error;
    }
  },

  /**
   * Delete every attendance record belonging to one student (LRN).
   */
  async deleteRecordsByLRN(lrn: string): Promise<void> {
    try {
      const result = await (await dbService.getDb()).runAsync(
        'DELETE FROM attendance WHERE lrn = ?',
        lrn
      );
      if (result.changes > 0) {
        console.log(`Removed attendance records for LRN ${lrn} (${result.changes} deleted)`);
      }
    } catch (error) {
      console.error(`Failed to delete attendance records for LRN ${lrn}:`, error);
      throw error;
    }
  },

  // ------------------------------------------------ settings (PIN + auto-clear)

  async loadSettings(): Promise<AppSettings> {
    try {
      const raw = await dbService.getSetting(SETTINGS_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return {};
      return migrateSettings(parsed as Record<string, unknown>);
    } catch (error) {
      console.error('Failed to load settings:', error);
      return {};
    }
  },

  async saveSettings(settings: AppSettings): Promise<void> {
    try {
      await dbService.setSetting(SETTINGS_KEY, JSON.stringify(settings));
    } catch (error) {
      console.error('Failed to save settings:', error);
      throw error;
    }
  },

  async clearSettings(): Promise<void> {
    try {
      await dbService.deleteSetting(SETTINGS_KEY);
      console.log('Cleared all settings');
    } catch (error) {
      console.error('Failed to clear settings:', error);
      throw error;
    }
  },
};

async function migrateSettings(parsed: Record<string, unknown>): Promise<AppSettings> {
  const next: AppSettings = {
    pinHash: typeof parsed.pinHash === 'string' ? parsed.pinHash : undefined,
    pinSalt: typeof parsed.pinSalt === 'string' ? parsed.pinSalt : undefined,
    pinIterations: typeof parsed.pinIterations === 'number' ? parsed.pinIterations : undefined,
    recoveryQuestion: typeof parsed.recoveryQuestion === 'string' ? parsed.recoveryQuestion : undefined,
    recoveryAnswerHash:
      typeof parsed.recoveryAnswerHash === 'string' ? parsed.recoveryAnswerHash : undefined,
    recoveryAnswerSalt:
      typeof parsed.recoveryAnswerSalt === 'string' ? parsed.recoveryAnswerSalt : undefined,
    recoveryAnswerIterations:
      typeof parsed.recoveryAnswerIterations === 'number' ? parsed.recoveryAnswerIterations : undefined,
    recoveryAttempts: typeof parsed.recoveryAttempts === 'number' ? parsed.recoveryAttempts : 0,
    pinAttempts: typeof parsed.pinAttempts === 'number' ? parsed.pinAttempts : 0,
    autoClearDate: typeof parsed.autoClearDate === 'string' ? parsed.autoClearDate : undefined,
    themeMode:
      parsed.themeMode === 'light' || parsed.themeMode === 'dark' ? parsed.themeMode : undefined,
    layoutMode:
      parsed.layoutMode === 'phone' || parsed.layoutMode === 'tablet' ? parsed.layoutMode : undefined,
    lastSection: typeof parsed.lastSection === 'string' ? parsed.lastSection : undefined,
    sf2ExportFormat:
      parsed.sf2ExportFormat === 'daily' || parsed.sf2ExportFormat === 'monthly'
        ? parsed.sf2ExportFormat
        : undefined,
  };

  let dirty = false;
  const legacyPin = typeof parsed.pin === 'string' ? parsed.pin : '';
  const legacyAnswer = typeof parsed.recoveryAnswer === 'string' ? parsed.recoveryAnswer : '';

  if (legacyPin && !next.pinHash) {
    const hashed = await hashSecret(legacyPin);
    next.pinHash = hashed.hash;
    next.pinSalt = hashed.salt;
    next.pinIterations = hashed.iterations;
    dirty = true;
  }

  if (legacyAnswer && !next.recoveryAnswerHash) {
    const hashed = await hashSecret(normalizeRecoveryAnswer(legacyAnswer));
    next.recoveryAnswerHash = hashed.hash;
    next.recoveryAnswerSalt = hashed.salt;
    next.recoveryAnswerIterations = hashed.iterations;
    dirty = true;
  }

  if (dirty || parsed.pin != null || parsed.recoveryAnswer != null) {
    await dbService.setSetting(SETTINGS_KEY, JSON.stringify(next));
  }

  return next;
}
