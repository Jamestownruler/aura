# AuRA QR — rotating per-student TOTP as a second factor

Status: **implemented**, and then deliberately changed. The plan below is the
original one — a rotating TOTP shown as a QR and read by the kiosk's camera.
What shipped is the same secret with a **different read-out**: the challenge/response
QR (PWA-PLAN.md), plus a **typed 4-digit code** as a second way in. See
§8 below for what changed and why. Companion to `docs/periocular-plan.md`; the
biometric work there is independent.

## What this is

Each student on the roster gets a QR code **on their own phone** that changes
every few minutes. The kiosk's camera scans it and verifies it. The student
holds up a phone; no typing, no codes to read aloud, and nothing to remember.

This is standard TOTP (RFC 6238) with a long period, displayed as a QR instead
of a row of digits, and read optically instead of transcribed.

Students may already have Google Authenticator — its `otpauth://` URI format
accepts a custom `period`, so a 180-second code works there with no new app.
A purpose-built screen would be far kinder to a 6-year-old than the stock
authenticator UI, but it is **not a prerequisite**: the protocol is
interoperable with whatever the student already has.

---

## The security inversion (why this is safe where static TOTP was not)

A **static** TOTP QR is a permanent bearer token. Photograph it once and you can
generate valid codes offline forever. That is why "put TOTP in a QR" is
normally a bad idea on a poster.

A **rotating** QR is not a bearer token. A captured frame is worthless within
one period. The rotation is what makes this safe to hand to a child, and it is
the reason this plan is viable at all.

The provisioning QR (§3) *is* static — it carries the secret. It is shown once,
in private, and never displayed again. That is the only moment a bearer token
exists, and it is treated like one.

---

## 1. Offline-first design

The answer to "how do we keep this offline": **provisioning and verification are
separate problems with different requirements.**

| | Provisioning | Verification |
| --- | --- | --- |
| Frequency | once per student | every check-in |
| Needs network | **yes, briefly** | **never** |
| Who is present | teacher + student | student alone |
| Offline-first compatible | yes — it is setup, not the product | **natively** |

TOTP's defining property is that verification is *computable from a shared
secret*. No server round-trip, no clock sync against a remote, no connectivity
check. Once enrolled, the factor works in aeroplane mode forever. This is a
better fit for your offline-first stance than almost anything else — the
"offline" requirement costs nothing at check-in time.

**The one-time channel is a teacher-mediated handover, not a service.** It can be:

- a QR shown on the kiosk and scanned once by the phone (easiest), or
- typed/pasted as a Base32 string by the teacher, or
- transferred over USB/adb during a supervised enrolment session.

**Explicit consequence:** the secret must travel from the kiosk to the phone at
least once. That is a departure from the standing vault posture — biometric
vaults never leave the device (`HANDOFF-2026-09-13` §3), and sync bundles carry
records only. This secret is not biometric data and is not an attendance
record, but the rule should be amended explicitly rather than quietly ignored:
*"TOTP provisioning secrets may leave the device exactly once, at enrolment,
under teacher supervision."* It must **not** be added to sync bundles, which
would re-export every student's factor on every backup push.

---

## 2. Period, and a correction to the 3-minute figure

A longer period is not free. It widens the replay window:

- period 180s, accept `T ± 1` → valid for **up to 9 minutes**
- period 60s, accept `T ± 1` → valid for **up to 3 minutes**

Same worst-case UX tolerance, half the replay window. **Use 60s with `T ± 1`,
not 180s.** The 3-minute idea is achievable as a *tolerance*, not as a period.

Clock skew is the practical constraint that sets the floor: a phone whose clock
is 2 minutes fast fails every attempt against a 180s period. 60s tolerates
±30s of drift. Enrolment must check device clock offset against the tablet's and
refuse/warn on large drift — this is a known failure mode that produces
mysterious, unreproducible rejections.

---

## 3. Protocol

**Provisioning (once).** Tablet generates `secret` (160-bit, Base32) per LRN.
Payload:

```
aura://enroll?lrn=<LRN>&secret=<BASE32>&issuer=AuRA&period=60&digits=6&algo=SHA1
```

The phone app stores the secret encrypted and renders a live QR whose payload is
the live code:

```
aura://verify?lrn=<LRN>&t=<counter>&code=<6 digits>
```

Embedding the **LRN in the verification payload** makes the factor
self-identifying — the kiosk knows whose secret to use without an extra tap. The
cost: anyone photographing a verification frame learns that student's LRN. At a
60s period that exposure is brief, but it is a real trade and may be worth
dropping the LRN if the kiosk can read a preceding tap-to-select instead.

**Verification (every check-in).**

1. Student selects their name on Home (already the flow — 1:1, not 1:N).
2. Student holds the phone up; kiosk scans.
3. Kiosk reads `T` and `code`; selects the secret for that LRN.
4. Recompute `HMAC-SHA1(secret, T)`; truncate to 6 digits.
5. Accept if it matches. Reject on mismatch or `|T − T_now| > 1`.

Both eyes of the problem are then closed: a captured frame cannot be replayed
once `T` moves on, and a screenshot of the *provisioning* QR is the only
permanent exposure.

**Storage.** `secrets` table alongside the existing vaults (migration **v7**,
`DB_VERSION` bumped in the same commit as its block — the v1→v2 split in
`bugfix-round-2.md` is exactly why). Reuse `sealString`/`openString` from
`db.ts`; same plaintext-fallback policy as the other vaults.

---

## 4. Failure modes — the honest list

This is the part that decides whether it ships.

| Failure | Consequence | Mitigation |
| --- | --- | --- |
| Phone dead / cracked screen | **student cannot check in** | manual path must stay; TOTP is optional |
| Student forgets to have the code ready | queue stalls | dead-man switch from `kiosk-mode.md` (~8s) |
| Clock drift > 30s | every attempt fails, looks random | NTP check at enrolment; explicit error state |
| Camera can't focus on a phone screen | scan fails | near-field focus distance; back camera may beat front |
| Provisioning QR photographed | permanent factor compromise | show once, teacher-mediated; revoke = re-issue |
| Bright classroom sun | screen unreadable | peak-white QR background, matte finish |

**The kiosk rule applies.** `docs/kiosk-mode.md`: *no silent dead-ends, ever.*
A TOTP gate that hard-fails with no fallback violates this. **TOTP must be an
available factor, never the only one** — a student without a working phone
falls back to the manual path with teacher confirmation, exactly as today.

---

## 5. Child-safety position

Raised once, deliberately, then left to the group.

Rotating QR + camera scanning removes the usability objection that made per-child
TOTP indefensible: there is nothing to remember, nothing to type, and nothing to
fail at for a young child.

What remains: this is a permanent credential in a child's hands. It is
revocable by re-issue, but it is the first factor in this app that a child
*possesses* rather than *is*. If a device is confiscated or shared, the factor
goes with it.

**Recommendation:** ship it as an **optional** second factor — additional
evidence when present, never a gate. That keeps the kiosk's no-dead-end rule
intact and means the factor can be introduced per-student as consent and
classroom logistics allow, rather than all-or-nothing at launch.

---

## 6. Work order

**Do not start until:** the period decision (§2) and the offline-provisioning
channel (§1) are agreed. Both change the design, not just the tuning.

1. [ ] Pure TOTP implementation + Node tests — counter maths, drift tolerance,
       skew rejection. Testable with no device and no UI.
2. [ ] Rotation rule confirmed: QR repaints **at the period boundary**, never
       mid-window.
3. [ ] Provisioning flow + `secrets` table (migration v7).
4. [ ] Scanner screen: camera preview, decode, LLM-verify, logcat evidence.
5. [ ] Clock-offset check at enrolment with a readable failure state.
6. [ ] Fallback path audited: TOTP unavailable must degrade to manual + teacher
       confirm, never to a silent reject.
7. [ ] Consume alongside existing biometric scores; log both, accept if either
       clears its bar.

---

## 7. Open questions for the group

1. **Period:** 60s + `T±1` (recommended) vs the original 180s.
2. **LRN in the QR payload:** self-identifying and one-handed, vs private but
   needs a tap to select first.
3. **Distribution:** how does the phone app get to students — sideload,
   app store, or "use the authenticator they already have"?
4. **Rotation display:** always-on rotating QR (battery cost) vs reveal-to-show?
   If reveal-to-show, the student must interact with their phone every check-in,
   which defeats the purpose.
5. **Scope:** worth confirming this is a *demo differentiator* rather than a
   production control. As a demo it is strong; as the only gate for a child's
   attendance it is not defensible.

---

## 8. What actually shipped, and what changed

The plan above proposed a rotating TOTP **shown as a QR and read by the
kiosk's camera**. Two things happened to it.

### The QR read-out became challenge/response

A TOTP in a QR is a static-per-minute credential with a wide replay window.
The shipped QR factor does not use it: the kiosk issues a fresh **nonce** and
the phone answers with `HMAC(secret, nonce)`, so a captured code is worthless
immediately. That is the design in PWA-PLAN.md, and it is strictly stronger
than the TOTP-in-a-QR this plan described.

### A typed code was added — the same secret, read out in digits

The camera is still a camera. It fails on glare, angle, focus and cheap
hardware. So the phone **also** shows the TOTP derived from the *same secret*,
as four digits, and the student types it into the kiosk.

- **One secret, two proofs.** No second enrolment, no second key. A learner
  with a phone set up has both factors and proves the same thing either way.
- **4 digits, 60s step, ±1 step of clock drift** — three live windows, so a
  phone whose clock is a minute out still works.
- **Replay protection.** The kiosk remembers the last time-step it accepted
  for that learner and refuses a code from a step it has already used. A code
  is good for one check-in, not for the whole minute it lives for.
- **Lockout.** 10,000 possible codes is nothing to a machine, so five wrong
  tries and then a one-minute wait that doubles each round, capped at fifteen
  minutes. The counters live in the database (`pin_state`, migration v8) so a
  restart does not wipe them.

The rules live in `kikodector-master/src/features/biometrics/pin/pinRules.ts` —
pure, no database, no React — and are exercised by
`kikodector-master/tests/pin-factor.test.js`. The phone's code and the kiosk's
expected code are checked against each other across the two implementations in
`AuRA-QR/e2e/dev-qr.e2e.mjs`.

### The honest cost

A typed 4-digit code is weaker than a scanned QR response, and the research
data says so: `method` is recorded as `pin`, separately from `qr`, so the two
are never conflated in the analysis. The lockout is what makes it defensible
at all, and it is the first thing to test on real hardware.
