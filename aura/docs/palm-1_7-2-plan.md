# PalmNet 1.7-2 — The final evolution of the 1-digit PalmNet system

Status: **IMPLEMENTED 2026-09-05; BARS RE-CALIBRATED 2026-09-06** after the
crop-bug fix (see palm-v2-plan.md) — parity worst 0.0102, bars
RIDGE_ACCEPT 0.14 / RIDGE_REJECT 0.49 (see §9). Pending: on-device live
logcat gate before a competition build.
Parent: `docs/palm-v2-plan.md` §"PalmNet 1.7" (wet training + public palms, implemented 2026-09-05).

**1.7-2 = 1.7 + ridge/CompCode borderline fusion + on-screen ridge view.**
The last 1.x before the 2.0 backbone swap. Nothing here changes the embedding
contract, the model asset, or `PALM_MATCH`.

Thesis: the CNN embedding and the ridge code fail on *different* variables.
Water film kills global luma/contrast (what the CNN sees) far more than ridge
*geometry* (what CompCode sees). Fusing them only inside the borderline score
band buys wet-domain robustness without touching clear-cut decisions.

Owner decisions locked 2026-09-05:
- Live ridge extraction runs in **TypeScript/JS** (no native rebuild).
- **On-screen green ridge debug view ships** (the false-color look from the
  owner's camera-app screenshot), plus offline Python overlays for the poster.
- Fusion is **mode-switchable in the homescreen demo menu**: Demo =
  accept-only booster (ridge can ADD matches, never block — safest live);
  General = two-way fusion (strong ridge disagreement rejects a borderline
  score outright). Default General.

Standing rules (carried from palm-v2-plan.md):
- No bar ships without measured distributions + live logcat confirmation.
- Model + templates + thresholds move as a SET (here: ridge codes + RIDGE bars).
- Evidence = logcat (`PALM RIDGE` lines), not lab prints.
- Rollback must stay a toggle/revert, never a re-enrollment.

---

## 1. Shared ridge pipeline contract (Python ⇄ TS must mirror)

Defined ONCE here; both `scripts/generate-palm-ridge-codes.py` (templates) and
`src/features/biometrics/palm/palmRidge.ts` (live) implement exactly this.
Every step lists its mirror target. Parity is verified in §4 before shipping.

```
input   : 160x160 ROI, RGB bytes (app: loadRgb() output; offline: cv2.imread ROI)
step 1  : 2x2 box downsample -> 80x80 RGB        (TS: box2x2; PY: cv2.resize INTER_AREA)
step 2  : RGB -> gray (0.299R + 0.587G + 0.114B) (same weights both sides; float32)
step 3  : CLAHE on gray                          (clip=2.0, tile=8 -> 8x8 grid of 10x10 px tiles
                                                  on 80x80; limit = 2.0*100/256 = 0.78125)
step 4  : CompCode: for thetas (0,30,60,90,120,150)deg:
            kernel = cv2.getGaborKernel((31,31), sigma=4.0, theta, lambda=10.0, gamma=0.5, psi=0, CV_32F)
            resp = |filter2D(gray, CV_32F, kernel)|
          per-pixel argmax over the 6 responses -> uint8 code map (values 0..5)
step 5  : code map 80x80 = 6400 bytes -> base64 string (~8.5 KB/student)
```

TS mirror notes (write these into `palmRidge.ts` as comments too):
- **Gabor kernel** (OpenCV formula, no normalization, psi=0):
  `x' =  x*cos(t) + y*sin(t)`, `y' = -x*sin(t) + y*cos(t)` with `x,y` in
  `[-(k-1)/2 .. (k-1)/2]`;
  `K(x,y) = exp(-(x'^2 + gamma^2 * y'^2) / (2*sigma^2)) * cos(2*pi*x'/lambda)`.
  filter2D is correlation (no flip); the TS conv must be correlation too.
  Border: `BORDER_REFLECT_101` (cv2 default for filter2D) — mirror it
  (reflect without repeating the edge pixel). NOTE: parity is gated at
  hamming < 0.05, not bit-exact — float noise between numpy and V8 can
  flip near-tie argmax pixels (measured worst 0.0102).
- **CLAHE** (cv2.createCLAHE): per 8x8-tile 256-bin histogram, clip at
  `clipLimit * (tilePixels / 256)` = `2.0 * 4 = 8` excess count per bin,
  redistribute excess evenly, build CDF → LUT per tile, then **bilinear
  interpolation between the 4 nearest tile-center LUTs** for each pixel.
  Edge pixels use the nearest tile (clamped center). This is the hairiest
  mirror — if exact parity is unreachable, fall back to comparing hamming
  distributions end-to-end (§4 gate still applies to the SHIP pairing).
- **Downsample**: box 2x2 average on RGB BEFORE gray (order matters; do not
  average grays of 4 pixels — same result actually for linear weights, but
  keep the stated order for exactness).

Why 80x80: Gabor conv in JS = 80*80*6*31*31 ≈ 37M MACs ≈ 0.3–1s — acceptable
for a once-per-borderline-frame check; 160x160 would be 4x that.

## 2. Offline — `scripts/generate-palm-ridge-codes.py` (NEW)

- Reuses `palm-ridge-preprocess.py` helpers (`clahe_L`, `compcode_orientation`,
  `hamming_bytes`) but at the §1 contract (downsample to 80 first — note
  `compcode_orientation` hardcodes ksize 31/lambda 10; parameterize, don't fork).
- Roster + gallery + hand-landmark ROI extraction identical to
  `train-palmnet-v2.py` main() (same geometry as the app ships).
- Output: `assets/betelgeuse-palm-ridge-codes-v1.json` — `{ "<lrn>": "<base64>" }`.
- Prints calibration preview from the gallery alone (NO wet session needed):
  - genuine: hamming(template, code(augmented view)) per student, N views
  - impostor: hamming(template_A, code_B) across the 29
  - suggested `RIDGE_ACCEPT` = impostor p99.9 + margin, cross-checked against
    genuine p95 (must clear both).

## 3. On-device TS

- **`src/features/biometrics/palm/palmRidge.ts`** (NEW, pure math, no imports
  from RN): `box2x2`, `clahe`, `gaborKernel` (build 6 kernels once, module
  init), `compcode(gray)`, `hamming(a,b)`, `packBase64`/`unpackBase64`,
  `ridgeMaskToRgba` (for the debug view). Unit-testable in Node.
- **`src/features/biometrics/palm/palmRidgeService.ts`** (NEW): 
  `extractRidgeCodeFromFile(fileUri): Promise<Uint8Array | null>` — reuses the
  ROI loading from `palmNetService.ts` (export `loadRgb` as `loadRoiRgb`, or
  accept a preloaded `{rgb}`; do NOT duplicate the pixel-format zoo).
  Wrapped in try/catch: any failure returns null → caller behaves as v1.7.
- **`src/config/biometricThresholds.ts`** — add (PLACEHOLDERs until §5):
  - `PALM_RIDGE_ACCEPT: 0.40` — hamming <= this + borderline score → accept.
  - `PALM_RIDGE_REJECT: 0.60` — hamming >= this in General mode → reject now.
  - Fusion zone: `selfScore >= PALM_RETRY_FLOOR(0.25, CaptureScreen-local)`
    and `< PALM_MATCH`. Document that RIDGE bars are hamming (lower = closer).
- **`src/features/biometrics/palm/palmMatcher.ts`** — add
  `fuseRidgeBorderline(selfScore, liveCode, templateCode, mode): 
   'accept' | 'reject' | 'retry' | 'skip'` (skip = no codes / out of zone).

## 4. Parity harness (gate before any fusion ships)

`scripts/palm-ridge-parity.py` + a tiny Node runner:
1. Python dumps N raw RGB ROI files (160x160x3 bytes) + Python-side codes.
2. `node scripts/palm-ridge-parity.mjs` runs the REAL `palmRidge.ts` math
   (via `node --experimental-strip-types` or a tsc-emitted copy) on the same
   bytes → TS codes.
3. Report: cross-implementation hamming (TS code vs PY template) on clean ROIs
   — **gate < 0.05**; genuine/impostor distributions measured THROUGH the ship
   pairing (TS live code vs PY template) — this is what the device will see.
4. `RIDGE_ACCEPT`/`RIDGE_REJECT` set from THESE numbers, not from Python-only
   numbers. Record results in `docs/palm-v2-eval/ridge-fusion-report.txt`.

QA: `py -3.12 -m py_compile`, `node` harness passes, `tsc --noEmit` clean.

## 5. Fusion wiring — `src/screens/CaptureScreen.tsx` (borderline branch only)

Current: `!passed && !retried && selfScore >= PALM_RETRY_FLOOR` → retry once.
Insert BEFORE the retry decision:

```
verdict = fuseRidgeBorderline(selfScore, liveCode, claimed.ridgeCode, mode)
  'accept' → matched (confidence = selfScore), logcat
             `PALM RIDGE-ACCEPT: self=… hamming=… mode=…`
  'reject' (General only) → two-strike since 2026-09-06: strike 1 retries
             once ("Hold still — verifying again..."), only a second
             consecutive ridge reject refuses (logcat `PALM RIDGE-REJECT`);
             lenient because a genuine wet palm can miss the bar once, while
             a print misses every frame — verify on live logcat.
  'retry'/'skip' → existing best-of-2 retry path, unchanged
```

- Students without `ridgeCode` (future enrollees) → always 'skip' → pure 1.7
  behavior. Enrollment flow untouched in 1.7-2 (listed as 1.8 follow-up).
- **Mode toggle lives in `src/components/demo/DemoThresholdSheet.tsx`**
  (the homescreen demo menu): new row "Ridge fusion — Demo (accept-only) /
  General (two-way)", default General, stored alongside the existing demo
  settings state. Demo exists so a live demo can't produce a surprise reject.
- Logcat is the evidence stream: every fusion decision prints self, hamming,
  mode, verdict.

## 6. On-screen ridge debug view (the green false-color look)

- `palmRidge.ts` also derives the binary ridge mask (adaptive-threshold on the
  Gabor magnitude, same params as `palm-ridge-preprocess.ridge_mask`:
  block 35→scaled to 80px = 17, C = -8) and paints mask pixels green over
  grayscale, mirroring `green_overlay`.
- Zero-dependency PNG writer in TS (~80 lines): PNG with **uncompressed
  deflate blocks** (BTYPE=00 stored blocks) + CRC32 — no new npm deps.
  Output → base64 data URI → `<Image>` thumbnail.
- Placement: small thumbnail in CaptureScreen's status corner, only while the
  demo menu's "Ridge view" switch is ON and a fusion decision just ran.
  Failure to render must never affect matching (view-only, wrapped in try).
- The same mask math powers the offline poster overlays (already exist via
  `palm-ridge-preprocess.py --preview`).

## 7. Calibration, gates, rollback

- Bars come from §4 distributions; then live logcat gate per standing rules:
  borderline frames at a real venue — accept-only demo mode first (can't
  reject), then General mode; watch for RIDGE-REJECT on genuine wet palms.
- Uninstall/reinstall NOT required for fusion-only changes (templates additive;
  embedding templates unchanged) — but the full 1.7 model swap still needs it.
- Rollback: set demo toggle to off / revert CaptureScreen+hunks; or remove
  `ridgeCode` from assets — app silently degrades to 1.7.

## 8. Non-goals

- 2.0 backbone swap (separate plan, after 1.7-2 passes live).
- Wet capture session (deferred; synthetic `wash_roi` training already covers
  the rain/moisture variable — the session only upgrades the CLAIM to measured).
- PALM_MATCH / PALM_COLLISION changes; enrollment flow changes.

## 9. Task checklist (file-by-file, in order)

1. [x] `scripts/generate-palm-ridge-codes.py` (+ parameterized
       `compcode_orientation` in `palm-ridge-preprocess.py`) → 29/29 codes in
       `assets/betelgeuse-palm-ridge-codes-v1.json`. NOTE: CLAHE is OUR spec
       (self-defined, mirrored in TS) — not cv2.createCLAHE, whose int-clip
       behavior at 100-px tiles is version-fragile to mirror (decided during
       implementation; see §1 note).
2. [x] `src/features/biometrics/palm/palmRidge.ts` — pure math per §1
       (+ base64, hamming, green overlay, zero-dep PNG encoder).
3. [x] `scripts/palm-ridge-parity.py` + `scripts/palm-ridge-parity.mjs` —
       GATE PASSED. Pre-crop-fix: 0.0186/0.0125. RE-RUN 2026-09-06 on fixed
       ROIs: worst 0.0102 (mean 0.0075) < 0.05.
       Report: `docs/palm-v2-eval/ridge-fusion-report.txt`.
4. [x] Thresholds + `fuseRidgeBorderline` in `palmMatcher.ts` (+ `PALM_RETRY_FLOOR`
       moved into `BIOMETRIC_THRESHOLDS` as the single fusion-zone source).
5. [x] `palmRidgeService.ts` + `loadRoiRgb` exported from `palmNetService.ts`;
       bridge returns `roiUri` (caller owns cleanup via `deleteRoiFile`).
6. [x] `CaptureScreen.tsx` borderline wiring + `PALM RIDGE:` logcat lines.
7. [x] `DemoThresholdSheet.tsx` — fusion mode (Demo/General) + ridge-view
       toggle; state lives in `index.tsx`, passed to CaptureScreen.
8. [x] PNG encoder + 96px debug thumbnail above the status box.
9. [x] QA: tsc --noEmit clean; parity gate green; PNG round-trip verified
       pixel-exact via Python decoder; `fuseRidgeBorderline` verified on real
       data (accept/reject/retry/skip, both modes). One calibration flaw
       caught + fixed during QA: REJECT at impostor p99.9 (0.87) never fired —
       moved to the genuine-max/impostor-p50 midpoint (0.79).
10. [x] `docs/palm-v2-plan.md` log updated.

Measured bars (SHIP pairing on FIXED ROIs, regenerated 2026-09-06 — from
`ridge-fusion-report.txt`): genuine wash views p50 0.063 / p95 0.148 /
max 0.269; impostor p50 0.719 / max 0.825 → `PALM_RIDGE_ACCEPT=0.14`,
`PALM_RIDGE_REJECT=0.49`. (Pre-crop-fix numbers 0.39/0.79 are historical.)
