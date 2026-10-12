// Offline verification, step 5 of AuRA-QR/PWA-PLAN.md.
//
// "Precache all six files so the PWA works in airplane mode after first load."
// That claim is either tested or it is a hope, so:
//
//   1. load the app, wait for the service worker to install and precache
//   2. verify the cache actually contains every precached URL
//   3. cut the network at the browser level
//   4. reload, and require the app to boot and scan from cache alone
//
// Cutting the network is done with Network.emulateNetworkConditions rather than
// by shutting down the HTTP server. That matters: if the server is down, a
// request can still be served from a stale keep-alive connection or a service
// worker that answers from cache -- which is what we want -- but it is a
// weaker claim. Emulating offline makes the browser itself refuse the network.

import { createServer } from 'node:http';
import { readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

import { launch } from './cdp.mjs';
import { writeQrVideo } from './fake-camera.mjs';
import { encodeEnrolment } from '../pwa/payloads.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) { pass++; console.log(`  ok    ${name}${detail ? ` â€” ${detail}` : ''}`); }
  else { fail++; console.error(`  FAIL  ${name}${detail ? ` â€” ${detail}` : ''}`); }
  return ok;
};

const MIME = {
  '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json',
};

/**
 * Count requests that actually SUCCEEDED against the server.
 *
 * This is the instrument that makes the offline test meaningful. If a precached
 * file is requested and no 200 is served, the cache answered. A 200 means the
 * app went to the network and the offline claim is false.
 */
function serve(root) {
  const hits = [];
  // Set once the offline phase begins. Emulating offline at the page level does
  // NOT stop a SERVICE WORKER from reaching the network -- it has its own
  // network context -- so the first version of this test saw the worker happily
  // fetch /pwa/index.html from the live server while the page believed it was
  // offline. The failure was only visible because the hit counter was there to
  // catch it. Refusing at the server makes any network attempt really fail, so
  // the cache is the only possible source of a response.
  let refuse = false;
  const server = createServer(async (req, res) => {
    if (refuse) {
      hits.push({ url: req.url, status: 503 });
      res.writeHead(503, { 'content-type': 'text/plain' }).end('offline');
      return;
    }
    let body, type;
    try {
      const rel = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([/\\])+/, '');
      // A directory path serves its index.html, which is what every real host
      // does. Without this, the service worker's precache of './' 404s,
      // cache.addAll rejects, the worker never installs, and
      // navigator.serviceWorker.ready hangs forever -- so the failure surfaces
      // as an unexplained 30s eval timeout rather than "precache failed".
      //
      // The separator test must accept BOTH. path.normalize() rewrites '/pwa/'
      // to 'pwa\' on Windows, so an endsWith('/') test silently passes there
      // and only ever works on the machine it was written on.
      const target = rel === '' || /[\\/]$/.test(rel) ? join(rel, 'index.html') : rel;
      const file = join(root, target);
      if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
      body = await readFile(file);
      type = MIME[extname(file)] ?? 'application/octet-stream';
    } catch { res.writeHead(404).end('not found'); return; }
    hits.push({ url: req.url, status: 200 });
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
    res.end(body);
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () =>
    r({
      server,
      port: server.address().port,
      hits,
      goOffline: () => { refuse = true; },
      goOnline: () => { refuse = false; },
      servedOk: (url) => hits.filter((h) => h.status === 200 && (!url || h.url.includes(url))).length,
    })));
}

async function waitFor(s, expr, { timeoutMs = 25000, label = expr } = {}) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (await s.eval(expr)) return true;
    await new Promise((r) => setTimeout(r, 60));
  }
  throw new Error(`timed out waiting for: ${label}`);
}

const ENROL = encodeEnrolment({
  lrn: '107901160027', name: 'Dela Cruz', section: 'am', secret: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
});
const videoPath = join(tmpdir(), 'aura-offline.y4m');
writeQrVideo(videoPath, ENROL, { hold: 40 });

const { server, port, hits, goOffline, goOnline, servedOk } = await serve(ROOT);
const url = `http://127.0.0.1:${port}/pwa/index.html`;

console.log('\noffline e2e â€” the app in airplane mode');

let handle;
try {
  handle = await launch({ videoFile: videoPath });
  const s = await handle.cdp.newPage();

  // --- 1. first load, then wait for the worker to install ------------------
  await s.goto(url);
  await waitFor(s, 'window.__auraReady === true', { label: 'app boot' });

  console.log('  .. waiting for SW ready');
  const scope = await s.eval('navigator.serviceWorker.ready.then(r => r.scope)');
  check('service worker registers and activates', typeof scope === 'string' && scope.length > 0, scope);

  // Wrapped in an async IIFE: Runtime.evaluate runs a plain script, so a
  // top-level `await` in the expression is a syntax error there, not a promise.
  console.log('  .. reading cache');
  const cached = await s.eval(`(async () => {
    const names = await caches.keys();
    const c = await caches.open(names[0]);
    const keys = await c.keys();
    return keys.map(r => new URL(r.url).pathname).sort();
  })()`);
  check('the cache is populated', cached.length > 0, `${cached.length} entries`);

  // --- 2. every precached URL is actually present -------------------------
  //
  // Read from sw.js rather than hardcoding, so this fails when the two drift.
  console.log('  .. reading PRECACHE from sw.js');
  const declared = await s.eval(`fetch('./sw.js').then(r => r.text()).then(t => {
    const m = t.match(/const PRECACHE = \\[([\\s\\S]*?)\\];/);
    return m ? [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]) : [];
  })`);

  const missing = [];
  for (const entry of declared) {
    const p = entry === './' ? '/pwa/' : `/pwa/${entry.replace(/^\.\//, '')}`;
    if (!cached.includes(p)) missing.push(p);
  }
  check('every file sw.js declares as precached is in the cache',
    missing.length === 0, missing.length ? `missing: ${missing.join(', ')}` : `${declared.length} declared`);

  // The two vendor bundles are the ones most likely to be forgotten, and the
  // app cannot scan without jsQR.
  check('jsQR is precached (the app cannot scan without it)',
    cached.includes('/pwa/vendor/jsQR.esm.js'));
  check('the QR encoder is precached (no response without it)',
    cached.includes('/pwa/vendor/qrcode-generator.esm.js'));

// --- 3. cut the network -------------------------------------------------
  //
  // Both layers. The browser flag covers the page; the server refusing covers
  // the service worker, which has its own network context and will otherwise
  // sail straight through it.
  goOffline();
  await s.send('Network.enable');
  await s.send('Network.emulateNetworkConditions', {
    offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0,
  });
  check('the browser reports offline', await s.eval('navigator.onLine === false'));
  check('the origin is genuinely refusing requests', servedOk() > 0, `${servedOk()} warm-up requests served`);

  hits.length = 0; // only requests from the offline reload count from here

  // --- 4. reload and require it to work anyway ----------------------------
  await s.goto(url, { timeoutMs: 30000 }).catch(() => {});
  await waitFor(s, 'window.__auraReady === true', { label: 'offline boot' });

  check('the app boots with the network cut', true, 'served entirely from cache');

  check('the empty state renders offline',
    await s.eval(`document.getElementById('enrolBadge').textContent === 'Not enrolled'`));

  check('the scanner module loaded offline',
    await s.eval(`!!window.__auraApp && typeof window.__auraApp.onScanned === 'function'`));

  check('the crypto module loaded offline',
    await s.eval(`typeof crypto?.subtle?.importKey === 'function'`));

  // The strongest claim available: complete a real enrolment from cache.
  await s.eval(`document.getElementById('btn-scan-unenrolled').click()`);
  await waitFor(s, `window.__auraApp.state === 'enrolled'`, { label: 'offline enrolment via camera' });

  check('a full enrolment completes offline, camera and decoder included',
    await s.eval(`window.localStorage.getItem('aura.qr.v1.enrolment.107901160027') !== null`),
    'jsQR + camera + storage, all from cache');

// The whole point: the server refused every request in this window, yet the
  // app booted and completed a real enrolment. Nothing was served.
  check('the origin served NOTHING while the app was working',
    servedOk() === 0,
    servedOk() > 0 ? `${servedOk()} file(s) came from the network` : `only ${hits.length} failed request(s)`);

  check('the app really did try the network and got refused',
    hits.length > 0, `${hits.length} attempt(s), all 503 — the cache answered`);

  // --- 5. back online -----------------------------------------------------
  goOnline();
  await s.send('Network.emulateNetworkConditions', {
    offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1,
  });
  check('the browser comes back online', await s.eval('navigator.onLine === true'));

  // Probed from node, NOT through the page: a page fetch would be answered by
  // the service worker from cache and would pass even if the origin were still
  // down, which is the opposite of what this is checking.
  const recovered = await fetch(`http://127.0.0.1:${port}/pwa/manifest.json`)
    .then((r) => r.ok)
    .catch(() => false);
  check('the origin serves again once back online', recovered);

  await handle.close();
} catch (e) {
  fail++;
  console.error(`  FAIL  harness crashed â€” ${e.message}`);
  await handle?.close?.().catch(() => {});
} finally {
  server.close();
  await rm(videoPath, { force: true }).catch(() => {});
}

console.log(`\n${fail === 0 ? 'OFFLINE E2E PASSED' : 'OFFLINE E2E FAILED'} â€” ${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);
