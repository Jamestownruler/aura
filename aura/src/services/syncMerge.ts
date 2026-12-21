/**
 * Pure merge decisions for the sync outbox (docs/sync-outbox.md).
 *
 * NO imports — this module is compiled and unit-tested in plain Node
 * (see ux-testbench-style harness), so the merge semantics have a regression
 * gate independent of expo-sqlite.
 *
 * Policy: last-write-wins on row timestamps; a missing existing row always
 * applies; equal timestamps are treated as already-synced (no-op).
 */

export type MergeDecision = 'apply' | 'skip';

/** Attendance is versioned by its ISO `timestamp` (re-check-in updates it). */
export function mergeAttendanceRow(
  existingTimestamp: string | null | undefined,
  incomingTimestamp: string | null | undefined
): MergeDecision {
  if (!incomingTimestamp) return 'skip';
  if (!existingTimestamp) return 'apply';
  return incomingTimestamp > existingTimestamp ? 'apply' : 'skip';
}

/** Students are versioned by `updated_at`. */
export function mergeStudentRow(
  existingUpdatedAt: string | null | undefined,
  incomingUpdatedAt: string | null | undefined
): MergeDecision {
  if (!incomingUpdatedAt) return 'skip';
  if (!existingUpdatedAt) return 'apply';
  return incomingUpdatedAt > existingUpdatedAt ? 'apply' : 'skip';
}

export interface SyncBundleV1 {
  format: 'aura-sync-v1';
  device_id: string;
  school_id?: string;
  generated_at: string;
  counts: { attendance: number; students: number; classes: number };
  attendance: Array<Record<string, unknown>>;
  students: Array<Record<string, unknown>>;
  classes: Array<Record<string, unknown>>;
}

/** Structural validation — never trust a file the picker handed us. */
export function validateBundle(raw: unknown): { ok: true; bundle: SyncBundleV1 } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'That file is not an AuRA sync bundle.' };
  }
  const bundle = raw as Record<string, unknown>;
  if (bundle.format !== 'aura-sync-v1') {
    return {
      ok: false,
      error: 'That file is not an AuRA sync bundle (or is a different version). Pick a file another AuRA tablet exported.',
    };
  }
  for (const key of ['device_id', 'generated_at', 'attendance', 'students', 'classes'] as const) {
    if (bundle[key] === undefined) {
      return { ok: false, error: `That sync bundle is missing its "${key}" section — it may be damaged.` };
    }
  }
  if (!Array.isArray(bundle.attendance) || !Array.isArray(bundle.students) || !Array.isArray(bundle.classes)) {
    return { ok: false, error: 'That sync bundle is damaged — its record lists are missing.' };
  }
  return { ok: true, bundle: bundle as unknown as SyncBundleV1 };
}
