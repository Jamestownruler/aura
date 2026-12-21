# RN performance review — three-skill pass (2026-09-13)

Reviewers: argent-react-native-optimization (Software Mansion),
vercel-react-native-skills (Vercel), react-native-best-practices (Callstack).
Method: argent Phase 1 (lint sweep) + Phase 2 (semantic sweep) as the fix
pipeline; Vercel/Callstack catalogs as checklist audits. **Phase 3 (profiling)
is deliberately not done** — it needs the argent profiler suite + a connected
device; nothing below claims a measured FPS/TTI number.

## Applied

- **ESLint ruleset** (`eslint.config.js`): `eslint-plugin-react-perf` +
  hooks/component rules; documented file-scoped override for the four screens
  using the latest-ref pattern and deferred-callback ref reads (Reanimated
  shared values, frame-plugin callbacks, PanResponder) — react-hooks/refs
  cannot see the deferral. Lint went 21 errors → **0**; remaining ~270
  warnings are handler/prop-identity warnings covered by the memo strategy
  below (mass-editing 267 sites without a profiler is churn, per the
  Callstack guardrail "don't fix without a measured problem").
- **The one provable runtime cost**: AppShell ticks `now` every second and
  re-rendered the entire tree — including ~50 roster rows with animation
  entries — every tick. Fix: `React.memo` on HomeScreen + ClassSelectScreen,
  stable `useCallback` handlers, and the Class Select hint clock quantized to
  hours (it only reads `getHours()`). The per-second render now stops at the
  AppShell → memo boundary. (Still to verify on device: interaction timing.)
- Hygiene: BOM, unused imports/consts, duplicate imports, mid-file imports
  hoisted (EnrollmentSessionScreen), content-based keypad keys,
  `exhaustive-deps` completed (ExportScreen `section`, result-screen bar
  effects), justified targeted disables (kiosk permission request, dead-man
  switch, Reanimated onLayout shared-value writes, Metro asset `require()`).

## Audited, conforms already

Pressable-based tactile ✓ · StyleSheet.create ✓ · effect cleanup (timers,
camera, intervals) ✓ · no falsy-`&&` numeric rendering ✓ · controlled inputs
where state is displayed ✓ · no barrel imports ✓ · Hermes enabled ✓.

## Deliberate non-changes (with reasons)

- **List virtualization**: rosters cap ~50 learners (DepEd JHS norm); 56px
  rows in a fixed-height Glass scroll fine unmemoized at this size.
  Revisit with FlashList if rosters exceed ~100 (SHS) or on-device scroll
  profiling says otherwise.
- **TrackingOverlay layout-prop animation**: animates left/top/width/height
  from frame worklets — not GPU-only properties, but it follows the detected
  box geometry; rewriting to transforms is a measured-refactor candidate.
- **React Compiler / atomic state / FlashList**: all "after profiling"
  per both catalogs.
- **Redux store (`src/store/`)**: appears unused by the live screens
  (AppShell uses local state). Candidate for deletion — needs a usage
  audit before removal, so flagged only.

## Pre-distribution reminders (found during review)

- `android/app/build.gradle` release block: `debuggable true` with a
  "TEMPORARY diagnostics" comment — flip off before shipping.
- R8/minify is off (`android.enableMinifyInReleaseBuilds` defaults false).
  Size/TTI opportunity — try enabling in a scratch release build (proguard
  rules exist) and keep only if vision-camera/nitro/tflite survive it.
