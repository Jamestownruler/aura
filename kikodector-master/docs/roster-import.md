# Roster Import — the real class-list format (Phase D)

Status: shipped (2026-09-13)
Sample: `GRADE-7-10_MATHEMATICS.xlsx` — the official DepEd E-Class Record
Depends on: enrollment session (`EnrollmentSessionScreen`), `upsertStudent` merge semantics
Parent plan: `docs/class-select-plan.md` (Phase D)

## What teachers actually hand over

Not a CSV — the official **DepEd E-Class Record** workbook (DepEd Order 8,
s. 2015): one .xlsx per subject (Math, English, …) with seven sheets:
`INPUT DATA`, `MATH_Q1`–`Q4`, `SUMMARY OF QUARTERLY GRADES`, `DO NOT DELETE`.
The roster lives only in `INPUT DATA`; every other sheet pulls names from it.
Subject identity is irrelevant to attendance — importing the Math and English
workbooks of one class yields the same students, and the parser ignores grades
entirely ("this is for the school day").

## Pinned parse contract (`src/services/rosterImport.ts`)

Verified cell-by-cell against the sample (blank official template):

| Element | Location |
| --- | --- |
| Sheet | named `INPUT DATA` (trailing-space tolerant); fallback = sheet whose A1 says "Input Data Sheet for E-Class Record" |
| REGION / DIVISION | label at C4 / L4, value = first non-empty cell right of the label |
| SCHOOL NAME / SCHOOL ID / SCHOOL YEAR | labels at B5 / T5 / AD5, same value rule |
| GRADE & SECTION / TEACHER / SUBJECT | labels at F7 / Q7 / AC7, same value rule |
| Male block | header `MALE` in column B (row 11), names typed in B12–B61 (max 50) |
| Female block | header `FEMALE` in column B (row 62), names in B63–B112 (max 50) |

- Column A is a 1–50 sequence number; C/D/E are zero placeholders — ignored.
- The two spare rows DepEd tells teachers to keep at each block's end parse
  as blanks and are skipped; hidden unused rows parse the same way.
- Gender comes from which block the name sits in → `gender M/F`.
- Name convention is LIS style ("Surname, First M."); a name without a comma
  still imports but raises a preview warning.
- No schedule/subject data is read. A workbook with no INPUT DATA sheet, or
  one without MALE/FEMALE markers, fails with a teacher-worded error.

## The LRN problem — and the policy

**The ECR has no LRN column anywhere** (confirmed against the file and DepEd
sources: LRNs live in LIS/SF1, not the ECR). Our `students` table is keyed by
LRN, so the importer resolves identity in this order:

1. **Adopt by name.** If the normalized name matches an already-enrolled
   student (bundled roster included — the Betelgeuse rows carry real LRNs),
   the commit upserts onto that identity: templates and history follow the
   learner, and importing the real ECR into a seeded class (Gumamela's
   placeholder rows) upgrades it in place. A matched learner from the other
   class moves sections — the documented transferee semantics.
2. **Device-generated placeholder.** Unmatched learners get a stable 12-digit
   ID prefixed `9` (real LRNs are never minted by this app): FNV-1a of
   normalized name + gender + constant salt, so re-imports merge instead of
   duplicating. Salt is a code constant — changing it would fork identities.
   Same-name learners disambiguate by occurrence order; only the first
   occurrence adopts a matched identity.

The preview overlay states the placeholder policy before committing.

## Flow

```
Enrollment session → "Import roster" → document picker (.xlsx/.xls/.csv)
  → parse INPUT DATA → preview (header, N learners · M/F, warnings,
    "Enrolled" / "Moves from AM/PM" chips) → "Import N into <class>"
  → upsert each learner with section → session list reloads.
```

- Import is merge-only — it never deletes, matching the attendance-never-
  erased rule.
- It sits inside the PIN-gated enrollment session; no second gate.

## Verification

- Parser is pure SheetJS (no RN imports) — verified in Node against the real
  sample: blank template → 0 learners, no crash; synthesized filled copy →
  genders, order, duplicate-name disambiguation, meta extraction, stable IDs
  across re-parse, garbage file → friendly error.
- On device still to click through: document-picker hand-off (requires a
  dev-client rebuild — `expo-document-picker` is a new native module), and a
  real filled ECR end-to-end.
