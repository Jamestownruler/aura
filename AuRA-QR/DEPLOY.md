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

| Setting | Value |
|---|---|
| Framework preset | None |
| Build command | `node scripts/vendor-deps.mjs` |
| Build output directory | `pwa` |
| Root directory | `AuRA-QR` |
| Node version | 18 or newer |

Then the site is served at the **root** of the project domain
(`https://<project>.pages.dev`), which is what the service worker scope and the
manifest `start_url` both assume. There is no `/REPO/` subpath on this host.

After the first deploy, set `AURA_QR_ORIGIN` in
`kikodector-master/src/features/biometrics/qr/hosting.ts` to the real origin and
rebuild the kiosk app. That constant is the only place the URL exists.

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