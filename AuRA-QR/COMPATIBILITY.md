# AuRA-QR — device compatibility matrix

**Written:** 2026-10-12, from vendor documentation and browser bug trackers.

Scope: the three unknowns left after the step-1/2 checkpoint — **secure context**,
**HMAC-SHA1 policy**, **camera access** — across the device brands the students
actually own. Transsion (Infinix/Tecno/itel) and BBK (OPPO/Vivo/Realme) are not
incidental here; they are large PH/SEA market share, which is exactly why a
desktop-and-iPhone-only assumption would fail in a real classroom.

---

## Summary matrix

| Capability | iOS Safari (installed) | Android Chrome | Android OEM browser |
| --- | --- | --- | --- |
| `crypto.subtle` (SubtleCrypto) | ✅ iOS 7+ | ✅ Chrome 37+ | ✅ mostly |
| **HMAC-SHA1 import** | ✅ | ✅ | ✅ |
| `getUserMedia` in a **tab** | ✅ | ✅ | ✅ |
| `getUserMedia` in **installed PWA** | ⚠️ **bug-prone — see §2** | ✅ | ✅ |
| `BarcodeDetector` | ❌ flag-gated only | ✅ Chrome 83+ | varies |
| **jsQR (our decoder)** | ✅ pure JS | ✅ | ✅ |
| `navigator.storage.persist()` | ✅ grant is discretionary | ✅ | varies |
| Service worker offline | ✅ | ✅ | ✅ |
| 7-day storage eviction | ⚠️ **tab only — see §1** | ❌ | ❌ |

Global `SubtleCrypto` support is 97.26% (caniuse, Aug 2026). The maths is safe
everywhere we care about. **The problems are all in the camera and storage
layers, not the cryptography.**

---

## 1. The finding that would have silently wiped every enrolment

**iOS/WebKit ITP deletes ALL script-writable storage after 7 days of no user
interaction** — `localStorage`, `IndexedDB`, `Cache API`, and *service worker
registrations*. (MDN, "Storage quotas and eviction criteria".)

That covers the student enrolment secret. A student who uses the PWA from a
Safari tab, takes a week off, and comes back finds **silently empty
`localStorage`** — the app renders fine, looks unset-up, and re-enrolment is the
only fix. On a school holiday schedule that is guaranteed to happen.

**The exemption:** *"This eviction policy does not apply to installed PWAs that
have been added to the home screen."* (web.dev, "Storage for the web"; WebKit
ITP documentation.)

**So the PWA must be home-screen-installed on iOS.** That is a distribution
requirement, not a nicety.

### Mitigation

1. **Require install on iOS.** Detect `display-mode` and warn if running in a tab.
2. **Call `navigator.storage.persist()` early.** Safari grants sparingly but is
   "more readily for installed PWAs". Belt and braces.
3. **Detect eviction on load.** If the app was enrolled and `localStorage` is
   empty, say *"enrolment expired — rescan"* instead of showing a silent
   not-enrolled state.
4. **Enrolment QR lives in the kiosk's Settings**, so re-enrolment is always one
   scan away and never depends on the phone having kept anything.

## 2. The iOS camera finding

`getUserMedia` in an **installed iOS PWA** has a long history of not working.
Current state from Apple/WebKit trackers:

- **WebKit 273938** (iOS 17.4.1, iPhone 15 Pro) — *"camera stream does not work
  in PWA on some devices"*. Works in Safari, fails in standalone. No error thrown.
- **Apple Developer Forums 769203** — *"IOS 18.1 breaking camera in PWA"*.
  Permission granted, red indicator shows, **camera never loads**. Works fine in
  the Safari browser.
- **WebKit 252465** — camera goes **black after backgrounding and returning**:
  swipe to app switcher, close, reopen → `getUserMedia` resolves but the stream
  is dead. Affects iPhone 12 / iOS 16.5.
- **WebKit 185448, comment 99** — *"every time the hash changes the camera
  permission in standalone mode is revoked."*

### That last one directly constrains our design.

The PWA must **not change `location.hash` while scanning.** No hash-based
routing, no `#enroll=` deep link in the scanning flow. This kills the deep-link
enrolment idea we discussed earlier — which is a happy accident, because the
final design already enrols by *scanning a QR*, not by following a link.

### Mitigation

1. **No hash changes during the scanner's lifetime.** Assert this in code and
   note it in review.
2. **Re-acquire the stream on `visibilitychange`.** Stop tracks when hidden,
   re-request when visible. Treat a dead track as normal, not exceptional.
3. **Watch `video.onerror` / stalled events**, not just `getUserMedia` rejection
   — the iOS failure often *resolves* and then shows black.
4. **Show the camera preview with a visible retry affordance.** A silent black
   rectangle is the worst possible failure for a child in a queue.
5. **Fallback path matters more on iOS.** A student whose phone won't scan falls
   back to manual + teacher confirm, per `kiosk-mode.md` (*no silent dead-ends*).

---

## 3. jsQR is mandatory, not a preference

`BarcodeDetector` support, from MDN/mdn-browser-compat-data:

- **Chrome Android** — 83+ ✅
- **Safari / iOS** — requires the hidden *"Shape Detection API"* preference
  flag. Off by default; **not usable.**
- **Firefox** — never shipped (`bugzil.la/1553738`).

So on iOS there is no native path. **jsQR (pure JS, ~40KB, MIT) is the only
decoder that works across the whole target matrix.** Do not write a
`BarcodeDetector` fast path that silently works on Android and fails on iPhone —
that is a bug that only appears in front of a real student.

---

## 4. OEM background policies (Android)

**Xiaomi MIUI / HyperOS** is the worst offender — documented at
`dontkillmyapp.com/xiaomi` as *"one of the most troubled group on the market with
respect to non-standard background process limitations"*. Requires Autostart
permission, "No restrictions" battery setting, and app pinning to survive.

**Transsion (Infinix/Tecno/itel)** devices are frequently entry-level: the Infinix
Smart 5 ships **Android 10**, and its stock Phoenix Browser reports **Chrome
80–104**. Current devices run Android 13–16 with Chrome 135–152.

**BBK (OPPO/Vivo/Realme)** — ColorOS applies its own background restrictions,
generally milder than MIUI.

### Why this barely matters for AuRA-QR — and where it does

The check-in flow is **foreground, ~30 seconds, screen on**. Nothing runs in the
background, there are no timers that must survive, no push, no long-lived socket.
**Background killing cannot break this design.**

Where it *would* matter, and what to avoid:

- ❌ Don't depend on a `setInterval` firing while the app is backgrounded.
- ❌ Don't assume a service worker runs on a schedule (it doesn't anyway).
- ❌ **Don't tell students to use their OEM browser.** Require Chrome on Android.
  OEM browsers are the stale-Chrome vector.

### Recommendation

**Require Chrome on Android.** It is preinstalled and updatable on essentially
every device in this matrix, and it removes the entire stale-browser class of
problem in one instruction.

---

## 5. Recommended onboarding flow per platform

| Platform | Requirement | Why |
| --- | --- | --- |
| **iOS** | Open in Safari → Share → **Add to Home Screen**, then launch from the icon | Exempt from 7-day eviction. Must be installed. |
| **Android** | Open in **Chrome** → menu → **Add to Home screen / Install app** | Avoids stale OEM browsers |
| **Both** | Serve over **HTTPS** | `crypto.subtle` and `getUserMedia` both require it |

The kiosk's Settings → **Download AuRA-QR** QR should carry these instructions
in text next to the QR, because "add to home screen" is not obvious to every
parent and getting it wrong on iOS means silent data loss in a week.

---

## 6. What the selftest must check

Updated `pwa/selftest.html` now asserts, beyond the RFC vectors:

- `window.isSecureContext`
- **`display-mode`** — installed vs browser tab (the iOS eviction risk)
- **`navigator.storage.persisted()` / `persist()` result**
- HMAC-SHA1 import actually permitted
- camera permission, **plus** a stream teardown/re-acquire cycle to surface the
  iOS 252465 "black after backgrounding" failure
- `getUserMedia` exposure

Run it on as many real handsets as the school can borrow — a Tecno, an OPPO, an
iPhone. The matrix above predicts outcomes; only a real device confirms them.

---

## 7. Open risks, ranked

1. **iOS installed-PWA camera failing to acquire or going black on resume.**
   Real, recurrent, and only observable on hardware. Highest risk to the demo.
2. **iOS 7-day eviction if the PWA isn't installed.** Mitigated by install
   instructions + detection + fast re-enrolment.
3. **Stale OEM browsers on entry-level Transsion devices.** Removed by requiring
   Chrome.
4. **jsQR performance on low-end hardware.** ~40KB of JS scanning every video
   frame; needs a Web Worker and frame-skipping, measured on the slowest device
   the school has. Not yet tested — this is step 3.
5. **Background killing.** Not applicable to this flow. Documented so nobody
   adds a background timer later without re-reading this.