# Pick this up when you're at the machine

**Hosting is done.** The phone app is live and verified. What's left is the one
thing no remote work can do: point two real phones at each other.

Time needed: about 10 minutes.

---

## Live now

**https://aura-qr.pages.dev**

Project: `aura-qr` (Cloudflare Pages, account `Lxxnndr@gmail.com`).

Verified against the real HTTPS deployment, not just locally:

| Check | Result |
|---|---|
| Page loads over HTTPS | yes |
| Secure context (`window.isSecureContext`) | yes — required by camera + crypto |
| `crypto.subtle` available | yes — HMAC-SHA1 can run |
| `getUserMedia` available | yes — camera can open |
| App boots to "Scan enrolment code" | yes, no console errors |
| Service worker registers and controls | yes |
| **Offline, network fully cut, reload** | **yes — app still boots** |

The offline test was not simulated locally: the network was disabled in the
browser and the page reloaded with no connection. It came back up. That's the
whole point of the PWA, proven on the deployed origin.

The kiosk app's constant already points here (`AURA_QR_ORIGIN` in
`src/features/biometrics/qr/hosting.ts`), so **no code change is needed** — the
"Open AuRA QR on a phone" link in Settings will now appear.

---

## The only task left: prove it on two phones

Everything up to here is logic, tests and a real browser. This is the physical
part, and it's the part most likely to surprise us.

You need: the kiosk phone **and** one student phone.

THE INSTALL FIX IS DEPLOYED. If you already added the icon before, **delete
that icon first** — it was installed with the old start_url and will keep
failing. Then:

1. Delete the old AuRA icon from your home screen
2. Open **https://aura-qr.pages.dev** in Chrome
3. **⋮ menu → Install app** (it is there now — the app has real icons, which
   is what Chrome requires before it will offer it)
4. Launch it from the new icon

On iPhone it is still **Share → Add to Home Screen**, which is the same thing
on iOS — there is no separate install there.

Do not skip step 1. The old icon points at `/index.html`, and that is the one
that shows ERR_FAILED.

### 0. Optional: turn on the research server

If you want the check-in records to reach this machine automatically instead of
by hand:

1. Kiosk → **Export → Research server → Set up**
2. Paste the **write token** (it is in `AURA-SERVER-TOKENS.txt`, next to this
   file's folder)
3. **Send now** — the records go to the server and come back as CSV

The biometric templates never go anywhere. What arrives is: who checked in,
when, which factor, and the score.

### 1. Enrol the phone (once)

1. Kiosk → **Settings → Phone check-in → pick the student → Done**
2. A QR code appears. **Do not photograph it** — it is that student's key.
3. On the student phone, open **https://aura-qr.pages.dev**
4. **Add to Home Screen** (Share → Add to Home Screen on iPhone; ⋮ menu on Android)
5. Open it *from the home screen icon*, tap **Scan enrolment code**, and point the
   camera at the kiosk's code

> **Why the home screen step matters, especially on iPhone:** iOS deletes app
> data after 7 days without use *in a browser tab*. The enrolment would vanish
> silently — the app still renders, just "not enrolled". Installed to the home
> screen it is exempt. If a student ever says "it forgot my code", this is why.

### 2. Check in

1. Kiosk → Home → pick the student → **Phone check-in**
2. Kiosk shows a code ("Step 1 of 2 — show your code") → student phone taps
   **Scan tablet code** and points at it
3. Phone shows an answer code → turn the phone around, point it back at the
   kiosk's camera, and tap **Read my answer** on the kiosk
4. Kiosk confirms the student

### If it fails

That is exactly what this test is for. Note which step broke and what you saw.

The three things that have never been exercised, in order of likelihood:

1. **The kiosk's native camera.** The phone's scanner is proven in a real
   browser. The kiosk decodes differently — jsQR over VisionCamera frames — and
   that code path has never run on hardware. Nothing has ever scanned a QR with
   it.
2. **The two-scan gesture.** Point phone at kiosk, then point phone's screen back
   at the kiosk camera. `STATUS.md` flags this as the most likely thing to be
   unusable, and it's never been tried with a person holding two phones.
3. **iOS camera permission** in an installed PWA (it's marked "bug-prone" in
   `COMPATIBILITY.md`).

If it works first try, the QR factor is finished.

---

## What was already done (nothing for you here)

- Two-scan flow built and wired: Settings enrolment, QR in the biometric choice,
  same accept/reject path as face and palm
- 320 automated QR checks, 37 app tests, typecheck, lint, repo security guard — all green
- Pushed to a private GitHub repo (`lxxaadxn/aura`)
- Deployed to Cloudflare Pages and verified live, including offline

---

## Two things to sort out

**1. Rotate the Cloudflare credentials.** The API token and R2 keys shared to
deploy this were pasted into a chat, so treat them as exposed. Revoke and issue
new ones at dash.cloudflare.com → My Profile → API Tokens. Nothing in the repo
contains them (verified), so no cleanup is needed — just rotate.

The deployment itself does not need the token to keep running; it only needed it
to upload.

**2. Keep the GitHub repo private.** Palm images named after individual students
were found in git history and purged before the repo was created, so they were
never published. Staying private keeps it that way. Free GitHub Pages would
require making it public — which is why hosting is on Cloudflare instead.

**3. The research-server tokens.** The write token in
`AURA-SERVER-TOKENS.txt` is now pasted into the kiosk. That is fine — it is
sealed in the device vault — but if that file is ever shared, rotate both
tokens with `wrangler pages secret put` and re-enter the write one in the app.

---

## If you need to redeploy later

```bash
cd D:\kikodector-master\AuRA-QR

node scripts\build-deploy.mjs --out <folder>   # builds the exact file set
node scripts\build-deploy.mjs --check          # verifies it, writes nothing

cd <folder>
npx wrangler pages deploy . --project-name=aura-qr --branch=main
```

Wrangler needs `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in the
environment. Do not put them in a file in this repo.

`build-deploy.mjs` exists because the first deploy folder silently omitted
`sw.js` — the app registered a worker that 404'd, which would have meant offline
never worked while every online test passed. It now fails the build if `sw.js`
or `_headers` is missing.

---

## Longer docs

- `AuRA-QR/STATUS.md` — where the project is, what's unproven, open decisions
- `AuRA-QR/DEPLOY.md` — hosting details and requirements
- `AuRA-QR/PWA-PLAN.md` — the design