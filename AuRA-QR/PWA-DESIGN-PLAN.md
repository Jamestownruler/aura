# AuRA QR — the phone app's design plan

A redesign of the student PWA so it reads as **the same product** as the kiosk
app, rather than as a separate utility that happens to speak the same protocol.

Status: **plan.** Nothing here is built yet.

---

## 1. The brief, in the subject's terms

**What this is.** A phone that proves a student is present at a door, using a
secret shared with a kiosk. Its world is narrow and specific: a QR code, a
camera, four digits that change every minute, and a screen held up at arm's
length in a queue.

**Who it is for.** A student, roughly 8 to 18, holding their own phone, who
wants this over with in five seconds and does not want to read anything.

**Its one job.** Be the thing you point at the kiosk — and, when a camera
cannot read a screen, be the thing you read aloud instead.

**The job of the kiosk app** (for contrast): choose a learner, verify them,
record it, get out of the way of the next person.

That contrast is the whole design problem. The kiosk is a **console**: a wide
surface, deliberate, operated by one adult. The phone is a **token**: a narrow
surface, incidental, operated in a hurry. They should be recognisably the same
product and behave nothing alike.

---

## 2. What the PWA is now, and why it is not this product yet

It works. That is the good part, and it should not be disturbed. But it was
built to a different palette and a different structure, and it reads as a
different app:

| | PWA today | Kiosk app |
|---|---|---|
| Ground | deep navy `#0b1020` | Aurora indigo on cool near-white `#F6F6FA` |
| Accent | green `#35d07f` | indigo `#5B5BD6` |
| Ink | `#eef2ff` | `#16161F` |
| Structure | centred boxes and pills | left-aligned column, hairline rules |
| Buttons | full-width pills, green fill | one 52px primary, radius 16, quiet links |
| Type | system sans + system mono | system sans + **JetBrains Mono** |
| Focus | centred, boxed | flush-left, ruled |

Two products, one protocol. And a specific tell: the PWA's green accent and
the kiosk's indigo accent are *different brands*, not two shades of one.

The deep navy was a reasonable choice for a standalone app in isolation. It is
the wrong choice here, because the app that students meet first is the kiosk,
and the kiosk is not navy.

### 2.1 The icons are off-system too

Checked while writing this, and it changes the scope slightly.

The kiosk's launcher icon is a **glossy white "A" on azure `#399DFC`**, over a
faint grid. That blue is not in the Aurora palette at all — it is a different
brand from the one the app's own interface is built on, and the gloss
contradicts the "one light source, no heavy shadows" rule the theme file
states. The PWA's icon is a white finder pattern on navy, which is correct in
form but wrong in colour.

So the icons cannot simply be matched to each other; they both have to come
onto the system. **Same treatment, sibling marks:** flat, no gloss, no
gradient, Aurora ground, white mark, the same grid and the same optical
weight. The kiosk keeps the "A" (it is the AuRA mark, and it is what the
splash already shows). The PWA takes the finder pattern (it is what the app
is for). Two icons that a student would accept as belonging to one thing.


---

## 3. The direction

### 3.1 The one idea

**Two surfaces: light chrome, dark stage.**

The main app already draws this distinction. Its theme file names
`stage: #0B0B12` and calls it the *"camera / immersive dark stage"* — a
separate, darker surface reserved for the moment the camera is live. The kiosk
uses it for capture. The PWA should use it for the same reason, because the
reason is physical: a viewfinder must be dark or the student is reading their
own screen back at themselves.

So the PWA becomes **light by default, like the kiosk** — and goes **dark
exactly when the camera opens**, like the kiosk does. Not a theme toggle. A
stage.

This is the concept the whole plan hangs on. It is not a reskin: it is the
app's two modes made visible, and it is inherited from the sibling app rather
than invented.

### 3.2 Colour

The PWA adopts the kiosk's role names and its exact values, so the two
codebases read as one. Light is the default; `prefers-color-scheme: dark`
gives the same roles their dark values; the stage is dark in both.

| Role | Light | Dark | Stage |
|---|---|---|---|
| `--bg` | `#F6F6FA` | `#0B0B12` | `#0B0B12` |
| `--surface` | `#FFFFFF` | `#16161F` | `#16161F` |
| `--hairline` | `#E4E4EF` | `#3A3A4A` | `#3A3A4A` |
| `--ink` | `#16161F` | `#FFFFFF` | `#FFFFFF` |
| `--muted` | `#77778C` | `#C9C9D9` | `#C9C9D9` |
| `--primary` | `#5B5BD6` | `#6E6EE8` | `#6E6EE8` |
| `--primary-pressed` | `#4A4AC2` | `#5B5BD6` | `#5B5BD6` |
| `--tint` | `#EDEDFC` | `rgba(110,110,232,.32)` | `rgba(110,110,232,.32)` |
| `--ring` | `#5B5BD6` | `#8F8FF0` | `#8F8FF0` |
| `--ok` | `#16A34A` | `#16A34A` | `#16A34A` |
| `--warn` | `#D97706` | `#D97706` | `#D97706` |
| `--bad` | `#DC2626` | `#DC2626` | `#DC2626` |
| `--glass` | `rgba(255,255,255,.72)` | `rgba(22,22,31,.72)` | — |

**Where the green went.** The current `#35d07f` is dropped. Green in the
kiosk means *verified* and nothing else — `success: #16A34A`. A green accent
used for "the app's colour" would dilute the one job green has. The PWA's
brand colour becomes indigo, and green is spent only on a successful check-in.

**Radii and spacing** are taken unchanged: `10 / 14 / 18 / 24 / pill`, and
`4 / 8 / 12 / 16 / 24 / 32`.

**One shadow recipe**, from the kiosk: `rgba(22,22,31,.07)`, offset `-2,10`,
radius `24` — a single top-left key light. No second shadow, no glow.

### 3.3 Type

Two families, and the split is the same split the kiosk makes.

**Prose: the platform's own sans.** The kiosk uses the system stack and no
serif, and says so in its theme file. The PWA should match — and there is a
concrete reason beyond consistency: **the kiosk is running on that same
phone.** If the phone's prose were a webfont and the kiosk's prose were the
platform font, the two halves of one moment would not look like each other.
Matching means matching the platform.

*(Rejected: a distinctive webfont for the PWA's prose. It would have made the
PWA more "designed" on its own and less like the product on the device.)*

**Marks, digits and code: JetBrains Mono, self-hosted.** The kiosk loads
JetBrains Mono for exactly these things — the `AURA` splash mark, the keypad
digits, mono data labels. The PWA's four-digit code is the same category of
object as the kiosk's keypad: a number a human reads and transcribes. It
should be the same typeface, in the same weights.

Self-hosted, not a CDN — see §7. Two weights, subset to the characters the
app actually uses, as `.woff2`:

| Weight | Subset woff2 | Used for |
|---|---|---|
| Regular (400) | **15.2 KB** | the answer code as text, LRN, labels |
| ExtraBold (800) | **15.3 KB** | the `AuRA QR` mark, the four digits |

**30 KB to close the gap between the two halves of the product.** On a 415 KB
app that is 7%, and it is the difference between the phone's number looking
like the kiosk's keypad and looking like a different system.

**Type scale** — the kiosk's, exactly:

| Role | Size / weight / tracking | Use |
|---|---|---|
| display | 30 / 800 / −1 | the four digits (the hero) |
| title | 20 / 700 / −0.4 | screen titles ("Show this to the tablet") |
| headline | 17 / 700 / −0.3 | section headings, the student's name |
| body | 15 / 400 | prose |
| caption | 13 / 500 | supporting lines, hints |
| micro | 11 / 600 | the small label above the number |

The kiosk's `Type` tokens say *"Body never takes negative tracking"* and
*"uppercase only inside the eyebrow budget"*. The PWA inherits both. There is
exactly one uppercase label in the whole app — the small one above the number
— and it is a label, not decoration.

### 3.4 Layout

**Flush left. Never centred except for the number.**

The kiosk's hero is `alignItems: 'flex-start'`. Its lists are hairline-ruled
rows. The PWA currently centres everything, which is the single biggest
structural tell that it is a different product.

- A **narrow column**: 100% width with 20px gutters on a phone, max 420px
  inside it. The kiosk's welcome column is 480px; the PWA is the same idea on
  a narrower surface.
- **Hairline rules instead of boxes.** The kiosk's list grammar is a 1px
  `--hairline` top and bottom with 12px of vertical padding. The PWA's
  `.panel` boxes become ruled sections.
- **One primary button per screen.** 52px tall, radius 16, `--primary` fill,
  16/700 label. Everything else is a **quiet link**: 44px tall, 15/600,
  `--muted`.
- **A 40×40 icon tile**, radius 14, `--surface` fill with a `--hairline`
  border — the kiosk's exact tile.

### 3.5 Motion

The kiosk's rules, unchanged: press scale `0.97`, highlight within `100ms`,
release on a spring, screen switches cross-fade within `150ms`, **no staggered
entrances**.

**The one moving element is the countdown rule** — and it moves because it
means something: it is how long the number is good for. A 1px `--hairline`
that depletes over sixty seconds, in `--primary`, with the digits swapping
when it runs out. No fat progress bar, no pulse, no glow.

Everything else is still.

---

## 4. The screens

### 4.1 Not enrolled

The subject's most characteristic thing, used as the hero: the **QR finder
pattern** — three corner squares. The kiosk's welcome hero is a 72×72 tile with
a fingerprint in `--tint`; this is the same tile with the thing this app is
about, drawn in the same way. The launcher icon is the same mark, in the same
treatment as the kiosk's, so the two icons are siblings rather than
coincidences.

```
┌────────────────────────────────┐
│ AuRA QR                Settings │  mono mark, quiet link
├────────────────────────────────┤
│                                │
│   ┌──────────┐                  │
│   │ ▛▀▀▛     │  Not enrolled    │  72px finder-pattern tile, --tint
│   │ ▌   ▌     │                  │
│   │ ▌   ▙     │                  │
│   └──────────┘                  │
│                                │
│   Scan the code your teacher    │
│   shows you.                    │
│                                │
│   ┌──────────────────────────┐  │
│   │    Scan enrolment code   │  │  primary, 52px, radius 16
│   └──────────────────────────┘  │
└────────────────────────────────┘
```

The badge pill in the header goes. The screen already says "Not enrolled" in
a 17px headline; a pill saying the same thing above it is a label that
earns nothing.

### 4.2 Enrolled — the number is the hero

This is the memorable element, and it earns the boldness: four digits in
JetBrains Mono ExtraBold at 30px, in four hairline-framed boxes, with the
depleting rule beneath.

```
┌────────────────────────────────┐
│ AuRA QR               Settings │
├────────────────────────────────┤
│                                │
│   Type this at the kiosk       │  micro, uppercase, --muted
│                                │
│   ┌──┐ ┌──┐ ┌──┐ ┌──┐          │
│   │28│ │75│ │13│ │04│          │  mono 800, hairline boxes
│   └──┘ └──┘ └──┘ └──┘          │
│   ├───────────────┴──────────┤  the depleting rule, --primary
│                                │
│   Changes every minute.        │  caption, --muted
│   One use only.                │
│                                │
│   ───────────────────────────  │  hairline rule
│   Test, Dummy                  │  headline 17/700
│   LRN 999999999999             │  caption, --muted
│   ───────────────────────────  │
│                                │
│   ┌──────────────────────────┐  │
│   │     Scan tablet code     │  │  primary
│   └──────────────────────────┘  │
└────────────────────────────────┘
```

The digits sit in **hairline boxes**, not filled tiles — the number has to be
legible at arm's length, and a filled box behind a glyph costs contrast for no
gain. The boxes are `--surface` with a 1px `--hairline` border, and the
selected box takes the `--tint` wash plus a `--ring` border, which is the
kiosk's exact rule: *tint means selected, never a resting tile*.

The student list row is a hairline-ruled row, matching the kiosk's list
grammar, and tapping it selects them (it does not open the camera — that
change is already in).

### 4.3 Scanning — the stage

Dark, always. The camera fills the screen, and the reticle is **three corner
brackets** rather than the rounded rectangle every scanner app uses — the
finder pattern again, in `--primary`, and it tells the student exactly where
to put the code.

```
┌────────────────────────────────┐
│ ░░░░░░ camera ░░░░░░░░░░░░░░░░ │
│ ░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░ │
│ ░░░░░░┌──────────┐░░░░░░░░░░░░ │
│ ░░░░░░│          │░░░░░░░░░░░░ │  three corner brackets
│ ░░░░░░│          │░░░░░░░░░░░░ │  in --primary
│ ░░░░░░└──────────┘░░░░░░░░░░░░ │
│ ░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░ │
│ ┌────────────────────────────────┐│
│ │   Hold steady over the code.  ││  hairline-topped strip, --surface
│ └────────────────────────────────┘│
└────────────────────────────────┘
```

The hint strip is a `--surface` band with a hairline top, sitting at the bottom
of the stage — not a floating translucent pill.

### 4.4 Result — the answer to show back

```
┌────────────────────────────────┐
│ AuRA QR               Settings │
├────────────────────────────────┤
│                                │
│        ┌──────────────┐        │
│        │  ▓▓▓▓▓▓▓▓▓  │        │  the answer QR, on white
│        │  ▓▓▓    ▓▓▓  │        │  (it must stay on white)
│        │  ▓▓▓▓▓▓▓▓▓  │        │
│        └──────────────┘        │
│                                │
│   Show this to the tablet      │  title 20/700
│                                │
│   ┌──────────────────────────┐  │
│   │           Done           │  │  primary
│   └──────────────────────────┘  │
└────────────────────────────────┘
```

The QR canvas keeps its own white card with a hairline border. It is the one
place a QR must not be tinted.

### 4.5 Settings

Hairline-ruled rows, not a stack of buttons:

```
   Settings
   1 enrolment on this device
   ───────────────────────────
   Re-enrol (replace my code)      →  quiet link, --primary
   Forget this phone                →  quiet link, --bad
   Back                             →  quiet link, --muted
```

The destructive action is a quiet link in `--bad`, not a filled red button.
A filled red button in the middle of a screen is an accident waiting to
happen, and this one removes someone's key.

---

## 5. Copy

Words are design content. Each line does one job, and the vocabulary is the
same from screen to screen — the button says "Scan enrolment code" and the
screen it opens says "Not enrolled", so a student learns the two halves
belong together.

| Screen | Line | Notes |
|---|---|---|
| Unenrolled | "Not enrolled" | 17/700 headline. The empty state, named. |
| | "Scan the code your teacher shows you." | 15/400, one sentence, present tense. |
| | "Scan enrolment code" | The action, named exactly as the button. |
| Enrolled | "Type this at the kiosk" | The micro label. Says where the number goes, not what it is. |
| | "Changes every minute." / "One use only." | Two facts, no sentence. The second is the one that matters. |
| | "Scan tablet code" | "Tablet" is what the student sees the code on. |
| Result | "Show this to the tablet" | 20/700. Exactly what to do next. |
| | "Done" | |
| Failure | "That code is not right. 3 tries left." | Says what happened, then what is left. No apology. |
| | "That code has already been used. Read the new one." | The code was right; the world moved. |
| | "Locked for 42s. Wait, then try again." | |
| | "Too many wrong codes. Wait a moment. If this keeps happening, ask your teacher to set your phone up again." | The only long line in the app, and it is the one that tells the student what to do. |

**Removed:** the "Not enrolled" status badge, the "Or type this number at the
kiosk" label (the micro label says it better), and "Changes every minute. One
use only." as a separate hint line (it is two facts, so it is two lines).

---

## 6. Review pass — what I changed after checking for the default

Running the plan against the brief, three things read like the generic
version of this app rather than a choice made for it.

**1. The reticle was a rounded rectangle.** Every scanner app has one. It is
the single most templated object in the category. Changed to the QR finder
pattern's three corner brackets — the subject's own geometry, and it happens to
be the most accurate reticle there is, because the code the student is
pointing at has corners in exactly those places.

**2. The countdown was a fat green progress bar.** Also a default, and worse,
it spent green — the one colour that means *verified* in this product — on
meaning *time remaining*. Changed to a 1px hairline rule that depletes, in
`--primary`. It now matches the kiosk's hairline grammar and the green means
only what it should.

**3. The four digits sat in filled tiles.** I had the boxes filled with
`--tint`, which is the SaaS-card reflex: give the important thing a chip.
It also puts a wash behind a glyph that has to be read at arm's length.
Changed to `--surface` with a hairline border, and a `--tint` wash plus
`--ring` only on the box that is *selected* — which is the kiosk's own rule
about what tint means.

I also considered, and rejected: a hero "live" QR animation on the unenrolled
screen (the code does not exist yet, so there is nothing true to animate); a
gradient in the number's glow (a gradient has no meaning here, and the kiosk
has none); and a second typeface for the prose (see §3.3).

**One accessory too many.** The settings screen originally had a third
option, "Copy my code" — a debugging affordance for a bug that is already
fixed. Removed. The `?` in "One use only." and the `Forget this phone` link
are the only two pieces of guidance the app needs.

---

## 7. Constraints this plan has to respect

**No remote resources, ever.** The PWA stores an HMAC secret in
`localStorage`, and its entire security argument rests on there being no
third-party script on the page. A Google Fonts `<link>` would void that
argument silently.

So the fonts are **self-hosted, subset, and precached**: two `.woff2` files
in `pwa/fonts/`, generated by a script (like the icons are), added to the
service worker's PRECACHE so they are present offline, and therefore present
in the deploy set automatically.

**Offline stays.** The font files are precached, so the app renders correctly
with the network off — which is the case the whole app is built for.

**The number must still be a code.** JetBrains Mono, not a proportional face:
digits must occupy equal widths, or the number is not a code.

**Nothing about the protocol changes.** This is a skin and a structure
pass. The payload formats, the state machine, the storage, the scanner and
the crypto are untouched. The only behavioural change in the plan is the
existing "selecting a student no longer opens the camera", which is already
in.

---

## 8. Implementation notes

| File | Change |
|---|---|
| `pwa/index.html` | The whole stylesheet is replaced. The markup is restructured: centred → flush-left, panels → hairline rules, badge dropped, tiles added. |
| `pwa/app.js` | No logic change. `render()` only gains the classes the new markup uses. |
| `pwa/manifest.json` | `theme_color` and `background_color` → the new `--bg` and `--surface`. The Android status bar and the iOS title bar are tinted from these, and today they are navy. |
| `pwa/fonts/*.woff2` | **New.** Two subset files, ~30 KB. |
| `pwa/sw.js` | The two font files join the PRECACHE list. `CACHE_NAME` bumps. |
| `AuRA-QR/scripts/make-fonts.py` | **New.** Subsets the two JetBrains Mono weights out of `node_modules` into `pwa/fonts/`. Generated, never committed as opaque binaries — the same rule as the icons. |
| `AuRA-QR/scripts/make-icons.mjs` | The PWA icon is redrawn: the finder pattern, flat, in Aurora — not white on navy. Same treatment as the kiosk's, so the two icons are siblings. |
| `AuRA-QR/check.js` | **New checks.** No remote resource references of any kind in the PWA — stylesheets, fonts, images, not just script tags, because a remote font is exactly the hole that matters. Plus: the fonts are in the precache, and the deployed set contains them. |
| `kikodector-master/assets/images/icon*.png`, `splash-icon.png` | The kiosk's icon is **also** off-system: a glossy white "A" on azure `#399DFC` — a blue that is not in the Aurora palette, with a gloss that contradicts the theme's own "one light source" rule. Flattened to the PWA's treatment: flat, no gloss, Aurora ground, white mark, the same grid. The "A" stays; it is the brand mark and the splash already shows it. |

**The deploy set and the guard.** `build-deploy.mjs` derives the file list
from the service worker's PRECACHE, so the fonts arrive automatically once
they are precached. The guard's deploy-set check keeps holding them there.

---

## 9. What "done" looks like

1. The PWA opens light, with the same ground, ink, accent, radii, type scale
   and button grammar as the kiosk.
2. Tapping **Scan enrolment code** drops the screen into the dark stage, and
   back out to light afterwards.
3. The four digits are JetBrains Mono ExtraBold, in hairline boxes, with a
   hairline rule that depletes over sixty seconds.
4. The phone's number and the kiosk's keypad are the same typeface, so the
   student is reading one product on two devices.
5. The number is legible at arm's length in daylight.
6. The whole thing still works in airplane mode.
7. The PWA no longer contains a colour or a radius that the kiosk does not
   also contain.
8. The two launcher icons look like the same product, and the kiosk's is no
   longer a different blue.

**The test is the kiosk.** Open the PWA and the kiosk side by side. If they
look like two apps, this plan failed.
