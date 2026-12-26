# AuRA

**Offline-first biometric attendance kiosk** for Philippine public school classrooms: one tablet per room, AM/PM batches, 1:1 biometric verification, phone-based QR/PIN fallback factors, and DepEd SF2 export. No cloud dependency and no network call at check-in—biometric templates and per-learner secrets stay encrypted on the device.

> **Workspace rules & invariants:** See [AGENTS.md](AGENTS.md) (and [CLAUDE.md](CLAUDE.md)) before making changes.

---

## Repository Layout

| Path | What it is |
| --- | --- |
| `aura/` | Main Expo / React Native kiosk app (Android, offline-first SQLite + VisionCamera + Nitro worklets). See [aura/README.md](aura/README.md). |
| `aura/ux-testbench/` | Vite + React web mirror of the kiosk UI for fast UX iteration. |
| `AuRA-QR/` | Zero-dependency companion PWA (`pwa/`) + Cloudflare Pages Functions/D1 research sync endpoint (`functions/`), deployed at `https://aura-qr.pages.dev`. See [AuRA-QR/STATUS.md](AuRA-QR/STATUS.md). |
| `aura/scripts/` | Quality Control gate (`quality-control.mjs`), ML training/export scripts, and parity tests. |
| `aura/docs/` | Architecture docs, bugfix records, handoff notes, and roadmaps. |
| `APPENDIXES_NEW/` | Standalone plain HTML/CSS/JS camera GUI mirror (no ML models). |
| `11K-Hands/` | Reference dataset scripts/docs (no raw images committed). |

---

## Objectives

1. **Reliable offline-first check-in** for classrooms without stable internet—all inference, storage, and exports work locally on one tablet.
2. **Multi-factor 1:1 verification** so learners have practical fallback paths:
   - **Face** (with blink/mouth-open liveness heuristic)
   - **Palm** (PalmNet embedding + CompCode ridge-code borderline fusion)
   - **QR** (phone companion PWA challenge/response via HMAC-SHA1)
   - **PIN** (rotating 4-digit TOTP code over the same per-learner phone secret)
3. **Classroom-ready teacher workflows:** DepEd E-Class Record (`.xlsx`) import, AM/PM sections, guided enrollment with collision checks, and DepEd SF2 daily/monthly export.
4. **Strict privacy & custody:** AES-GCM + Android Keystore vaulting at rest (`templateVault.ts`), zero learner PII in Git, zero biometrics or secrets in sync bundles, and no learner names leaked on reject paths.
5. **Deterministic Quality Control:** Enforce invariants automatically via `aura/scripts/quality-control.mjs` (secrets, PII, hygiene, DB migration lockstep, parity, pure module boundaries, type-evasion checks, and crypto audits).

---

## Dependencies

### Kiosk App (`aura/`)
- **Runtime & UI:** Expo SDK 57 (`^57.0.18`), React Native `0.86.3`, React `19.2.3`, `expo-router`, `expo-sqlite`, `expo-secure-store`, `expo-file-system`, `expo-image-manipulator`, `expo-audio`, `expo-speech`, `expo-haptics`, `react-native-reanimated`, `react-native-gesture-handler`, `react-native-svg`, `lucide-react-native`, `xlsx`, `@noble/ciphers`
- **Camera & On-Device ML:** `react-native-vision-camera` (`^5.2.3`), `react-native-vision-camera-worklets`, `react-native-nitro-modules`, `react-native-nitro-image`, `react-native-fast-tflite` (`^3.0.1`), `react-native-qrcode-svg`
- **Dev & Verification:** TypeScript `~6.0.3` (strict), ESLint `^9.0.0`, `eslint-config-expo`, `nitrogen`, `patch-package`, `sharp`, `@tensorflow/tfjs-node`

### Companion PWA (`AuRA-QR/`)
- **Runtime:** **Zero third-party runtime dependencies** (enforced by QC).
- **Vendored offline decoder:** `jsqr` `1.4.0` (copied into `pwa/vendor/` via `scripts/vendor-deps.mjs`—note: never pass `inversionAttempts: 'onlyInvert'`).
- **Dev/test only:** `qrcode-generator` `2.0.4`, Node.js `>=18`, Python 3 (for the OpenSSL HMAC oracle in `node check.js`).

### UX Testbench (`aura/ux-testbench/`)
- React `^18.3.1`, Vite `^5.4.11`, TypeScript `~5.6.3`, `lucide-react`, `qrcode`, `xlsx`

### Offline ML Training & Parity Scripts (`aura/scripts/`)
- Python 3 with OpenCV (`cv2`), NumPy, MediaPipe, and TensorFlow / TFLite tooling (used offline for training, embedding generation, and crop/ridge parity checks).

---

## ML Models

### Shipped on Device (`aura/`)

| Model / Asset | Location | Role | Notes |
| --- | --- | --- | --- |
| **FaceNet** (`facenet.tflite`, 23 MB) | `aura/assets/` | Face embeddings | Pretrained; cropped RGB pipeline `(px - 127.5) / 127.5`. Lab audit confirmed Python/TS crop geometry parity (`docs/facenet-rehab.md`). |
| **BlazeFace Short-Range** (`blaze_face_short_range.tflite`, 225 KB) | `aura/plugins/face-native/` | Face detection | Used natively on device and in Python eval (0.4 confidence). |
| **Face Landmarker** (`face_landmarker.task`, 3.6 MB) | `aura/plugins/face-native/` | Live face landmarks | Powers live tracking & liveness cues. |
| **Hand Landmarker** (`hand_landmarker.task`, 7.5 MB) | `aura/assets/` & `aura/plugins/palm-native/` | Hand/palm detection | 21-point MediaPipe landmarks for live tracking and ROI alignment. |
| **PalmNet v1.7** (`palmnet-v1_7.tflite`, 3.9 MB) | `aura/assets/` | Palm embeddings (active) | `smallcnn` + ArcFace (128-d L2-normalized, `160×160` RGB). Post-crop-fix eval: TAR 99.8% @ FAR 0.1%, wet delta 1.3pp (`docs/palm-v2-eval/README.md`). |
| **Palm Ridge / CompCode** (algorithmic) | `aura/src/features/biometrics/palm/palmRidge.ts` | Borderline palm fusion | Second opinion on borderline embedding scores (`RIDGE_ACCEPT 0.14` / `RIDGE_REJECT 0.49`; TS vs Python parity worst Hamming `0.0102`). |

### Rollback / Archived Palm Checkpoints (`aura/assets/`)
- `palmnet-v1_5.tflite` (1.0 MB), `palmnet-v2.tflite` (1.2 MB), `palmnet.tflite` (3.9 MB) — retained alongside threshold sets for rollback/comparison (model + templates + thresholds must always move as a set).

---

## Issues Faced (and Lessons Captured in QC)

- **Palm ROI crop bug (`side` was dead code):** On-device `extractPalmRoi` originally omitted `postScale`, rendering a ~7× zoomed skin patch into the `160×160` canvas instead of the full palm crop. Every live hand collapsed toward one template ("hub" bug). Fixed in `PalmRecognitionModule.kt` and permanently guarded by `periocular-crop-geometry.test.js`. Pre-fix eval outputs are quarantined in `aura/docs/palm-v2-eval/pre-crop-fix/`.
- **DB v1→v2 fresh-install vs. upgrade split:** Bumping `DB_VERSION` without its matching `if (currentVersion <= N)` migration block broke upgrading devices. Now enforced in lockstep by QC stage 4 (`DB_VERSION = 8`).
- **Learner PII accidentally tracked in Git:** 163 learner-identifying artifacts (`.raw` ROIs, `.pycode` ridge codes, surname-keyed overlays) were once committed before `.gitignore` rules were tightened (`docs/bugfix-round-2.md` B5). Now checked continuously by QC stage 2.
- **Device-enrolled ridge reference gap & ROI cache leak:** Early device enrollments didn't generate/store `ridge_vault` (leaving ridge fusion inert for new learners) and leaked cached palm ROI files. Fixed in migration v6 (`docs/bugfix-round-2.md` B1–B2).
- **Name leakage & cross-session quality state:** Face rejects previously attached a gallery match object, and `consecutiveQualityRejects` bled across students. Fixed in `bugfix-round-2.md` B3–B4; QC stage 3.5 guards QR/PIN reject paths.
- **`AuRA-QR` browser hazards & `jsQR` quirk:** Headless Chromium E2E tests caught browser/camera loading bugs that passed all Node unit tests. Also, `jsQR` 1.4.0 throws on every input if passed `inversionAttempts: 'onlyInvert'`.
- **Large screen/service files & limited coding-model budgets:** Multi-hundred-to-1,400-line files (`EnrollmentSessionScreen.tsx`, `db.ts`, `SettingsScreen.tsx`, `CaptureScreen.tsx`) increase regression risk, especially with smaller/free coding models—driving the strict root `AGENTS.md` + mandatory post-edit QC workflow.

---

## Future Plans

- **Field evidence for QR/PIN (`AuRA-QR` step 6f):** Run the live two-scan QR flow and rotating PIN check-in on physical phones (iOS Safari + Android) to collect real-device camera/glare/ergonomics evidence (`AuRA-QR/STATUS.md`).
- **Palm improvements without new images** ([aura/docs/palm-improvements.md](aura/docs/palm-improvements.md)):
  - Switch ROI bridge from JPEG q92 to lossless PNG and gate/remove the unconditional `palm_debug_input.jpg` dump.
  - Run Laplacian blur check at full `160×160` (or center `80×80`) instead of `40×40`.
  - Add palm flatness/orientation validation, a short stability window (`RunningMode.VIDEO`), and multi-frame burst selection.
  - Test geometric TTA, cohort/margin normalization for hubness, and wider `palmRidge` borderline fusion.
- **Periocular / ocular modality:** Foundation researched in `aura/docs/periocular-plan.md` as a third biometric for masks/hair/raised-hand scenarios once data is ready.
- **FaceNet follow-ups:** Resolve the `FACE_COLLISION` vs. impostor max mismatch noted in `aura/docs/facenet-rehab.md` and unify the Python/TS resize implementation.
- **Tablet-wipe recovery & no-bundled-roster builds:** Add a teacher-handled encrypted factors export (`PWA-PLAN.md` §7 Option C) and a build variant without bundled pilot roster JSONs.
- **Workspace hygiene:** De-duplicate `hand_landmarker.task` (currently in both `aura/assets/` and `aura/plugins/palm-native/`), clean up leftover `tts_voices/` originals, and break up the largest files in `aura/src/`.

---

## Quick Verification

```bash
# From repo root (fast QC gate — also wired into .githooks/pre-commit)
git config core.hooksPath .githooks
node aura/scripts/quality-control.mjs --fast

# From aura/
npm install
npx tsc --noEmit
npx eslint src
npm test
node scripts/quality-control.mjs

# From AuRA-QR/
node check.js
node scripts/vendor-deps.mjs --check
node scripts/build-deploy.mjs --check
```
