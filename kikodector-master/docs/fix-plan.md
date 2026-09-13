# Fix Plan — Post-GLM 5.3 Flash Review (2026-09-07)

Source: full workspace skim, no fixes applied yet.
Parent context: `docs/palm-v2-plan.md` (1.7), `docs/palm-1_7-2-plan.md` (ridge fusion), `docs/facenet-rehab.md` (face).

Standing rules: model + templates + thresholds move as a SET; live logcat gate before shipping; rollback stays a toggle/revert.

## P0 — Identity correctness (do first)

### 1. Stranger leak in palm path (shipped — verified in code 2026-09-13)
- Files: `src/screens/CaptureScreen.tsx:389-521`, `src/features/biometrics/palm/palmMatcher.ts:166`, `src/config/biometricThresholds.ts:81`
- Problem: palm 1:1 never consults `PALM_UNKNOWN` (0.35). Sub-floor strangers fall through to `onLog({matched:false, student: galleryBest.student})` — wrong-person record.
- Fix:
  1. After `findBestPalmMatch`, if `best.score < PALM_UNKNOWN` → `onLog({matched:false, student:null, status:'not_enrolled'})`.
  2. Skip ridge fusion + skip retry for strangers (retrying a stranger is pointless).
  3. Only enter borderline band when `score >= PALM_UNKNOWN`.
- Status: implemented — stranger gate runs before the borderline band
  (CaptureScreen `PALM NOT-ENROLLED` branch, `verdict: 'not_enrolled'`, skips
  fusion/retry), so sub-UNKNOWN never reaches fusion. QA note: the unit test
  from the original spec is still open — the decision tree lives inline in
  CaptureScreen, not extracted. Live logcat gate applies on next device run.

### 2. Ridge demo flag disables face blink (shipped — verified in code 2026-09-13)
- File: `src/screens/CaptureScreen.tsx:268`
- Problem: `ridgeMode !== 'demo'` gates face `blinked` enforcement — cross-biometric coupling.
- Fix: separate flags; ridge mode only affects palm fusion.
- Status: implemented — blink enforcement is `livenessAvailable && !blinked`
  with no ridge condition; a comment at the liveness block cites P0.2.

### 3. Bad LRN typo → consistency guard (corrected 2026-09-07)
- File: `src/config/localStudents.ts:143-148` (`1070114160064`, 13 digits)
- Evidence: the 13-digit LRN is authoritative — `roster.csv` + face + palm-v1_7 + ridge assets ALL agree 29/29. Editing it would BREAK matching. NOT a typo.
- Fix (shipped): `getLocalStudents()` warns in `__DEV__` on non-12-digit LRNs and on silently-dropped missing templates, instead of dropping silently.

### 4. Demo slider vs fusion mismatch (shipped 2026-09-07)
- Files: `src/components/demo/DemoThresholdSheet.tsx:17`, `src/features/biometrics/palm/palmMatcher.ts:110-111`, `src/screens/CaptureScreen.tsx:395-426`
- Problem: fusion used fixed `PALM_MATCH`/`RETRY_FLOOR`; demo `palmMatch` up to 0.8 entered fusion then instant `skip`; slider min 0.15 inverted the band and the stranger gate.
- Fix (shipped): slider min 0.15 → 0.35 (above both floors); fusion entry mirrors the matcher's fixed `PALM_MATCH` ceiling so a raised demo bar skips the wasted extraction and uses plain retry.

## P1 — Train = serve

### 5. BN train/serve skew (shipped 2026-09-07)
- File: `scripts/train-palmnet-v2.py:351` (`base(inp,training=True)`), `:652`
- Evidence: the hardcode is mobilenetv3-branch only; the shipped v1_7 asset is smallcnn (plain BN, follows export `training=False`) — unaffected.
- Fix (shipped): flag parameterized as `backbone_bn_training` (default True = unchanged numerics) + corrected comment; parity re-verify required before any mobilenetv3/2.0 asset ships.

### 6. Trainer crash on bad public image (non-issue, verified 2026-09-07)
- File: `scripts/train-palmnet-v2.py:168`
- Evidence: the ternary (`-90.0 if ok is False else 90.0`) covers None → 90.0 default, and `make_roi_extractor(offset)` only runs after offset is set. No crash path.
- Fix (shipped): clarifying comment only, no behavior change.

### 7. ABGR G/B swap (shipped — verified in code 2026-09-13)
- File: `src/features/biometrics/palm/palmNetService.ts:257-261` (vs correct XBGR `:274-277`)
- Fix: correct channel order; add pixel-format unit test.
- Status: implemented — ABGR branch corrected (now `r=+3, g=+2, b=+1`, the
  comment cites P1.7) and a BGR 3-byte guard added (grill finding A4).
  Open sub-item: the **pixel-format unit test** was never written — the
  channel logic sits inline in `loadRoiRgb`; extracting it to a pure function
  would make it Node-testable like `syncMerge.ts`.

### 8. Face ensemble mismatch (documented 2026-09-07, no code change)
- Files: `src/features/biometrics/face/faceNetService.ts:186-189` (3-view live ensemble) vs `scripts/generate-cropped-face-embeddings.py:135-140` (single-view gallery templates)
- Evidence: same geometry + preprocess + L2 norm both sides, so cosine is well-defined; ensemble only denoises queries. Gallery re-run is impossible (Face-Images not on disk). Shipped 0.75 already sits below the single-view 0.78 bar.
- Fix (shipped): documented at both call site and threshold; live logcat confirms before any narrowing. No retrain.

## P2 — Visible breakage

### 9. String-literal theme colors (shipped 2026-09-07)
- Files: `src/screens/ExportScreen.tsx`, `src/screens/ErrorScreen.tsx`, `src/screens/SuccessScreen.tsx` + `src/screens/CaptureScreen.tsx` (7 more, same bug)
- Fix (shipped): all 27 `'AppColors.*'` string literals → real theme references; verified zero remain.

### 10. Attendance dedup divergence (shipped 2026-09-07)
- Files: `src/app/index.tsx:169-172`, `src/services/storageService.ts:50`, `:104-136`
- Fix (shipped): shared `dedupeByStudentLRN()` helper (latest timestamp per LRN wins) used by disk upsert, in-memory accept, and reload.

### 11. Photo use-after-delete (shipped 2026-09-07)
- File: `src/screens/CaptureScreen.tsx:182-191`
- Evidence: `imageUri` is accepted by `logAttendance` but never read — the only consumer is the in-memory frozen frame. Latent race only.
- Fix (shipped): keepFreeze delete delay 4s → 8s, outliving both auto-returns (Success 4s, Error 6s).

### 12. Settings bugs (shipped 2026-09-07)
- File: `src/screens/SettingsScreen.tsx`
- Fix (shipped): PIN create spreads `...settings` (keeps `sf2ExportFormat`); export-format toggle catches persist errors; date validation requires a real calendar date (UTC round-trip); delete removes rows from the list; wipe-all also resets Q&A/forgot fields.

## P3 — Robustness + hygiene

### 13. Blink liveness (shipped 2026-09-07)
- File: `src/features/biometrics/face/blinkLiveness.ts`
- Fix (shipped): per-frame both-eyes (`min`, wink vetoes closed); reopen ordering (open frame required after first closed — kills drift false-passes); floor 3 → 2 successful frames; 10s per-probe timeout; fixed stale open/closed numbers in header comment. Fail-open on zero probes preserved. Live logcat must confirm genuine blinks still pass (stricter in one dimension).

### 14. Script hardening (shipped 2026-09-07)
- `scripts/palm-threshold-sweep.py`: blank-row guard; fail-loud (exit 2) on <100% enrollment coverage and on model↔templates LRN mismatch. Same blank-row guard in `scripts/generate-cropped-face-embeddings.py` (identical helper, identical crash).
- `scripts/generate-palm-ridge-codes.py`: `META_KEY` constant + never-decode contract (format unchanged — shipped asset readers safe); bar suggestions now floor-quantized to match `palm-ridge-parity.mjs`.
- `scripts/build-colab-pack.py`: ROI count docstring fixed (9,000/600); `manifest.txt` in-zip + printed SHA-256 for Colab-side verification.

### 15. Docs / eval hygiene (shipped 2026-09-07)
- Pre-crop-fix artifacts moved to `docs/palm-v2-eval/pre-crop-fix/` (`baseline-freeze.txt`, `ridge-report.txt`, `overlays/`, ablations `a-nowash`/`b-tf218`/`b-tf221`); no code references them.
- New `docs/palm-v2-eval/README.md`: current-numbers index + resolved `PALM_UNKNOWN` 0.82-vs-0.35 and ridge-bars-triple notes in one place.

## P4 — Divisionals-eve tuning (2026-09-07, live-evidence, ship + test mirror)

### 16. Contrast floor 12 → 8
- Files: `src/features/biometrics/palm/palmNetService.ts` (+ `AURA_PALM_TEST` mirror, parity kept)
- Evidence: live front-camera genuine 0.6302 MATCH at contrast 9 — old floor bounced a real student.
- Unchanged: sharp / lumaMax / clipHiMax, all ridge bars, all match bars.

## P6 — Runtime dark mode (2026-09-07)

- Infra: `DarkAppColors` mirror palette + `ThemeMode` in `theme.ts` (light output byte-identical: light === existing `AppColors` object); `src/theme/ThemeContext.tsx` provider (persisted `themeMode` in AppSettings, merge-save, wipe resets to light); static `Chip` constant for floating dark chips (fixed both modes).
- Entry points: Hero Sun/Moon toggle next to the gear; Settings Appearance segmented row; StatusBar + root background follow theme.
- Converted (mechanical `makeStyles(colors)`): Home (+subcomponents, SafeArea kept), Choice, Capture (camera-stage whites preserved), Success, Error, Export, Settings (all 6 components), DemoSheet (both components), Glass (Blur tint follows theme), ModePicker, BackButton (chevron), Brand headers (`aurora` scheme in dark).
- Deliberately fixed: Hero gradient, camera overlay/guide/ridge/flash whites, semantic hues, Brand component itself.

## P5 — Divisionals-eve UX pass (2026-09-07, student-visible only)

- Score/bar internals removed from Success/Error/Capture status copy (scores stay in logcat); "You're late." → "Recorded as late."; "CPU-only" dropped.
- Success dwell 4s → 6s (matches Error); Error gains manual "Back to home"; retry radius 28 → 16 (one button language).
- Dark-mode black text (`#161616`) → `AppColors.text` on Success/Error; late progress track tinted red (was red-on-green); success sparkle follows state color.
- Capture permission/loading/no-camera states gain Back buttons (+ Settings hint on permanent deny); face freeze moved after the blink burst (students see themselves while prompted).
- Export "Select Date" → "Today" (no picker exists); capture button "Log attendance" → "Capture"/"Capture (late)".
- Deliberately NOT touched: nested Home scrollers (structure risk), Home late-red CTA (existing language), slider thumb first-frame flash, Back-during-processing (covered by disabled Back), TrackingOverlay worklet pattern. Post-divisionals.
- Batch 2: a11y labels on roster rows / biometric + export CTAs / choice cards / result buttons / export buttons / back buttons (incl. disabled + busy states); Choice face-loading state (no more dead taps); choice text flex + centered 2-line names; BackButton gains optional `disabled`; Capture header Back locks during capture; demo reset now also restores ridge mode/view.
- Batch 3: demo sheet Done button + scroll + maxHeight + min/max axis ends + teacher-plain copy; Export per-method spinners, honest Share/Save copy, corrected instructions (real filenames, SAF flow, dynamic roster count), empty-day hint, share-sheet honesty note (resolving ≠ delivered).

## P7 — TrackingOverlay worklet crash (2026-09-07, pre-existing, NOT from theming)

- Symptom: opening any biometric (CaptureScreen mount) hard-crashed release: `[Worklets] Tried to synchronously call a Remote Function` at `TrackingOverlayTsx3`.
- Cause: `box()` was a plain JS closure called from 9 UI-runtime worklets; worklets 0.10 forbids it. (Flagged in the first skim as "should be worklet"; the toolchain made it fatal.)
- Fix: `'worklet'` directive on `box()` (touches only shared values + Math — worklet-safe). `useLiveTracking` audited clean. `withTiming`-in-updater is a documented pattern, left alone.

## Order
P0 → live logcat gate → P1 (re-verify bars if export changes) → P2 → P3 → P4 (live-evidence tuning only) → P5 (UX) → P6 (dark mode).
