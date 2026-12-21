"use strict";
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.mergeAttendanceRow = mergeAttendanceRow;
exports.mergeStudentRow = mergeStudentRow;
exports.validateBundle = validateBundle;
/** Attendance is versioned by its ISO `timestamp` (re-check-in updates it). */
function mergeAttendanceRow(existingTimestamp, incomingTimestamp) {
    if (!incomingTimestamp)
        return 'skip';
    if (!existingTimestamp)
        return 'apply';
    return incomingTimestamp > existingTimestamp ? 'apply' : 'skip';
}
/** Students are versioned by `updated_at`. */
function mergeStudentRow(existingUpdatedAt, incomingUpdatedAt) {
    if (!incomingUpdatedAt)
        return 'skip';
    if (!existingUpdatedAt)
        return 'apply';
    return incomingUpdatedAt > existingUpdatedAt ? 'apply' : 'skip';
}
/** Structural validation — never trust a file the picker handed us. */
function validateBundle(raw) {
    if (!raw || typeof raw !== 'object') {
        return { ok: false, error: 'That file is not an AuRA sync bundle.' };
    }
    const bundle = raw;
    if (bundle.format !== 'aura-sync-v1') {
        return {
            ok: false,
            error: 'That file is not an AuRA sync bundle (or is a different version). Pick a file another AuRA tablet exported.',
        };
    }
    for (const key of ['device_id', 'generated_at', 'attendance', 'students', 'classes']) {
        if (bundle[key] === undefined) {
            return { ok: false, error: `That sync bundle is missing its "${key}" section — it may be damaged.` };
        }
    }
    if (!Array.isArray(bundle.attendance) || !Array.isArray(bundle.students) || !Array.isArray(bundle.classes)) {
        return { ok: false, error: 'That sync bundle is damaged — its record lists are missing.' };
    }
    return { ok: true, bundle: bundle };
}
