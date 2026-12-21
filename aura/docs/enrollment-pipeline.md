# Universal PIN Gate + Enrollment Pipeline (Phase C)

Status: implementation plan (2026-09-12)
Depends on: Class Select (shipped — `ClassSelectScreen`, `sections.ts`, migration v2),
SQLite foundation (`db.ts`), `upsertStudent` merge semantics
Parent plan: `docs/class-select-plan.md`

## Part 1 — Universal PIN gate

### Why

The PIN (create / unlock / recovery / lockout) currently lives as private stage
logic inside `SettingsScreen.tsx` (`PinMode`, `PinGate`, `PinPad`, ~400 lines).
The enrollment pipeline needs the exact same credential — **one PIN guards every
teacher surface on the device**. Settings keeps a *reference* to the gate;
the gate itself becomes shared infrastructure.

### Design

One PIN per device (the tablet belongs to the classroom, teachers share it):

```
Settings entry (Home hero ⚙)      → PIN gate → settings menu
Enroll entry (class card link)    → PIN gate → enrollment session
```

- Same `pinHash`/`pinSalt` in AppSettings — one credential, one lockout
  counter, one recovery question. Changing the PIN in Settings changes it
  everywhere.
- If no PIN exists yet, the gate offers create + recovery question (exactly
  today's Settings behavior).
- Gate prompts at **entry only**. A 23-student session must never re-prompt
  mid-flow; instead the session screen has a "Lock" button for step-away
  moments, which re-arms the gate.

### Implementation

**New: `src/components/ui/PinGate.tsx`**

Extract from `SettingsScreen.tsx`, unchanged in behavior:

- `PinMode` union: `unlock | create-pin | create-confirm | create-question |
  forgot | reset-pin | reset-confirm | change-verify | change-pin |
  change-confirm` (all ten current modes move; enrollment only *uses*
  unlock/create/forgot, but splitting the union would fork the component).
- `PinPad` (keypad) and `PinGate` (frame + copy + keypad/inputs) move as-is,
  including the copy table — **with one addition**: a `context` prop
  (`'settings' | 'enroll'`) that swaps two strings:
  - unlock subtitle: "Unlock to manage device data." /
    "Unlock to enroll students."
  - create subtitle: "Settings controls personal data…" /
    "Enrollment changes student records, so it stays protected."
  Everything else identical — one component, two voices.
- State ownership moves **into PinGate** (pin, pendingPin, busy, pinError,
  counters, create-question flow). Callers get callbacks:
  - `onUnlocked()` — fired on successful unlock (or fresh create).
  - `onCancelled?()` — back arrow (enroll returns to Class Select).
- Persistence stays via `storageService` AppSettings — no new storage paths.

**Rework: `SettingsScreen.tsx`**

- Drops its private PIN state machine + `PinGate`/`PinPad` definitions.
- `stage: 'pin' | 'menu' | 'delete' | 'date'` collapses to
  `'gate' | 'menu' | 'delete' | 'date'` where `gate` renders
  `<PinGate context="settings" onUnlocked={…} />`.
- PIN **change/reset flows stay inside Settings** (menu items) — they render
  PinGate with the change/reset modes. This keeps admin PIN management in the
  admin surface, while the credential itself is shared.

**Wire: `ClassSelectScreen.tsx`**

- `onEnroll` no longer logs a placeholder. New internal state:
  `enrollGateFor: SectionId | null`.
- Tapping "Enroll students →" on a card sets `enrollGateFor`; screen renders
  `<PinGate context="enroll" onUnlocked={…} onCancelled={…} />` over the
  picker (full-screen swap, matching how Settings gates).
- On unlock → render the EnrollmentSessionScreen for that section.

**Lockout interplay (shared counter, both doors)**

5 wrong attempts lock PIN entry device-wide (current behavior, stays). The
enroll door inherits the same lock state — trying to enroll while locked
shows the same locked copy and falls back to the recovery question. One
credential means one attack surface: no weaker second door.

## Part 2 — Enrollment pipeline

### The session screen

**New: `src/screens/EnrollmentSessionScreen.tsx`** — props:
`section: SectionId`, `onExit: () => void` (back to Class Select).

Header block (clay slab, `Glass`):

```
┌────────────────────────────────────┐
│ Enroll 10-Gumamela          [Lock] │
│ 5 of 23 enrolled                   │
│ ● done ◐ partial ○ none   (legend) │
└────────────────────────────────────┘
```

- Count + per-student states from one new DB call (below).
- Progress bar optional; the "5 of 23" number is the hero. Teachers count in
  heads; bars are decoration.

Student list (reuses the Home roster visual language — depth IS state):

| State | Visual | Meaning |
| --- | --- | --- |
| none ○ | raised slab, full-ink name | not enrolled — tap to start |
| partial ◐ | raised slab, small "face ✓" / "palm ✓" chips | one biometric captured |
| done ● | settled flat + check pill (settled-clay) | both captured |

- Unenrolled sorts first, then partial, then done — the work is at the top.
- Search field only if roster > 20 (teacher locating a name mid-session).

### Per-student guided capture

Tap a student → **EnrollmentCaptureScreen** (full-screen camera, the
existing live-capture machinery in capture mode):

1. **Face stage** — live preview + face guide (reuse `faceGoldilocks`
   distance/size gating), voice prompts already exist ("move closer",
   "center"). Auto-capture when quality passes.
2. **Palm stage** — same treatment over the palm guide overlay.
3. **Quality bar is stricter than check-in.** The enrollment template is the
   reference for every future 1:1 match — a washed enrollment palm fails
   that student all year. Raise the accept bar (e.g. face min-size and
   sharpness floors from `faceGoldilocks`; palm quality metric from the
   PalmNet pipeline) and require N consecutive good frames (2–3), averaging
   the embeddings — mirrors the 3-view ensemble the live path already uses.
4. **Collision check** after embedding, device-wide scope (an AM face and a
   PM face are still the same person). Teacher-voiced failure:
   "This face is already enrolled as *another student*. Check the selected
   name, then try again." Offer: [Re-select student] [Retake].
5. **Save per biometric, immediately** — `upsertStudent(lrn, {faceEmbedding})`
   then `upsertStudent(lrn, {palmTemplate})`. Merge semantics guarantee no
   cross-erase. Every capture commits the moment it passes — a teacher can
   stop mid-class and lose nothing.
6. **Done → auto-suggest next unenrolled student** (name + avatar card,
   "Next: Cruz, Angelica P. — tap to start"). One tap per student; the
   teacher never re-navigates a list between captures.

Exit points: back button (confirm-discard is unnecessary — nothing is
discardable, everything already committed), Lock (re-arms PIN gate), session
complete ("23 of 23 ✓ — all enrolled", single Continue back to Class Select).

### New DB surface (`db.ts`)

```ts
async getSectionEnrollmentStates(section: SectionId): Promise<
  Array<{ lrn: string; name: string; gender: 'M' | 'F';
          hasFace: boolean; hasPalm: boolean; order: number }>
```

One query: `SELECT lrn, name, gender,
  face_vault IS NOT NULL AS hasFace,
  palm_vault IS NOT NULL AS hasPalm
  FROM students WHERE section = ?` — vault envelopes never decrypted for the
list (presence is enough; templates only open inside the capture pipeline).

`getSectionEnrollmentCounts` (shipped) powers the header counts; the states
call powers the list. `upsertStudent` needs no change.

### What this plan deliberately excludes

- CSV import — still pending the real class-list format (PDF unreadable by
  this model; teacher will paste a sample).
- Re-enroll/overwrite flows beyond "tap → recapture" (recapture = upsert,
  which already overwrites; no UI to view/compare old templates).
- Multi-template history, quality-score surfacing — year-two concerns.

## File-level checklist

| File | Change |
| --- | --- |
| `src/components/ui/PinGate.tsx` | NEW — extracted universal gate (PinPad + PinGate + modes) |
| `src/screens/SettingsScreen.tsx` | Drop private PIN machinery; render shared PinGate |
| `src/screens/ClassSelectScreen.tsx` | onEnroll → PinGate (context 'enroll') → session screen |
| `src/screens/EnrollmentSessionScreen.tsx` | NEW — "5 of 23" list, states, next-student flow |
| `src/screens/EnrollmentCaptureScreen.tsx` | NEW — guided face→palm capture, strict quality, collision in teacher words |
| `src/services/db.ts` | Add `getSectionEnrollmentStates` |
| `src/types/attendance.ts` | No change (screens stay inside AppShell's state machine) |

## Verification

- `npx tsc --noEmit` after each file.
- Gate: same PIN unlocks Settings and Enroll; wrong-PIN lockout on one door
  locks both; recovery question resets once, applies everywhere.
- Session: capture face only → student shows ◐; kill app → reopen → ◐
  persists; recapture → ●. PM enrollment doesn't touch AM students
  (collision check still device-wide).
- Empty class → "0 of 23" list with all ○, capture works from cold.
