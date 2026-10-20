# AuRA-QR PWA — Cloudflare Pages

The student's phone app. The kiosk (the Expo app in `kikodector-master/`) shows
a challenge QR; this app answers it.

## What gets deployed

Only `pwa/` from this repo, and only a subset of it. The deployed bundle must
stay **dependency-free**, because it has to run offline with nothing to fetch —
no CDN, no npm package, no import map.

`scripts/vendor-deps.mjs` assembles that subset. It is generated rather than
hand-listed, and `--check` fails the build if the list rots:

```
index.html  manifest.json  app.js  storage.js  qr-render.js
scanner.mjs  jsqr-adapter.mjs  payloads.js
hmac-core.js  hmac-webcrypto.js
vendor/jsQR.esm.js  vendor/qrcode-generator.esm.js
```

Everything else in `pwa/` is test-only and is not shipped: `selftest.html`,
`vectors.js`, and the `*.test.js` files.

## Deploying

Connect the repository in the Cloudflare dashboard with these settings:

## Deployed

**Live: https://aura-qr.pages.dev** — project `aura-qr`, account
`Lxxnndr@gmail.com`, branch `main`.

This was deployed by direct upload (Wrangler), not by connecting a git repo, so
the repo is never uploaded to the host. Only the PWA file set goes up, which
means no learner data can reach the host even by accident.

### Redeploying

```bash
cd AuRA-QR
node scripts/build-deploy.mjs --out <folder>    # builds the exact file set
cd <folder>
npx wrangler pages deploy . --project-name=aura-qr --branch=main
```

Wrangler reads `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` from the
environment. Keep them out of this repo.

`build-deploy.mjs` derives the file set from `sw.js`'s PRECACHE list and then
**adds `sw.js` and `_headers` explicitly**, failing if either is absent. Both
were missing from the first hand-assembled folder: `sw.js` is not in its own
precache list (a worker cannot precache itself), so the deployed app registered
a worker that 404'd. Offline would have been dead while every online test
passed.

### Alternative: connect a repo instead

If you would rather deploy on push, connect the repository with these settings:

| Setting | Value |
|---|---|
| Framework preset | None |
| Build command | `node scripts/vendor-deps.mjs` |
| Build output directory | `pwa` |
| Root directory | `AuRA-QR` |
| Node version | 18 or newer |

Note this uploads the repository to Cloudflare, which the direct-upload flow
above does not.

The site is served at the **root** of the project domain
(`https://<project>.pages.dev`), which is what the service worker scope and the
manifest `start_url` both assume. There is no `/REPO/` subpath on this host.

`AURA_QR_ORIGIN` in `kikodector-master/src/features/biometrics/qr/hosting.ts` is
already set to the live origin. That constant is the only place the URL exists —
change it here if the deployment ever moves.

## Requirements this hosting must keep

- **HTTPS is mandatory.** `crypto.subtle` and `getUserMedia` are both
  unavailable outside a secure context. Cloudflare provisions TLS
  automatically; nothing in this project terminates TLS itself.
- **The origin must be stable.** iOS ties home-screen installs and their
  storage to the origin. Moving to a different host means every enrolled
  student re-enrols — and one who does not will render the app happily with
  empty storage, which is the silent failure described in `COMPATIBILITY.md` §1.
  If a custom domain is ever coming, adopt it before the first enrolment.
- **Cache headers should not fight the service worker.** The service worker
  precaches the shell and serves cache-first; a CDN holding a stale `sw.js`
  will keep re-installing an old cache. `pwa/_headers` sets `sw.js`,
  `index.html` and `manifest.json` to `no-store` so updates land, caches the
  version-pinned bundles for a year as immutable, and pins the camera to
  `(self)` via `Permissions-Policy`.