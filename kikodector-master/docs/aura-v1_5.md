# AuRA v1.5 — Mouth-Open Liveness (P6 redo)

Status: PLAN (2026-09-07). NOTE: "v1.5" here is the **app release** — unrelated
to the `palmnet-v1_5.tflite` weights. Parent: `docs/facenet-rehab.md` P6.

## Why

Blink blendshapes die in bad light, behind glasses, on downcast eyes — and the
check is fail-closed, so the weakest signal owns the scariest rejection path.
Jaw excursion is an order of magnitude larger than eyelid travel, needs no
limbs (the PWD answer to hand-wave challenges judges will ask about), and
comes from the SAME landmarker already on-device (`face_landmarker.task`
ships via `withFaceDetection`).

## Design (randomized dual challenge)

- Native `detectBlink` gains one field: `jawOpen` (same blendshape categories
  loop, 3 lines). No new model, no new module, no parity harness (thresholds
  are tuned live, not mirrored from Python).
- TS: `assessLivenessBurst(uris, challenge)` where
  `challenge: 'blink' | 'mouth'`. Mouth traversal = jaw rises above
  `MOUTH_OPEN` then falls back below `MOUTH_CLOSED` (mirror image of the blink
  reopen rule). Provisional bars: OPEN ≥ 0.40 / CLOSED ≤ 0.25 — CALIBRATE live
  (§Calibration).
- CaptureScreen: attempt 1 = randomized challenge ("Blink now" /
  "Open your mouth wide"), attempt 2 = the OTHER challenge. Either pass →
  proceed. Both fail → reject (unchanged). A miscalibrated mouth bar costs one
  retry, never a lockout — blink remains the backstop.
- Fail-open preserved: no successful probes → proceed (infrastructure must
  never lock students out). Logcat: `FACE LIVENESS: challenge=mouth ...`.

## Calibration (live, 10 minutes)

1. 5+ genuine attempts per challenge, normal venue light → record jaw/eye
   ranges from logcat.
2. Set OPEN/CLOSED so every genuine passes with margin; re-verify a masked
   student falls back to blink (mask ⇒ mouth unavailable ⇒ blink attempt).
3. Raise strictness only with logcat evidence (standing rule).

## Gates + rollback

- Gate: genuine pass rate on-device before any competition build.
- Rollback: force `challenge='blink'` (one constant) or revert CaptureScreen
  hunk — native `jawOpen` field is additive, old TS ignores it.

## Non-goals

- Head-turn challenge (needs rotation-matrix plumbing — later if evidence demands).
- Certifying anything: still a presentation-attack HEURISTIC (poster wording).
