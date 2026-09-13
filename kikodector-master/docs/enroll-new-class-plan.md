# Enroll new Class — import-first class creation (dynamic classes)

Status: **implemented in the native app AND the bench** (2026-09-13). Native:
migration v3, dynamic Class Select, `NewClassFlow` behind the PIN gate.
Bench: `ux-testbench/` (run `npm run dev`, port 5183; a blank official ECR
template is served at `/sample-ecr.xlsx` for importer testing)
Supersedes: the per-card "Enroll students →" links from `class-select-plan.md` /
`enrollment-pipeline.md` Phase C (those docs remain accurate for everything
behind the door); supersedes the fixed-two-slot model sketched earlier in
`enroll-new-class-plan.md` history — classes are now DATA, per the
2026-09-13 decision.

## On-device verification still owed

- Dev-client rebuild first: `expo-document-picker` is a native module —
  `npm run android` (debug build) picks it up.
- Migration v3 on a device with existing data (classes table created, the
  two pilot cards keep their rosters).
- Document-picker hand-off with a real filled ECR; merge-on-name against a
  seeded class (e.g. re-import Gumamela's ECR → 0 duplicates).
- The wrap layout on a real tablet (cards 3-across ≥ ~800px width).

## The problem this solves

Two gaps in the shipped flow:

1. Enrollment lived inside the class cards ("Enroll students →" per card) —
   read as a property of a class you already have, not the setup activity it
   is.
2. **There was no way to create a class.** `sections.ts` hardcoded exactly
   two (`10-Betelgeuse`/`10-Gumamela`); the ECR importer could only fill one
   of those slots. A teacher with a third class had no path — and the ECR
   file itself *declares* its class (GRADE & SECTION, school, teacher, SY in
   the header), so the import should define the class, not fill a pre-named
   one.

## The design

```
Class Select
┌──────────────┐ ┌──────────────┐ ┌ ─ ─ ─ ─ ─ ─ ┐
│ AM 10-Betel… │ │ PM 10-Gum…   │   Enroll new   │  ← one card PER class in
│ AM 10-Rizal  │ │ …(N cards)   │   Class (dashed)│    the store + one door
└──────────────┘ └──────────────┘ └ ─ ─ ─ ─ ─ ─ ┘

Enroll new Class → PIN gate (enroll context)
  → STEP 1 · Import the class list
       [Choose a class-list file]  (DepEd E-Class Record .xlsx)
       "Start with an empty class" secondary path
  → STEP 2 · Name this class
       name input prefilled from the ECR header (GRADE & SECTION)
       school / teacher / SY + "45 learners · 23 M / 22 F" + warnings
       batch pick: [AM — regular] [PM — testing]
       merge note when the name matches an existing class
  → Create class & start enrolling → guided capture session
```

- **Classes are data**: `classes` store records (`id`, `name`, `period`
  am/pm, `mode` regular/testing, `createdAt`). `students.section` and
  `attendance.section` hold class ids; seeds keep the ids `'am'`/`'pm'` so
  existing data migrates in place.
- **Creating**: a name that matches an existing class (case-insensitive)
  merges into it — imported learners upsert by identity (adopt-by-name
  policy from `roster-import.md`); otherwise a new class id (`c_*`) is
  minted. The batch pick drives the Class Select clock hint and the default
  deadline mode (AM→regular 9:00, PM→testing 12:40); ModePicker on Home can
  still override per session.
- **Class Select** renders one card per class (AM batch first, then PM, then
  by creation), then the dashed Enroll-new-Class door on the side. Cards
  share one anatomy: icon tile left (Sun/Moon/Users by period), period
  eyebrow + name beside it; selection tint + check badge.
- Check-in path is untouched: pick class → Continue → Home.

## Bench verification (2026-09-13)

- Class Select renders N cards + the door; new classes appear immediately.
- Empty-class path: name + batch → "Enroll 10-Rizal · 0 of 0" session.
- Real-file path: the blank official ECR (served at `/sample-ecr.xlsx`)
  parses in-browser; review shows "No learner names in this file" and an
  empty name input (teacher types it). **Found + fixed a parser bug against
  the real file**: on a blank template the header value-scan ran into the
  next label and returned `"TEACHER:"` as the section — `valueAfterLabel`
  now skips cells that are themselves meta labels (regression-tested in
  `.zcode-tmp/test-roster-import.js`, 18/18; fix applied to the native
  `src/services/rosterImport.ts` too).
- Filled-file behavior (names → review counts → merge chips) was verified in
  the previous session via synthesized ECRs.

## Native port checklist

| File | Change | Status |
| --- | --- | --- |
| `src/services/db.ts` | Migration v3: `classes` table (id TEXT PK, name, period, mode, created_at) + the two pilot seeds; `getClasses`/`getClass`/`upsertClass`/`findClassByName`/`newClassId`; section params widen to `SectionId` (string) | ✅ |
| `src/config/sections.ts` | Batch vocabulary only: `ClassRecord`, `classIcon`, `periodLabel`, `suggestedPeriod`; `SECTIONS`/`getSection` removed | ✅ |
| `src/screens/ClassSelectScreen.tsx` | Cards from `getClasses()` (wrap row, 860px cap); per-card enroll links removed; dashed door card; stage machine `picker → gate → flow → session` | ✅ |
| NEW `src/screens/NewClassFlow.tsx` | Import step (expo-document-picker + `parseEclassRecord`) → review (name prefill from ECR header, batch pick, merge note) → create/merge with adopt-by-name → session | ✅ |
| `src/screens/EnrollmentSessionScreen.tsx` | Store-backed header name; preview chips compare class ids, label by class name | ✅ |
| `src/app/index.tsx` | `classRecord` state; `commitSection` reads mode from the record; `lastSection` stores class ids | ✅ |
| `src/screens/ExportScreen.tsx` | Class record loaded from store for names/filenames | ✅ |
| `src/services/storageService.ts` + `src/types/storage.ts` + `src/config/localStudents.ts` | `section`/`lastSection` widen to string class ids | ✅ |
| Mode linkage | AM/PM periods seed the ModePicker defaults; override stays on Home | ✅ |

## Out of scope (deliberate)

- Deleting/renaming classes after creation (settings-level concern, later).
- Plain LIS **CSV** files: the parser is ECR-.xlsx only; a raw CSV fails with
  a teacher-worded error. Extend `rosterImport.ts` when a real LIS CSV
  sample exists.
- Class-level schedules: batch period only (deadline language stays in
  ModePicker).
