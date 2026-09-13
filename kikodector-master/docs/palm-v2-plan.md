# Palm V2 Plan — New Model + Gemini Ridge Changes

Source of truth: `D:\kikodector-master\kikodector-master\` (real version with Demo sheet).
Constraint: **no student re-enrollment**. Templates regen offline from gallery only.

## Baseline (frozen)
- Model: `assets/palmnet.tflite` (custom 5-conv, softmax, `scripts/train-palmnet.py:188`)
- Templates: `assets/betelgeuse-palm-embeddings.json`
- Matcher: 128-d L2 cosine in `src/features/biometrics/palm/palmMatcher.ts:17`
- Thresholds: `PALM_MATCH=0.37`, `PALM_COLLISION=0.55` in `src/config/biometricThresholds.ts`
- ROI: `android/.../PalmRecognitionModule.kt:120 extractPalmRoi` → 160x160 RGB
- Preprocess contract: per-channel mean-sub `/127.5` — `palmNetService.ts:126-138` MUST mirror `train-palmnet.py:177-183`

## 0. Freeze + diagnose
- [x] Lock v1 assets + thresholds above
- [ ] Pull `palm_debug_last.jpg` / `palm_debug_input.jpg` from 2-3 failing devices
- [ ] Run `scripts/audit-palm-quality.py`, `scripts/diagnose-palm-hub.py`
- [ ] Gate: failures = wash/contrast, not ROI geometry
- Status: baseline frozen (palmnet.tflite 4051544 bytes SHA256 C79818…; embeddings 99450 bytes) — see `docs/palm-v2-eval/baseline-freeze.txt`. Live frames still needed from device.

## 1. Gemini offline prototype — `scripts/palm-ridge-preprocess.py` (NEW)
Functions:
- `clahe_L(roi, clip=2.0, tile=8)` — LAB L-channel only
- `gabor_bank(ksize, lambdas, thetas=[0,30,60,90,120,150])` → `max_response`
- `ridge_mask(response)` via `cv2.adaptiveThreshold`
- `compcode(mask)` / `lbp(mask)` + `hamming(a,b)` / `cosine(a,b)`
- `green_overlay(orig, mask)` → `[0,255,0]` debug PNG only, never fed to matcher
- Eval: same held-out + `camon_wash()` stream as `train-palmnet.py:352`
- [x] Genuine/impostor curves + overlay previews saved to `docs/palm-v2-eval/`
- Status: implemented `scripts/palm-ridge-preprocess.py` (py_compile OK). Run: `py -3.13 scripts/palm-ridge-preprocess.py --out ./docs/palm-v2-eval --preview` once gallery path is reachable.

## 2. New backbone — `scripts/train-palmnet-v2.py` (NEW, fork of v1)
- [x] Swap `build_model()` 5-conv → MobileNetV3-Small / MobileFaceNet pretrained (Apache 2.0)
- [x] Loss: softmax → ArcFace/Triplet
- [x] Data: 29 local ROIs + PolyU/CASIA/IITD public palms, keep v1 augments + wash + HSV jitter
- [x] Keep input contract: 160x160 RGB mean-sub `/127.5`
- [ ] Export `assets/palmnet-v2.tflite` + `assets/betelgeuse-palm-embeddings-v2.json`
- Status: trainer implemented `scripts/train-palmnet-v2.py` (py_compile OK). NOT yet trained/exported — needs TF + gallery run on your machine.

## 3. Pick winner offline
- [ ] Re-run `scripts/palm-threshold-sweep.py` for: v1 vs v2 vs CompCode vs fusion
- [ ] Bar to ship: TAR>=0.97, FAR<=0.02, top-1>=0.95
- [ ] If FAIL → stay on v1 + squeeze only (quality gate + ensemble)
- Status: SKIPPED synthetic comparison per owner (live FAR/FRR too big for lab numbers) — decision: gate on live `palm_debug_*` frames only.

## 4. On-device drop-in (only if PASS)
- [x] `src/features/biometrics/palm/palmNetService.ts` — point to v2 asset, add 3-crop ensemble + `USE_L_NORM` flag
- [x] `src/utils/palmRecognitionBridge.ts` — quality gate (Laplacian + luma + contrast) before scoring
- [x] `src/screens/CaptureScreen.tsx` palm branch — best-of-2 retry, keep max selfScore
- [ ] `src/config/biometricThresholds.ts` — update `PALM_MATCH` only, keep `PALM_COLLISION` frozen
- [ ] `src/components/demo/DemoThresholdSheet.tsx` — update palm range if bar moves
- [ ] Overlay stays debug file only
- Status: squeeze shipped on v1 weights (quality gate + 3-view ensemble + borderline retry). Thresholds FROZEN. V2 asset swap is one line (`MODEL_ASSET`) after live-gate PASS.

## 5. QA + rollback
- [ ] `scripts/analyze-device-frame.py` on real frames, re-check hubness
- [ ] EAS dev build on 1 device, Demo sheet verify
- [ ] Rollback = asset path back to v1 (2-file revert)
- Status: pending

## PalmNet 1.7 — wet-palm + public-palms plan (2026-09-05)

Positioning: competition ladder = version ladder. Divisionals ships 1.7 (this section), Regionals = 1.8 evidence pack (multi-venue logcat TAR/FAR), Nationals = 2.0 backbone swap, only if 1.7 passes live. Research thesis: **"a rain-wet palm still verifies"** — we cannot control the rain, so we control every other environmental variable (capture protocol, augments, quality gate) and train for the rest.

Standing rules (each maps to a past failure):
- No bar ships without impostor calibration + live logcat frames (V1's relaxed 0.37 failed in venue wash).
- No training on 29 ids alone — public-database pretraining is the default (V2a memorized: train 87%, val 1/29).
- Roster ↔ gallery ↔ templates count checked before every build (Dela Questa/Cuesta left one student unenrolled).
- Model + templates + thresholds move as a SET; enrollment versioning eventually replaces the uninstall-reinstall footgun (v1→v1.5 template mismatch).
- Evidence = logcat `PALM 1:1` lines (release builds can't expose palm_debug frames).

### 1. Public palms ("the musts and the don'ts")
- [x] Loader: `load_public_palms()` in `scripts/train-palmnet-v2.py` — folder-per-id (PolyU/CASIA/IITD style); per image tries hand-landmark alignment (same geometry as students), falls back to pre-cropped ROI resize; compressed `.npz` cache with source-dir guard (`--refresh-cache` to force).
- [x] Trained as extra ArcFace identities via TWO-PHASE training (2026-09-06: joint 569-class batches collapsed the smallcnn embedding space — all cosines >0.99): Phase 1 pretrains on public ids only, Phase 2 fine-tunes a FRESH 29-id ArcFace head. Val/eval stay local+dry so v1.5 numbers stay comparable.
- [x] Honest unknown holdout: `--unknown-holdout` (default 10%) of public ids never trained on → unknown-rejection eval → suggested on-device `PALM_UNKNOWN` floor.
- [ ] Owner: pick dataset (PolyU needs registration — check license), place in `./necessery/public-palms` (folder per identity).

### 2. Wet-palm training
- [x] `wash_roi()`: water-film contrast flatten + specular glare blobs + droplets; `--wash-p` (1.7 plan: 0.35) × `--wash-strength`. Wet happens in the world, so wash is applied BEFORE capture augs.
- [x] Wet-parity eval in trainer: queries passed through the rain transform, TAR delta vs dry printed at the dry best threshold. This is the headline claim number.
- [ ] Live wet capture session (see §4) — synthetic wash alone never predicted live behavior.

### 3. Train 1.7 (V1.5 lineage, wet + public)
```
py -3.12 scripts/train-palmnet-v2.py --backbone smallcnn \
  --out-model ./assets/palmnet-v1_7.tflite \
  --out-templates ./assets/betelgeuse-palm-embeddings-v1_7.json \
  --public-palm-dir ./necessery/public-palms --wash-p 0.35
```
- [ ] Run when public dataset lands; expect 29/29 local ROIs (roster rename done).
- [ ] Export set: `palmnet-v1_7.tflite` + `betelgeuse-palm-embeddings-v1_7.json` (regenerated from gallery — no re-enrollment).

### 4. Wet capture session + calibration
- [ ] Session: all 29 students, dry capture then spray-bottle wet capture (basin, towel nearby), same device, same guide pose; files → `./palm-data-wet/`.
- [ ] Calibrate: `py -3.12 scripts/palm-threshold-sweep.py --model assets/palmnet-v1_7.tflite --templates assets/betelgeuse-palm-embeddings-v1_7.json --public-dir ./necessery/public-palms --ids-file ./necessery/public-palm-unknown-ids.txt` (--ids-file = the trainer's held-out list; without it strangers include pretraining ids and the distribution is contaminated) → dry TAR/FAR per threshold + non-enrolled distribution → set `PALM_MATCH` and `PALM_UNKNOWN` from measured numbers, confirm vs wet-session scores.
- [ ] Live gate: logcat `PALM 1:1 self=` lines from a real venue; wet-day re-check.

### 5. On-device
- [x] `PALM_UNKNOWN` threshold placeholder (0.30) in `biometricThresholds.ts` — superseded 2026-09-06 by calibrated 0.35.
- [x] Optional `verdict: 'match' | 'not_enrolled' | 'no_match'` on `PalmMatchResult` (additive; existing consumers untouched; tsc clean).
- [ ] After calibration: CaptureScreen keys the borderline retry off `verdict !== 'not_enrolled'` (retrying a stranger is pointless) and surfaces "not enrolled" as a distinct status.
- [ ] Ship as a SET; uninstall/reinstall on test device (v1.5 enrollments mismatch v1.7 templates).

### Export environment warning (found 2026-09-05)
This machine, `py -3.12` + TF 2.16.2: `TFLiteConverter.from_keras_model()` hard-aborts (MLIR "missing attribute 'value'" in the Keras 3 BatchNorm graph), and `Optimize.DEFAULT` dynamic-range quantization **silently corrupts the embedding function** (cos 0.02 vs eager). Export therefore uses a concrete function (`training=False`, fixed `[1,160,160,3]` signature) with NO quantization — float32, builtin ops only, eager parity cos=1.0, same contract as the shipped v1 asset. The existing `palmnet-v1_5.tflite`/`palmnet-v2.tflite` were quantized on a different (newer-TFLite) env — keep all future exports on this verified path, and if exporting elsewhere, re-verify parity before trusting thresholds.

Smoke status (2026-09-05): end-to-end on the real 29-photo gallery + fake 3-id public dir: 31-id head trained 1 epoch, float32 export 3955 KB, all three evals print, untrained FAIL exit as expected. Full train pending dataset + owner run.

## Log
- 2026-09-03: plan created, no code changed yet.
- 2026-09-03: implemented ridge prototype + v2 trainer + v1 squeeze (quality gate, ensemble, borderline retry). Thresholds frozen. Pending: live debug frames, v2 train/export, tsc/lint QA.
- 2026-09-03 QA: `py_compile` OK both scripts; `--help` OK both; edited TS trio typechecks clean via `tsc --ignoreConfig` (full-project tsc blocked: typescript not in node_modules + repo tsconfig uses removed `baseUrl` — pre-existing, untouched). Thresholds verified frozen (0.37/0.55). Rollback = revert 3 TS files + keep v1 asset.
- 2026-09-03 execution: full-project `tsc --noEmit` CLEAN (owner fixed toolchain + useState<number> fix in src/app/index.tsx:36-37). Ridge prototype RAN on 6/29 gallery photos (./palm-data-new): all pass quality gate, wash_hamming 0.22-0.37. Artifacts: docs/palm-v2-eval/ridge-report.txt + overlays/ (mask/overlay/wash PNGs). Note: smoke test on full photos resized to 160, not MediaPipe ROIs — true verdict needs live palm_debug frames. V2 train/export still pending (needs TF run).
- 2026-09-03 v2b diagnosis: V2a log showed train acc 9.5%→87% by epoch 9 with val acc FROZEN at 1/29 → memorization without generalization + embedding collapse (plain softmax on L2 embeddings). Fix shipped in train-palmnet-v2.py: real ArcFace margin (m=0.5, s=30, labels-as-input), full trunk unfreeze, LR 1e-4→1e-3, random-erasing augment vs shortcuts, SKIPPED-student reporting, --val/--eval-samples knobs. Smoke-validated (dual-input generator bug caught+fixed, export OK, exit 2 FAIL as expected untrained).
- DATA HYGIENE FLAG: roster has "Dela Cuesta" but gallery file is "Dela Questa.jpeg" → that student has NO palm template in v1 either (28/29). Rename file or fix roster before divisionals (else guaranteed manual fallback for them).
- 2026-09-03 fix: owner confirmed "Cuesta" — renamed `palm-data-new/Dela Questa.jpeg` → `Dela Cuesta.jpeg`. Expect 29/29 ROIs on next train.
- 2026-09-03 V1.5 SHIPPED to build: MODEL_ASSET→palmnet-v1_5.tflite, templates→betelgeuse-palm-embeddings-v1_5.json, PALM_MATCH 0.37→0.48. tsc CLEAN. Demo palm range (0.15–0.8) covers 0.48, no change. Rollback = revert 3 files to v1 set. NOTE: uninstall app (not install -r) on test device — on-device v1 enrollments would mismatch v1.5 templates.
- 2026-09-03 EAS: saved 08-05 prod log died at INSTALL_DEPENDENCIES (`npm ci` lockfile out of sync, ws@6 vs 8 etc.) — never reached bundling. Current tree lockfile matches package.json (vision-camera 5.2.3, fast-tflite 3.0.1, lockfileVersion 3) + eas.json dev now sets LEGACY_PEER_DEPS → `npm ci` should pass. android/ is NOT easignored (only .gradle/build dirs), so EAS builds checked-in native modules directly; metro.config already handles .tflite assets.
- 2026-09-03 workflow: owner validates via local release builds + adb logcat (not EAS). V1 squeeze is observable that way: `PALM 1:1` lines, `quality:` guidance in status/logcat, borderline-retry line. Note: release builds are non-debuggable so `palm_debug_last.jpg` can't be `adb pull`ed from private cache — collect live scores via logcat instead.
- 2026-09-05 1.7: `--public-palm-dir` was a STUB (loaded images, never used them) → implemented for real: public ids join the ArcFace head (`--public-mix 0.4`), `load_public_palms()` with landmark-aligned ROIs + pre-cropped fallback + npz cache (source-guarded), unknown-id holdout (`--unknown-holdout`) feeds a new unknown-rejection eval that suggests `PALM_UNKNOWN`. Wet-palm domain added: `wash_roi()` (water film/glare/droplets) behind `--wash-p`/`--wash-strength`, plus a wet-parity eval (TAR delta dry→wet at the dry bar). Sweep script gained `--model/--templates/--public-dir` + non-enrolled distribution + `PALM_UNKNOWN` suggestion. TS: `PALM_UNKNOWN` placeholder + optional `verdict` on `PalmMatchResult` (additive, tsc CLEAN). Smoke end-to-end on real 29-photo gallery: 31-id head, float32 export 3955 KB, evals print, untrained FAIL exit as expected. TF 2.16.2 (py -3.12) export bugs found+fixed — see "Export environment warning" above; v1_5/v2 assets came from a different env (its newer TFLite runtime rejects loading under this TF). Interpreters: py -3.13 lacks cv2; py -3.12 has cv2 4.10/tf 2.16.2/mp 0.10.14.
- 2026-09-05 1.7-2 SHIPPED (ridge/CompCode borderline fusion — see `docs/palm-1_7-2-plan.md`): templates for all 29 students in `assets/betelgeuse-palm-ridge-codes-v1.json` (`scripts/generate-palm-ridge-codes.py`; CLAHE is a self-specified contract mirrored in TS, not cv2.createCLAHE). TS pipeline `palmRidge.ts` + `palmRidgeService.ts`; PARITY GATE PASSED (worst cross-impl hamming 0.0186 < 0.05 — report `docs/palm-v2-eval/ridge-fusion-report.txt`). Fusion runs ONLY in the borderline band (RETRY_FLOOR 0.25–0.48) via `fuseRidgeBorderline()`: hamming ≤ 0.39 accepts (both modes), ≥ 0.79 rejects (General mode only), else existing best-of-2 retry. Mode (Demo=accept-only / General=two-way) + green ridge debug view toggle live in the DemoThresholdSheet (state in index.tsx). Bridge now returns the ROI file (`roiUri`, caller deletes). QA: tsc CLEAN, PNG encoder pixel-exact vs Python decoder, fusion decisions verified on real ROIs. Calibration fix during QA: REJECT bar moved from impostor p99.9 (0.87, never fired) to genuine-max/impostor-p50 midpoint (0.79). PENDING: on-device live logcat gate before a competition build. NOTE (2026-09-06): the 0.39/0.79 bars above were measured on PRE-crop-fix ROIs — superseded by 0.14/0.49 (see 2026-09-06 entry); pipeline unchanged.
- 2026-09-06 **FULL HEALTH CHECK (3 independent grills + mechanical gates)**: tsc/py_compile/parity/fusion/PNG all green. Fixed from the grills: (1) Colab train cell had literal 
 instead of continuations — rebuilt single-line; (2) Colab cache unreachable (pack lacked the public-palms dir entry + loader required dir existence) — loader now loads cache regardless of source dir, pack writes the dir entry; (3) export didn't mkdir parents — would have discarded a finished Colab run; (4) unknown-eval re-augmented per template (29 embeds/ROI, inflated distribution) — embed-once now, holdout ids exported (--unknown-ids-out) and sweep filters via --ids-file; holdout-filtered strangers: p50 0.657/p99.9 0.875 — confirms PALM_UNKNOWN 0.35 conservative; (5) face blink liveness FAIL-CLOSED on missing native/asset would reject every student — fail-open via available flag; (6) frozen frame stuck after palm strike-2 reject; (7) dead --public-mix flag removed, defaults fixed to live paths, sweep orientation probe + missing-image guard, wet-eval order mirrors training, RIDGE_REJECT suggestion mirrors shipped midpoint logic, stale v1_5 comments/numbers aligned across 4 files + 3 docs. Known-accepted: sweep's non-enrolled Tongji strangers score high (domain gap) — most stranger rejection = below PALM_MATCH; landmarker never close()d (matches existing pattern).

- 2026-09-06 **CROP BUG (root cause found)**: `make_roi_extractor` passed `scale=1.0` to `getRotationMatrix2D` while asking `warpAffine` for a 160×160 canvas — warpAffine does NOT crop, so every ROI ever extracted was a ~7× zoomed skin patch. All prior lab training/eval (V1, V1.5, V2a, tonight's first runs) consumed those patches; the app's native ROI is a real palm crop → the lab/live domain mismatch that started this whole plan. Fixed (one line: `out_size / side`) in `train-palmnet-v2.py` + `palm-threshold-sweep.py` (must keep `side = 2.4 × palm_w`!). Chain of the hunt: wash suspect → two-phase fix → TF upgrade (2.16.2→2.18.1, protobuf 4.25.8 for mediapipe) → still collapsed with NO wash → looked at the actual images → blobs. V1.5's 95.7% lab TAR was a patch-matching score, not palm recognition.
- 2026-09-06 **1.7 TRAINED + CALIBRATED (PASS)**: fixed-ROI, two-phase (540 Tongji ids pretrain → 29-id ArcFace fine-tune, wash 0.35). Trainer eval: genuine mean 0.896 / impostor mean 0.027; **TAR 99.8% @ FAR 0.1%, top-1 99.4%**; **wet TAR 98.5% (delta 1.3pp)**; unknown holdout p99.9 0.823. Sweep: at **0.60 → TAR 99.77% @ FAR 0.04%**; genuine min 0.479, impostor max 0.722. SHIPPED AS A SET: `palmnet-v1_7.tflite` + `betelgeuse-palm-embeddings-v1_7.json` + `PALM_MATCH 0.60` + `PALM_COLLISION 0.73` (impostor max rose above the old 0.55 collision bar — would have false-flagged new enrollees) + `PALM_UNKNOWN 0.35` (conservative: Tongji strangers score high p50 0.63 — cross-domain overlap with weak genuine; most stranger rejection = below PALM_MATCH). Ridge codes regenerated on fixed ROIs — separation improved massively (genuine wash-view max 0.269 vs impostor p50 0.719); parity gate PASS (worst 0.0102); new bars **RIDGE_ACCEPT 0.14 / RIDGE_REJECT 0.49** in biometricThresholds.ts. tsc CLEAN. NEXT: uninstall/reinstall on test device (template change), live logcat gate. Colab trainer also prepared (docs/colab/palmnet_train.ipynb + build-colab-pack.py, 167 MB pack).
