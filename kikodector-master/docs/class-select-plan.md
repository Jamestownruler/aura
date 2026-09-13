# Class Select — Landing Screen & Enrollment Pipeline

Status: planning (2026-09-12)
Depends on: SQLite foundation (`src/services/db.ts`), sections column on `students`

## Why

One AURA device lives in one classroom, shared by two batches (AM + PM). Today the
app opens straight into a single flat roster — both batches would mix together.
The fix is a **Class Select landing screen** inserted *before* the current Home:

```
Launch → Class Select → Home (roster scoped to that class) → select name → biometric → check-in
```

The current Home screen stays as-is. Class Select is additive — nothing is replaced.

Second job of this screen: **the enrollment pipeline moves here, out of Settings.**
A teacher should land on this screen, see "12 of 40 enrolled", and tap into the
guided capture session without digging through PIN-gated Settings.

## User flow

```
┌──────────────────────┐
│      Class Select    │
│  ┌────────┐ ┌──────┐ │      AM card:  Sun  AM CLASS
│  │ AM ▓▓▓ │ │ PM   │ │                   10-Betelgeuse
│  │ class  │ │class │ │      PM card:  Moon PM CLASS
│  └────────┘ └──────┘ │                   10-Gumamela
│  [Continue]  [Enroll]│
└──────────────────────┘
```

- Cards show class name only — **no schedules/times on the scaffolding.**
- Card tap = select (raised, tinted, checkmark). Continue = commit → Home.
- Selected class is remembered (DB `settings` kv) and pre-highlighted next
  launch, but **the picker is never skipped** — the AM→PM handoff is exactly
  when a human must confirm.
- Device clock hints the default: before noon → AM highlighted.

## Screen spec (clay design system — NOT the mock's flat Tailwind look)

The mock is a wireframe for structure only. Final styling derives from
`src/constants/theme.ts` tokens:

| Element | Spec |
| --- | --- |
| Cards | Raised clay slabs (`Shadows.card`, `surface` bg, `BorderRadius.xl`). Selected = `Shadows.raised` + `primaryTint` wash + inset left light-edge in Aurora. Unlogged depth language consistent with roster rows. |
| Card icons | `Sun` / `Moon` from lucide in a `primaryTint` rounded square — no new accent hues; AM/PM differentiate by icon + label, not by foreign blues/purples. |
| Typography | `Type.display` headline ("Choose your class."), `Type.caption` eyebrow ("ATTENDANCE"), `Type.headline` card names. |
| Continue | Primary button, full-width bottom, `Tactile` press physics, disabled at 25% until a class is picked (mock's behavior — keep). |
| Enroll entry | Per-card secondary action under the class name: "Enroll students →" (see pipeline below). Also reachable from the selected card's footer. |
| Feedback | `haptic.select()` on card tap; `playVoice` greeting "Good morning" / "Good afternoon" on Continue. |
| Dark mode | Full `DarkAppColors` support — AMOLED clay: slabs on `stage`, Aurora tint at low alpha. |
| Tablet | Two cards side-by-side (row), Continue+Enroll inline; capped `MaxContentWidth`. |

Accessibility: `accessibilityRole="button"`, `aria-pressed` per card
(`accessibilityState={{selected}}`), live region for "10-Betelgeuse selected"
(mock's `aria-live` — keep), focus rings on both cards and Continue.

## Data model

- `sections` on this device are the two cards: `am`, `pm`. Display names,
  schedules, and icon live in a small config (not the DB) — they describe the
  classroom, not per-student data.
- `students.section` (already exists) stores `'am' | 'pm'`.
- **Migration v2** (`user_version = 2`): `ALTER TABLE attendance ADD COLUMN
  section TEXT`; backfill `'am'` for existing rows (current data is the AM
  pilot class). `PRIMARY KEY (lrn, school_date)` stays — a student belongs to
  one class, so lrn+day remains unique; `section` records which class the
  check-in belongs to.
- `AttendanceRecord` type gains `section`; `saveAttendanceRecord` writes it.
- Roster scoping: Home loads candidates filtered `WHERE section = ?`; bundled
  `LOCAL_STUDENTS` (10-Betelgeuse) default to `'am'`.
- Export (SF2) filters by `section` + month — two classes never mix in one form.

### Mode linkage (removes a concept clash)

`ModePicker` today reads "Regular · 9AM / Testing · 12:40" — those are
*deadlines*, which actually map to the class schedule. Link them:

- Select AM → mode `regular` (9:00 deadline)
- Select PM → mode `testing` (12:40 deadline)
- Teacher can still override on Home. (Card copy stays schedule-free; the
  deadline lives in ModePicker on Home, which already shows the two times.)

## Demo roster — 10-Gumamela (PM placeholder)

Generic Filipino names, fake LRNs, genders — placeholder data is fine for the
PM card to be fully clickable. Real deployments get this via CSV import
(below). Format matches `LocalStudent` (LastName, FirstName M.):

| # | Name | Gender | LRN (demo) |
| --- | --- | --- | --- |
| 1 | Abad, Maria Clara S. | F | 130000000101 |
| 2 | Bautista, Juan Miguel R. | M | 130000000102 |
| 3 | Cruz, Angelica P. | F | 130000000103 |
| 4 | Dela Rosa, Jose Antonio L. | M | 130000000104 |
| 5 | Domingo, Kristine Mae T. | F | 130000000105 |
| 6 | Enriquez, Mark Anthony G. | M | 130000000106 |
| 7 | Flores, Jasmine R. | F | 130000000107 |
| 8 | Garcia, Kevin Joshua M. | M | 130000000108 |
| 9 | Hernandez, Sophia L. | F | 130000000109 |
| 10 | Ibarra, Gabriel S. | M | 130000000110 |
| 11 | Jimenez, Bea Nicole C. | F | 130000000111 |
| 12 | Lopez, Rafael D. | M | 130000000112 |
| 13 | Mendoza, Ana Patricia V. | F | 130000000113 |
| 14 | Navarro, Christian J. | M | 130000000114 |
| 15 | Ocampo, Isabela F. | F | 130000000115 |
| 16 | Pascual, Liam A. | M | 130000000116 |
| 17 | Quinto, Camille B. | F | 130000000117 |
| 18 | Reyes, Nathaniel E. | M | 130000000118 |
| 19 | Santos, Eliana M. | F | 130000000119 |
| 20 | Torres, Andres P. | M | 130000000120 |
| 21 | Uy, Trisha K. | F | 130000000121 |
| 22 | Villanueva, Miguel H. | M | 130000000122 |
| 23 | Zamora, Bianca R. | F | 130000000123 |

Seeded into the DB with `section = 'pm'`, no templates yet — they show as
"not yet enrolled" until captured.

## Enrollment pipeline (moved out of Settings)

Per-class guided capture session, launched from the class card:

```
Enroll students (on 10-Gumamela card)
  → roster with states: ● done (face+palm)  ◐ partial  ○ none
     header: "5 of 23 enrolled" — always resumable
  → tap a student:
       FACE: live preview + guide + quality check → auto-advance to palm
       PALM: hold-flat guide + quality check → done ✓
  → next unenrolled student is suggested on return
```

Rules:

- **Either biometric makes a student check-in-able**; both is better. Partial
  states persist (`upsertStudent` already merges per-field — face never erases
  palm and vice versa).
- Collision check stays (`FACE_COLLISION`/`PALM_COLLISION`) but speaks teacher:
  *"This face already matches Juan Dela Cruz. Is this a different student?"*
- No templates on the device → student cannot check in via biometric (manual
  fallback exists today and stays).
- Manual add stays for stragglers; **CSV import** replaces typing for the
  initial roster: teacher opens their LIS/E-class class-list CSV, preview
  ("23 students, 10-Gumamela"), commit to DB with `section = 'pm'`.
- Settings keeps PIN/wipe/appearance. Enrollment UI leaves Settings entirely.

## Edge cases

- Zero roster for a class → Continue works, Home shows empty-state pointing at
  Enroll.
- PM student arriving in the morning → allowed; picker is never locked by clock.
- Class cards exist even before any enrollment (cards describe the room).
- Transferee between classes → re-assign `section`, templates follow the LRN —
  no re-capture.

## Build phases

1. **A — screen + state:** Class Select screen (clay spec above) as a new
   `screen: 'select'` initial state in `AppShell`; class config; Continue wiring;
   remembered selection; haptics/voice/a11y.
2. **B — scoping:** roster + attendance filter by section; `AttendanceRecord.section`
   + migration v2; mode linkage; SF2 export per class.
3. **C — enrollment session:** the guided capture flow above, entry point on
   class cards; Gumamela demo roster seeded.
4. **D — CSV import:** file picker → parse → preview → commit (reuses OTG/SAF
   file access patterns from Export). **Shipped 2026-09-13 — see
   `docs/roster-import.md`.** The real sample turned out to be the official
   DepEd E-Class Record (.xlsx, no LRN column): parser pinned to its INPUT
   DATA sheet in `src/services/rosterImport.ts`; placeholder-ID policy in the
   same doc.

## Open questions

- Class names/schedules hardcoded per device vs. editable by the teacher on
  first setup? (recommend: editable once during first-run, then stable)
- Should Enroll be PIN-gated like Settings? (recommend: yes — same gate)
- ~~CSV column contract~~ — resolved 2026-09-13: teachers hand over the DepEd
  E-Class Record .xlsx (names only, no LRN); contract pinned in
  `docs/roster-import.md`.
