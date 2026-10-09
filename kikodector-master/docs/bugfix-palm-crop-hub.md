# Palm check-in false-accepts — crop geometry mismatch + hub template (2026-09)

Status: **APPLIED + validated offline (2026-09-21).** Kotlin scale fix in all
three copies (`plugins/palm-native/`, the AURAv2 built tree, and the
`AURA_PALM_TEST` mirror) + parity-harness alignment (`check-roi-parity.py`,
`analyze-device-frame.py`). Validation via `.zcode-tmp/palm-fix-parity.py`:
fixed-app ≡ trainer embeddings (cos **+1.0000**), stranger hands no longer pass
anyone (max +0.583 < 0.60 bar; Antiola dropped +0.815 → +0.03…+0.18), and all
28 students now self-match (self mean **+0.983**, min +0.920 — was +0.031, 1/28).
Remaining: rebuild + on-device logcat gate (§7).

Symptom (reported): "ALL OF THE HAND TRIES ON ALEXANDER B. ANTIOLA GETS PASSED.
even if they aren't me." The reporter then noted that his *own* palm does **not**
work for Caguimbal — i.e. check-in is asymmetric: everything passes *as Antiola*,
but genuine palms are rejected for other students.

## 1. TL;DR

The native ROI extractor (`PalmRecognitionModule.extractPalmRoi`) computes
`side = 2.4 × palm_w` and then **never uses it**, so `Canvas.drawBitmap` renders
the rotated *full-resolution photo* into a 160×160 canvas. Every live capture
reaches PalmNet as a ~7–15× zoomed skin patch instead of a whole-palm crop.
PalmNet 1.7 (and the 29 bundled templates) were trained/calibrated on the
**scaled whole-palm crop** (the crop bug was found and fixed on the Python side on
2026‑09‑06 — see `scripts/train-palmnet-v2.py:106‑117`). Serving patch geometry to
a crop-trained model is out‑of‑domain: live embeddings collapse into a tight,
near‑constant cone whose single nearest shipped template is **Antiola's**. So any
hand scores ≥ 0.60 vs Antiola (false accept) while scoring ≈ 0 vs its own template
(false reject). The cause is the crop; Antiola is the *victim + symptom*, the
"hub" of the broken direction — not a bad template.


## 2. Evidence (reproduced locally)

Reproducible with the repo's own artifacts. Python toolchain already on the box
(Python 3.12, mediapipe 0.10, TF 2.18) — `kikodector-master/.zcode-tmp/palm-geom-repro.py`:

* `app` mode = exact Kotlin transform (`getRotationMatrix2D(..., scale=1.0)`;
  rotation+translate only → the "~7× zoomed skin patch").
* `trainer` mode = `getRotationMatrix2D(..., 160/side)` (post 2026‑09‑06 fix).
* Both feed `palmnet-v1_7.tflite` with the shipped per-channel mean‑sub /127.5 and
  cos against `betelgeuse-palm-embeddings-v1_7.json`, bar `PALM_MATCH = 0.60`.

### Control (the model + templates are fine)
`docs/palm-v2-eval/ridge-parity/*.raw` are clean whole-palm ROIs, 29 students:
```
self min=+1.000 mean=+1.000 | impostor max=+0.559   (bar 0.60)
```
So in-domain genuine is a clean +1.0 / impostor ≤ 0.56 — the set is healthy.

### Non-student hands, APP geometry (what the device serves today)
| query | cos vs Antiola | best non-Antiola | #templates ≥ bar |
|---|---|---|---|
| 11K `m_p.jpg` (stranger, 1600×1200) | **+0.815 PASS** | Yangorin +0.374 | 1 |
| 11K `f_p.jpg` | +0.590 (borderline) | Fenellere +0.476 | 0 |
| 11K `m_d.jpg` | +0.532 | Caguimbal +0.433 | 0 |
| tongji ×10 strangers | Antiola #1 in all 10 | +0.27…+0.49 | 4/10 pass |

### Same hands, TRAINER geometry (control)
Max cos to ANY template = +0.583 (nothing passes); Antiola = +0.03…+0.18.

### Per-template hub ranking of non-student patch queries
```
APP     geometry: Antiola mean=+0.519 (>=0.60) | next-best template mean=+0.157
TRAINER geometry: Antiola mean=+0.105            | next-best         = +0.139
```

### Each student's OWN hand through the app geometry (Part D)
Upscaled the 29 clean ROIs to a stand-in for full-res frames, ran app geometry:
```
self mean=+0.031 (>=bar: 1/28) | as-Antiola mean=+0.406 (>=bar: 4/28)
Pakingan     self=+0.067  as-Antiola=+0.786  PASS
Mendoza      self=-0.335  as-Antiola=+0.743  PASS
Docdocil     self=-0.179  as-Antiola=+0.733  PASS
Garcia       self=+0.015  as-Antiola=+0.688  PASS
```
Four classmates' palms pass *as Antiola* while scoring ≈ 0 against their own
template — a direct reproduction of "even if they aren't me".

### Why Antiola is the hub (not unique to him)
Hubness is a property of where the out-of-domain cone points in template space.
Across the 5 shipped embedding files, Antiola's template is the top hub of the
patch-era set `betelgeuse-palm-embeddings.json` (mean impostor cosine **+0.141**,
cos-to-centroid **+0.632**) — computed via `.zcode-tmp/palm-hub-check.js`.
The asymmetry is coincidental geometry, not identity.

## 3. Root cause (the code)

`plugins/palm-native/PalmRecognitionModule.kt:174-189` (canonical source; copied
verbatim into `android/.../AURAv2/.../PalmRecognitionModule.kt` and
`android/.../com/anonymous/AURA/...` by the config plugin `withPalmRecognition.js`):

```kotlin
val palmWidth = kotlin.math.hypot((px(5) - px(17)).toDouble(), (py(5) - py(17)).toDouble())
val side = Math.max(2.4 * palmWidth, 32.0).toFloat()   // <-- computed, then dead
val phi = Math.toDegrees(Math.atan2((py(9) - py(0)).toDouble(), (px(9) - px(0)).toDouble()))
val angleDeg = (phi + 90.0).toFloat()

val matrix = android.graphics.Matrix()
matrix.postRotate(-angleDeg, cx, cy)
matrix.postTranslate(ROI_SIZE / 2f - cx, ROI_SIZE / 2f - cy)            // <-- NO scale
val roi = Bitmap.createBitmap(ROI_SIZE, ROI_SIZE, Bitmap.Config.ARGB_8888)
val canvas = android.graphics.Canvas(roi)
val paint = android.graphics.Paint(android.graphics.Paint.FILTER_BITMAP_FLAG)
canvas.drawBitmap(bitmap, matrix, paint)                                // full-res -> 160px
```

* `side` is referenced only in a doc comment and its own declaration — the Kotlin
  compiler emits "Variable 'side' is never used". Confirm with:
  searching `\bside\b` in `*PalmRecognitionModule.kt` → only line 114 (doc) and
  line 177 (declaration).
* `bitmap` is decoded with no `inSampleSize`/`createScaledBitmap`
  (`BitmapFactory.decodeByteArray` at :128) and `analyzePalmImage` passes the
  full-resolution photo through, so `drawBitmap` renders the rotated **full-res**
  frame's centre 160×160 window — a ~7× zoomed skin patch, exactly the defect
  described in the trainer: `scripts/train-palmnet-v2.py:106-117`:

  > CRITICAL FIX (2026-09-05): ... `scale=1.0` ... rendered the rotated
  > FULL-RES image into a 160px canvas, i.e. a ~7x zoomed skin patch.

The model/template side was fixed to `160/side` on 2026‑09‑06 (and
`docs/palm-v2-eval/README.md` quarantines the pre-fix numbers as "do not trust —
~7× zoomed skin patches"). The native side was never updated.

### Why the failure surface is asymmetric
Out-of-domain patch embeddings land near a low-variance cone. The shipped template
with the highest correlation to that cone is Antiola's, so the nearest template to
*every* live query becomes Antiola. Genuine in-domain cos is 0.92; the app only
ever emits 0.03…0.82, and almost all of that spread lands ≥0.60 on Antiola and
<0.40 everywhere else — exactly the reported asymmetry.

## 4. The fix

`plugins/palm-native/PalmRecognitionModule.kt` (then the native file is refreshed
into `android/` on the next `npx expo prebuild --clean` +
`node ./scripts/apply-native-handpatches.js`):

```kotlin
val side = Math.max(2.4 * palmWidth, 32.0).toFloat()
val angleDeg = (phi + 90.0).toFloat()
val matrix = android.graphics.Matrix()
val scale = ROI_SIZE / side                       // <-- the missing one
matrix.postScale(scale, scale, cx, cy)            // scale & rotate share the
matrix.postRotate(-angleDeg, cx, cy)              // pivot, so composition order
matrix.postTranslate(ROI_SIZE / 2f - cx, ROI_SIZE / 2f - cy)   // is order-safe
```

This equals `cv2.getRotationMatrix2D((cx,cy), phi+90°, 160/side)` + `M[0,2]+=80-cx`
(scale and rotation about the same pivot commute). After the fix, re-run
`AURA_PALM_TEST`: your own palm should read ~0.9 in `PALM 1:1 self=`, and any
classmate/stranger should read < 0.3 → `passed=false`. Minor optional parity:
cv2 used `BORDER_REPLICATE`; Android leaves non-covered corners transparent/black,
which rarely matters when the hand fills the frame.

## 5. Why earlier reviews missed it

1. **The code looks correct.** The docstring promises "rotation/**scale**-normalised"
   and `val side = …` reads as the scale value. Only unusedness exposes the lie.
2. **Native files are "stable".** `expo prebuild --clean` wipes `android/`;
   `withPalmRecognition.js` re-copies the same bytes from `plugins/palm-native/`,
   so every review sees "unchanged / already reviewed". The README mirror table
   ("byte-identical copy") reinforced trust. The *math inside the mirrored file*
   was never the subject.
3. **Parity harnesses assumed the bug.** `scripts/check-roi-parity.py` modeled
   Python with `getRotationMatrix2D(..., 1.0)` and "Android" as rotate+translate
   only; `scripts/analyze-device-frame.py` and `simulate-exif-bug.py` likewise
   used `scale=1.0`. They compared broken-with-broken and printed "Pipelines
   AGREE". `palm-ridge-parity.*` fed *Python ROI bytes* to the TS code → tested
   TS math, never the device crop.
4. **No geometry test exists.** `tests/` contains only `roster-import` and
   `sync-merge`. There is no assertion "ROI side == 2.4 × palm_w" or
   "ROI must contain the whole palm". The one layer that mattered had zero coverage.
5. **The rig's "self-check" was tautological.** `AURA_PALM_TEST/App.tsx:81`
   computes `cos(template, template)` = 1.000 and prints "OK — identity intact".
   That can never fail and proves nothing about the live path.
6. **The real signal was mis-read.** `palmNetService.ts:40-43` relaxed the
   contrast floor because "live front-camera genuine scored **0.6302 (MATCH)**".
   In-domain genuine is ~0.92; a genuine palm at 0.63 is the out-of-domain
   signature — but it was cited as proof the *threshold* was too strict and tuned
   around, papering over the geometry. Same pattern for wash/lighting,
   `PALM_UNKNOWN=0.35`, ensemble, ridge fusion.
7. **The live gate was never run.** `docs/palm-v2-eval/README.md` and
   `docs/bugfix-round-2.md` both record "on-device live logcat gate — PENDING".
   `logcat PALM 1:1 self=` was the signal that would have shown ≈0.6 for everyone.

Prior AI/static passes (Gemini audit, the RN perf/review skills) inspect
TS/React patterns, lint, perf, data flow — none re-derived the native transform
against the **trainer's** geometry or ran the real model over non-enrolled hands
and compared numbers. The asymmetry only surfaced because the reporter pushed
back on the first ("everything is uniformly broken") theory — which predicted
their palm would pass *for Caguimbal too*, and it doesn't.

## 6. Secondary issues seen alongside (not the headline, but worth fixing)

* **Fail-open manual check-in.** `CaptureScreen.tsx:462` and `:276` emit
  `{ templateAvailable: false }` when the selected learner has no template;
  `src/app/index.tsx:282-287` then logs attendance as present (`verified:false`).
  That is the `Cruz, Angelica P.` screen in `.zcode-tmp/ss-checkin.png` and the
  whole PM class in `shots/aura.db` (the 9/16 device snapshot has every vault
  column NULL = nobody enrolled on phone). Fix: make it visually unverified and
  require an explicit teacher confirm; it must never look "checked in OK".
* **Untested branch parity.** `CaptureScreen.tsx:275` resolves `claimed` from
  `getMatcherCandidates()` with **no section**, while the Home roster is
  section-scoped (`index.tsx:139`). A stale/foreign-roster selection silently
  degrades to the fail-open path instead of an error.
* **Template self-check lied.** Remove/adjust the rig's `cos(template,template)`
  self-check; compare against a *second* template or a known genuine live frame.

## 7. Rollout / regression

* Rebuild the app (prebuild restores the patched `.kt`), then run
  `AURA_PALM_TEST`:
  - your own palm: `self` ~0.9 (was ≈0.6);
  - any classmate's / stranger's hand as Antiola: < 0.3, `passed=false`.
* **Re-enroll students enrolled on device** (their stored palm template was
  captured with the broken ROI and is now out-of-domain). The 9/16 `aura.db`
  snapshot shows the pilot cohort uses the bundled lab templates, so no
  re-enrollment needed for the shipped 29.
* **Residual leniency (hub) — measured follow-up, 2026-09-21**
  (`.zcode-tmp/palm-avg-templates.py`): regenerating every template as the
  average of 6 augmented views **does NOT de-hub** — self stays +0.998,
  Antiola hub rank 24–25/29 either way, stranger FAR unchanged (4/14 at bar
  0.60). The hub is a *model* property (out-of-domain cone), not a template
  artifact. The effective lever is the bar: measured stranger max +0.787, so
  **bar 0.80 → 0/14 strangers pass anyone** while genuine stays ~0.92+ (demo
  slider max is 0.80; set it for adversarial demos). Durable fixes: hard
  margin guard (P7 log-only today → reject when runner-up within ~0.05) and/or
  a 2.0 retrain with on-device negatives.
* **Update the parity harness:** `check-roi-parity.py` (both crop models) and
  `analyze-device-frame.py` now use `IMG/side` — DONE 2026-09-21.
* Add a regression test: emulated-Kotlin ROI must match the trainer crop
  (cos ≥ 0.99 across the 29 gallery landmarks) AND a stranger query must score
  < 0.45 against every template.
* Re-run the 2026‑09‑13 handoff checklist (`docs/bugfix-round-2.md` §On-device
  verification still owed) before any competition build.

## 8. Files

```
plugins/palm-native/PalmRecognitionModule.kt       fix (canonical source)
android/.../AURAv2/PalmRecognitionModule.kt        refreshed by prebuild
scripts/train-palmnet-v2.py:106-117                 trainer geometry (the reference)
scripts/check-roi-parity.py                         aligned 2026-09-21
scripts/analyze-device-frame.py                     aligned 2026-09-21
AURA_PALM_TEST/src/testStudent.ts                  TEST_STUDENT from v1_7 (ok)
scripts/palm-geom-repro.py                         bug reproduction (old geometry)
scripts/palm-fix-parity.py                         post-fix validation (fix proven)
scripts/palm-hub-check.js                          per-template hubness scan
scripts/palm-avg-templates.py                      template-averaging experiment (negative)
docs/palm-v2-eval/README.md                        quarantines pre-fix patch numbers
docs/bugfix-round-2.md                             v5/v6 migration + open checklist
```

Reproduce: `cd kikodector-master && python scripts/palm-geom-repro.py`
(before) and `python scripts/palm-fix-parity.py` (after). The harnesses were
promoted out of `.zcode-tmp/` into `scripts/` on 2026-09-22 so this section
stays runnable; `.zcode-tmp/` is now ignored scratch space.

