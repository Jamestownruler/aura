// The real PWA, in a real browser, against a fake camera.
//
// e2e/browser.test.mjs exercises the scanner MODULE. This one loads
// pwa/index.html -- the actual app the student will hold -- and drives it.
//
// What is different and why it is worth having:
//
//   - the camera path is entered by clicking the real button, so a regression in
//     the wiring (wrong dep passed to createScanner, canvas never sized, result
//     callback wired to nothing) fails here even though the module still works;
//   - the response QR is read back OFF THE CANVAS by the real jsQR, so a QR the
//     phone draws but the kiosk cannot read is caught here rather than in a
//     classroom. That is the single most step-4-specific failure available to
//     test, and it is fully offline-testable.

import { createServer } from 'node:http';
import { readFile, rm } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

import { launch } from './cdp.mjs';
import { writeQrVideo } from './fake-camera.mjs';
import { encodeChallenge, encodeEnrolment } from '../pwa/payloads.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) { pass++; console.log(`  ok    ${name}${detail ? ` — ${detail}` : ''}`); }
  else { fail++; console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
  return ok;
};

const MIME = {
  '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json',
};

function serve(root) {
  const server = createServer(async (req, res) => {
    let body;
    let type;
    try {
      const rel = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([/\\])+/, '');
      const file = join(root, rel);
      if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
      // Read BEFORE writing headers. Writing first and awaiting second means a
      // missing file (manifest.json does not exist until step 5) reaches the
      // 404 branch after headers are already sent, and node throws
      // ERR_HTTP_HEADERS_SENT -- killing the run for a missing favicon.
      body = await readFile(file);
      type = MIME[extname(file)] ?? 'application/octet-stream';
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
    res.end(body);
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, port: server.address().port })));
}

async function waitFor(s, expr, { timeoutMs = 25000, label = expr } = {}) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const v = await s.eval(expr);
    if (v) return v;
    await new Promise((r) => setTimeout(r, 60));
  }
  throw new Error(`timed out waiting for: ${label}`);
}

const ENROL = encodeEnrolment({
  lrn: '107901160027', name: 'Dela Cruz', section: 'am', secret: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
});
const NONCE = '4b81e0a1c2d3e4f5a6b7c8d9e0f1a2b3';

const videoPath = join(tmpdir(), 'aura-app-enrol.y4m');
writeQrVideo(videoPath, ENROL, { hold: 40 });

const { server, port } = await serve(ROOT);
const base = `http://127.0.0.1:${port}/pwa/index.html`;

console.log('\napp shell e2e — the real pwa/index.html in a real browser');

let handle;
try {
  handle = await launch({ videoFile: videoPath });
  const s = await handle.cdp.newPage();

  const errors = [];
  handle.cdp.on('Runtime.exceptionThrown', (p) => {
    errors.push(p?.exceptionDetails?.exception?.description ?? 'exception');
  });

  await s.goto(base);
  await waitFor(s, 'window.__auraReady === true', { label: 'app boot' });

  check('the app boots to an explicit Not enrolled state',
    await s.eval(`document.getElementById('enrolBadge').textContent === 'Not enrolled'`),
    await s.eval(`document.getElementById('enrolBadge').textContent`));

  check('no remote script tags — storage.js rests on this',
    await s.eval(`[...document.querySelectorAll('script[src]')].filter(x => !x.src.startsWith(location.origin)).length === 0`));

  // The stronger version of the same rule. "No remote resources" is the rule;
  // a script tag is only the way it used to be broken. A stylesheet, an image
  // or a @font-face from another origin is just as much a third party on the
  // page, and a remote FONT is the one that would break the app offline as
  // well as the security argument.
  const remoteResources = await s.eval(`(() => {
    const offenders = [];
    const isLocal = (url) => {
      if (!url) return true;
      if (url.startsWith('#') || url.startsWith('data:') || url.startsWith('blob:')) return true;
      try { return new URL(url, location.href).origin === location.origin; }
      catch { return false; }
    };
    for (const el of document.querySelectorAll('[src], [href]')) {
      const url = el.getAttribute('src') || el.getAttribute('href');
      if (!isLocal(url)) offenders.push(el.tagName + ' ' + url);
    }
    for (const sheet of document.styleSheets) {
      let rules;
      try { rules = sheet.cssRules; } catch { continue; }
      for (const rule of rules) {
        if (rule.type !== 5) continue; // CSSFontFaceRule
        const src = rule.style.getPropertyValue('src') || '';
        for (const m of src.matchAll(/url\(['\"]?([^'\")]+)['\"]?\)/g)) {
          if (!isLocal(m[1])) offenders.push('@font-face ' + m[1]);
        }
      }
    }
    return offenders;
  })()`);
  check('no remote resources of any kind - storage.js rests on this',
    remoteResources.length === 0,
    remoteResources.length ? remoteResources.join(', ') : 'scripts, styles, images and fonts are all same-origin');

  // --- camera path, entered the way a student enters it -------------------
  await s.eval(`document.getElementById('btn-scan-unenrolled').click()`);
  await waitFor(s, `window.__auraApp.state === 'enrolled'`, { label: 'enrolment via camera' });

  check('a camera-delivered enrolment QR stores the student',
    await s.eval(`window.localStorage.getItem('aura.qr.v1.enrolment.107901160027') !== null`));

  check('the header shows the student, not a blank',
    await s.eval(`document.getElementById('whoName').textContent === 'Dela Cruz'`),
    await s.eval(`document.getElementById('whoName').textContent`));

  check('the badge flips to Enrolled',
    await s.eval(`document.getElementById('enrolBadge').textContent === 'Enrolled'`));

  check('the enrolled student is listed',
    await s.eval(`document.querySelectorAll('#studentList li').length === 1`));

  // --- the challenge, then the response the kiosk must read ---------------
  //
  // The challenge arrives through app.onScanned rather than the camera here:
  // the fake video can only hold one code per browser launch, and the camera
  // path is exactly what the assertions just above proved.
  await s.eval(`window.__auraApp.onScanned(${JSON.stringify(encodeChallenge({ lrn: '107901160027', nonce: NONCE }))})`);
  await waitFor(s, `window.__auraApp.state === 'result'`, { label: 'result state' });

  check('a matching challenge produces a response',
    await s.eval(`window.__auraApp.result === 'ok' && window.__auraApp.responsePayload !== null`),
    await s.eval(`window.__auraApp.responsePayload ?? 'null'`));

  // The load-bearing assertion of step 4: the QR the phone draws must be
  // readable by the kiosk. Decoded here by the same jsQR the kiosk will use.
  const roundTrip = await s.eval(`(async () => {
    const { jsQRDecode } = await import('/pwa/jsqr-adapter.mjs');
    const c = document.getElementById('response');
    const ctx = c.getContext('2d', { willReadFrequently: true });
    const img = ctx.getImageData(0, 0, c.width, c.height);
    const out = jsQRDecode(img.data, c.width, c.height, { inversionAttempts: 'dontInvert' });
    return { text: out?.data ?? null, w: c.width, h: c.height };
  })()`, { timeoutMs: 30000 });

  check('the response canvas decodes with the real jsQR', roundTrip.text !== null,
    `${roundTrip.w}x${roundTrip.h}`);

  check('and it decodes to EXACTLY the payload the kiosk expects',
    roundTrip.text === await s.eval(`window.__auraApp.responsePayload`),
    roundTrip.text ?? 'nothing decoded');

  check('the decoded response is a valid aura://r payload',
    await s.eval(`(async () => {
      const { decodePayload } = await import('/pwa/payloads.js');
      try {
        const d = decodePayload(window.__auraApp.responsePayload);
        return d.type === 'r' && d.lrn === '107901160027' && d.resp.length === 16;
      } catch { return false; }
    })()`));

  check('the response view asks the student to show it to the tablet',
    await s.eval(`document.getElementById('resultTitle').textContent.includes('tablet')`),
    await s.eval(`document.getElementById('resultTitle').textContent`));

  // --- no silent dead ends -----------------------------------------------
  await s.eval(`document.getElementById('btn-done').click()`);
  check('Done returns to a usable state',
    await s.eval(`window.__auraApp.state === 'enrolled'`));

  await s.eval(`window.__auraApp.onScanned('https://example.com/not-aura')`);
  check('a foreign QR lands in RESULT with a reason',
    await s.eval(`window.__auraApp.state === 'result' && !!window.__auraApp.lastError`),
    await s.eval(`window.__auraApp.lastError`));

  check('Done still works from an error state',
    await s.eval(`document.getElementById('btn-done').click(); window.__auraApp.state === 'enrolled'`));

  // --- settings / re-enrol is reachable ----------------------------------
  await s.eval(`document.getElementById('btn-settings-open').click()`);
  check('Settings opens',
    await s.eval(`!document.getElementById('view-settings').hidden`));
  check('Re-enrol is one tap from settings',
    await s.eval(`!document.getElementById('btn-reenrol').hidden`));

  check('no uncaught page exceptions during the whole run', errors.length === 0,
    errors.slice(0, 2).join(' | '));

  await handle.close();
} catch (e) {
  fail++;
  console.error(`  FAIL  harness crashed — ${e.message}`);
  await handle?.close?.().catch(() => {});
} finally {
  server.close();
  await rm(videoPath, { force: true }).catch(() => {});
}

console.log(`\n${fail === 0 ? 'APP SHELL E2E PASSED' : 'APP SHELL E2E FAILED'} — ${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);