# palm-v2-eval — which numbers are current

## Current (post crop-bug fix, 2026-09-06)
- `train-v1_7.log` — shipped eval: TAR 99.8% @ FAR 0.1%, wet delta 1.3pp.
  Bars shipped: `PALM_MATCH 0.60`, `PALM_COLLISION 0.73`.
- `ridge-fusion-report.txt` — SHIP pairing (TS live vs Python template):
  parity worst 0.0102; bars `RIDGE_ACCEPT 0.14` / `RIDGE_REJECT 0.49`.
- `ridge-parity/` — raw parity inputs (30 ids × 5 files).
- `ridge-codes-v2.log` — gallery-only advisory run. Its 0.17/0.82 suggestion
  is NOT what shipped; ship bars come from the parity report above.
- `roster.csv` — 29-student roster.
- `ablation/c-fixed.*`, `ablation/roi_*.png`, `ablation/speed-smoke.*` —
  post-fix artifacts (c-fixed PASS).
- `train-v1_7.err.log` — stderr of an early 9/5 run, kept for history.

## Resolved apparent contradictions
- `PALM_UNKNOWN`: the trainer log suggests 0.82 (holdout max), but held-out
  Tongji strangers score high for domain reasons (p50 0.63) overlapping weak
  genuine — shipped 0.35 is deliberately conservative (see
  `src/config/biometricThresholds.ts`). Most stranger rejection comes from
  scoring below `PALM_MATCH`, not from this floor.
- Ridge 0.39/0.79 (cited in older plan text) are pre-crop-fix history.

## `pre-crop-fix/` — do not trust
Quarantined 2026-09-07 (fix-plan.md P3.15): every lab number in there was
measured on ~7× zoomed skin patches, not palm crops
(`baseline-freeze.txt`, `ridge-report.txt`, `overlays/`, ablations
`a-nowash`/`b-tf218`/`b-tf221`). Kept for history only.
