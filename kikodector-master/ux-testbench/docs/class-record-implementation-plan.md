# Class Record — Implementation Plan (ux-testbench)

**Owner:** implementing agent (SubQ savant)
**Scope:** `kikodector-master/ux-testbench/` only
**Visual reference:** [`../testthemes/index.html`](../testthemes/index.html) — Class Record tab, both light and dark
**Status:** approved theme direction; implementation not started

---

## 0. Locked decisions

- **Class Record is the chosen theme.** Do not implement Signal or Cardstock.
- **One theme, two modes.** Keep the existing light/dark toggle and phone/tablet layouts. Do **not** add a theme picker to the kiosk UI.
- **Bench first.** Native app code (`kikodector-master/src`) stays untouched during this phase.
- **The visual source of truth is `testthemes/index.html`.** Tokens, geometry, control hierarchy, and signature details below match it.
- **Fix the system, not just the paint.** Collapse the old rounded "Aurora clay" base and the partial squared `--polish` override layer into one token-driven component system.

---

## 1. Non-negotiable constraints

Do not change:

- Biometric matching thresholds, liveness checks, collision checks, or recognition flow.
- QR protocol, payload schemas, secrets, HMAC, or enrollment/challenge logic.
- PIN hashing, PIN gate behavior, SF2 export shapes/formatting, SQLite schema/migrations.
- Retention/auto-clear, backup/restore, sync behavior, or demo-mode logic.
- Learner PII/biometric handling rules. Use only seed/demo data in screenshots and tests.
- Product copy meaning or privacy claims. Fix wrapping/labels only when needed for the new components; do not rewrite feature copy.

Also:

- No new runtime dependencies unless strictly necessary (existing stack is React 18 + lucide-react + xlsx + Vite).
- Keep 44px minimum touch targets, visible focus states, and `prefers-reduced-motion` support.
- `scripts/guard.mjs` must pass after the work.
- No commit or push unless the user explicitly asks.

---

## 2. Pre-flight blockers (fix before visual work)

### 2.1 Make the bench trackable again

Root `.gitignore` currently ignores `kikodector-master/ux-testbench/`, even though 40 files are tracked. New files (`testthemes/`, new components, this plan) are invisible to git.

1. Remove the line `kikodector-master/ux-testbench/` from root `.gitignore`.
2. Confirm `ux-testbench/node_modules/`, `ux-testbench/dist/`, logs, and local-only files remain ignored via existing rules; add a bench-local `.gitignore` if needed.
3. Run `git status --short kikodector-master/ux-testbench` and confirm the existing tracked files are unchanged plus new work is visible.

### 2.2 Repair the broken build

`npm run build` currently fails on missing modules:

- `src/screens/QrCheckInScreen.tsx`
- `src/screens/QrEnrollScreen.tsx`
- `src/data/qrFactor.ts` (imported by `src/screens/BiometricChoiceScreen.tsx`)

`App.tsx` already wires the `qr` and `qr-enroll` screens, so restore them rather than deleting the routes.

**Task:** port/adapt the QR feature from the native app into bench-compatible web React:

- Native reference files:
  - `src/screens/QrCheckInScreen.tsx`
  - `src/screens/QrEnrollScreen.tsx`
  - `src/features/biometrics/qr/qrPayloads.ts`
  - `src/features/biometrics/qr/hmacSha1.ts`
  - `src/features/biometrics/qr/qrFactorService.ts`
  - `src/features/biometrics/qr/qrDecode.ts`
  - `src/features/biometrics/qr/QrCode.tsx`
- Bench constraints:
  - Use browser APIs / bench `db.ts` storage (`localStorage`-backed) instead of native SQLite and `vision-camera`.
  - Use `lucide-react` icons instead of `lucide-react-native`; plain HTML/CSS instead of React Native primitives/StyleSheet.
  - Keep the QR wire format/crypto contract identical; do not simplify or re-invent payloads.
- `src/data/qrFactor.ts` must provide the bench service used by `BiometricChoiceScreen` (`qrFactor.hasFactor(...)`) and by the QR screens.
- For `npm test`: `package.json` currently points at a missing `tests/qr-parity.mjs`. Restore the parity test (adapt the native `tests/qr-factor.test.js` contract, or point the script at an equivalent bench test) so `npm test` runs real QR contract checks instead of failing on a missing file.

**Done when:** `npm run build` exits 0, `npm test` exists and passes, and the `qr` / `qr-enroll` screens render in the bench.

---

## 3. Design contract — Class Record

Write these as `ux-testbench/PRODUCT.md` and `ux-testbench/DESIGN.md` (short, factual; mirror this section) before migrating screens.

### 3.1 Color tokens

Replace the existing `:root` and `:root[data-theme='dark']` values in `src/styles.css` and mirror them in `src/theme/tokens.ts`.

**Light**

| Token | Value |
|---|---|
| page / app bg | `#f6f8fb` |
| surface | `#ffffff` |
| text | `#101828` |
| text-secondary | `#475467` |
| hairline | `#d5dce6` |
| primary | `#1d4ed8` |
| on-primary | `#ffffff` |
| primary-pressed | `#1e3a8a` |
| primary-tint (selected only) | `#e8effd` |
| focus / tint ring | `#1d4ed8` |
| success | `#137a36` |
| success-tint | `#e7f5ec` |
| late | `#b45309` |
| late-tint | `#fdf1e2` |
| danger | `#b42318` |
| danger-tint | `#fbeae8` |
| hero bg / fg | `#1e3a8a` / `#ffffff` |
| hero muted / chip / line | `rgba(255,255,255,.78)` / `.14` / `.22` |

**Dark**

| Token | Value |
|---|---|
| app bg | `#0b1120` |
| surface | `#121a2a` |
| text | `#f8fafc` |
| text-secondary | `#b4c0d3` |
| hairline | `#2a364a` |
| primary | `#7ca5ff` |
| on-primary | `#0b1120` |
| primary-pressed | `#95b6ff` |
| primary-tint | `#172a4d` |
| focus / tint ring | `#7ca5ff` |
| success | `#4ade80` |
| success-tint | `rgba(74,222,128,.12)` |
| late | `#fbbf24` |
| late-tint | `rgba(251,191,36,.12)` |
| danger | `#f87171` |
| danger-tint | `rgba(248,113,113,.12)` |
| hero bg / fg | `#132a5e` / `#f8fafc` |
| hero muted / chip / line | `rgba(248,250,252,.72)` / `.08` / `.18` |

Rules:

- In dark mode, `--primary` is a **light** blue used as a fill **and** as text on surfaces/tints; `--on-primary` is dark ink. Never put white text on dark-mode primary.
- Every filled primary must pair `--primary` + `--on-primary`.
- These light/dark pairs were contrast-checked at ≥ 4.5:1 in `testthemes`; keep them intact. If a screen needs a new tint, verify contrast.
- Remove old `--aurora-*` usage from active UI. In `tokens.ts`, add a `ClassRecord` palette and keep a temporary `Aurora` alias only while remaining imports exist; delete it when unused. Leave `BIOMETRIC_THRESHOLDS`, `Mode`, `CheckInMethod`, `Motion`, etc. untouched.

### 3.2 Type scale

One sans stack (system UI stack already in `styles.css`); **mono only** for LRNs, scores, timers, and the clock, with `font-variant-numeric: tabular-nums`.

| Role | Size / weight / line-height |
|---|---|
| caps label / eyebrow | 11px / 800 / 1.3, letter-spacing `.08–.14em`, uppercase sparingly |
| footnote / meta | 13px / 500 / 1.4 |
| body / control | 15px / 400–700 / 1.5 |
| lead / button lg | 17px / 700 / 1.25 |
| section title | 22px / 800 / 1.15, tracking `-.02em` |
| display / wordmark | 32px (Welcome wordmark may use 34–40px) / 800 / 1.05, tracking `-.04em` |

Delete one-off sizes (9/10/12/14/16/18/20/24/26/28/30/34/40px) as each screen migrates. If an existing value is close, snap to the nearest scale step rather than adding a new token.

### 3.3 Spacing, radius, elevation

- **Spacing:** 4 / 8 / 12 / 16 / 24 / 32 / 48. Replace the old `--sp-1..6` = 8/16/24/32/48 meaning with this 7-step scale (e.g. `--sp-1:4px … --sp-7:48px`) and update all references. No ad-hoc paddings/margins in screen CSS.
- **Radius:** `--radius-chip: 4px` (chips, avatars, icon buttons' inner marks), `--radius-control: 6px` (buttons, inputs, segmented container), `--radius-card: 6px` (cards, sheets, dialogs, roster). Circles only for status dots / radio marks and the Class Record result stamp. **No 12–34px radii, no `999px` pills** in active UI.
- **Elevation:** surface + 1px hairline at rest. Rows and cards never cast shadows. Only the single floating sheet/dialog (alert modal, demo sheet, floating mode picker) may use `--shadow-sheet`.
- **Measure/caps:** keep `--measure`, `--content-max`, `--grid-max`; adjust only if the new layout needs it.

### 3.4 Class Record signatures (must be visible in the result)

- **Ruled roster rows:** hairline-divided rows; selected/live row = `--primary-tint` wash + 2px inset left ink rule (`box-shadow: inset 2px 0 0 var(--primary)`); logged rows de-emphasized with a neutral "Logged" status chip.
- **Stamped result:** result screens use a circular ink stamp in the semantic color (success/error) instead of sparkle/decorative marks.
- **Hero:** deep blue field with subtle horizontal rule texture (very low contrast; optional on low-power devices), white/light text, tabular clock block. No decorative orbs/gradients.
- **Color is state only:** primary blue for actions/selection; green/amber/red only for status, late, danger.

### 3.5 Motion

- Press feedback: `scale(0.97)` at ~100ms ease-out.
- Screen transitions: opacity cross-fade ≤ 150ms; no slides/spring/bounce.
- **Remove bounce easing** (including the two existing `pop-in` and alert-card bounce advisories). No overshoot.
- Keep `prefers-reduced-motion` gates and ensure nothing depends on animation to communicate state.

---

## 4. Component kit (`src/components/ui/`)

Create one canonical kit; screens must not define their own button/control paint styles.

| Component | Purpose / contract |
|---|---|
| `Button` | `variant`: `primary` \| `secondary` \| `quiet` \| `danger`; `size`: `md` (44px) \| `lg` (56px); optional leading icon and `title`/`subtitle` layout (hero-style action). Radius 6px. Primary = fill `--primary` + `--on-primary`, 15/700 (lg: 17/700); secondary = surface + 1px hairline + text; quiet = transparent + primary text; danger = solid danger for destructive confirmation. Hover (where pointer exists) uses `--primary-pressed`/hairline darken; active scales `.97`; disabled = opacity `.45` + `aria-disabled`/native `disabled`; focus-visible = 2px ring offset 2px. |
| `IconButton` | 44×44 minimum target, 6px radius, ghost/outline/hero variants, required `aria-label`. Replaces back buttons, hero icon actions, camera flip, demo close, lock button. |
| `SegmentedControl` | Hairline container, 6px radius, 4px gap, active option = `--primary-tint` + 1px `--primary` border + primary text. Replaces `.format-option`, `.ridge-seg-btn`, `.bench-outcome-btn`, `.mode-button`. |
| `ScreenHeader` | Canonical back + title + optional right slot; used by capture, settings, export, enrollment, QR. |
| `ListRow` | Min-height 56px, surface, hairline separator, optional leading icon/avatar, title + subtitle, trailing meta/chevron/status; selected/logged variants; whole row is a button when interactive. Replaces student rows, menu rows, choice rows, import rows, next-up row. |
| `Card` / `Sheet` / `Dialog` | Surface + hairline + 6px radius. `Sheet`/`Dialog` are the only shadowed floating surfaces; scrim + focus containment retained from current Alert/DemoSheet. |
| `Chip` / `StatusPill` | 4px radius, 11px/800; neutral resting, tint + semantic text for status. Selected chips use tint + primary border. |
| `TextField` | 44px min, 6px radius, hairline border, focus ring; labels/errors in 13px. Replaces PIN/date/search inputs. |
| `Surface` (optional) | Replaces `Glass` where it only provides a bordered surface; keep `Glass` export if screens still use it during migration. |

Keep `Tactile`/`Haptics` behavior. `Tactile` may wrap `Button`/`ListRow` internally, or the kit may accept an `onPress`/`haptic` prop, but do not duplicate press-scale CSS in screens.

### Button contract (exact)

- **Primary:** filled accent, 56px tall (`lg` on Home/Class/result/dialog main CTA; 44px `md` elsewhere), 6px radius, 17/700 (`lg`) or 15/700 (`md`) label, **one per screen/viewport**.
- **Secondary:** surface + 1px hairline, same geometry, 15/600 label.
- **Quiet:** text-only primary, min 44px target, no fill at rest.
- **Danger:** same geometry; solid danger only for final confirmation; in menu/sheet rows use `--danger-tint` background + danger text/icon.
- **Selected state:** tint wash + 2px inset accent rule (or 1px primary border for chips/segments), never a second filled button style.
- **Disabled:** `.45` opacity plus visible helper text where the reason isn't obvious.
- **Focus:** 2px `--focus-ring` outline, 2px offset, visible on every interactive element.
- **Touch target:** ≥ 44×44 everywhere.

### Delete / replace these one-off classes

After migrating their last usage, remove from `styles.css`:

`.primary-button`, `.big-button`, `.continue-button`, `.continue-press`, `.action-button`, `.action-press`, `.action-bg-chip`, `.welcome-primary-btn`, `.welcome-ctas`, `.capture-cta`, `.capture-stage-btn`, `.done-button`, `.export-button`, `.export-actions`, `.permission-button`, `.alert-button`, `.alert-buttons`, `.secondary-button`, `.link-press`, `.demo-reset`, `.back-button`, `.lock-button`, `.format-option`, `.format-row`, and their duplicate hover/active/disabled blocks.

Rules while migrating:

- Screen CSS may define layout/composition only (grid, flex, spacing, widths) — no new colors, font sizes, radii, heights, or shadows.
- Replace inline `style={{ marginTop: 8/12/16 }}`, inline colors, and inline radii with `--sp-*` / classes.
- **Remove each screen's `--polish` override block** as soon as its screen is migrated; do not leave base + override layers.
- Keep class names kebab-case and component-scoped; prefer kit classes over screen-specific button classes.
- Replace `999px` pills and 12–34px radii in active UI.

---

## 5. CSS restructure (`src/styles.css`)

Reorganize into clearly commented sections so the old and new systems cannot coexist indefinitely:

1. Reset/base
2. Class Record tokens (`:root`, dark, spacing/radius/elevation)
3. Typography utilities (`.mono`, tabular numbers)
4. App frame/layout shells (`.app`, `.screen`, phone/tablet grids)
5. Kit components (`btn`, `icon-btn`, `segmented`, `list-row`, `panel`, `chip`, `field`, `sheet`, `dialog`)
6. Screen-specific layout only

Also fix:

- Remove duplicate/conflicting definitions of primary buttons across legacy blocks.
- Remove all bounce keyframes/easing (`pop-in`, alert-card bounce, etc.).
- Keep the existing `.app`/`.screen` scroll and overlay anchoring behavior (floating ModePicker/DemoFab anchor to viewport).
- Preserve light/dark attribute selectors (`data-theme`) and `data-layout` phone/tablet behavior.

---

## 6. Migration batches

After each batch: run `npm run build`, click through the touched flows in `npm run dev`, and run Impeccable detect on changed files. Do not proceed with a broken build.

### Batch 0 — Kit + gallery + docs

- Add `PRODUCT.md` + `DESIGN.md` from Section 3.
- Create `src/components/ui/*` kit and `src/components/ui/index.ts`.
- Add a bench-only component gallery at `?kit=1` (or equivalent dev-only route, not linked from kiosk UI) showing every control variant/state in light, dark, phone, tablet, selected, disabled, focus.
- Replace shared primitives in `atoms.tsx` (`BackButton` → `IconButton`, etc.) while keeping existing exports until screens migrate.
- Update `src/theme/tokens.ts` palette/type/motion comments; remove `Aurora` after last import is gone.

### Batch 1 — Home (proves the identity)

Files: `src/screens/HomeScreen.tsx`, `src/components/Hero.tsx`, `src/components/ModePicker.tsx`, `src/components/atoms.tsx` (Avatar/Glass usage).

- Implement Class Record hero: ruled blue field, brand, class chip, inline theme/settings icon buttons, date/title/subtitle, tabular clock block, late note.
- Roster: `ListRow` rows with avatar, name, mono LRN, selected tint + 2px inset rule, logged pill/check, >= 56px rows.
- Actions: one primary `Button` (Select biometric) with icon tile + title/subtitle; one secondary export action; hint footnote.
- ModePicker/overlays: restyle to `Card`/`Dialog` with hairline; no bounce.
- Remove Home's legacy action/export/hero CSS and inline values.

### Batch 2 — Welcome + Class Select

Files: `src/screens/WelcomeScreen.tsx`, `src/screens/ClassSelectScreen.tsx`.

- Welcome: display wordmark/headline, geometric feature marks retained (square/circle/triangle as structural marks), primary CTA, quiet settings link, privacy copy unchanged.
- Class select: class cards in hairline grid (AM/PM period label, class name, learner count), suggested/pre-highlight state, import door as hairline row/card, review card flat, one loud footer CTA (`Button lg`).
- Remove `.welcome-*`, `.big-button`, `.continue-button`, `.link-press`, import-hero overrides; no wrapper offset hacks.

### Batch 3 — Learner-critical path

Files: `src/screens/BiometricChoiceScreen.tsx`, `src/screens/CaptureScreen.tsx`, `src/screens/ResultScreens.tsx`.

- Biometric choice: learner summary header, face/palm/QR choice rows/cards with icon tiles, selected state, QR availability status from `qrFactor.hasFactor`, permission/loading states preserved.
- Capture: `ScreenHeader`, camera stage stays dark/neutral; permission button, flip icon button, capture CTA, ridge/outcome segmented control, stage buttons all via kit; no ad-hoc capture-stage button styles.
- Results: success/error stamp circle in success/danger ink; title/body; auto-return countdown retained; `Done` primary (60px lg), secondary back; danger confirmation only where existing behavior requires it.
- Preserve all liveness/retry/recognition/threshold logic verbatim.

### Batch 4 — Teacher tools

Files: `src/screens/SettingsScreen.tsx`, `src/components/PinGate.tsx`, `src/screens/ExportScreen.tsx`, `src/screens/EnrollmentSessionScreen.tsx`.

- Settings: replace menu list with `ListRow` + hairline list; appearance and SF2 format as `SegmentedControl`; date input via `TextField`; delete/erase row danger-tinted; save buttons secondary/primary per hierarchy; remove `-16px -16px -24px` wrapper hacks and date-save one-offs.
- PinGate: keypad keys via kit/token styling, primary submit, quiet links, error state, lock button; touch targets >= 44px; preserve PIN logic/haptics.
- Export: header via `ScreenHeader`, format/segmented, export actions via `Button` (one primary, secondary export), status/empty states.
- Enrollment: header/lock, stage buttons, camera/gallery controls, progress, retry/cancel/complete via kit; no `capture-stage-btn` one-offs.

### Batch 5 — Overlays + QR + demo

Files: `src/components/Alert.tsx`, `src/components/DemoSheet.tsx`, `src/screens/QrCheckInScreen.tsx`, `src/screens/QrEnrollScreen.tsx`.

- Alert/DemoSheet: `Dialog`/`Sheet`, 6px radius, single `--shadow-sheet`, hairline divider/actions; remove bounce from card entrance; demo reset danger styling; keep focus/scrim behavior.
- QR check-in: phone-factor check-in UI (QR view, scanner/camera state, challenge/response status, result handoff) using kit buttons/headers/cards; preserve payload/crypto/result handling.
- QR enroll: phone setup list/status, QR code panel, enroll/revoke actions, password/secret copy affordances, instructions; preserve enrollment service behavior.
- Ensure `BiometricChoiceScreen` QR entry renders the enrolled/not-enrolled status correctly.

### Final CSS sweep

- Search `styles.css` for `border-radius`, `font-size`, `box-shadow`, `height`, `primary-button|big-button|button` etc.; confirm no stray legacy declarations remain in active UI.
- Confirm no inline styles remain that set colors, radii, or ad-hoc spacing.
- Remove unused imports/components/CSS left behind by migration (keep exports used elsewhere).

---

## 7. Verification

Run from `kikodector-master/ux-testbench` unless noted:

```bash
npm run build
npm test
npx tsc --noEmit
```

Run from `kikodector-master`:

```bash
node scripts/guard.mjs --fast
```

Run Impeccable detector on the bench (wrapper path as installed in this repo):

```powershell
..\..\.opencode\skills\impeccable\scripts\impeccable.cmd detect --json src
```

(If the wrapper path differs, use the installed `impeccable` CLI; run from `ux-testbench`.) Expect **zero** detector findings, including the two previously known bounce-easing advisories.

### Manual / visual QA

Capture with seed data only (no real learner data). Screenshot every screen in:

- Light + dark
- Phone (390px) + tablet (1280px)

Screens: Welcome, Class Select (learner + teacher/import/review), Home, Biometric Choice, Capture, Success, Error, Settings, PinGate, Export, Enrollment, QR Check-in, QR Enroll, Alert, Demo Sheet, and the `?kit=1` gallery.

Check:

- No horizontal overflow or clipped controls at 390px.
- Focus order and visible focus rings on every interactive element.
- ≥ 44px touch targets.
- Key color pairs remain >= 4.5:1 (use the same pairs checked for `testthemes`).
- Reduced-motion: transitions disabled, no state depends on animation.
- One primary/loud action per screen; secondary/quiet clearly subordinate.
- Copy wrapping/labels still make sense; privacy copy unchanged.
- Functional smoke: welcome → class select → home → learner → biometric/QR choice → capture/QR flow → result → done; PinGate; Settings theme toggle persists; SF2 export screen; enrollment; demo sheet/reset.
- `git diff --stat` shows changes only in `ux-testbench/` (plus the root `.gitignore` adjustment), with no native `src/` changes.

---

## 8. Definition of done

- [ ] `ux-testbench/` is trackable again and the bench builds/tests cleanly.
- [ ] Missing QR screens and `data/qrFactor.ts` are restored/ported and functional.
- [ ] `PRODUCT.md` + `DESIGN.md` exist and match the implemented tokens.
- [ ] `src/components/ui/` kit exists with Button, IconButton, SegmentedControl, ScreenHeader, ListRow, Card/Sheet/Dialog, Chip/StatusPill, TextField.
- [ ] Component gallery at `?kit=1` shows all states in light/dark and phone/tablet.
- [ ] All 9 existing screens + QR screens + Alert/DemoSheet/Welcome/PinGate migrated to kit; no one-off button classes remain.
- [ ] Old Aurora base and `--polish` override blocks removed; no bounce easing; no one-off radii/font sizes/inline style hacks.
- [ ] `npm run build`, `npm test`, `npx tsc --noEmit`, `node scripts/guard.mjs --fast`, and Impeccable detect all pass.
- [ ] Visual QA matrix done; no logic/PII/guard-gate regressions.
- [ ] Changes left uncommitted for user review.

---

## 9. Out of scope (follow-up after bench approval)

- Porting Class Record tokens and the component kit into the native Expo app (`kikodector-master/src/constants/theme.ts`, `src/components/ui/`, screens). Do this only after the user reviews the bench.
- Signal / Cardstock themes or a user-facing theme picker.
- Feature additions or copy rewrites beyond what the new layout requires.
- Dependency upgrades or unrelated cleanup.
- Committing/pushing.

### Native port checklist (for later)

1. Mirror the exact Class Record light/dark tokens into `src/constants/theme.ts` and `ThemeContext` / `useAppColors`.
2. Add native `Button`, `IconButton`, `SegmentedControl`, `ScreenHeader`, `ListRow`, `Card/Sheet/Dialog`, `Chip/StatusPill`, `TextField` primitives in `src/components/ui/` using RN `Pressable`/`StyleSheet`; reuse existing `Tactile`.
3. Port screens in the same batch order, leaving all biometric/QR/PIN/SF2/storage logic untouched.
4. Run native typecheck, tests, and guard again before asking to commit.
