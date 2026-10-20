# Sync Outbox — durable backup, and the research server

Status: **implemented** (2026-09-13; hardened after the Gemini audit —
bundles normalize on `created_at`, stale class rows are skipped, attendance
key is `(lrn, school_date, section)` per migration v5). `syncMerge.ts` (pure decisions, 13/13
Node tests), `syncService.ts` (buildBundle/applyBundle/markPushed), migration
v4 (`students.synced_at`), Backup card in ExportScreen (Push via save-to-
folder, Pull via picker). **Server transport added 2026-10-20**: `syncTransport.ts`
pushes the same bundle to the study server, and `ResearchSyncCard` in ExportScreen
is its button.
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
  privacy posture ("nothing leaves until you export") literally true. The
  server has nowhere to put a vault: its schema has no column for one.
- **Records may leave, and now do.** The *records* (who checked in, when, by
  which factor, with what score) go to the study server when the teacher
  presses "Send now". The *biometrics* never do. That distinction is the whole
  design, and it is why the receiver's schema is shaped the way it is.
- **Merge = the database's own semantics.** Attendance PK
  `(lrn, school_date)` latest-timestamp-wins; students merge by LRN on
  `updated_at`; classes by id on `created_at`. Re-importing a bundle is a
  no-op.
- **Two transports, one bundle.** The file path is the durable, offline-safe
  fallback. The server path is the fast one. Both write the same bundle
  through the same functions, so neither can lose a record.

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
- **Send to server** = `buildBundle()` → POST `/api/push` → on 2xx only,
  `markPushed`. Same ordering rule: a failed request leaves every row
  pending, so the next attempt carries it again.
- **Pull** = picker → `applyBundle` → older/equal rows skipped, applied rows
  re-marked pending so a third tablet can receive them (chains converge;
  nothing echoes forever).
- **Conflict policy:** last-write-wins on row timestamps; bundles are
  additive — never delete (a learner erased on tablet A survives via tablet
  B's bundle; deletion stays a deliberate PIN-gated single-device act; the
  SF2 remains the human-authoritative artifact).

## The research server

Cloudflare Pages Functions + D1, on the same Pages project as the student
PWA (`https://aura-qr.pages.dev`), so there is one origin and one deploy.

| Route | Auth | What it does |
| --- | --- | --- |
| `POST /api/push` | `AURA_WRITE_TOKEN` | Receives an `aura-sync-v1` bundle, upserts it |
| `GET /api/records` | `AURA_READ_TOKEN` | Reads the data back: `?format=csv\|json`, `?from=`, `?to=`, `?section=`, `?table=attendance\|students\|classes\|pushes` |

Two tokens, not one, on purpose: the **device** only ever holds the write
token, so a lost or borrowed device can add check-ins but cannot read the
class's whole history. The read token never leaves the researcher's machine.

The write token is **not** in the repository. It is typed into the app once
(on the device) and stored sealed with the device's AES-GCM vault key — the
same treatment as biometric material.

The receiver is append-only and additive: there is no DELETE route. Rows are
removed deliberately, by hand, through the D1 client.

## Files

| File | Role |
| --- | --- |
| `src/services/syncMerge.ts` | Pure merge decisions + bundle validation — Node-testable, no imports |
| `src/services/syncService.ts` | `buildBundle` / `applyBundle` / `markPushed` / `getPendingCounts` / `getDeviceId` |
| `src/services/syncTransport.ts` | The server transport: POST a bundle, report what the server said |
| `src/config/syncServer.ts` | The push endpoint and the request timeout |
| `src/components/ResearchSyncCard.tsx` | The "Send now" / "Set up" UI |
| `src/screens/ExportScreen.tsx` | Backup card: pending count, Push, Pull + the research-server card |
| `src/services/db.ts` | Migration v4 (`students.synced_at`), upsert re-marks pending, sealed sync token |
| `AuRA-QR/functions/api/push.js` | The receiver's write route |
| `AuRA-QR/functions/api/records.js` | The receiver's read route (CSV/JSON) |
| `AuRA-QR/scripts/d1-schema.sql` | The receiver's schema |

## Verification

- `syncMerge` compiles standalone in Node — unit-test
  `mergeAttendanceRow`/`mergeStudentRow` (replay, newer-wins, equal = no-op).
- `tests/sync-transport.test.mjs` hits the LIVE receiver: a wrong token is
  rejected, a malformed bundle is refused, an unreachable host is a failure
  rather than an exception, a push applies, a re-push applies nothing, the
  row reads back, and the test removes its own rows. It skips the live leg
  when the tokens are not in the environment.
- On device: push with 0 pending (friendly no-op), push → cancel SAF
  (nothing cleared), push → copy → clear, pull same file twice (second is a
  full no-op), pull older rows over newer (skipped).

## v1 limits (deliberate)

- The server path needs the device online; the file path does not.
- Save-to-folder only (verifiable transport).
- After a Pull, today's Home roster refreshes on next app open.
- No class deletion/renaming lifecycle yet; no thin-client server mode.
