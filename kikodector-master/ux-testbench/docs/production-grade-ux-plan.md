# AuRA UX Testbench — Production-Grade UX Plan

**Scope:** `ux-testbench/` web mirror only. Native app (`kikodector-master/` Expo/RN) is untouched until the bench is approved.
**Goal:** kill the "AI slop" read — duplicate branding, generic onboarding copy, uniform tint-cards, uniform 16/24px radius + `shadow-raised` on everything, staggered `fade-in/fade-down` on every screen — and replace it with a deliberate, Apple-disciplined interface.
**Skill basis:** `apple-design` SKILL.md fully applied (§1–§17 + Quick Reference). `frontend-design`, `anti-ai-slop`, and `vercel/react-native` skills were requested but are **not present** (only `.agents/skills/apple-design/` exists; `emilkowalski/skills` has no such files; `vercel/skills --skill react-native` failed on git auth). Where those would apply, this plan substitutes their commonly-understood content: specific over generic copy, one idea per surface, real hierarchy, no decorative motion — all already covered by Apple §16 (Purpose, Simplicity, Craft, Familiarity, Wayfinding, specific labels).
**Verify:** `npx tsc --noEmit` + Vite visual check at `http://localhost:5173`.

---

## 1. Current state (what reads as slop, and why)

### 1.1 Global tokens & primitives — `src/theme/tokens.ts`, `src/components/atoms.tsx`, `src/styles.css`

| Signal | Location | Why it reads as slop |
|---|---|---|
| One press model for everything: `.tactile-inner { transition: transform 0.22s cubic-bezier(0.24,1.4,0.44,1) }` + `scale(0.97)` on `:active` only | `styles.css:125-130`, `atoms.tsx:40-65` (`Tactile`) | Violates Apple §1: feedback must land on **pointer-down within 100ms**. 220ms + overshoot bezier feels laggy/boingy on rows, and there is no `pointerdown` highlight — only `:active`. No `touch-action`, no hit-slop, no cancel-by-drag-away (§10). |
| Same tint tile everywhere: `var(--primary-tint)` behind welcome logo, feature icons, class icon-tiles, enroll icon, import hero icon, choice icons, lock button | `styles.css:374-379,430-434,452-456,587,739-743,867-875,905-916` | Tint stops meaning "selected" once it is also the default. Selected vs resting becomes indecipherable (§16 Craft: every value must be defensible). |
| Same radius + shadow on every CTA: 16/18/24px + `shadow-raised` on welcome primary, class selected, continue, action buttons, export, overlays | `styles.css:33-34,368,407-412,958-976` | No elevation hierarchy. Apple §12: bigger surfaces read thicker; small chips stay flat. Currently a 44px icon tile and a full-width CTA share the same shadow. |
| Staggered entrance on everything: `fade-in`/`fade-down` + inline `animationDelay` (`60/80/120/140+n*60ms`, capped `Math.min(index*30,300)`) | `WelcomeScreen.tsx:30,41,74,80`, `ClassSelectScreen.tsx:79-82,96,137`, `HomeScreen.tsx:105` | Apple §3–§4: motion must be interruptible, velocity-aware, and earned. These are fire-and-forget CSS keyframes on mount — they replay on every screen switch, can't be grabbed, and delay comprehension. Stagger on a 30-row roster is pure decoration. |
| Duplicate Welcome CSS block | `styles.css:844-991` vs `998-1148` (second block adds dead `.welcome-logo-wrap`) | Edit-accident duplication. Second block must be deleted; single source of truth kept. |
| Type: one tracking/leading for all sizes | `styles.css:227-229,358-360,877-889` | Violates Apple §15: display text needs negative tracking + tight leading (`-0.02em`/`1.05`); body needs ~0 tracking + 1.5 leading. Currently `.headline` (30px) and `.card-name` (24px) share `-1px/-0.5px` magic numbers, body copy has no scale. |
| No reduced-motion / transparency / contrast handling | `styles.css:100-120` (no `@media` blocks at all) | Violates Apple §14 outright. Vestibular risk + fails accessibility review. |
| Dark-mode legibility gaps | `:root[data-theme='dark']` `styles.css:38-50` | `--primary-tint` becomes translucent lavender over dark bg; `.brand-text.light` hardcodes `#16161f`; `.back-button` hardcodes white glass (invisible on dark). Never-stack-translucency rule (§12) currently broken in `Glass` + `roster-glass` + `result-card`. |

### 1.2 Welcome — `src/screens/WelcomeScreen.tsx`

Done right already: big AuRA + 48px fingerprint in 72px tile only, subtitle now "Automated Recognition Attendance", `welcomeShown` gating in `App.tsx:56-64` + `db.ts:67`.
Still sloppy:

- Three `feature-row`s repeat the same icon-tile + title/desc anatomy — tint tiles ×3 in a row.
- Copy is generic-feature-list ("Secure biometrics / Class lists on device / Instant audit") — could describe any attendance app. No DepEd specificity, no "what happens next" wayfinding (§16: Where am I? Where can I go? How do I get out?).
- `welcome-note` ("Demo mode — your data stays on this device") reuses the same `primary-tint` as the logo, so warning/info/brand all share one color.
- CTA stack: `Get started` + ghost `Settings` both full-width, same height/radius — equal visual weight for unequal importance (violates Simplicity: common path first, advanced one level deeper).
- `fade-down` hero + `fade-in` features/note/CTAs with 120/280/320ms delays = ~1s before the screen is fully legible. No content depends on it.

### 1.3 Class Select — `src/screens/ClassSelectScreen.tsx`

- Eyebrow `ATTENDANCE` + headline `Choose your class.` + subhead `Select the session you're checking in for.` — triple generic header. Says nothing about AM/PM batch, deadline, or roster size, which is the actual decision data.
- `Brand` at top + hero-less page: brand appears here, on Home hero, and on Result tops — no consistent chrome rule.
- Cards: `icon-tile` (tint) + `periodLabel` badge + class name + absolute `card-check`. Resting = white + `shadow-card`; selected = full `primary-tint` wash + `shadow-raised`. The whole card changes color on select — heavy, and tint-on-tint with the icon tile.
- `hint` (time-suggested period) is `opacity: 0.88` — dimming the *suggested* option is backwards.
- Footer: `selection-note` ("X selected" / "Select a class to continue") + full-width `Continue` that is `opacity: 0.25` when disabled. Disabled CTA with no explanation of *why* (empty roster? no selection?).
- Enroll door: dashed `enroll-new-card` flexes as a third card but caps at 320px; on narrow screens it wraps to a full-width slab and reads as a broken card.
- `NewClassFlow` import/review steps reuse `eyebrow/headline/subhead` + `Glass review-card` + `big-button` — fine structurally, but same animation + tint treatment as everything else.

### 1.4 Home / Hero / Roster — `src/screens/HomeScreen.tsx`, `src/components/Hero.tsx`

- Hero works (gradient flips regular→late, class chip, clock). Issues: `Brand` + two `hero-round` buttons + class chip crowd the topbar; `hero-title` "Take attendance." / "You are late." + subtitle duplicate the `ProgressClock` cutoff ("Late after 9:00 AM") — same fact in three places.
- Roster rows each carry `fade-down` with per-index delay — scrolling list animates on mount; `pop-in` on every `Logged` pill. Distracting in a 30-learner kiosk list.
- `BiometricButton` + `ExportButton` share identical 64px anatomy (icon tile + title + subtitle + tint/chip bg). Export (secondary, destructive-adjacent) has equal weight to the primary check-in path.
- `ModePicker` floats bottom-left over scroll content (absolute) with no scrim discipline; `DemoFab` overlaps it on small screens.

### 1.5 Biometric / Capture / Result / Export / Settings / Sheets

- `BiometricChoiceScreen`: two identical `Glass choice-card`s; Face has a 1200ms simulated load with only a text swap ("Loading face model…") — no progress, no pointer-down feedback, dead-feeling wait (§1).
- `CaptureScreen`: status copy lives in `recognition-status-box` (opaque card under a live camera) instead of a translucent material over the feed (§12); tracking rings/bands OK but transitions are CSS-only, not spring-driven.
- `ResultScreens`: `pop-in` circle + sparkle + eyebrow caps + `Glass result-card` + full-width `done-button` — celebratory pattern identical for success and failure except hue. Error tips card reuses `Glass` + `danger-tint` icon, same anatomy as every other card.
- `ExportScreen` / `SettingsScreen` / `DemoSheet`: structurally sound, visually same cards/chips/segmented controls as the rest of the app. No per-screen typographic or material distinction.

---

## 2. Boundary analysis

### 2.1 What must NOT change (native parity + data contracts)

- `App.tsx` state machine: `welcome → select → home → biometric → capture → success/error → export/settings`. No new screens, no reordering, no skipped picker (remembered class is pre-highlight only — `App.tsx:56-64`, `ClassSelectScreen.tsx:27-32`).
- Data semantics in `src/data/db.ts`: students keyed by LRN with template-presence merge, attendance keyed `(lrn, school_date, section)` latest-wins, settings blob incl. `welcomeShown`/`lastSection`. Seed classes `am: 10-Betelgeuse`, `pm: 10-Gumamela`.
- Biometric decision tree + thresholds (`tokens.ts:15-24`), 6s auto-return (`AUTO_RETURN_SECONDS`), SF2 daily/monthly export shapes, PIN gate flow, enrollment session importer.
- Bench must stay dependency-free (no framer-motion install without approval) — springs are hand-rolled via `requestAnimationFrame` or CSS `transform/opacity` only.

### 2.2 Where the bench is free to diverge (visual layer only)

- All of `styles.css` presentation, copy strings in `WelcomeScreen`/`ClassSelectScreen`/`HomeScreen`/`BiometricChoiceScreen`/`ResultScreens`, and the `Tactile`/`Glass`/`Brand`/`BackButton` implementations — provided ARIA roles, keyboard focus, and tap targets (≥44px) are preserved or improved.
- Motion system: free to delete staggered entrances, shorten/replace transitions, add `prefers-reduced-motion` paths.

### 2.3 Interface proposal constraints (from apple-design)

- §1 Response: every press highlights on `pointerdown`, ≤100ms, `scale(0.97)`.
- §2/§5/§6 1:1 tracking + velocity handoff + momentum projection: applies to `DemoSheet` sliders/sheet drag only (only genuinely gesture-driven surfaces). Everything else uses instant state + cross-fade.
- §3 Interruptibility: no input lockouts during transitions; animate from presentation value; no fixed-duration keyframes on interactive elements.
- §7 Spatial consistency: enter/exit along the same path; sheets anchor from their trigger.
- §12 Materials: translucent chrome only where content scrolls underneath (Hero topbar, roster header, demo sheet); never stack translucency; context-aware shadow.
- §14 Reduced motion/transparency/contrast: first-class, tested.
- §15 Type: size-specific tracking/leading scale, system font stack kept.
- §16 Foundations: specific labels, wayfinding on every screen, common path first.

---

## 3. Interface proposal (production-grade pass)

### 3.1 Typography scale (single source, §15)

Add to `styles.css` + document in `tokens.ts` comment:

| Token | Size / Weight / Leading / Tracking | Use |
|---|---|---|
| `.display` | 34px / 800 / 1.05 / `-0.022em` | Welcome `AuRA` only |
| `.headline` | 28–30px / 800 / 1.08 / `-0.02em` | One per screen max (Class Select, Biometric title) |
| `.title-3` | 20–22px / 700 / 1.15 / `-0.015em` | Card names, dialog titles |
| `.body` | 15–17px / 400–500 / 1.5 / `0` | Descriptions, subtitles |
| `.footnote` | 13px / 500 / 1.4 / `+0.01em` | Hints, notes, selection-note |
| `.caption-caps` | 11px / 700 / 1.3 / `+0.12em`, uppercase | Eyebrows, badges, kickers (replaces current `1.1–1.5px` soup) |

Rules: headings tighten as they grow; body never takes negative tracking; all spacing around type in `rem` so Dynamic-Type-like scaling doesn't break layout; keep system stack (`-apple-system, SF Pro Text, Segoe UI…`), add `font-optical-sizing: auto`.

### 3.2 Spacing / radius / shadow system (§12, Craft)

- Spacing base 4px; screen gutter 16px phone / 24px ≥720px; section gaps 24px; card padding 16–20px. Cap columns: select 860px (keep), welcome 480px (new — currently full-bleed, reads lost on desktop).
- Radius: pills 999px (chips, pills, dots); controls 14–16px (buttons, inputs, keycaps); cards 20–24px (class cards, sheets, overlays). One value per role — no more 13/14/16/18/20/22/24 mix for the same job.
- Shadow: `shadow-settled` (rows at rest), `shadow-card` (cards at rest), `shadow-raised` **only** for the single primary CTA per screen + dragged sheet + overlay. Selected class card uses a 2px `primary` ring + tint wash, *not* a bigger shadow.

### 3.3 Press physics (§1 + §10)

- `Tactile`: highlight on `pointerdown` (not click), `transform: scale(0.97); transition: transform 100ms ease-out` on the pressed element itself (drop the 220ms bouncy `.tactile-inner` transition). Add `touch-action: manipulation`, visible `:focus-visible` ring, 10px hit-slop on icon-only buttons (`BackButton`, `hero-round`), allow cancel-by-drag-away (native button behavior — do not suppress).
- `haptic.select()` stays on commit (`onClick`); add `onPointerDown` visual only — no double-haptic.
- Demo sliders/sheet: pointer-capture 1:1 drag, velocity history, spring settle `damping 1.0 / response 0.3–0.4` (critically damped, no bounce — Quick Reference default). Bounce (`damping ~0.8`) is **banned** except flick-released sheet.

### 3.4 Kill generic tint cards; give each surface one job

- Tint (`primary-tint`) means **selected / active** and nothing else. Resting icon tiles become `--surface` + hairline border + `--text-secondary` icon.
- Welcome: logo tile keeps tint (brand mark); feature rows go icon-less or hairline tiles — no three tint tiles in a column.
- `welcome-note` becomes a hairline info row (`text-secondary`, spreadsheet icon), not a tint banner — tint is not an "info" color.
- Class cards: resting = surface + hairline; selected = tint wash + 2px primary ring + check badge. Delete `hint { opacity: 0.88 }` — suggested period gets a `Suggested` caption chip instead of dimming.
- Choice cards (`Face`/`Palm`): resting surface cards; the *recommended/available* option (template present) gets the check treatment; unavailable (no template → manual fallback per `App.tsx:193-199`) is explicitly labeled "No template — manual check-in" instead of looking identical.

### 3.5 Specific labels + wayfinding (§16)

Every screen answers: Where am I? Where can I go? What's there? How do I get out?

| Screen | Now (generic) | Proposed (specific) |
|---|---|---|
| Welcome eyebrow/title | (none) / `AuRA` / `Automated Recognition Attendance` | Keep title. Subtitle → `Face + palm check-in for your DepEd class` + step line `1 · Pick your class → 2 · Find your name → 3 · Scan` |
| Welcome features | Secure biometrics / Class lists on device / Instant audit | `Your face or palm is your ID` / `Works offline — lists stay on this device` / `SF2-ready export when you need it` (each names the mechanism, not the category) |
| Class Select header | `ATTENDANCE / Choose your class. / Select the session…` | `CHECK-IN / Which class is taking attendance? / Morning and afternoon batches keep separate records.` + per-card meta `N learners · Late after 9:00 AM` |
| Home roster header | `Select student / Scroll the list… / N students` | `Find your name / N learners · T checked in` (live counts — data the kiosk actually needs) |
| Biometric | `Choose how you want to check in.` | `{Name} · {Class} — how do you want to check in?` + per-option availability (`Face template saved` / `No palm template — manual check-in`) |
| Capture CTA | (generic capture) | `Hold still — scanning {face/palm} for {FirstName}` + explicit `Use manual check-in instead` escape |
| Results | `ATTENDANCE RECORDED / You're checked in.` | Keep, but subtitle names the mechanism + time: `Face match 0.83 · 8:42 AM · 10-Betelgeuse` (audit data, not "attendance confirmed") |
| Export | (keep structure) | Title names the class + month: `10-Betelgeuse · March 2026` |

Back behavior: Welcome has no back (first screen — correct); Class Select has no back (root of flow — correct, state it in code comment); every deeper screen keeps its existing `BackButton`/header title.

### 3.6 Motion discipline (§3–§4, §7–§9)

- **Delete** staggered `fade-in/fade-down` + `animationDelay` on Welcome, Class Select, Roster rows, `Logged` pills. Screens appear instantly (opacity cross-fade ≤150ms only where it aids comprehension, e.g. screen switch).
- Keep `pop-in` **only** for the result circle (single moment of completion feedback — §13 Utility) and drop it from pills/badges/alerts.
- Sheet/overlay (`DemoSheet`, `Alert`, import preview): enter/exit along the same vertical path, anchored to trigger; animate `transform + opacity` (compositor only), blur radius materializes with scale (§12 "Materialize, don't just fade").
- Sliders: 1:1 pointer tracking, rubber-band past min/max (§9), release velocity handed to spring (§5), snap target chosen by momentum projection (§6, `d ≈ 0.998`).
- No `transition: all`; no animating `box-shadow/background` on press (paint cost — §11).

### 3.7 Accessibility: reduced motion, transparency, contrast (§14)

```css
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: 0.01ms !important; transition-duration: 0.01ms !important; }
  .sheet, .demo-sheet, .overlay-card { transform: none !important; }
}
@media (prefers-reduced-transparency: reduce) {
  .glass, .toolbar, .hero-topbar { background: var(--surface); backdrop-filter: none; -webkit-backdrop-filter: none; }
}
@media (prefers-contrast: more) {
  .glass, .class-card, .choice-card { border: 2px solid var(--text); }
}
```

Plus: no full-viewport looping backgrounds (none exist — keep it that way), no brightness jumps on theme toggle (fade 150ms), focus order = visual order, `aria-live="polite"` kept on `selection-note`/status, `aria-pressed` on `Tactile` select rows (already present — keep).

### 3.8 Dark-mode check

- Audit every hardcoded light value: `.back-button` white glass, `.brand-text.light #16161f`, `.format-option` black border, `.preview-chip` surface/border. Replace with variables.
- Dark `primary-tint` (`rgba(110,110,232,0.22)`) over dark `surface` (#16161f) must keep ≥4.5:1 for `primary` text on tint — verify visually; fall back to solid `rgba(110,110,232,0.32)` + white text if it fails.
- Translucent `Glass` over busy camera feed (Capture status) gets scrim treatment in dark: `rgba(11,11,18,0.6)` + blur, never light-on-light.

---

## 4. File-by-file edit plan

> Order matters: tokens → primitives → screens → sheets. Each step is independently verifiable with `tsc --noEmit`.

### Step 0 — Dedup Welcome CSS (5 min, zero risk)
**`src/styles.css:844-1148`** — delete the second `.welcome-*` block (`998-1148`, the one containing dead `.welcome-logo-wrap`), keep the first (`849-991`). Add correct section header (single backslash line). Verify: `rg "welcome-logo-wrap" src/` returns nothing.

### Step 1 — Tokens + type scale
**`src/theme/tokens.ts`** — add documented `Type` scale comment (sizes/leading/tracking table from §3.1) and `Motion.pressScale = 0.97`, `pressMs = 100`, `screenFadeMs = 150` constants. No runtime change.
**`src/styles.css:7-50`** — add `--tint-ring`, `--scrim`, `--focus-ring` variables (light + dark values); add `.display/.headline/.title-3/.body/.footnote/.caption-caps` classes; fix `.brand-text.light` to use `var(--text)`.

### Step 2 — Press physics + reduced-motion (touches every screen at once)
**`src/components/atoms.tsx` (`Tactile`, `BackButton`)** —
- `Tactile`: add `onPointerDown` highlight class (scale 0.97 via CSS `:active` with 100ms transition — no JS state needed), `touch-action: manipulation`, keep `haptic.select()` on click only, forward `disabled` + `aria-pressed` unchanged.
- `BackButton`/`hero-round`/`demo-fab`: 44px targets, 10px hit-slop via `::after` padding, `:focus-visible` ring.
**`src/styles.css:100-131`** — replace `.tactile-inner` 220ms bouncy transition with `transform 100ms ease-out` on `:active scale(0.97)`; add the three `@media` blocks from §3.7; delete `fadeInDown` keyframe usage on rows (keep keyframe for result circle only if still referenced, else delete).

### Step 3 — Welcome (the "Perfect"-to-production pass)
**`src/screens/WelcomeScreen.tsx`** —
- Cap column: wrap in `.welcome-inner { max-width: 480px; margin: 0 auto; width: 100% }`.
- Subtitle → `Face + palm check-in for your DepEd class`; add ordered step line (`Pick your class → Find your name → Scan`) as `.footnote`.
- Feature rows: drop tint tiles → hairline tiles (or bare icons `Shield/Users/Check` at `text-secondary`), titles/descs from §3.5.
- Note: tint banner → hairline footnote row.
- CTAs: primary `Get started` keeps `shadow-raised`; `Settings` becomes a text `link-press` under it (common path first, advanced one level deeper).
- Delete all `fade-*` classes + `animationDelay` inline styles.
**`src/styles.css` Welcome block** — implement above; `.welcome-scroll` gets `align-items: center`.

### Step 4 — Class Select (highest-value screen)
**`src/screens/ClassSelectScreen.tsx`** —
- Header copy from §3.5; eyebrow `CHECK-IN`; subhead names the batch separation.
- `ClassCard`: add meta line `{count} learners · Late after {9:00 AM / 12:40 PM}` (data already available: `getStudentsForSection(record.id).length` + `record.mode`); replace `hint` dimming with `Suggested` caption chip when `isHint`; selected = ring + wash (CSS), check badge kept, `pop-in` removed.
- Footer: `selection-note` → `{Class} · {N} learners — Continue to find your name` / `Pick a class to continue`; disabled `Continue` gets `aria-disabled` + `title` reason.
- Enroll door: on wrap (`<560px`) it becomes a full-width dashed row (icon left, `Enroll new class` + `Import an E-Class Record (.xlsx)` subtitle) instead of a capped slab — one media query.
- Delete `fade-down` + delays on header/cards/door; `NewClassFlow` keeps structure, drops its `fade-down`s.
**`src/styles.css` Select block (`355-414`)** — ring style (`.class-card.selected { box-shadow: inset 0 0 0 2px var(--primary); background: var(--primary-tint) }`), resting hairline border, `Suggested` chip, enroll-door breakpoint.

### Step 5 — Home / Hero / Roster
**`src/components/Hero.tsx`** — topbar: `Brand` + class chip left, settings + theme right (keep); bottom: title/subtitle deduped — title carries state (`Take attendance.` / `You are late.`), subtitle carries *one* deadline fact, clock keeps time + cutoff (remove the third copy). No motion change (hero is static — correct).
**`src/screens/HomeScreen.tsx`** — roster header copy from §3.5 with live `{N} learners · {T} checked in`; delete per-row `fade-down` + `pop-in`; `BiometricButton` keeps `action-bg-primary` + `shadow-raised` (the one primary per screen), `ExportButton` demoted to hairline secondary row (icon `text-secondary`, no chip bg); `ModePicker`/`DemoFab` overlap fixed with safe-area padding (no absolute stacking under 360px width).

### Step 6 — Biometric / Capture / Results
**`src/screens/BiometricChoiceScreen.tsx`** — header `Check in as {Name}` + sub `{Class}`; cards show availability (`Face template saved` vs `No palm template — manual check-in` using `student.hasFace/hasPalm`); Face 1200ms load gets determinate feedback (spinner + `aria-busy`, button stays pressed-state) instead of text swap.
**`src/screens/CaptureScreen.tsx`** — status box → translucent material pinned over the camera feed bottom (`backdrop-filter: blur(20px) saturate(180%)`, bright top edge per §12 snippet); CTA copy names the learner + method + escape link; tracking overlay transitions stay `transform/opacity` only.
**`src/screens/ResultScreens.tsx`** — keep `pop-in` on the circle only; subtitle → `{Method} match {score} · {time} · {class}`; error tips card → hairline (not `Glass`); buttons unchanged (they're correct: primary + escape + countdown).

### Step 7 — Export / Settings / DemoSheet / Alert / PinGate
No structural change. Restyle to the new card/chip/button roles (surface + hairline resting, tint = active only), delete stray `fade-in`s, verify dark-mode variables. `DemoSheet` sliders get the §3.3 pointer-capture + spring treatment (only new JS in the plan — ~60 lines in `DemoSheet.tsx`).

### Explicitly out of scope
New screens, navigation reorder, threshold/decision-tree tuning, SF2 shape changes, native RN port, new dependencies, light/dark theme toggle behavior change.

---

## 5. Acceptance checklist

- [ ] `npx tsc --noEmit` exits 0.
- [ ] `rg "animationDelay" src/` returns only result-circle + demo-sheet sheet-enter (zero staggered list delays).
- [ ] `rg "welcome-logo-wrap" src/` returns nothing; single `.welcome-*` block in `styles.css`.
- [ ] `rg "primary-tint" src/styles.css` — every hit is a *selected/active/brand* state, none is a resting tile (manual review).
- [ ] Press: every button highlights on pointer-down, `scale(0.97) / 100ms`, visible focus ring, ≥44px targets.
- [ ] Visual pass at `http://localhost:5173` (phone 390px + desktop 1280px, light + dark): Welcome → Select → Home → Biometric → Capture → Success/Error → Export → Settings; no duplicate brand, no generic triple-header, roster counts live, selected card = ring + wash.
- [ ] Reduced motion: with `prefers-reduced-motion: reduce` emulated, no slides/springs/parallax — cross-fades/static only; transparency/contrast modes degrade per §3.7.
- [ ] Dark mode: no white-glass-on-dark, no hardcoded `#16161f` text, tint text contrast ≥4.5:1.
- [ ] Wayfinding: every screen states where you are, where you can go, and how to get out (back/header/escape verified per screen).
- [ ] No new runtime deps in `package.json`; no native-app files touched (`git status` shows `ux-testbench/` only).

---

## 6. Rollout order (small, verifiable slices)

1. Step 0 (dedup) → `tsc` → commit.
2. Steps 1–2 (tokens, press, reduced-motion) → `tsc` + click-feel check → commit.
3. Step 3 (Welcome) → visual check → commit.
4. Step 4 (Class Select) → visual check → commit.
5. Steps 5–6 (Home/Hero/Biometric/Capture/Results) → visual check → commit.
6. Step 7 (Export/Settings/Sheets) → full acceptance checklist → done; native port only after bench sign-off.
