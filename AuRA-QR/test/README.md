# AuRA-QR test — proving the QR flow works

This folder's only job: **make it possible to confirm the QR check-in flow
actually works**, without needing two phones and without waiting for a kiosk
build.

## The gap it fills

The kiosk generates the challenge *and* verifies the answer, so the loop is:

```
kiosk  -- aura://c challenge -->  phone
kiosk  <-- aura://r answer  ---   phone
```

To close that loop with real hardware you need the kiosk on one device and an
enrolled phone PWA on a second. Until now, nothing in the repo could stand in for
the phone half.

## What's here

| File | What it does | Needs a device? |
|---|---|---|
| `flow.mjs` | Runs the whole protocol — enrol, challenge, answer, verify, plus the replay/wrong-learner/wrong-secret rejections. No camera. | No |
| `stand-in.html` | Plays the phone half: paste a challenge, get a scannable answer QR on screen. | No |

## 1. Prove the protocol (seconds, no hardware)

```bash
node AuRA-QR/test/flow.mjs
```

18 checks. If these fail, the arithmetic is wrong and no amount of hardware will
help. If they pass, the protocol is sound and anything you test next is about
optics or the app.

It deliberately asserts the security properties, not just the happy path:

- the challenge carries **no secret**
- an answer from an **old nonce** does not verify (no replay)
- the **wrong secret** does not verify
- a **different learner's** answer is rejected
- answers are nonce-bound, not timestamped

## 2. Play the phone half from your laptop

```bash
node AuRA-QR/test/serve.mjs
```

Then on the kiosk (Settings -> PIN -> Phone check-in is for *enrolment*; for a
check-in use Home -> pick learner -> Phone check-in):

1. Kiosk shows the challenge (`aura://c...`). Copy it.
2. Paste it into the stand-in page and press **Make answer**.
3. Turn the kiosk to your laptop screen. It scans the answer.
4. Kiosk accepts and checks the student in.

### The honest catch

The stand-in mints a **throwaway secret**. So the kiosk will read the code,
decode it, and **reject it** — because that secret was never enrolled on the
kiosk.

That rejection is still a real result. It proves the kiosk's decode path, its
challenge/nonce handling, and its reject path all run on live frames. What it
does *not* prove is the accept path.

For a true accept, enrol the phone properly first: Settings -> Phone check-in ->
pick the learner, scan that code into a real phone PWA, then that phone's answers
will verify.

## What still needs real hardware

Nothing here touches a camera. Both scanners remain optical questions:

- the **kiosk's** VisionCamera worklet (`QrCheckInScreen.tsx`) has never seen a
  real frame
- a real lens: focus, screen glare, angle, decode latency

The PWA's jsQR path *is* covered automatically, by `AuRA-QR/e2e/` driving a fake
camera in headless Chromium.

## Rules this folder must keep

- **Zero third-party code.** No CDN, no analytics, no remote font. The PWA's
  whole security argument is that it runs only audited code, because the HMAC
  secret lives in `localStorage`. `stand-in.html` imports the same relative-path
  modules the PWA ships, so there is no second implementation to keep in sync.
- **Never a real student.** Use a seeded LRN.