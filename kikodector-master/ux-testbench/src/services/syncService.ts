/**
 * Bench mirror of the native sync outbox (docs/sync-outbox.md) over the
 * localStorage data layer: same bundle shape, same merge decisions
 * (syncMerge.ts), Push downloads a JSON file, Pull re-imports one.
 * Biometric template flags never leave the device — records only.
 */

import {
  getAllAttendanceRows,
  getAllStudents,
  getClass,
  getClasses,
  markAttendanceSynced,
  markStudentsSynced,
  upsertAttendanceRow,
  upsertClass,
  upsertStudent,
} from '../data/db';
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

const DEVICE_ID_KEY = 'aura-bench-device-id';

export function getDeviceId(): string {
  let id = localStorage.getItem(DEVICE_ID_KEY);
  if (!id) {
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    id = Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(DEVICE_ID_KEY, id);
  }
  return id;
}

export function getPendingCounts(): PendingCounts {
  const students = getAllStudents().filter((s) => !s.syncedAt).length;
  const attendance = getAllAttendanceRows().filter((r) => !r.syncedAt).length;
  return { attendance, students };
}

export interface BuiltBundle {
  json: string;
  generatedAt: string;
  rowKeys: {
    attendance: Array<{ lrn: string; school_date: string; section: string }>;
    students: string[];
  };
}

export function buildBundle(): BuiltBundle {
  const classes = getClasses().map((c) => ({
    id: c.id,
    name: c.name,
    period: c.period,
    mode: c.mode,
    created_at: c.createdAt,
  }));
  const studentRows = getAllStudents()
    .filter((s) => !s.syncedAt)
    .map((s) => ({
      lrn: s.lrn,
      name: s.name,
      gender: s.gender,
      section: s.section,
      updated_at: s.updatedAt,
    }));
  const attendanceRows = getAllAttendanceRows()
    .filter((r) => !r.syncedAt)
    .map((r) => ({
      lrn: r.lrn,
      name: r.name,
      gender: r.gender,
      school_date: r.school_date,
      timestamp: r.timestamp,
      time: r.time,
      status: r.status,
      method: r.method,
      confidence: r.confidence,
      verified: r.verified,
      section: r.section,
    }));
  const generatedAt = new Date().toISOString();
  const bundle = {
    format: 'aura-sync-v1' as const,
    device_id: getDeviceId(),
    generated_at: generatedAt,
    counts: {
      attendance: attendanceRows.length,
      students: studentRows.length,
      classes: classes.length,
    },
    attendance: attendanceRows,
    students: studentRows,
    classes,
  };
  return {
    json: JSON.stringify(bundle, null, 2),
    generatedAt,
    rowKeys: {
      attendance: attendanceRows.map((r) => ({ lrn: r.lrn, school_date: r.school_date, section: r.section })),
      students: studentRows.map((s) => s.lrn),
    },
  };
}

export function markPushed(rowKeys: BuiltBundle['rowKeys'], syncedAt: string): void {
  for (const key of rowKeys.attendance) {
    markAttendanceSynced(key.lrn, key.school_date, key.section, syncedAt);
  }
  for (const lrn of rowKeys.students) {
    markStudentsSynced(lrn, syncedAt);
  }
}

export function applyBundle(raw: unknown): ApplyResult {
  const validated = validateBundle(raw);
  if (!validated.ok) throw new Error(validated.error);
  const bundle = validated.bundle;
  const result: ApplyResult = {
    attendanceApplied: 0,
    attendanceSkipped: 0,
    studentsApplied: 0,
    studentsSkipped: 0,
    classesApplied: 0,
  };

  for (const cls of bundle.classes as Array<{
    id?: unknown;
    name?: unknown;
    period?: unknown;
    mode?: unknown;
    created_at?: unknown;
    createdAt?: unknown;
  }>) {
    if (typeof cls?.id !== 'string' || !cls.id || typeof cls.name !== 'string' || !cls.name) continue;
    const createdAt =
      typeof cls.created_at === 'string' && cls.created_at
        ? cls.created_at
        : typeof cls.createdAt === 'string' && cls.createdAt
          ? cls.createdAt
          : new Date().toISOString();
    const existing = getClass(cls.id);
    if (existing && !(createdAt > existing.createdAt)) continue; // stale — skip
    upsertClass({
      id: cls.id,
      name: cls.name,
      period: cls.period === 'am' ? 'am' : 'pm',
      mode: cls.mode === 'testing' ? 'testing' : 'regular',
      createdAt: existing?.createdAt && !(createdAt > existing.createdAt) ? existing.createdAt : createdAt,
    });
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
    const section = typeof a.section === 'string' && a.section ? (a.section as string) : 'am';
    const existing = getAllAttendanceRows().find(
      (r) => r.lrn === lrn && r.school_date === schoolDate && r.section === section
    );
    if (mergeAttendanceRow(existing?.timestamp ?? null, timestamp) === 'skip') {
      result.attendanceSkipped++;
      continue;
    }
    upsertAttendanceRow({
      lrn,
      name: typeof a.name === 'string' ? a.name : '',
      gender: a.gender === 'F' ? 'F' : 'M',
      school_date: schoolDate,
      timestamp,
      time: typeof a.time === 'string' ? a.time : '',
      status: a.status === 'LATE' ? 'LATE' : 'ON TIME',
      method: a.method === 'palm' ? 'palm' : 'face',
      confidence: typeof a.confidence === 'number' ? a.confidence : 0,
      verified: Boolean(a.verified),
      section,
      syncedAt: null, // re-marked pending so a third device can receive it
    });
    result.attendanceApplied++;
  }

  for (const s of bundle.students as Array<Record<string, unknown>>) {
    const lrn = typeof s.lrn === 'string' ? s.lrn : '';
    const updatedAt = typeof s.updated_at === 'string' ? s.updated_at : '';
    if (!lrn || !updatedAt) {
      result.studentsSkipped++;
      continue;
    }
    const existing = getAllStudents().find((r) => r.lrn === lrn);
    if (mergeStudentRow(existing?.updatedAt ?? null, updatedAt) === 'skip') {
      result.studentsSkipped++;
      continue;
    }
    upsertStudent(lrn, {
      name: typeof s.name === 'string' ? s.name : '',
      gender: s.gender === 'F' ? 'F' : 'M',
      section: typeof s.section === 'string' ? (s.section as import('../data/db').SectionId) : undefined,
      updatedAt, // templates (hasFace/hasPalm) intentionally untouched
      syncedAt: null,
    });
    result.studentsApplied++;
  }

  return result;
}
