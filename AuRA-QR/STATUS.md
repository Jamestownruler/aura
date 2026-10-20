# AuRA-QR — status and remaining work

Companion to `PWA-PLAN.md` (the design) and `QR-PLAN.md` (the original phone-presents-TOTP
direction, superseded for the protocol section). This file is just: where we are, what is left,
and what nobody can prove without a device.

Last updated after the first live deployment.

> **The PWA is live at https://aura-qr.pages.dev and verified over HTTPS,
> including offline with the network fully cut. Only 6f (device evidence)
> remains: the two-scan flow has never run on real phones.**
> See `../HOSTING-GET-BACK-TO-THIS.md` for the short version — it is the
> shortest path to finishing this, and this file is the long one.

Verified against the deployment, not locally: page boots with no console errors,
`window.isSecureContext` true, `crypto.subtle` present, `getUserMedia` present,
service worker registers and controls, and a reload with network emulated
offline still boots the app. `AURA_QR_ORIGIN` in
`kikodector-master/src/features/biometrics/qr/hosting.ts` matches the live
origin, so the Settings entry now appears with no code change.

---

## Done

| Step | What | Commit |
| --- | --- | --- |
| 1 | HMAC-SHA1 core, Base32, RFC 6238 vectors | `797f10f` |
| 2 | `aura://e` / `c` / `r` payload schemas | `797f10f` |
| — | Web Crypto parity + device compatibility matrix | `56a5891` |
| — | Adversarial audit vs OpenSSL, Base32 hardening | `5e82f56` |
| 3 | Scanner: jsQR vendored, camera lifecycle, iOS hazards as tests | `5267f67`, `07c942d`, `2ccc6f0` |
| 4 | Storage, state machine, response QR, PWA shell | `0d7be2f` |
| 5 | Service worker, manifest, offline verified | `a9a8266` |
| 6e | Hosting: live at `https://aura-qr.pages.dev`, offline re-verified on the deployment | — |
| — | Research server: Pages Functions + D1 receive the attendance records (CSV/JSON out) | `6a726b8` |
| — | PIN factor: the same phone secret as QR, read out as a rotating 4-digit code | — |

`node check.js` → **320 checks green**. `node ../kikodector-master/scripts/guard.mjs` → passed,
including the deploy-set gate (`scripts/build-deploy.mjs --check`).

### What "green" actually means

Node tests prove the pure logic. The browser suites (`e2e/`) drive a real headless Chromium
against a synthesised camera feed, so `getUserMedia`, `<video>`, canvas readback, jsQR loading
as ESM, Web Crypto and the service worker have all genuinely executed. They found four bugs
that passed every node check, including a scanner that could not load in a browser at all.

### What nobody has proved

A physical lens (focus, motion blur, real glare), the two-scan gesture with a person holding
two phones, and iOS Safari. All need a real device. The deployment itself is no longer on this
list: the live origin was loaded in a real browser, and a reload with the network cut still
booted.

---

## Remaining — step 6, kiosk side

Decisions already made and to be honoured:

- **QR scanning:** jsQR in a VisionCamera worklet over the YUV frames `useLiveTracking` already
  streams. No new native dep. Luma → grayscale RGBA, throttled and downsampled.
- **QR generation:** `react-native-qrcode-svg`. `react-native-svg` is already a dependency.
- **HMAC-SHA1:** port `hmac-core.js` to TS and extend `parity.test.js` + `audit.mjs` to cover
  it. One implementation, fuzzed against OpenSSL — not a second hand-written SHA-1.
- **Secret storage on the phone:** `localStorage` per `PWA-PLAN.md` §4. This is only defensible
  because the PWA ships zero third-party code; that is now enforced by the repo guard and by a
  runtime assertion.

| # | Work | Where |
| --- | --- | --- |
| 6a | `qr_secrets` table, `DB_VERSION = 7` — **same commit** | `src/services/db.ts` |
| 6b | `hmacSha1.ts` port + parity + audit coverage | `src/features/biometrics/qr/` |
| 6c | QR generation: enrolment (with secret) and challenge | `qrFactorService.ts` |
| 6d | QR scanning: jsQR over YUV, throttled | new detector branch |
| 6e | Wiring: two `SettingsScreen` stages, QR entry in `BiometricChoiceScreen` | `src/screens/` |
| 6f | `QR 1:1:` logcat evidence | `CaptureScreen.tsx` |

**6e is landed.** The QR factor is reachable two ways on the kiosk: Settings →
Phone check-in → `QrEnrollScreen` (one scan per phone, in person) and
Home → pick learner → Phone check-in → `QrCheckInScreen`. A QR answer now lands
on the same accept/reject path as face and palm via `commitCheckIn`, so the
save, dedupe, late marking and spoken result cannot drift between the three.

Two things that wiring forced, and that are easy to undo by accident:

- `CheckIn`/`AttendanceRecord.method` widened to `'face' | 'palm' | 'qr'`.
  `Biometric` stayed narrow on purpose: it means "a template that can be
  matched", and widening it would drag every `biometric === 'face'` threshold
  branch with it. `storageService.rowToRecord` maps the column explicitly — it
  used to fold anything that was not `'palm'` into `'face'`, which would have
  silently relabelled QR check-ins as FACE on the next read.
- `SuccessScreen`/`ErrorScreen` take `CheckInMethod`, so they name the method
  that actually ran. `ErrorScreen` gained an optional `message`: a QR reject
  has a reason worth saying ("that code is for another student"), a face or
  palm reject does not.

**6f remains open** — the `QR 1:1:` lines are written but no device has produced
any.

### Notes for whoever picks this up

- **Migration v7 must land with its block.** `guard.mjs` fails the build otherwise — this is the
  v1→v2 split bug class. The block is `if (currentVersion <= 6)`, inserted before the
  `PRAGMA user_version` write.
- **`qr_secrets` must stay out of sync bundles**, like every other biometric vault. See
  `docs/sync-outbox.md`.
- **Store secrets through `sealString`/`openString`** (AES-GCM, key in the Android Keystore).
- **The kiosk camera does double duty** — biometrics, then reading the phone. Verify the mode
  handover does not leak frames.
- **A reject must never carry a name** (`bugfix-round-2.md` B3). Same rule as `FACE 1:1:`.
- **Do not use `inversionAttempts: 'onlyInvert'`** — jsQR 1.4.0 throws on every input in that
  mode. There is a test asserting it still throws, so an upgrade prompts a decision instead of
  quietly leaving a landmine.
- **Expo has changed.** `AGENTS.md` requires reading the versioned v57 docs before writing kiosk
  code. Not yet done.

---

## Open decisions — yours, not the code's

1. **Tablet-wipe recovery.** The kiosk holds every student's secret, so a wipe means re-enrolling
   the school. Options A/B/C are in `PWA-PLAN.md` §7; **C** (separate teacher-handled factors
   export) is what the plan recommends. Step 6a is the moment this stops being abstract.
2. **Two-scan ergonomics.** Point the phone *at* the tablet, then *up to* the tablet's camera.
   `PWA-PLAN.md` §8 flags this as the thing most likely to be unusable, and says to paper
   mock-up with a real student before building the response screen. Steps 4–5 made it *correct*;
   nothing has made it *usable*.
3. **Where QR sits** in the factor list — equal fourth choice, or a separate entry point.
   Equal is simpler to build and demo.

---

## Running it

```bash
cd AuRA-QR
node check.js                 # everything; needs python for the OpenSSL oracle
node check.js --serve         # serve pwa/selftest.html on a real phone
node scripts/vendor-deps.mjs --check   # vendored jsQR/qrcode still match node_modules
node scripts/build-deploy.mjs --check  # deployable file set is complete (sw.js!)

cd ../kikodector-master
npm test                      # includes the repo guard
node scripts/guard.mjs        # full: secrets, PII, hygiene, migrations, parity, build
```

Browser suites are skipped, loudly, if no Chromium-family browser is found.