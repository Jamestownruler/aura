# AuRA ux-testbench - Renovation Plan v2 (all 7 skills)
Scope: `kikodector-master/ux-testbench` only. No native app changes. Plan first, code after approval.

Reading this as: kiosk product flow for teachers and learners, with a trust-first classroom language, leaning toward native CSS plus system type plus restrained motion.

## 0. How each skill is used (honest matrix)

| Skill | Status in v2 | What it governs in this plan |
|---|---|---|
| design-taste-frontend | Applied | Design Read, dials, hero stack discipline, eyebrow budget, color/shape/button/form locks, motion-must-be-motivated, pre-flight. Scope note: Sec 13 says this skill is NOT for multi-step product UI. Applied fully to Welcome (the one landing-like surface), hygiene-only to the rest (copy, eyebrows, contrast, motion, theme). No bento, marquee, sticky-stack, logo wall, or marketing sections in the kiosk. |
| frontend-design | Applied | Distinct identity grounded in classroom subject matter, token system with named hex values, layout concepts with wireframes, one memorable element per screen, self-critique vs generic defaults. |
| no-ai-slop | Applied | Copy edit pass. Banned words removed, portability test, active voice, concrete claims, sentence case. Proposed strings in Sec 4 follow it. Zero em-dashes in new copy. |
| apple-design | Applied | Press physics (pointer-down, 100 ms, scale 0.97), interruptible motion only, critically damped springs only on sheet and sliders, translucent material rules, size-specific type, reduced-motion and transparency handling, wayfinding. |
| vercel-react-best-practices | Applied | Perf-only rules applicable to a Vite + React 18 bench. No Next.js server rules (no RSC, no Suspense streaming here). Applied rules listed in Sec 6. |
| vercel-composition-patterns | Applied | Component API cleanup. Explicit variants over boolean props, compound structure for cards, children over render props. React 19 section skipped (bench is React 18.3.1 per package.json). |
| sleek-design-mobile-apps | Deferred, opt-in only | External API tool. Needs `SLEEK_API_KEY` device flow and sends prompts to `https://sleek.design`. NOT called in this plan. No bench code or learner data leaves the machine. Sec 8 gives the exact opt-in steps if the user wants a Sleek concept track later. Design direction below is hand-built so the bench stays dependency-free and offline. |

Dials (design-taste Sec 1, trust-first row overrides aesthetic preference):

- DESIGN_VARIANCE: 4
- MOTION_INTENSITY: 3
- VISUAL_DENSITY: 5

Reason: classroom kiosk, shared device, mixed ages, accessibility-first audience. Legibility beats asymmetry. Current bench reads as variance 2 (centered everything), motion 6 (staggered fades everywhere), density 4. v2 lowers motion, keeps density, raises variance slightly with left-aligned headers and real roster meta.

## 1. Token system (frontend-design two-pass requirement)

### Color: Aurora clay, locked (one accent, brand preservation override)
Base palette, 6 named values (already in `src/styles.css:7-50`, `src/theme/tokens.ts:7-13`):

- `clay-600` #5B5BD6 (primary actions, focus ring, selected ring)
- `clay-500` #6E6EE8 (dark-mode primary, gradients)
- `clay-700` #4A4AC2 (pressed state)
- `clay-100` #EDEDFC (selected wash ONLY, never resting tile)
- `ink` #16161F (light-mode text)
- `paper` #F6F6FA (light-mode bg)

Neutrals stay in one family (cool gray). Success, late, danger keep current hues but are never used as brand. Rule: tint means selected or active and nothing else. Resting tiles become surface plus hairline.

### Type: one family, clear scale (system stack kept, no serif)
Serif discipline: kiosk is not editorial or luxury, so sans throughout. Keep `-apple-system, SF Pro Text, Segoe UI, Roboto` stack. Add optical sizing. Scale:

- Display 34/800/1.05/tight: Welcome `AuRA` only
- Headline 28-30/800/1.08/tight: one per screen max
- Title 20-22/700/1.15/slight tight: card names, dialog titles
- Body 15-17/400-500/1.5/neutral: descriptions
- Footnote 13/500/1.4/neutral: hints, notes
- Caps label 11/700/1.3/wide, sentence case preferred, uppercase ONLY inside the eyebrow budget

Line length under 80 chars. Body never takes negative tracking.

### Layout concepts (alignment first, then wireframes)
Guidance: left-aligned content, phone gutter 16 px, wide screens cap and center (select 860 px kept, welcome new cap 480 px). Cards 20-24 px radius, controls 14-16 px, pills 999 px. One radius per role, documented in CSS.

```
Welcome (left aligned, narrow column)
+----------------------------------+
| [tile] AuRA                      |
| Face or palm check-in...         |
| [ Get started (full width) ]     |
| Settings (quiet link)            |
| - Your face or palm is your ID   |
| - Lists stay on this device      |
| - SF2 file when you need it      |
+----------------------------------+

Class select (left aligned header, grid below)
+----------------------------------+
| Which class is checking in       |
| Morning and afternoon batches... |
| [ 10-Betelgeuse ] [ 10-Gumamela ]|
| [ Import E-Class Record (dashed)]|
| {Class} selected      [Continue] |
+----------------------------------+
```

### Principles (what makes this bench unique, not generic)
1. One memorable element per screen, everything else quiet (frontend-design restraint). Welcome: the fingerprint tile. Select: the selected ring. Home: the hero state. Capture: the camera feed. Results: the result circle.
2. Specific over generic (no-ai-slop portability test). Every header names a mechanism, count, or deadline.
3. Motion answers action only (apple-design + design-taste Sec 5). Press responds, result confirms, nothing else moves.

### Self-critique vs generic defaults (frontend-design pass 2)
Checked the plan against the five generic clusters: no cream plus terracotta serif, no near-black plus acid accent, no broadsheet hairlines, no SaaS-card kit (tint-as-default removed, one shadow per role), no template chrome (eyebrow budget enforced, middle dots rationed, no WORD dash fragment labels, no arrow-appended buttons). Where the brief pins a direction (AuRA clay, DepEd workflow), the brief wins.

## 2. Current state audit (with file refs)

### Welcome `src/screens/WelcomeScreen.tsx`
- `30-38`: centered hero, generic subtitle `Automated Recognition Attendance`. No step info, no offline fact.
- `41-71`: three equal tinted rows (`Shield`, `Users`, `Check`) with identical anatomy. Three-equal pattern in list form. Stagger `120ms` plus `index * 80ms` (`41, 62`). Unmotivated motion, no one-sentence justification.
- `74-77`: demo note reuses brand tint. Info and brand share one color.
- `80-101`: two full-width CTAs of equal weight (`Get started`, `Settings`). Duplicate intent weight; Settings is not a hero action.
- Copy flags (no-ai-slop): `Secure biometrics`, `Class lists on device`, `Instant audit` fail the portability test (could describe any attendance app). `Automated Recognition Attendance` is a backronym, not a claim.

### Class select `src/screens/ClassSelectScreen.tsx`
- `79-83`: eyebrow `ATTENDANCE` plus `Choose your class.` plus `Select the session you are checking in for.` Generic triple header with zero decision data.
- `84-106, 137`: equal cards plus dashed enroll door, per-card `fade-down` at `140 + index * 60ms` (`137`), door delay tied to count (`96`). Motion with no function.
- `127-159` (`ClassCard`): boolean props `selected`, `isHint` plus `index`, `record`, `onPress` (composition-patterns flag). `count` computed at `135` but never rendered. `hint` dims via opacity (backwards: suggested option looks disabled).
- `103`: `Enroll new Class` capital C inconsistent with `44` and `269` (`Enroll new class`).
- `275-304` (`NewClassFlow`): second eyebrow `CLASS SETUP`, third eyebrow slot `{fileName}` at `303`. Eyebrow budget blown across adjacent views.

### Home and roster `src/screens/HomeScreen.tsx`
- `50, 60`: identical `fade-in` prompts in both layouts.
- `105`: per-row `fade-down` capped at 300 ms. A 30-learner list animates on mount; comprehension waits on decoration.
- `111-115`: `pop-in` on every `Logged` pill. Completion feedback fires per row instead of once.
- `78-80`: roster sorted with `localeCompare` inside `useMemo`, good; but `checkedIn.map` at `77` rebuilds a Set every render (best-practices flag: hoist or memo the lookup).
- `130-167`: primary check-in and secondary export share identical 64 px anatomy. Export (secondary) carries primary weight.

### Biometric, capture, results
- `BiometricChoiceScreen.tsx:37-61`: two identical `Glass` cards; face path fakes 1200 ms load (`15-23`) with a text swap only (`48`). No progress, no `aria-busy`, dead wait.
- `CaptureScreen.tsx:43-45, 74-80`: status strings use em-dashes (`No palm detected — show...`, `Locked — capturing...`). Banned characters plus opaque status placement under a live feed.
- `ResultScreens.tsx:45, 90`: `pop-in` on circles, correct single use, keep. `49-50, 94`: all-caps eyebrows on both results plus `66` middle dot in `See you! · {n}s`. Eyebrow plus separator cleanup needed. `56-63, 101-111`: `Glass` reused for receipt and tips alike.

### Global CSS `src/styles.css`
- Duplicate `.welcome-*` blocks at `849` and `998` (second adds dead `.welcome-logo-wrap` at `1016`). Cleanliness fail.
- Tint-as-default at `376, 432, 454, 587, 741, 756, 761, 874, 912, 946, 989, 1031, 1069, 1103`. Selected state at `272, 382` drowned by resting tint.
- `118-119`: global `fade-in`/`fade-down` keyframes feeding every stagger. No reduced-motion gate.
- `358-360` vs `525-526` vs `666`: three eyebrow styles, three headline styles, no scale doc.
- `975, 1132`: `shadow-raised` on welcome primary; `382, 763, 799, 1232` spread it to cards and overlays with no hierarchy rule.
- Hardcoded light values remain (`.back-button` white glass, `.brand-text.light`), dark variables exist but untested visually.

## 3. Copy rewrites (no-ai-slop edit pass, minimum effective change)

Rules enforced: active voice, concrete nouns, sentence case, one job per string, no banned words (delve, foster, leverage, utilize, facilitate, empower, streamline, robust, cutting-edge, paradigm, game changer, tapestry, realm, beacon, multifaceted, meticulous, intricate, paramount, transformative, elevate, embark, supercharge, harness, ever-evolving), no filler verbs (Seamless, Unleash, Elevate, Next-Gen, Revolutionize), zero em-dashes, middle dot max 1 per line (used zero times below).

| Location | Now | Proposed |
|---|---|---|
| Welcome sub `WelcomeScreen.tsx:35-37` | Automated Recognition Attendance | Face or palm check-in for your DepEd class |
| Welcome step line (new footnote) | (missing) | Pick your class, find your name, scan |
| Feature 1 `44-47` | Secure biometrics / Palm and face recognition keeps IDs honest, no shared devices. | Your face or palm is your ID / Check in with a look or a hand scan |
| Feature 2 `48-51` | Class lists on device / Imports DepEd E-Class Records and tracks check-ins offline. | Lists stay on this device / Import the E-Class Record once, check in offline after that |
| Feature 3 `52-57` | Instant audit / Export SF2-ready attendance with a single tap. | SF2 file when you need it / Export the attendance sheet for the class you picked |
| Demo note `74-77` | Demo mode, your data stays on this device. | Demo build. Records stay on this device. (footnote style, hyphen, two short sentences) |
| Select header `79-83` | ATTENDANCE / Choose your class. / Select the session you are checking in for. | (no eyebrow) / Which class is checking in / Morning and afternoon batches keep separate records |
| Card meta (new, uses existing `count`) | (missing) | N learners, late after 9:00 AM (AM) or N learners, late after 12:40 PM (PM) |
| Footer `111-113` | Select a class to continue / {name} selected | Pick a class to continue / {name}, N learners. Continue to find your name |
| Enroll door `103` | Enroll new Class | Enroll new class / Import an E-Class Record (.xlsx) (subtitle added, casing fixed) |
| Import header `276-280` | CLASS SETUP / Import the class list. / Open your DepEd E-Class Record, it names the class and lists the learners. | (no eyebrow) / Import the class list / Open the E-Class Record. The file names the class and lists the learners. |
| Home roster `HomeScreen.tsx:86-89` | Select student / Scroll the list to find your name / N students | Find your name / N learners, T checked in (live counts) |
| Home prompt `50, 60` | Choose yourself from the roster to continue. | Find your name above, then continue. |
| Biometric `BiometricChoiceScreen.tsx:29, 35` | Select biometric / Choose how you want to check in. | Check in as {Name} / {Class}. Face template saved (or: No palm template, manual check-in). Availability per option. |
| Capture status `CaptureScreen.tsx:44, 75-78` | No palm detected — show... / Locked — capturing... | No palm yet. Show your palm over the guide / Locked. Capturing now (periods, no em-dash) |
| Success `ResultScreens.tsx:50-54` | ATTENDANCE RECORDED / You are checked in. / Face attendance confirmed | Checked in ({late ? Late : On time}, sentence case eyebrow) / {Name} / Face match 0.83 at 8:42 AM, 10-Betelgeuse (mechanism, time, class) |
| Error `94-99` | RECOGNITION FAILED / We could not recognize you. / Face scan did not match — ... | Not recognized / We could not match that scan. / Face the camera in good light and try again (periods, no em-dash) |

## 4. Interface proposal (by screen, one memorable element each)

### Welcome (full landing discipline + Apple motion + frontend identity)
Left-aligned 480 px column. Order: fingerprint tile (the memorable element), `AuRA`, subtext (20 words max), step footnote, primary `Get started` (single full-width CTA, one line), quiet `Settings` text link, grouped feature block with hairline dividers and no icon tiles (or bare 20 px icons at secondary color), footnote demo note. Zero entrance delays. One 150 ms opacity settle on first paint only, disabled under reduced motion. CTA names its destination (`Continue to class selection` aria preserved).

### Class select (hygiene, keep grid, add facts)
No eyebrow on picker. Left-aligned headline plus 25-word-max subhead from Sec 3. Cards keep grid (roster reality, not a marketing bento). Each card shows period label, class name, and new meta line (counts already computable). Selected equals 2 px primary ring plus tint wash, check badge kept, `pop-in` removed. Suggested period gets a text chip, never opacity dimming. Footer states the reason for disabled Continue. Enroll door: explicit under-560 px collapse to a full-width dashed row with title plus subtitle. Import and review steps drop their eyebrows and delays; structure and PIN flow unchanged.

### Home, biometric, capture, results, export, settings
No layout family changes (IA sound, targeted evolution). Home: roster header with live counts, rows static, `Logged` pill static, export demoted to hairline secondary row. Biometric: header names learner and class, per-option availability from `hasFace`/`hasPalm`, face load becomes determinate (spinner plus `aria-busy`, button stays pressed, 1200 ms kept for parity). Capture: status becomes translucent material pinned over the feed bottom with solid fallback, copy from Sec 3, tracking overlay stays transform and opacity only. Results: circle `pop-in` kept (the one motivated animation: completion feedback), eyebrows converted to sentence case, subtitles carry audit facts, tips card becomes hairline not glass. Export, settings, sheets: restyle to surface-plus-hairline resting and tint-means-active, keep all logic.

### Type, color, shape, icons (locks, documented in CSS)
Type scale from Sec 1. Color lock: one accent, tint reserved. Shape lock: pills 999, controls 14-16, cards 20-24, one rule each. Icons: lucide only (one-family rule), standardized strokeWidth (1.75 UI, 2.0 emphasis, 1.5 display marks like the 48 px fingerprint). No hand-rolled SVG paths, no mixed families, no arrow-appended buttons, no uppercase-everywhere.

## 5. Motion spec (apple-design + MOTION_INTENSITY 3)

- Press: highlight on pointer-down, `scale(0.97)`, `transform 100 ms ease-out` on the pressed element. Drop the 220 ms bouncy inner transition. `touch-action: manipulation`, visible `focus-visible` ring, 44 px targets, 10 px hit slop on icon-only buttons, cancel-by-drag-away preserved.
- Screen switches: instant state plus 150 ms opacity cross-fade max. No slides, no springs, no stagger. Delete every `animationDelay` stagger on Welcome, Select, Roster, Enrollment list, Settings intro.
- Springs exist ONLY on DemoSheet sheet drag and slider drags: pointer capture, grab-offset respect, short velocity history, critically damped settle (`damping 1.0`, `response 0.3-0.4`, no bounce). Rubber-band past min and max. Flick target chosen by momentum projection, velocity handed to the spring. Everything else is instant.
- One-sentence justification per remaining animation: press (acknowledge input), result circle (confirm completion), sheet settle (continue the finger). Anything without such a sentence is deleted.
- Reduced motion: full gate. Slides, springs, parallax collapse to cross-fade or instant. Reduced transparency: glass becomes solid surface. Higher contrast: 2 px text-colored borders on cards.

## 6. Code quality (vercel-react-best-practices, bench-applicable subset)

Server and Suspense rules do not apply (Vite SPA, no RSC). Apply:

- `rerender-no-inline-components`: hoist `ClassCard`, roster row, result card content out of inline definitions where they close over changing props; keep them as module-level components with primitive props.
- `rerender-memo` + `rerender-dependencies`: memoize roster rows and class cards; depend on `selectedId`, `loggedIds` version, not whole `roster`/`records` arrays where avoidable.
- `rendering-content-visibility`: `content-visibility: auto` plus `contain-intrinsic-size` on roster rows and enrollment lists (long kiosk lists).
- `rendering-hoist-jsx`: static icons and empty states outside components.
- `js-combine-iterations` + `js-set-map-lookups`: single pass builds logged Set plus M/F counts in `NewClassFlow` review (`ClassSelectScreen.tsx:329-335` currently filters twice); reuse one lookup map for name adoption (`224-243`).
- `js-cache-storage` + `client-localstorage-schema`: `src/data/db.ts` settings and roster reads cached per tick, versioned key kept (`aura-bench-v2`), no schema change in this pass.
- `bundle-barrel-imports`: import lucide icons directly (already direct, keep it that way, no new icon libs).
- `client-passive-event-listeners`: scroll containers passive; no global scroll listeners added (none exist, keep none).
- `rerender-use-ref-transient-values`: tracking-sim values in Capture stay in refs, not state, except the committed status string.

## 7. Component API cleanup (vercel-composition-patterns, React 18)

React 19 rules skipped (bench is React 18, `forwardRef` rule not applicable).

- `ClassCard` (`ClassSelectScreen.tsx:127-159`): replace `selected`/`isHint` booleans with an explicit `variant: 'resting' | 'suggested' | 'selected'` plus `aria-selected` derived from variant. `index` used only for stagger today; after stagger deletion it drops from props. Icon, badge, name, meta become composed children slots so resting and selected share one structure.
- `Tactile` (`atoms.tsx:40-65`): replace open-ended `className` sprawl with explicit variants (`primary`, `quiet`, `row`, `card`) carrying radius, padding, and press behavior; keep `hapticOn` and `disabled` as-is (behavior, not styling). Children over render props throughout (already the case, keep).
- `Glass` (`atoms.tsx:67-73`): restrict to floating surfaces that scroll over content (roster container, sheets, overlays). Receipt and tips cards migrate to plain surface-plus-hairline; this removes the stacked-translucency legibility bug.
- State stays lifted where it already is (`App` owns screen and records; Select owns picker and enroll stage). No new providers, no new global state.

## 8. Sleek track (opt-in only, no key, no calls made)

Not executed. If the user later wants a Sleek concept pass: create `SLEEK_API_KEY` via the device flow (`POST /api/v1/device/start` with `{"source": "opencode"}`, show verification URL plus user code, poll `/device/poll`), create one project per direction (e.g. `AuRA kiosk A`), send one message carrying the Sec 1 token system plus Sec 3 copy verbatim with `source: "opencode"`, poll run to `completed`, screenshot every created screen plus one combined shot into the project dir, then hand-translate (never paste generated HTML into the bench; rebuild with bench tokens and `Tactile` so native parity holds). Cost note per skill: trial credits cover roughly one run; sustained use needs Pro. Until the user asks, this track stays unstarted and no data leaves the machine.

## 9. File-by-file execution order (after approval)

1. `src/styles.css`: delete second `.welcome-*` block (`998-1148`, dead `.welcome-logo-wrap` at `1016`); add token/shape/type locks as comments; add tint-means-active rule; add reduced-motion, reduced-transparency, contrast gates; add `content-visibility` for rows; fix hardcoded light values. Verify `tsc --noEmit`.
2. `src/theme/tokens.ts`: document type scale plus `pressMs 100`, `screenFadeMs 150`; add `pressScale 0.97` (exists) semantics comment. No runtime change.
3. `src/components/atoms.tsx`: `Tactile` variants plus 100 ms pointer-down press plus focus ring; `BackButton` 44 px plus hit slop; `Glass` usage contract in comment. Keep `haptic`, ARIA, keyboard behavior.
4. `src/screens/WelcomeScreen.tsx`: Sec 3 copy plus Sec 4 layout; delete `fade-*` and delays (`30, 41, 62, 74, 80`); cap 480 px; Settings to quiet link.
5. `src/screens/ClassSelectScreen.tsx`: header rewrite, variant-based `ClassCard`, rendered `count` meta, Suggested chip, enroll-door breakpoint, casing fix, delay removal (`79-83, 96, 137, 275, 302`), single-pass counts.
6. `src/screens/HomeScreen.tsx`, `Hero`, `BiometricChoiceScreen.tsx`, `CaptureScreen.tsx`, `ResultScreens.tsx`, export, settings, sheets: Sec 3 copy, Sec 4 restyle, Sec 5 motion deletion, Sec 6 memo and lookup fixes. Capture em-dash strings replaced; face-load determinate.
7. Full pre-flight (Sec 10), then visual check at 390 px and 1280 px, light and dark.

Out of scope: native app, thresholds, SF2 shapes, PIN logic, importer logic, new deps, routes, brand rename, schema migration.

## 10. Combined pre-flight (all skills, must all pass)

- [ ] Design Read declared, dials 4/3/5 reasoned.
- [ ] One system only (bench tokens; no Fluent, Carbon, shadcn, or mixed icon set).
- [ ] Zero em-dashes in new strings; middle dot at most 1 per line (used zero).
- [ ] No banned copy words; portability test passes on every rewritten header.
- [ ] One theme at a time; tested light and dark; no mid-flow inversion.
- [ ] One accent locked; tint only on selected or active; resting tiles surface plus hairline.
- [ ] One radius system documented and followed; no serif; lucide only with standardized widths.
- [ ] Welcome hero: 4 elements max, subtext 20 words max, CTA one line, visible without scroll, capped top padding.
- [ ] Eyebrow budget: at most 1 across welcome plus select flow; sentence case elsewhere.
- [ ] No split-header, no zigzag triplet, no section repetition, no bento, no marquee, no sticky-stack, no scroll hijack, no scroll listener, no fake screenshot, no overlay pill on image, no version footer, no locale strip, no scroll cue, no decorative dot.
- [ ] Forms: label above, error below, no placeholder-as-label, AA placeholders, rings, helper and error text.
- [ ] Every CTA: AA contrast, one label per intent, action names its result and keeps that name through the flow.
- [ ] Motion: each remaining animation has a one-sentence reason; press 100 ms; no stagger; reduced-motion collapses to static; transparency and contrast fallbacks present.
- [ ] Perf: roster and enrollment lists memoized with primitive deps, single-pass counts, Set and Map lookups, `content-visibility` on rows, static JSX hoisted, storage reads cached, no barrel imports added.
- [ ] Composition: `ClassCard` variant prop, `Tactile` variants, `Glass` only over scrolled content, children composition, React 18 APIs only.
- [ ] Sleek: no external calls made without key; bench stays offline and dependency-free.
- [ ] `tsc --noEmit` clean; `rg animationDelay src` shows zero staggered list delays; `rg welcome-logo-wrap src` empty; single `.welcome-*` block; no files outside `ux-testbench` touched.
