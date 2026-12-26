/**
 * Biometric thresholds calibrated against the enrolled dataset.
 *
 * FACE (scripts/generate-cropped-face-embeddings.py, detect->crop->embed,
 * 29 students, 12 augmented views each, held-out evaluation):
 *   genuine mean 0.968 | p1 0.769 | min 0.470
 *   impostor max 0.803 | p99 0.700 | mean 0.337
 *   at FACE_MATCH=0.78 -> TAR 98.9% | FAR 0.05%
 *   top-1 identification 100% (348/348)
 * NOTE: whole-image embeddings were retired — under realistic capture
 * variation they only achieved 32% genuine acceptance at any usable FAR.
 *
 * PALM (PalmNet 1.7, 2026-09-06: smallcnn + ArcFace, FIXED-ROI crops — see
 * docs/palm-v2-plan.md crop-bug entry — two-phase: 540 Tongji ids pretrain
 * → 29-id fine-tune, wash 0.35):
 *   impostor cosine max 0.722 | mean 0.026
 *   genuine mean 0.922 | min 0.479
 *   at PALM_MATCH=0.60 -> TAR 99.77% | FAR 0.04%
 *   top-1 identification 99.4% (865/870)
 *   wet (rain-transform) TAR 98.5% (delta 1.3pp)
 * History: V1.5 (pre-crop-fix) measured 95.7% TAR on degenerate blob inputs;
 * live failure was caused by the crop bug, not only wash.
 * Model + templates + bar move as a SET: palmnet-v1_7.tflite,
 * betelgeuse-palm-embeddings-v1_7.json, PALM_MATCH=0.60. Rollback = revert
 * all three to V1.5 (palmnet-v1_5.tflite, betelgeuse-palm-embeddings-v1_5.json, 0.48)
 * or to v1 (palmnet.tflite, betelgeuse-palm-embeddings.json, 0.37).
 * Re-run the generator/calibration scripts whenever the roster or capture
 * hardware changes.
 */
export const BIOMETRIC_THRESHOLDS = {
  /**
   * Min cosine similarity to accept a face candidate match (cropped pipeline).
   * Calibrated at 0.78 (TAR 98.9%, FAR 0.05%) on SINGLE-view queries — live
   * runs a 3-view luma ensemble (fix-plan.md P1.8) while gallery templates
   * stay single-view. Relaxed to 0.75 so on-device
   * lighting/pose variation is less likely to reject a genuine face.
   * Still above the impostor p99 of 0.700 on the eval set.
   */
  FACE_MATCH: 0.75,
  /**
   * Min cosine similarity to accept a palm candidate match.
   * PalmNet 1.7 (2026-09-06): calibrated on FIXED ROIs (crop-bug fix, see
   * docs/palm-v2-plan.md) via palm-threshold-sweep.py against
   * palmnet-v1_7.tflite + betelgeuse-palm-embeddings-v1_7.json:
   *   genuine mean 0.922 | min 0.479   impostor max 0.722 | mean 0.026
   *   at 0.60 -> TAR 99.77% | FAR 0.04% | top-1 99.4%
   *   wet (rain-transform) TAR 98.5% (delta 1.3pp) | FAR 0.1%
   * Confirm against live logcat `self=` scores per venue; move only on
   * measured overlap. Check-in scores this 1:1 against the selected student.
   */
  PALM_MATCH: 0.6,
  /**
   * Borderline floor (1.7-2). Below it a palm score is "poor capture, move
   * on" — no retry, no ridge fusion. Above PALM_MATCH is a straight accept.
   * Moved here from CaptureScreen so the fusion zone has one source of truth.
   */
  PALM_RETRY_FLOOR: 0.25,
  /**
   * Ridge/CompCode fusion bars (1.7-2, docs/palm-1_7-2-plan.md §4).
   * HAMMING distances (LOWER = closer), ship pairing on FIXED ROIs
   * (ridge-fusion-report.txt regenerated 2026-09-06):
   *   genuine wash views: p50 0.063 / p95 0.148 / max 0.269
   *   impostor (cross)  : p50 0.719 / max 0.825
   * RIDGE_ACCEPT <= hamming rescues a borderline score (both modes).
   * RIDGE_REJECT >= hamming rejects a borderline score (General mode only);
   * set at the genuine-max/impostor-p50 midpoint (0.49) — ABOVE every
   * measured genuine view, BELOW ~95% of impostor pairs.
   * Re-run scripts/palm-ridge-parity.py + .mjs whenever templates or the
   * ridge contract change.
   */
  PALM_RIDGE_ACCEPT: 0.14,
  PALM_RIDGE_REJECT: 0.49,
  /**
   * Borderline near-tie margin (P7 hubness guard; promoted from warn-only on
   * 2026-12-26). In the borderline band (RETRY_FLOOR <= self < MATCH) a claimed
   * palm within this margin of another enrolled template is ambiguous, so
   * ridge evidence can no longer RESCUE it — it falls through to the existing
   * retry/no-match path. Straight accepts (self >= PALM_MATCH) are untouched:
   * the gallery max cross-template cosine is 0.559 (p95 0.364), and 0.03 is the
   * warn-only tolerance carried from PalmNet 1.7. Recalibrate only with live
   * borderline capture data.
   */
  PALM_MARGIN: 0.03,
  /**
   * Non-enrolled floor (PalmNet 1.7). Below this best-cosine the palm is
   * nobody in the roster — "not enrolled", not "bad capture, retry".
   * Set CONSERVATIVELY at 0.35: held-out Tongji strangers score HIGH
   * (p50 0.63 — cross-domain crop geometry), overlapping weak genuine
   * scores, so a high floor would reject real wet students (genuine min
   * 0.479). At 0.35 the flag fires only on near-orthogonal inputs
   * (100% genuine kept in the sweep); most stranger rejection comes from
   * simply scoring below PALM_MATCH.
   */
  PALM_UNKNOWN: 0.35,
  /**
   * Enrollment collision bar. Raised with the 1.7 model: the fixed-ROI
   * impostor max is 0.722 (two enrolled students' palms genuinely resemble
   * each other), so 0.55 would falsely flag new enrollees as duplicates.
   * Sits above the measured impostor max with margin.
   */
  PALM_COLLISION: 0.73,
  /**
   * Enrollment collision bar for faces. Raised 0.75 -> 0.82 (2026-09-06,
   * facenet-rehab.md P0): the recorded impostor max is 0.803, so 0.75
   * would falsely flag new enrollees as duplicates of existing students.
   * Frozen at the attendance default so a demo slider cannot mark a new
   * enrollee as a duplicate.
   */
  FACE_COLLISION: 0.82,
} as const;
