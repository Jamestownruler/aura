# AuRA — bugfix round 2 (2026-09-15)

Status: **SHIPPED** (native app). `ux-testbench` NOT mirrored — see Parity.
Checks: `npx tsc --noEmit` 0 · `npm test` green (parser + sync-merge, 0 skipped
on the dev fixture) · no new eslint errors.
Migration: v5 → **v6**. `DB_VERSION` bumped in the same commit as its block — a
version bump without its block (or the reverse) is the fresh-install-vs-upgrade
split that broke v1→v2 before (HANDOFF-2026-09-13 §6).
Parents: `fix-plan.md`, `FIX-PLAN-2026-09-13.md`, `HANDOFF-2026-09-13.md`,
`perf-review-2026-09-13.md`, `palm-1_7-2-plan.md`, `aura-v1_5.md`,
`sync-outbox.md`.

## B1 — ridge reference at enrollment (migration v6)

Symptom: `claimed.ridgeCode` could only come from the bundled asset JSON, so
`fuseRidgeBorderline` hit `!templateCode → skip` for every learner enrolled on
the device. 1.7-2 fusion was inert off the 29 pilot learners, and no path
existed to ever produce a code for a new one.

Fix: `students.ridge_vault` (v6); `StoredEnrollment.ridgeCode`;
`sealString`/`openString` in `db.ts` (encrypted at rest, same plaintext-fallback
policy as the other vaults); the enrollment palm capture extracts the code from
the SAME 160×160 ROI the embedding consumed (`EnrollmentSessionScreen` →
`EnrollmentCaptureScreen`, logcat `ENROLL RIDGE:`) and saves it with the palm
template.

Stale-pair rule — the part NOT covered by the documented rollback in
`palm-1_7-2-plan.md` §8: a device capture replaces the bundled code, with the
fresh one or with NOTHING. `getMatcherCandidates` pairs the code with whichever
palm template is in use; `upsertStudent` clears `ridge_vault` when a palm is
replaced without a code. Fusing a live code against a stale Python-generated
reference *changes decisions* (spurious General-mode rejects) instead of
skipping them.

Rollback: stop passing `ridgeCode` (fusion skips → plain 1.7), or leave codes
NULL — both are the documented degradation.

## B2 — palm ROI leak at enrollment

`analyzePalmImage` transfers ROI ownership on success ("the caller owns
cleanup"); check-in deleted it on all six exit paths, enrollment never did —
one palm image stranded in the cache per enrollment, forever. Now hoisted as
`palmRoiUri` and deleted in the capture's outer `finally`. The declaration sits
OUTSIDE the `try` on purpose: a `let` inside a try block is invisible to that
block's own catch/finally.

## B3 — face reject no longer carries a gallery identity

The face reject branch attached `galleryBest.student` — the same P0.1
"wrong-person record" shape that was fixed for palm only. Now `null` (palm
parity); who it thought it was stays in the `FACE 1:1` logcat line. Before this
change the app-shell gate in `src/app/index.tsx` was the only thing defusing it.

## B4 — quality streak scoped per session

`consecutiveQualityRejects` is module state, so a quality reject during
enrollment softened the NEXT student's check-in — a silent threshold change.
New `resetPalmQualityStreak()` in `palmRecognitionBridge.ts`, called on capture
screen mount (both screens).

## B5 — repo custody

- Ignore globs fixed: `betelgeuse-embeddings*.json` never matched
  `betelgeuse-palm-embeddings-v1_7.json`. Added `assets/betelgeuse-*.json`,
  `assets/facenet512.h5`, `docs/palm-v2-eval/**/*.raw`, `**/*.pycode`,
  `pre-crop-fix/overlays/`.
- 163 learner-identifying artifacts UNTRACKED: 116 `.raw` (exactly 76,800 bytes
  = 160×160×3 palm ROIs), 29 `.pycode` ridge codes keyed by LRN, 18 overlay
  PNGs keyed by student surname. `git rm --cached` only — the files stay on
  disk for the poster. Verified: `check-ignore -v` matches, `git status` shows
  staged `D ` (not `??`), so they cannot return as untracked noise.
- **Manual step owed**: the blobs are still in history. No remote exists yet, so
  this is the cheapest it will ever be — run before any push or poster QR:
  `git filter-repo --invert-paths --path kikodector-master/docs/palm-v2-eval`
- Deliberate exception: `assets/betelgeuse-*.json` STAY tracked. They are build
  inputs imported by `localStudents.ts` and ship inside the APK, so untracking
  breaks the build without reducing exposure. The real fix is a "no bundled
  roster" build variant. `facenet512.h5` (95 MB) is gitignored and not needed
  for the shipped app; the cleanup removed it from the working tree, and
  `scripts/download-facenet-tflite.js` can fetch it again when regenerating
  embeddings.


## B6 — tests/ promoted

`.zcode-tmp` harnesses → `tests/` with `npm test`. The parser fixture resolves
portably: `AURA_ECR_SAMPLE` env → the dev-machine ECR copy → the bench's tracked
blank template; the two SUBJECT assertions SKIP (not fail) when the fixture
carries no SUBJECT, and a new check asserts the blank template leaves
`meta.subject` unset. `tests/rosterImport.js` + `tests/syncMerge.js` are JS
ports — **re-sync them if `src/services/rosterImport.ts` or `syncMerge.ts`
change** (known drift risk; `filled-ecr.xlsx`/`garbage.xlsx` are generated and
gitignored).

## B7 — delete-student tombstones (migration v6)

"Delete student data" could not erase the bundled pilot cohort: `deleteStudent`
removed the row, but `getMatcherCandidates` re-merges `LOCAL_STUDENTS`, so the
learner returned — face and palm still matchable. Now `students_deleted` (v6):
`deleteStudent` tombstones first; `deleteAllStudents` tombstones the whole
bundle (their templates are compile-time assets no DELETE can remove from the
binary); every matcher/roster surface filters tombstones; and **any write
un-suppresses**, so re-import or re-enrollment is the documented recovery path.
The Settings Delete Stage list is now truthful.

## B8 — enrollment liveness

Enrollment is the permanent side and had no liveness check; check-in did. Now
the SAME randomized dual challenge (`ENROLL_LIVENESS_ENABLED = true`, one
constant to roll back), reusing `assessLivenessBurst` and the live check-in bars
— no new calibration surface. Fail-open when probes are unavailable, fail-closed
when probes ran and saw no motion; `ENROLL LIVENESS:` logcat mirrors check-in.

## B9 — recapture confirm

Tapping a completed learner silently replaced both saved templates via upsert.
Now an Alert confirm — shown only when there is something to lose (both
templates present).

## B10 — dead code & drift

- `src/store/` deleted; `@reduxjs/toolkit` + `react-redux` removed. This is the
  usage audit `perf-review-2026-09-13.md` asked for: only `store/hooks.ts`
  imported react-redux and no `Provider` was ever mounted.
- Splash `KIKODECTOR` → `AURA` (`src/app/_layout.tsx`); `app.json` already said AURA.
- README rewritten: offline-first (the Supabase claim was false — no such code
  exists in `src`), real project structure, the required
  `cp localStudents.example.ts → localStudents.ts` step, and the checks.
- Legacy `src/app/enroll.tsx` + `app/enroll.tsx` route DELETED: it enrolled with
  no PIN gate and the old 1:N collision path. Superseded by the PIN-gated
  session (`enrollment-pipeline.md`).

## B11 — lock meter animation

`CaptureScreen` animated `width: n%` on every lock-progress frame while the
camera preview was live — a layout pass per frame. Now `scaleX` +
`transformOrigin: 'left'` (animation-gpu-properties). Needs an on-device glance:
the rounded cap now scales instead of re-laying-out.

## Deliberate non-changes

- **List virtualization**: `perf-review-2026-09-13.md` already decided — rosters
  cap ~50 learners; revisit with FlashList past ~100 or on measured scroll
  jank. Not re-litigated here.
- **TrackingOverlay layout-prop animation**: P7 crash history in that file;
  measured-refactor candidate only.
- **Thresholds**: unchanged (standing rule — move only on live logcat evidence).
- **`syncService`**: audited, no change — bundles carry records only and never
  the new `ridge_vault`.

## Parity

`ux-testbench` NOT updated. Every change here is native-only (ridge, liveness,
ROI cleanup, v6 schema, native modules). Bench candidates if those flows are
demoed on the web: B7 tombstones and B9 confirm.

## On-device verification still owed

1. Rebuild the dev client (v6 migration + the already-owed document-picker).
2. Enroll a NEW learner → `ENROLL RIDGE: code captured`; then a borderline
   check-in logs a real `hamming=` instead of `n/a`.
3. Enroll 3 learners → `adb shell run-as com.anonymous.AURA ls cache |
   grep palmnet_roi` returns nothing.
4. Delete a 10-Betelgeuse learner → gone from the Home roster AND a check-in as
   them no longer matches.
5. Enrollment liveness: genuine passes both challenges; a printed photo is
   rejected; a masked student falls back to the blink challenge.
6. Lock meter fills left→right with no visual glitch.
7. `git filter-repo` history purge (B5) before any push.
