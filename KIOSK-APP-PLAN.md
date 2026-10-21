# The kiosk app — what to implement, and what we already know

**Status: everything below is either already built or proven. This is the
plan for finishing it in the main app and putting it on a phone.**

Written 2026-10-20, after the QR loop was proven end to end on real hardware
and the PIN factor was built and tested.

---

## 1. What the four factors are

All four land on **one** save path (`commitCheckIn` in `src/app/index.tsx`), so
the attendance record always says which one was used, and the save, the dedupe
and the spoken result cannot drift apart between them.

| Factor | Proves | `method` | Confidence | Needs a phone? |
|---|---|---|---|---|
| Face | something you are | `face` | a real match score | no |
| Palm | something you are | `palm` | a real match score | no |
| Phone (scan) | something you have | `qr` | `1` | yes |
| PIN (type) | the same key, read out in digits | `pin` | `1` | yes |

**Confidence is `1` for `qr` and `pin` on purpose.** A valid HMAC response or
a matching rotating code is a binary fact, not a score. Putting a number there
would let it be compared against a cosine bar it has nothing to do with.

---

## 2. The PIN factor — the design, in full

### It is the SAME secret as the QR factor

One enrolment, two proofs of one key. There is no second key, nothing extra
to lose, and a learner with a phone set up has both factors.

```
        phone holds secret S
                │
    ┌───────────┴───────────┐
    │                       │
 kiosk issues nonce N    phone computes
 phone answers             TOTP(S, floor(t/60))
 HMAC(S, N) → 8 bytes      → 4 digits
    │                       │
    └──────► kiosk verifies ◄┘
```

### Why the phone shows the number at all

The QR factor is a camera. Cameras fail — glare, a cracked screen, a cheap
lens that cannot focus, a student holding the phone at the wrong angle. The
PIN is the QR factor with the camera taken out.

### The rules, and where they live

**Authoritative:** `src/features/biometrics/pin/pinRules.ts` — pure, no
database, no React, no timers. It runs under plain node and is tested by
`tests/pin-factor.test.js` (37 checks).

| Rule | Value | Why |
|---|---|---|
| Digits | 4 | readable aloud, quick to type |
| Step | 60 s | the QR plan already uses 60, not RFC 6238's 30 |
| Drift window | ±1 step | three live windows, because phone clocks drift |
| Replay | a step is good for **one** check-in | a code read out loud is otherwise good for a whole minute |
| Lockout | 5 tries, then 1 min, doubling, capped at 15 min | 10,000 possible numbers is nothing to a machine |
| Storage | `pin_state` table, migration **v8** | a lockout that a restart wipes is not a lockout |

### The one bug worth remembering

`checkPinCode` compared the lockout (milliseconds) against a **seconds**
clock. Since `1.7e12 ms > 1.7e9 s`, the lockout could never expire: every
learner would have been locked out forever. The clock is now milliseconds
everywhere, and the test that found it stays.

**The general lesson: one clock, one unit, per module.** The TOTP step wants
seconds, the lockout wants milliseconds, and the mistake was invisible because
both are "a time".

### What the kiosk must do, in order

1. Read the learner's counters from `pin_state`.
2. If locked out, refuse and say how long is left. **Do not extend the
   lockout** — a locked learner must not be able to type at their own lockout.
3. Read the secret from `qr_secrets` (sealed, AES-GCM, Keystore-backed).
   Never log it, never write it anywhere else.
4. Compute the expected code for each live step and compare.
5. If it matches but the step is one already used → **replay**. Say so, and do
   **not** count it as a wrong attempt: the student did nothing wrong, they
   read a code that had expired. Counting it would punish a slow teacher.
6. If it does not match → wrong attempt. Count it, and lock out on the fifth.
7. On success → record the accepted step, clear the fail count, reset the
   lockout length.

### Where the code already is

| Piece | File | State |
|---|---|---|
| The rules | `src/features/biometrics/pin/pinRules.ts` | **done** |
| The service | `src/features/biometrics/pin/pinFactorService.ts` | **done** |
| Storage | `src/services/db.ts` — migration v8, `pin_state` | **done** |
| The screen | `src/screens/PinCheckInScreen.tsx` | **done** |
| The keypad | `src/components/ui/PinPad.tsx` | **done** (extracted from `PinGate`) |
| The choice card | `src/screens/BiometricChoiceScreen.tsx` | **done** |
| The wiring | `src/app/index.tsx` — `onPin`, `handlePinResult`, `commitCheckIn('pin', 1, true)` | **done** |
| The types | `CheckInMethod`, `AttendanceRecord['method']` | **done** |

### The copy, too

A feature that is in the code but not in the app's language is not wired in.
The main app said "face or palm" on every surface even after the phone and
PIN factors existed. Fixed:

| Surface | Was | Now |
|---|---|---|
| `HomeScreen` | "Select biometric / Check in with face or palm" | "Choose how to check in / Face, palm, phone or PIN" |
| `WelcomeScreen` | "Your face or palm is your ID" | "Four ways to prove it" |
| `WelcomeScreen` subtitle | "Face or palm check-in…" | "Check-in for your DepEd class, four ways." |
| `SettingsScreen` | "Set up a student's phone as a second way to check in" | "…gives them the QR code and the typed number" |
| `QrEnrollScreen` | "the second way in" | "TWO ways in: the QR code … and the 4-digit number" |
| `QrCheckInScreen` | "Enrol them first, or use face or palm" | also says the PIN needs the same enrolment |

`EnrollmentSessionScreen`'s "face and palm" is about capturing *templates*,
so it is correct as it stands.

---

## 3. What the PWA does, and why it is where it is

The phone side is a separate deployed app: **https://aura-qr.pages.dev**

- Shows a **4-digit rotating code** with a countdown, once enrolled.
- Shows the **answer QR** for the scan factor.
- Both are derived from the same secret, so the student can prove it either way.

**The code is on the phone, not on the kiosk.** The kiosk has the secret and
computes what it expects; the phone shows what the student reads out. Neither
device ever sends the secret to the other.

**Selecting a student no longer opens the camera.** Tapping a name selects it;
the "Scan tablet code" button below starts the scan. It used to do both, which
made the list a duplicate of the button and left the student unable to pick who
they are and read their code.

---

## 4. The bugs we hit, and what they generalise to

These are the ones that cost real time. Each has a lesson worth keeping.

### 4.1 A relaunch looked like a de-enrolment

The enrolment was in `localStorage`; **which student this phone is** was in
memory and was never restored. Every relaunch showed "Not enrolled" with the
enrolment sitting right there in storage.

**Lesson: a thing that is persisted and a thing that is derived from it must
be restored together.** The fix restores the selection on launch, and the
header badge now describes the *phone* ("Enrolled") rather than the selection.

### 4.2 "Install app" was missing on Android

The manifest had `"icons": []`. Chrome will not offer an install to a web app
with no icons — it downgrades you to "Add to home screen", a shortcut with
browser chrome.

**Lesson: installability is a checklist, and the icons are on it.**

### 4.3 The installed app failed to launch (ERR_FAILED)

Cloudflare Pages answers `/index.html` with a **308** to `/`. Harmless in a
tab, fatal for an installed app whose `start_url` was captured as
`./index.html`: the launcher asks for that exact URL and the redirect fails.

**Lesson: a redirect is not transparent to an app launcher.** Fixed with
`start_url: "./"` and a `_redirects` **rewrite** (status 200, not a redirect).

### 4.4 The service worker served the old bug forever

`app.js` is precached. A fix that does not bump `CACHE_NAME` is a fix that
reaches nobody who already has the app installed.

**Lesson: bump the worker version in the same commit as the change it
carries.** The comment in `sw.js` says so, and it is right.

### 4.5 A method was silently relabelled

`toMethod()` folded anything that was not `palm` or `qr` into `face`. So every
**PIN check-in was written to the attendance record as a face check-in** —
silently wrong, in the data the research is built on, with nothing to notice.
The same collapse was in the sync bundle.

**Lesson: in a research instrument, a mislabelled record is worse than a
missing one.** Any place that narrows a set of values must name every value
explicitly.

### 4.6 A `let` inside a `try` was not in scope in the `finally`

The dev server's request log crashed it on its first request — a `let`
declared inside the `try` block, used in the `finally`.

**Lesson: a crash on the first request is a scoping bug, not a flake.**

### 4.7 The browser e2e suites fail on a busy machine

The guard failed once with `AuRA-QR crypto audit FAILED — exit 1`, while the
same suite passed on its own, twice, in 19 seconds. The cause was a Gradle
daemon from an aborted Android build eating the CPU: the five browser suites
in `check.js` are wall-clock sensitive and one of them timed out.

**Lesson: a random failure in a timing-sensitive suite is a finding, not
noise.** Before blaming the code, check what else was running. And do not run
an Android build and the e2e suite at the same time.

### 4.8 The QR scan throttle never fired — nanoseconds against milliseconds

`Frame.timestamp` is the raw CameraX `ImageInfo.timestamp`: **nanoseconds**.
The photo path in the same library divides the identical field by 1e9 to get
seconds; the frame path does not. The screen compared a nanosecond delta
against a **millisecond** constant (150), so the delta was never below it —
at 30fps it is ~16,000,000.

The throttle therefore never fired. Every camera frame ran a full
`lumaToRgba` + downscale + jsQR decode — about **thirty scans a second on the
JS thread, which is also the UI thread**. The preview would judder and the
app would feel like it was hanging, and the constant's own comment ("jsQR
over a full frame is not free") was the only thing saying so.

**Lesson: a unit mismatch makes a guard unreachable, and the symptom shows up
as "the app feels slow" rather than as a wrong value.**

### 4.9 The camera buffer was decoded after the frame that owned it was disposed

`getPixelBuffer()` on Android returns a **view over the CameraX ImageProxy
plane**, not a copy. `runOnJS` only *schedules* the JS call, and
`frame.dispose()` closes the ImageProxy and hands that memory back to
CameraX's pool — so the JS thread decoded a buffer the next frame was
already overwriting.

**Lesson: a scheduled hand-off and a disposed resource are the same bug.** The
copy now happens in the worklet, on the frames that are actually being
decoded — which the throttle above bounds to seven a second.

### 4.10 A frame that arrived before the challenge wedged the screen

The decode pause was set before the `if (!challenge) return` check. The
challenge is a database and Keystore read issued on mount, and the camera
needs a few hundred ms to start, so a frame *can* arrive first. The pause
stayed set, so every later frame was dropped and the kiosk never scanned
again.

**Lesson: a pause that is only cleared on some paths is a wedge.** The
"is the thing I need ready?" check goes first.

### 4.11 `busy` and `busyRef` were two flags, and `setBusy(false)` was never called

`busy` drove the camera's `isActive` and the Back button's disabled state;
`busyRef` drove the decode pause. `setBusyRef` never touched `busy`, and
`setBusy(false)` appeared nowhere — so "Scan again" cleared the decode pause
but left the camera stopped and Back disabled.

**Lesson: two flags for one concept will drift.** They are one flag now.

### 4.12 The LRN was normalised in one factor and not the other

`qrFactorService` normalises the LRN before every database call; the PIN
factor and the QR screen's identity check did not. A roster LRN with a stray
space would enrol fine (the secret is written under the clean key) and then
be permanently un-findable — the student told they had no phone set up, and
every legitimate response rejected as "for a different student".

**Lesson: normalise once, at the boundary, and use the normalised value
everywhere.** It is now done at the top of the screen and the service.

### 4.13 "Delete student data" was not a delete

`deleteStudent` and `deleteAllStudents` removed the learner and their QR
secret but left the `pin_state` row — the LRN, the replay counter and the
lockout. The wipe was not a wipe, and a deleted learner's LRN was still in
the database.

**Lesson: a wipe is only a wipe if every table is covered.** The new tables
are now in the same transaction as the rest.

### 4.14 A test written against the code instead of against the rule

The PIN lockout shipped as 2 minutes, then 4, then 8 — a whole sequence
shifted by one doubling. The test asserted `PIN_FIRST_LOCKOUT_MS * 2`, so it
agreed with the bug.

**Lesson: a test that asserts what the code does is not a test.** The
assertions are now written as the rule ("5 tries, then 1 min, then doubling")
and the guard pins the first duration, which is the one a student waits
through.

### 4.15 The guard's own new check scanned nothing

The first version of the reject-name check joined `WS` with a path that
`git ls-files` prints relative to the **repo**, so the file did not exist, the
loop skipped every file, and the check passed. It was a green check over
zero files — worse than no check.

**Lesson: a check that cannot fail is not a check.** It now fails, and it
found the bug it was written for.

---

## 5. Getting it onto a phone

The kiosk reads camera frames through VisionCamera, so it needs a
**development build**. Expo Go will not run it.

```bash
cd kikodector-master
npx expo run:android
```

`android/` is already in the repo, so no prebuild is needed. `expo-dev-client`
is already a dependency.

**On this machine (2026-10-20):**

| Thing | State |
|---|---|
| Android SDK | present — `C:\Users\alexa\AppData\Local\Android\Sdk` |
| `ANDROID_HOME` | set |
| `adb` | present, **no device connected** |
| `android/local.properties` | **missing** — the SDK path is not written into the project |
| **Java** | **not installed** — a Gradle build cannot run without a JDK 17+ |

So the blitz needs one of:

- **Install a JDK 17** (Temurin or Zulu) and plug the phone in with USB
  debugging on. Then `npx expo run:android`.
- **Or use EAS**: `npm run eas:build:dev` builds over the air and the phone
  installs it from a link. No local JDK, no USB. Slower, but it works from
  this machine as-is.

Write `android/local.properties` with `sdk.dir=C:\\Users\\alexa\\AppData\\Local\\Android\\Sdk`
if going the local route.

---

## 6. The test plan, in order

Each step is cheap and each one rules something out. Do them in order.

### Step 1 — the phone half, no app build (already done)

`node AuRA-QR/test/serve.mjs`, open
`http://localhost:8099/test/dummy-qrs.html` on the laptop, and
**https://aura-qr.pages.dev** on the phone.

1. Scan the **dummy enrolment code** → the phone says *Enrolled*
2. Scan the **daily challenge code** → the phone shows an answer code
3. Paste the answer into box 3 → **ACCEPT**
4. Read the **4-digit number** off the phone → type it into box 4 → **ACCEPT**
5. Type the same number again → **refused** (one use only)

**Status: proven.** 23 e2e checks, all green, and the same loop was run by
hand on a real phone.

### Step 2 — the kiosk app builds and boots

The first thing to find out is whether the app installs and starts at all.
Everything below depends on that.

### Step 3 — the PIN factor on the kiosk

1. Kiosk → Home → pick a student → **PIN check-in**
2. Type the number off the phone → the kiosk accepts and checks the student in
3. Type it again → refused, with the reason on screen
4. Type four wrong numbers → the screen says how many tries are left
5. Five wrong numbers → locked out for a minute, then two, then four
6. Restart the app while locked out → **still locked out** (the counters are
   in the database, not in memory)

### Step 4 — the QR factor on the kiosk

This is the one that has **never run on hardware**.

1. Kiosk → **Settings → Phone check-in → pick the student** → a QR appears
2. Phone scans it → the phone says *Enrolled*
3. Kiosk → **Phone check-in** → shows a challenge
4. Phone scans it → shows an answer
5. Turn the phone around → the kiosk's camera reads the answer → accepted

**The kiosk's native camera is the single biggest unknown in this project.**
The phone's camera is proven; the kiosk's VisionCamera → jsQR path has never
seen a real frame. Expect to spend the time here.

### Step 5 — the two-phone gesture

Two phones, pointed at each other, twice. `STATUS.md` flags this as the most
likely thing to be unusable in practice, and it has never been tried with a
person holding two phones.

---

## 7. The research data, and how to get it

Attendance lands in the kiosk's SQLite database. The **research server**
collects it over the network so the data does not have to be moved by hand.

- `POST /api/push` — the kiosk pushes its `aura-sync-v1` bundle
- `GET /api/records` — read it back as CSV or JSON

Tokens are in `AURA-SERVER-TOKENS.txt` (outside the repository). The **write**
token goes into the kiosk: **Export → Research server → Set up**. The **read**
token is for pulling the data:

```bash
curl -H "Authorization: Bearer $READ_TOKEN" \
  "https://aura-qr.pages.dev/api/records?format=csv&from=2026-10-01"
```

**What arrives:** who checked in, when, which factor, the score, and whether
it was verified. **What does not:** face templates, palm ridges, QR secrets —
the receiver has no column for them.

**`method` is the column that matters.** `face`, `palm`, `qr` and `pin` are
kept apart, so a typed code is never conflated with a scanned response.

---

## 8. Still parked

**Periocular.** Blocked on data, not code: 8 learners have 2+ dedicated
captures, 18 have exactly 1, and 3 have none. The fix is about 24 re-shoots.
The model work is done and the gate is `scripts/validate-ocular-offline.py`.
See `docs/periocular-plan.md`.

---

## 9. If something is wrong, start here

| Symptom | Look at |
|---|---|
| The phone says "Not enrolled" after a restart | `pwa/app.js` `refresh()` — the selection must be restored |
| The phone shows no rotating code | is it enrolled? is the worker current? (`caches.keys()`) |
| "Install app" is missing on Android | `pwa/manifest.json` — the `icons` array |
| The installed app shows ERR_FAILED | `pwa/_redirects` — `/index.html` must be a 200 rewrite |
| Every check-in fails after a deploy | `pwa/sw.js` — did `CACHE_NAME` get bumped? |
| A check-in is recorded as the wrong method | `storageService.toMethod`, `syncService` — name every value |
| The kiosk accepts a code twice | `pin_state.last_counter` — the replay check |
| The kiosk stays locked out forever | ms vs seconds in `pinRules.checkPinCode` |
