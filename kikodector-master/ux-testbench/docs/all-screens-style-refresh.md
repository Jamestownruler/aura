# All-screens style refresh — implementation plan

Scope: `kikodector-master/ux-testbench` only. No palette change, no copy change, no logic change, no native app.

Status: **implemented and verified** (all 9 items below are done; see "Verified" at the end).
Done before this pass: Class select (main), Home roster, Welcome — see `style-refresh-plan.md`.

## Rules carried over (AGENTS.md → style-refresh-plan.md)

1. One grid: flush-left, `--content-max`/`--grid-max` cap, `--sp-*` 8px scale.
2. One elevation rule: hairline = resting; shadow only for the single floating surface per screen.
3. Type: flush-left headlines, `--measure` on body copy, tabular numerals for counts.
4. One loud element per screen (one filled accent control); everything else neutral.
5. Squared 4-6px radii on structure; geometric marks kept; press-only motion.
6. Each screen gets a `<name>--polish` root class so every change stays revertible.

## Shared work first (styles.css)

- `.roster-content` / `.row-inner` / `.student-row` lists are rendered by **four** screens (Home, Settings, Qr enroll, Enrollment session) — fix once in base CSS.
- Replace ad-hoc inline `marginTop`/`marginBottom`/`padding` and inline radii (`SettingsScreen.tsx:449` `borderRadius: 18`) with tokens.
- Re-confirm the lock comment at the top of `styles.css` still describes the elevation/space/measure rules after each batch.

## To do, per screen

| # | Screen | Key changes |
|---|---|---|
| 1 | Class select — teacher steps (`ClassSelectScreen.tsx:275-378`) | Same grid as the learner screen; `import-hero-card` → hairline row; review card flat; inline `marginTop` 8/12/16 → `--sp-*`; `big-button` is the one loud control. |
| 2 | Results (`ResultScreens.tsx`) | Drop inline negative margins `:105/:110/:113`; unify padding; receipt `:65-72` and tips `:125-137` → flat + hairline; result circle stays the gesture; Done/Try again = single loud control. |
| 3 | Settings (`SettingsScreen.tsx`) | Remove `-16px -16px -24px` wrapper hack `:76/:87`; menu rows → hairline list; squared radii on save buttons; date card flat. |
| 4 | Export (`ExportScreen.tsx:98`) | Inline `maxWidth: 592` → `--content-max`; cards → hairline rows; inline `:146/:155` → scale; export button = the one loud element; format options hairline. |
| 5 | Biometric choice (`BiometricChoiceScreen.tsx:41-86`) | Keep centered intro (kiosk moment), but de-card the three options into hairline rows with one accent mark; availability text quiet, never dimmed. |
| 6 | QR check-in (`QrCheckInScreen.tsx`) | Panel/step on the grid; `qr-card` flat + hairline; camera guide is the gesture; bench/demo controls demoted to quiet hairlines. |
| 7 | QR enroll (`QrEnrollScreen.tsx`) | Same QR card treatment; `qr-warn` → hairline note; inherits shared roster rows. |
| 8 | Capture (`CaptureScreen.tsx`) | Status/meter boxes → hairline; intro copy capped at `--measure`; `capture-cta` is the single accent; `ridge-view` box stays the graphic. |
| 9 | Enrollment session (`EnrollmentSessionScreen.tsx`) | Progress card flat; list rows inherit shared hairlines; overlay card is the screen's one allowed shadow; field labels on the grid. |

## Order

A. Shared base CSS (rows/lists/buttons) → B. Results, Export, Settings → C. QR check-in/enroll, Capture → D. Enrollment session → E. teacher steps.

## Verify

`npx tsc --noEmit`, `npm run build`, `npm test` (31 tests), then screenshot each changed screen at 390px and 1280px, light + dark, in the Orca bench.

## Out of scope

Palette/tokens values, copy rewrites, motion beyond press, PIN/data logic, native app.

## Verified

- `npx tsc --noEmit`, `npm run build`, `npm test` — 31/31 in the bench.
- `node scripts/guard.mjs` — **GUARD PASSED** (3 pre-existing/deferred warnings: surname-keyed overlays on disk, 163 learner artefact blobs in git history, one DEBUG marker in `src/services/storageService.ts`).
- Walked in the Orca bench: Home, Class select, Enroll new class (import + name), Enrollment session, Settings menu, Export, Biometric choice, Results, Phone check-in list, QR code. Dark and light.

### Notes for whoever touches this next

- Rows are hairlines **in base CSS** now (`.student-row` / `.row-inner`), so Home, Settings, QR enroll and Enrollment session all inherit one treatment. Home's `--polish` block only adds the flat roster surface.
- `.avatar` and `.logged-pill` are squared globally; the Home-specific overrides were deleted.
- `Tactile` wraps children in `.tactile-inner`, which is `display: block`. Any row built from `Tactile` that should be a horizontal row needs the layout on `.tactile-inner`, not on the outer class — this bit `.import-hero-card`, `.import-card` and `.choice-stack` rows.
- `.menu-row--plain` must stay **after** `.menu-row` in `styles.css`; both are single-class selectors, so source order decides.
- Export had two filled primary buttons; "Save to folder" is now `.export-button.secondary` so only "Share file" is loud.
- `.format-option.on` is a tint, not a fill — that is what keeps Settings from having a second loud element.
