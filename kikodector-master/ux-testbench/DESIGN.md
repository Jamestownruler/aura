# AuRA - Design System (Class Record)

Class Record is the AuRA visual world: the teacher's DepEd class record.
Blue-black ink on cool paper, red marking pen only for exceptions. One
accent, tint means selected, color is state.

Source of truth: `src/styles.css` (tokens + kit) and `src/components/ui/`
(controls). Reference render: `testthemes/index.html`.

## Color

Light: paper `#f6f8fb`, surface `#ffffff`, ink `#101828`, secondary
`#475467`, hairline `#d5dce6`, primary `#1d4ed8`, pressed `#1e3a8a`, tint
`#e8effd`, success `#137a36`, late `#ad4e08`, danger `#b42318`, hero
`#1e3a8a`.

Dark: background `#0b1120`, surface `#121a2a`, text `#f8fafc`, secondary
`#b4c0d3`, hairline `#2a364a`, primary `#7ca5ff` with ink `#0b1120` on it,
tint `#172a4d`, success `#4ade80`, late `#fbbf24`, danger `#f87171`, hero
`#132a5e`.

Rules:

- Tint means selected/active only, never a resting tile.
- Success/late/danger are states, never decoration.
- Filled controls pair a fill with its own "on" ink (`--on-primary`,
  `--on-danger`). Never white text on a light fill in dark mode.
- The QR code card is always pure white with black modules, in both themes.

## Type

One sans stack (system UI on the bench and native). Mono only for LRNs,
scores, timers and the clock, with tabular numerals.

11 caps label · 13 caption · 15 body · 17 lead · 22 title · 32 display
(Welcome wordmark may reach 40).

Tracking never below -0.04em. Body never takes negative tracking. Line
length under ~75ch.

## Space, shape, elevation

- Space: 4 / 8 / 12 / 16 / 24 / 32 / 48 (`--space-*`).
- Radius: 4 marks and chips, 6 controls and cards. Circles only for status
  dots, PIN dots and the result stamp.
- Elevation: surface + hairline at rest. Exactly one floating surface per
  screen (dialog/sheet) may cast `--shadow-sheet`.

## Motion

- Press: scale 0.97 in 100ms ease-out.
- Screen changes: opacity cross-fade, 150ms max.
- One authored completion moment: the result stamp fades in without bounce.
- No bounce, no slide, no stagger. Reduced motion keeps color/opacity state
  changes and drops movement.

## Components (`src/components/ui`)

`Button` (primary / secondary / quiet / danger; md 44px, lg 56px; action
layout with icon + title/subtitle) · `IconButton` (44px, ghost/outline/hero,
required label) · `SegmentedControl` · `ScreenHeader` · `ListRow` /
`ListStack` · `Card` / `Dialog` / `Sheet` · `Chip` / `StatusPill` ·
`TextField`.

Screens may lay out; they may not re-paint. No screen-local button styles,
colors, font sizes, radii or shadows.

Inspect every state at `?kit=1`.
