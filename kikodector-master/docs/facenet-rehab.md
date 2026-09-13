# FaceNet Rehab — face-side plan (post crop-bug lessons)

Status: PLAN (2026-09-06). Parent context: `docs/palm-v2-plan.md` (1.7) and
`docs/palm-1_7-2-plan.md` (ridge judges). Same standing rules apply:
measure before shipping, model+templates+thresholds move as a SET,
live logcat gate, parity gate for any Python⇄TS pipeline pair.

## Why this doc exists

Palm 1.7 was born from a crop bug that made every lab number fictional.
The face stack has the same seam unverified: lab numbers come from the
Python crop path (`generate-cropped-face-embeddings.py`), the app crops
with native BlazeFace (`plugins/face-native/FaceDetectionModule.kt`).
Everything below is sequenced so the cheap verification comes first.

Current face lab numbers (pre-audit, from biometricThresholds.ts):
genuine mean 0.968 / min 0.470; impostor max 0.803 / mean 0.337;
calibrated 0.78 → TAR 98.9% @ FAR 0.05%, top-1 100% (348/348); shipped
at 0.75 for venue variance. Those 98.9% numbers belong to the 0.78 bar. FaceNet (pretrained) is on its home turf with faces —
expectation is "tweaks, not cure", but the audit decides, not the expectation.

Known inconsistency already visible: `FACE_COLLISION 0.75` < impostor
max 0.803 — same pattern as the palm's collision bug; new enrollees could
be falsely flagged as duplicates. Fix ships with the audit results.

## P0 — Crop parity audit (gate for everything else)

**DONE 2026-09-06 — PASS.** Measured on all 29 gallery photos (faces detected
in background subjects), Python eval crop vs TS app crop formulas:

- Geometry: **identical rectangles on every detection** (same 1.35×max-side
  expansion, same clamp-then-round order; 0 diffs).
- Preprocessing: identical — constant (px−127.5)/127.5, RGB on both sides.
- Detection: same shipped `blaze_face_short_range.tflite`, same 0.4 confidence.
- Resize seam (only finding): Python uses cv2 INTER_AREA, the app uses
  expo ImageManipulator — worst same-face embedding gap measured **0.9897**
  (one face), others >0.995. Harmless vs impostor mean 0.34, but P1
  alignment will replace this path anyway; use ONE resize implementation
  when that lands.
- Verdict: **face lab numbers are real** (no palm-style crop bug). The cure
  (P4) stays in reserve; tweaks P1/P2/P5/P6 proceed.

- [x] Dump face crop through BOTH paths (Python eval vs native BlazeFace→TS
      crop; same source photos, formulas replicated verbatim, measured).
- [x] If they match → tweaks only; P4 in reserve. **Confirmed.**
- [ ] Fix `FACE_COLLISION` with measured data: impostor max 0.803 → bar to
      ~0.82 (current 0.75 would false-flag new enrollees as duplicates).
      NOTE: impostor max 0.803 comes from the ORIGINAL 29-student lab run —
      face gallery photos are not on this disk, so re-measuring per-student
      templates locally is not possible; ship 0.82 from the recorded stats.

## P1 — Eye-line alignment (biggest no-retrain lever)

- [ ] BlazeFace already returns eye/nose/mouth keypoints. Add an align step:
      rotate the crop so both eyes are level; scale by inter-eye distance.
- [ ] Same align function mirrored in the eval script + the native/app path.
- [ ] Parity rule applies (same function, two languages, gate on embeddings).

## P2 — Multi-template enrollment (cheap false-reject killer)

- [ ] 2–3 gallery photos per student (different days/lighting) → per-student
      template SET; match = max cosine over the set.
- [ ] `localStudents`/enrollment: `faceEmbedding: number[]` → `faceTemplates`.
- [ ] Rollback = ignore extra templates (single template still works).

## P3 — Inference ensemble (palm's trick, ported)

- [ ] Average 2–3 slightly shifted/luma-shifted embeddings per frame
      (pattern already exists: palmNetService.extractEnsembleEmbedding).

## P4 — The cure, held in reserve (Colab-ready)

Two-phase ArcFace retrain, exactly the PalmNet 1.7 recipe, face edition:
- [ ] Phase 1: pretrain on a public face dataset (LFW / CASIA-WebFace —
      check licenses) with the existing two-phase trainer (contract change
      only: input size / embedding dim to match FaceNet's).
- [ ] Phase 2: fine-tune on the 29 students' ALIGNED crops.
- [ ] Face-domain augment: backlight, venue lighting, scale/distance,
      motion blur, glasses glare — no rain (indoors).
- [ ] Only triggered if P0 fails or live logcat shows weak scores.

## P5 — Judges: sub-region second opinions (the 1.7-2 analog)

When the claimed-identity score lands in the borderline band, a panel of
sub-region judges votes — mirroring the palm's ridge consult.

- Regions (crops from the aligned face): **eyes/periocular**, **nose**,
  **mouth**, **forehead**. Each gets an offline template per student
  (same regenerate-from-gallery discipline; no re-enrollment).
- Adaptive panel: MediaPipe FaceLandmarker (478 pts + blendshapes) tells us
  what is visible. **Mask → eyes + forehead testify (mouth judge recused);
  glasses → nose/mouth/brow testify (eye judge down-weighted)** — occlusion-
  aware by construction. This is the glasses/masks insight: never force a
  judge to testify about a region it cannot see.
- Voting: visible-region cosines vs the claimed student's region templates.
  Weighted majority (periocular carries the most identity signal in the
  literature); agree → accept, disagree → reject/retry. Demo mode =
  accept-only booster (same two-mode switch as palm).
- Honest caveats to design around: sub-region crops are LOW-RES (an eye
  patch at 160px face scale is ~40px) — region embeddings are noisy, so
  judges only vote in the borderline band where the main score is already
  uncertain; region templates need the same parity gate as everything else.
- Logcat: `FACE JUDGE: region=eyes cos=0.71 visible=3 verdict=…`.

## P6 — Liveness: blink challenge (planned, not overclaimed)

- [ ] MediaPipe FaceLandmarker blendshapes (`eyeBlinkLeft/Right`) → kiosk
      prompts "look at the camera and blink" (~2 s), verifies genuine eyelid
      motion. Printed photos cannot blink; small head-motion check catches
      simple screen replays.
- [ ] Palm analog (zero new model): ridge-texture energy + specular
      dynamics — a printout lacks live ridge detail; log as heuristic.
- [ ] Wording discipline everywhere: presentation-attack HEURISTIC, never
      "certified antispoofing".

## P7 — Small guards

- [ ] Top1-vs-top2 margin rule: if the best two claimed matches are within
      ε, refuse to name anyone (hubness guard; pairs naturally with 1:N
      future work).
- [ ] Live calibration of FACE_MATCH from logcat, same as palm.

## Parked

- HNSW / ANN index: 29×128 exact cosine is microseconds; ANN adds
  approximation + dependencies for zero benefit. Revisit at ~1k identities
  (roadmap slide material).
- Depth-sensor / deep-fake liveness models: no hardware, no training data,
  overclaim risk.

## Order of attack

P0 audit → fix collision → P1 alignment → P2 multi-template → P6 blink
liveness → P5 judges (borderline consult) → P4 only if evidence demands.
Every step: parity gate, tsc clean, set-shipping, live logcat confirmation.
