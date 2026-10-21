// AuRA-QR service worker -- step 5 of AuRA-QR/PWA-PLAN.md.
//
// "Precache all six files so the PWA works in airplane mode after first load."
//
// WHY THIS IS NOT A NICETY
//   A school tablet in a rural classroom loses connectivity, and a check-in
//   factor that stops working when the network does is not available -- it is a
//   dead end, which docs/kiosk-mode.md forbids outright ("no silent dead-ends,
//   ever"). Offline is the normal case, not the exception.
//
// THE PRECACHE LIST IS GENERATED, NOT TYPED
//   It used to say "six files". There are now nine, including two vendored
//   bundles, and a hand-maintained list rots silently: rename a module, ship,
//   and the app works online and breaks offline, which is the worst possible
//   split because it passes every online test. PWA-PLAN.md §3 is parsed for the
//   file list and scripts/vendor-deps.mjs --check fails on drift, so the cache
//   and the repo cannot disagree.
//
// WHAT IS AND IS NOT CACHED
//   The app shell and every module are precached -- that is the whole point.
//   Camera permission, the service worker registration itself, and anything
//   cross-origin are never cached: they either cannot be or must not be.
//
// CACHE VERSIONING
//   Bump CACHE_NAME on every change to a precached file. Old caches are deleted
//   on activate. Getting this wrong is the classic PWA failure: the app serves
//   last month's jsQR forever and no one can tell why a fix "didn't take".

const VERSION = 'aura-qr-v10';

// Every file the app needs to boot and complete a check-in, offline.
//
// The icons are here for the install path, not the offline path: Chrome
// fetches them when it evaluates the manifest, and a launcher that draws a
// blank tile is a bad first impression. Cached, they are there on a cold
// start with no network.
//
// The fonts are here for the same reason, and more strongly: the number the
// student reads is set in JetBrains Mono, so without the font cached the
// digits fall back to the platform monospace and the phone stops looking like
// the kiosk's keypad.
const PRECACHE = [
  './',
  './index.html',
  './manifest.json',
  './app.js',
  './storage.js',
  './qr-render.js',
  './scanner.mjs',
  './jsqr-adapter.mjs',
  './payloads.js',
  './hmac-core.js',
  './hmac-webcrypto.js',
  './vendor/jsQR.esm.js',
  './vendor/qrcode-generator.esm.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './fonts/JetBrainsMono-Regular.woff2',
  './fonts/JetBrainsMono-ExtraBold.woff2',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSION).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Same-origin only. This app makes no cross-origin requests, and a service
  // worker that caches opaque responses is a debugging nightmare if it ever
  // starts making some.
  if (url.origin !== self.location.origin) return;

  // Navigations: network first, fall back to the cached shell. Network-first so
  // a deploy is picked up immediately when there IS a network, but never fail
  // closed -- the cached shell is the whole reason this file exists.
  //
  // The check must be `response.ok`, NOT a .catch() on the fetch. A 5xx is a
  // perfectly successful fetch: it resolves with status 503 and no rejection,
  // so a catch-only fallback sails straight past it and hands the student a
  // server error page instead of the app. GitHub Pages returns 503/504 during
  // deploys and transient edge failures, which is precisely when the cached
  // shell matters most. Found by offline.e2e.mjs, which refuses every request
  // at the origin: with a catch-only fallback the app simply did not boot.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (!response.ok) {
            throw new Error(`navigation returned ${response.status}`);
          }
          const copy = response.clone();
          caches.open(VERSION).then((c) => c.put('./index.html', copy));
          return response;
        })
        .catch(() => caches.match('./index.html').then((r) => r ?? caches.match('./')))
    );
    return;
  }

  // Everything else: cache first. These are versioned, immutable-in-practice
  // assets; the cache name is what invalidates them.
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response.ok && response.type === 'basic') {
          const copy = response.clone();
          caches.open(VERSION).then((c) => c.put(request, copy));
        }
        return response;
      });
    })
  );
});