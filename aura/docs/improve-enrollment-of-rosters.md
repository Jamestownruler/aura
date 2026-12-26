# Improving Enrollment of Rosters

Audit findings for the "Enroll new class" / roster import flow (`aura/src/screens/NewClassFlow.tsx` and `aura/src/services/rosterImport.ts`).

The parser core (`rosterImport.ts`) is solid: pure, Node-testable, pinned to DepEd's `INPUT DATA` sheet, handles renamed sheets and merged label scanning, and computes section-scoped FNV-1a placeholder LRNs. The surrounding flow (`NewClassFlow.tsx`) has several real bugs and rough edges worth fixing before classroom rollout.

---

## 1. Actual Bugs

### 1.1 Review-step save errors are invisible
- **Where:** `aura/src/screens/NewClassFlow.tsx` (`commit`, lines 140–143; error card, lines 206–210)
- **Problem:** When `commit()` fails, it calls `setError('Something went wrong while saving the class. Try again.')`, but `{error && ...}` is only rendered inside `step === 'import'`. On `step === 'review'`, the user gets an error haptic with zero visible message.
- **Fix:** Render the error card in `step === 'review'` as well (and clear `error` when retrying or returning to `import`).

### 1.2 CSV is offered in the picker, then guaranteed to fail
- **Where:** `aura/src/screens/NewClassFlow.tsx` (line 67) & `aura/src/services/rosterImport.ts` (lines 148–154, 220)
- **Problem:** The document picker allows `'text/csv'`, but `parseEclassRecord` requires an `"INPUT DATA"` sheet and `MALE`/`FEMALE` markers in column B. Any standard CSV roster is rejected.
- **Fix:** Either remove `'text/csv'` from the picker MIME list until CSV import exists, or add a dedicated CSV parser path with column preview/mapping.

### 1.3 Unbounded scan after the `FEMALE` block
- **Where:** `aura/src/services/rosterImport.ts` (lines 183–200)
- **Problem:** After seeing `MALE` or `FEMALE`, the loop scans every remaining row in column B looking for any letter (`/\p{L}/u`). A footer note, legend, or `"Prepared by:"` line below the female roster will be imported as a learner.
- **Fix:** Stop scanning at the known ECR block end (or stop/warn on non-learner markers like `PREPARED BY`, `NOTE`, `TOTAL`, or long blank gaps after the `FEMALE` block). Add regression tests in `aura/tests/roster-import.test.js`.

### 1.4 Non-atomic save loop on `commit()`
- **Where:** `aura/src/screens/NewClassFlow.tsx` (lines 122–137)
- **Problem:** `commit()` calls `await enrollmentService.saveEnrollment(...)` sequentially in a loop. If an error occurs midway through, the class and earlier learner rows remain committed in SQLite with no rollback.
- **Fix:** Wrap the class upsert and all learner inserts in a single SQLite transaction (or batch helper in `db.ts`) so a failed import leaves the database unchanged.

---

## 2. Half-Baked UX & Rough Edges

### 2.1 Blind review step
- **Where:** `aura/src/screens/NewClassFlow.tsx` (lines 250–266)
- **Problem:** Teachers only see a summary count (`32 learners, 15 M and 17 F.`) and warnings—not the actual parsed names, no way to drop a misparsed/transferred learner, and no preview of which learners are new vs. merged into an existing class.
- **Fix:** Add a scrollable/collapsible preview list on the review step showing learner names (with gender badge and New/Merged status) and a toggle or remove button per row.

### 2.2 Hard-wired `PM` = `testing schedule`
- **Where:** `aura/src/screens/NewClassFlow.tsx` (lines 106, 277–291)
- **Problem:** Selecting PM forces `mode: 'testing'` (`period === 'am' ? 'regular' : 'testing'`), leaking pilot/demo semantics into the real class-creation UI.
- **Fix:** Decouple batch period (`am` / `pm`) from check-in mode (`regular` / `testing`), defaulting both AM and PM classes to `'regular'` unless explicitly switched.

### 2.3 Dead state and un-debounced DB lookup
- **Where:** `aura/src/screens/NewClassFlow.tsx` (lines 37, 150–165)
- **Problem:** `fileName` is stored in state and discarded with `void fileName;`. `dbService.findClassByName(name)` runs on every keystroke without debouncing.
- **Fix:** Either display the imported filename in the review card or remove the unused state. Debounce the `findClassByName` effect (~150–200ms).

### 2.4 Silent identity fork on minor name edits
- **Where:** `aura/src/screens/NewClassFlow.tsx` (lines 113–130)
- **Problem:** Re-importing a class matches existing learners by exact normalized name (`occurrence === 0`). If a teacher fixes a typo or middle initial in Excel, the importer silently creates a brand-new placeholder LRN instead of flagging a possible match.
- **Fix:** Surface unmatched/new names next to existing class learners on the review step (or warn on close edit-distance/surname matches) so teachers don't accidentally split a learner's history and biometrics.

---

## Suggested Fix Order
1. Render `error` on `step === 'review'` and remove/gate `'text/csv'` from the picker (quick wins)
2. Add end-of-block guard + tests in `rosterImport.ts` / `roster-import.test.js`
3. Wrap `commit()` in a SQLite transaction
4. Add a parsed-name preview list (with New/Merged badges and row removal)
5. Decouple `period` (`am`/`pm`) from `mode` (`regular`/`testing`)
6. Debounce `findClassByName` and clean up `fileName`
