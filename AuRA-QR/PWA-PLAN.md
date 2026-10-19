# AuRA-QR — PWA + QR second factor (implementation plan)

**Status:** PLAN ONLY — nothing built yet.
**Written:** 2026-10-12.

> **Divergence from `QR-PLAN.md`.** That earlier doc describes the *phone-displays*
> TOTP design (phone shows a rotating code, kiosk scans it). The design changed
> after reviewing phone-change handling: the kiosk now **displays** and the phone
> **scans**, with a challenge/response exchange. **This file supersedes the
> protocol section of `QR-PLAN.md`**, which is retained for the security reasoning
> (replay window analysis, bearer-token inversion, child-safety position) — those
> arguments still hold. Where they conflict, this file wins.

Companions: `docs/periocular-plan.md` (biometrics), `kikodector-master/docs/kiosk-mode.md` (interaction constraints).

---

## 1. Direction

**The kiosk displays; the phone scans.** The PWA only ever *reads* a QR. It never
displays a credential to the kiosk.

```
ENROLMENT — once, automatic on first open
  Kiosk shows:  aura://e?lrn=…&name=…&section=…&secret=…
  Phone scans it with AuRA-QR, stores identity, starts working

CHECK-IN — every time
  Kiosk shows:  aura://c?lrn=…&nonce=N7f2a9c        ← fresh every attempt
  Phone scans → HMAC(secret, nonce) → shows the answer on its OWN screen
  Kiosk reads the answer with its camera → recomputes → match = verified
```

**Two scans per check-in.** The second is the only place the direction reverses,
and it is load-bearing: without it the kiosk receives nothing verifiable and
cannot distinguish a real student from a photograph of a ✓. This is the same
shape as OAuth device-flow pairing — a single-use nonce answered by something
only the real holder of the secret can produce.

## 2. Locked decisions

| Decision | Value |
|---|---|
| Direction | Kiosk displays, phone scans |
| Scan count | Two (challenge + response) |
| Hosting | **Cloudflare Pages**, static, HTTPS (was: GitHub Pages) |
| Decoder | **jsQR** (~40KB, MIT) |
| Enrolment | Automatic on first open; PWA Settings also offers **Re-enrol** |
| Response-scan UI | Kiosk shows its camera view while reading the phone |
| Failed verify | **Re-challenge** with a fresh nonce |
| Secret backups / tablet wipe | **Deferred** — see §7 |
| Header | Name, section, LRN centred above; scanner largest and centred |

**Hosting note.** HTTPS is a hard requirement (`crypto.subtle` and
`getUserMedia` are both unavailable without it). Cloudflare Pages was chosen over
GitHub Pages because it serves the PWA at the **root** of the project domain
rather than a `github.io/REPO/` subpath — the service worker scope and the
manifest `start_url` are then the whole origin, which is the simplest thing that
cannot silently narrow itself. GitHub Pages would also have worked: the bundle
uses only relative paths and registers `./sw.js`.

**No custom domain.** The deployment lives at `*.pages.dev`, and that origin is
permanent rather than provisional. It matters because iOS ties home-screen
installs and their storage to the origin, so moving hosts later would leave
every enrolled student rendering the app with empty storage. Deciding this
before the first enrolment is the whole reason it is written down here.

The Pages URL is a single constant in `src/features/biometrics/qr/hosting.ts`
(`AURA_QR_ORIGIN`) so it cannot drift between the kiosk build and the deployed
PWA. See `DEPLOY.md`.

## 3. Files

The plan originally sketched `scanner.js` and a monolithic `app.js`. The shipped
bundle is split further than that, because the HMAC core is unit-tested against
the RFC 6238 vectors under plain node and `BarcodeDetector` is unavailable on
the devices that matter. The file list is authoritative in
`scripts/vendor-deps.mjs` (generate it with `node scripts/vendor-deps.mjs`,
verify it with `--check`).

```
AuRA-QR/pwa/
  index.html          shell, header, scanner view, response view, settings
  app.js              state machine + view wiring
  storage.js          enrolment secret + state persistence
  scanner.mjs         jsQR wrapper, camera lifecycle, permission UX
  jsqr-adapter.mjs    jsQR import shim for the module build
  payloads.js         aura://e | c | r encode + decode
  hmac-core.js        HMAC-SHA1, pure JS reference implementation
  hmac-webcrypto.js   SubtleCrypto path, parity-tested against hmac-core
  qr-render.js        QR generation
  sw.js               service worker: precache -> offline
  manifest.json       add-to-homescreen
  _headers            Cloudflare Pages cache + security headers
  vendor/             jsQR + qrcode-generator, vendored from node_modules
  selftest.html       on-device secure-context / camera check (NOT shipped)
  vectors.js          RFC 6238 vectors for the self-test (NOT shipped)

kikodector-master/src/features/biometrics/qr/
  qrFactorService.ts    secret generation/storage, nonce, HMAC verification
  qrPayloads.ts         aura://e | c | r encode + decode, HMAC verify
  hmacSha1.ts           HMAC-SHA1 + Base32, pure TS (kiosk side of the parity)
  qrDecode.ts           kiosk-side decode of the phone's answer
  QrCode.tsx            QR rendering for the kiosk display
  hosting.ts            the deployed PWA origin - the single constant
kikodector-master/src/screens/
  QrCheckInScreen.tsx   kiosk check-in: show the challenge, read the answer
  QrEnrollScreen.tsx    kiosk enrolment: issue a one-time secret
kikodector-master/src/services/db.ts   migration v7 - qr_secrets table
```

The plan originally named `qrChallengeScreen.ts` / `qrResponseScreen.ts`. They
shipped as **one** screen, `QrCheckInScreen.tsx`: the two halves are not
independent views but two halves of a single timed interaction (show a code,
then read a code), and splitting them put the camera teardown between the two
steps. Enrolment is separate because it is a different job — teacher-facing,
once per phone, and it is the only surface that shows a secret.

`SettingsScreen` uses the staged pattern (`MenuStage` -> `DeleteStage`,
`DateStage`) so the QR surfaces fit as new stages rather than new plumbing:
**Phone check-in** (enrol a student's phone) and **Open AuRA QR on a phone**
(the PWA link, shown only when a real origin is configured).

## 4. Build order

Each step is independently verifiable. Step 1 needs no browser at all.

### Step 1 — HMAC core + RFC 6238 vectors

Pure maths, no UI, no browser. Prove correctness before anything else exists.

Seed is ASCII `"12345678901234567890"`, Base32 `GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ`.
**SHA-1, 8 digits**, expected outputs:

| Time (s) | UTC | TOTP |
|---|---|---|
| 59 | 1970-01-01 00:00:59 | `94287082` |
| 1111111109 | 2005-03-18 01:58:29 | `07081804` |
| 1111111111 | 2005-03-18 01:58:31 | `14050471` |
| 1234567890 | 2009-02-13 23:31:30 | `89005924` |
| 2000000000 | 2033-05-18 03:33:20 | `69279037` |
| 20000000000 | 2603-10-11 11:33:20 | `65353130` |

Port the same algorithm to Web Crypto (`crypto.subtle.importKey` HMAC-SHA1) and
assert it reproduces these on a browser context. **If SHA-1 import is blocked
anywhere, discover it here** — not at step 6.

### Step 2 — QR payload shapes

Two schemes, both URL-shaped for debuggability:

```
aura://e?lrn=<LRN>&name=<URL-encoded>&section=<AM|PM>&secret=<BASE32>
aura://c?lrn=<LRN>&nonce=<hex>
```

Response payload is rendered by the phone and read by the kiosk:
`aura://r?lrn=<LRN>&resp=<hex>`

### Step 3 — Scanner

jsQR + `getUserMedia`. Camera lifecycle matters more than it sounds: stop the
track when leaving the screen (battery), handle permission denial with a real
message and a retry affordance, and handle "no QR found" without a dead frame.

### Step 4 — Storage + state machine

`localStorage` keyed by LRN. States: `unenrolled → enrolled → checking → result`.

Before enrolment the header reads **"Not enrolled"** — an explicit empty state,
not a blank screen. After enrolment it shows name / section / LRN.

**Re-enrol** lives in PWA settings and simply overwrites. Always present: a
replaced phone is the normal case, not the exception.

### Step 5 — Service worker

Precache all six files so the PWA works in airplane mode after first load.
Verification is inherently offline, so this is a real requirement, not a nicety.

### Step 6 — Kiosk side

- `qr_secrets` table, **migration v7** (`DB_VERSION` 6 → 7).
  **`DB_VERSION` and its migration block go in the same commit** — the v1→v2
  split documented in `bugfix-round-2.md` is exactly why.
- Secret generation at enrolment (160-bit, Base32).
- Nonce generation, single-use, short-lived.
- Response capture via the kiosk camera, then HMAC recomputation.
- Logcat evidence for every attempt, matching the `FACE 1:1` / `PALM 1:1` pattern.

## 5. Gotchas

- **`crypto.subtle` and `getUserMedia` both require HTTPS or localhost.** Same
  constraint, one hosting decision covers it — and it is the single most likely
  thing to fail *silently*.
- **`BarcodeDetector` does not exist on iOS Safari.** jsQR is required, not a
  preference.
- **HMAC-SHA1 may be blocked** in strict browser contexts. Test at step 1.
- **The kiosk camera does double duty** — face/palm biometrics, then reading the
  phone. Two modes, sequential. Verify the mode handover does not leak frames.
- **The kiosk holds every student's secret.** A wipe or reinstall means
  re-enrolling everyone. Deferred (§7), but it is a real operational cliff and
  should not be discovered during a demo.
- **A student who replaces their phone must re-scan** (~30s, teacher-mediated).
  The secret lives on both devices; there is nothing else to transfer.

## 6. Security properties

- **Single-use nonce ⇒ no replay.** Photographing either QR is worthless. This
  is the property that makes a QR-based factor defensible where a static TOTP QR
  would be a permanent bearer token.
- **Wrong student's QR never validates** — different secret, different HMAC.
- **The secret never leaves the device** except once, at enrolment, shown in
  person. It must **not** be added to sync bundles (§7).
- **Availability, not proof, is the failure mode.** A dead phone cannot check in.
  This factor must be an *available* option, never the only one — see
  `kiosk-mode.md`: *"no silent dead-ends, ever."*

## 7. Deferred — tablet-wipe recovery

The kiosk holds every secret. Not putting them in backups keeps the vault stance
(`HANDOFF-2026-09-13` §3) intact, but makes a wipe total. Deferred by decision.
When revisited, the options were:

- **A.** Never in bundles → wipe means re-enrolling everyone.
- **B.** Encrypted in bundles → one recovery path, but every factor rides along
  with every backup push.
- **C.** *A separate, teacher-handled "factors" export, outside the routine
  attendance sync.* Recommended — respects the vault stance for biometrics while
  giving a route back from a wipe.

## 8. Open questions

- [ ] **Ergonomics of two scans.** Point the phone *at* the tablet, then *up to*
      the tablet's camera. Worth a paper mock-up with a real student before
      building the response screen — it is the most likely thing to be unusable.
- [ ] **Does the response scan belong in the same screen as the challenge, or a
      separate stage?** Separate is clearer; same is faster.
- [ ] **Does QR sit alongside face/palm/periocular as an equal fourth choice, or
      behind a different entry point?** Equal is simpler to build and demo.