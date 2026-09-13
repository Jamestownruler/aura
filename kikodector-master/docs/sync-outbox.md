# Sync Outbox — durable backup, no cloud

Status: **implemented** (2026-09-13; hardened after the Gemini audit —
bundles normalize on `created_at`, stale class rows are skipped, attendance
key is `(lrn, school_date, section)` per migration v5). `syncMerge.ts` (pure decisions, 13/13
Node tests), `syncService.ts` (buildBundle/applyBundle/markPushed), migration
v4 (`students.synced_at`), Backup card in ExportScreen (Push via save-to-
folder, Pull via picker).
Parents: the SQLite foundation in `db.ts` (the `synced_at` convention
already shipped with it)

## The problem

Attendance lives on ONE tablet per classroom. If that tablet is stolen,
bricked, or wiped before the SF2 is exported, the records are gone. The
outbox makes every write durable-and-exportable so the device becomes
replaceable.

## Stance

- **Learner biometrics never leave the device.** Bundles carry records only
  (attendance, roster rows, classes) — vaults stay local, which keeps the
  privacy posture ("nothing leaves until you export") literally true.
- **No cloud.** The bundle is a plain JSON file moved by save-to-folder
  (USB/MTP). A server transport can later slot behind the same functions.
- **Merge = the database's own semantics.** Attendance PK
  `(lrn, school_date)` latest-timestamp-wins; students merge by LRN on
  `updated_at`; classes by id on `created_at`. Re-importing a bundle is a
  no-op.

## How it works

- The pending set is a **query, not a table**: every write marks
  `synced_at = NULL` (db.ts has done this since the SQLite foundation);
  `applyBundle` re-marks rows it touches; `markPushed` clears exactly the
  rows a completed push carried.
- **Push** = `buildBundle()` → `AURA_SYNC_<device>_<date>.json` via
  save-to-folder → `markPushed`. Ordering rule: the outbox may re-send; it
  is never allowed to lose — marks happen only after the file exists on
  disk (SAF chosen over the share sheet precisely because the share sheet
  resolves on dismiss).
- **Pull** = picker → `applyBundle` → older/equal rows skipped, applied rows
  re-marked pending so a third tablet can receive them (chains converge;
  nothing echoes forever).
- **Conflict policy:** last-write-wins on row timestamps; bundles are
  additive — never delete (a learner erased on tablet A survives via tablet
  B's bundle; deletion stays a deliberate PIN-gated single-device act; the
  SF2 remains the human-authoritative artifact).

## Files

| File | Role |
| --- | --- |
| `src/services/syncMerge.ts` | Pure merge decisions + bundle validation — Node-testable, no imports |
| `src/services/syncService.ts` | `buildBundle` / `applyBundle` / `markPushed` / `getPendingCounts` / `getDeviceId` |
| `src/screens/ExportScreen.tsx` | Backup card: pending count, Push, Pull |
| `src/services/db.ts` | Migration v4 (`students.synced_at`), upsert re-marks pending |

## Verification

- `syncMerge` compiles standalone in Node — unit-test
  `mergeAttendanceRow`/`mergeStudentRow` (replay, newer-wins, equal = no-op).
- On device: push with 0 pending (friendly no-op), push → cancel SAF
  (nothing cleared), push → copy → clear, pull same file twice (second is a
  full no-op), pull older rows over newer (skipped).

## v1 limits (deliberate)

- Save-to-folder only (verifiable transport).
- After a Pull, today's Home roster refreshes on next app open.
- No class deletion/renaming lifecycle yet; no thin-client server mode.
