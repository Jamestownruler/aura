# Pick this up when you're at the machine

Everything here was finished remotely and has **not been touched by a human at a
keyboard yet**. Nothing on this page needs you to read code.

Time needed: about 15 minutes.

---

## The short version

The QR check-in factor is built and tested. It needs two things you personally
must do:

1. **Put the student's phone app online** (Cloudflare, ~10 min, all clicking).
2. **Prove the two-scan flow on two real phones** (~5 min, nothing to build).

After that the QR factor works. Nothing else is blocked on you tonight.

---

## Task 1 — Put the phone app online (Cloudflare)

The phone app (a PWA) is already built and verified. It just needs to be
uploaded somewhere with HTTPS — HTTPS is mandatory because the camera and the
crypto both refuse to work without it.

### Where the files are

```
C:\Users\alexa\AppData\Local\Temp\opencode\cf-deploy2
```

14 files, 391 KB. Do **not** rebuild or edit anything in there — it is verified
as-is. It contains no student photos and no student names (checked).

> If that folder is gone (temp files can be cleared), regenerate it:
> ```bash
> cd D:\kikodector-master\AuRA-QR
> node scripts\build-deploy.mjs --out <somewhere>
> ```
> `node scripts\build-deploy.mjs --check` verifies the file set without writing
> anything — it fails if `sw.js` or `_headers` is missing.

### What to click

1. Sign in at **dash.cloudflare.com**
2. Left sidebar → **Workers & Pages** → **Create application** → **Pages**
   → **Upload assets** (this is the "Direct Upload" option)
3. Project name: `aura-qr` (gives you `aura-qr.pages.dev`)
4. Drag the `cf-deploy2` **folder** in
5. Click **Deploy site**

That's it. No build command, no GitHub connection, no repository.

### Write down the URL

You'll get something like `https://aura-qr.pages.dev`. **Send it to me** — I
need it for step 2.

### Why Cloudflare and not GitHub

Both were set up. GitHub holds the code; Cloudflare holds the live site. They
serve different purposes and both are wanted:

- **GitHub** (`github.com/lxxaadxn/aura`, private) = backup + history.
- **Cloudflare** = the live site. No PII goes there, because only the PWA folder
  is uploaded — never the repo.

---

## Task 2 — Tell the app where the site is

Once I have the URL, I do this. But if you'd rather do it yourself:

**File:** `D:\kikodector-master\kikodector-master\src\features\biometrics\qr\hosting.ts`

**Line 48**, change:

```ts
export const AURA_QR_ORIGIN = 'https://aura-qr.pages.dev';
```

to your real URL (keep the `https://`, drop any trailing slash). That is the
**only** place the URL exists — that's deliberate, so it can't drift.

Then verify nothing broke:

```bash
cd D:\kikodector-master\kikodector-master
node scripts\guard.mjs      # must print GUARD PASSED
```

The app won't show the "Open AuRA QR on a phone" link until this is a real URL —
that's on purpose, so a placeholder never gets shown to a teacher.

---

## Task 3 — Prove it on two real phones

This is the last unproven thing, and it's the one that matters. Everything up to
here is logic and tests; this is the physical part.

You'll need: the kiosk phone **and** one student phone.

### 3a. Enrol the phone (once)

On the kiosk: **Settings → Phone check-in → pick the student → Done.**
A QR code appears. Do **not** photograph it — it's the student's key.

On the student phone: open the URL from step 1, then **Add to Home Screen**.

> **Important, especially on iPhone:** it must be added to the home screen, not
> just bookmarked in a browser tab. iOS wipes app data after 7 days of not using
> it in a tab, and the student's enrolment silently disappears. Installed apps are
> exempt. If a student says "it forgot my enrolment" — this is why.

Scan the kiosk's code with the phone.

### 3b. Check in

1. Kiosk: Home → pick the student → Phone check-in
2. Kiosk shows a code → student phone scans it
3. Phone shows an answer code → point it back at the kiosk camera
4. Kiosk should confirm the student

### If it doesn't work

That is the point of doing it. Note which step broke and what you saw, then tell
me. The likeliest candidates, all of which only a real lens can answer:

- Camera won't focus / decodes too slowly (glare, cheap lens)
- Works in a browser tab but not from the home screen
- iOS-specific camera permission prompt

**Nothing here is a code problem that's already known.** If it works first try,
that's the last unproven thing proven and the QR factor is done.

---

## What was already finished (nothing to do)

- Two-scan QR flow built and wired into the kiosk — Settings enrolment, QR in the
  biometric choice, same accept/reject path as face and palm
- 320 automated QR checks green, including a real headless-browser offline test
- 37 app tests, typecheck, lint, and the repo security guard all passing
- Pushed to a private GitHub repo, so the work is safely backed up
- **Student biometric data found in git history and removed.** Worth knowing
  about, and it will stay removed — see below.

---

## One thing to know about the privacy work

While preparing the push, palm images named after individual students were found
in git history (they were removed from the working tree months earlier but were
still recoverable from old commits). They were purged across all commits before
the repo was created, so they were never published anywhere.

Two consequences for you:

1. **Don't make the GitHub repo public** without asking. It's private now, and
   it should stay that way. Free GitHub Pages requires a public repo — which is
   exactly why hosting the PWA on Cloudflare is the better arrangement.
2. If you ever need those tuning images back, check whether you have a local
   copy — they're gone from git.

---

## If something's confusing

There's a fuller status doc in `AuRA-QR/STATUS.md`, and the deploy details in
`AuRA-QR/DEPLOY.md`. Ask — that's cheaper than guessing.