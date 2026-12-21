// End-to-end: run the REAL scanner in a REAL browser against a FAKE camera.
//
// This is the check that node cannot do. Everything below the pure-function
// line -- getUserMedia, permission, <video> playback, canvas readback, frame
// timing, decode -- is browser code that had never executed before.
//
// What it proves and what it does not:
//
//   PROVES   the camera pipeline works end to end; the vendored jsQR loads as
//            ESM in a browser; the adapter's options reach jsQR in-browser;
//            decoding survives rotation, scale and glare as delivered by a
//            camera; crypto.subtle offers HMAC-SHA1 here; the page runs in a
//            secure context.
//
//   DOES NOT PROVE   anything about a physical lens. Focus, rolling shutter,
//            motion blur and real screen glare are not modelled. Nor anything
//            about iOS Safari, which is a different engine entirely. Passing
//            this is necessary, not sufficient.

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { rm } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

import { launch } from './cdp.mjs';
import { writeQrVideo } from './fake-camera.mjs';
import { encodeEnrolment } from '../pwa/payloads.js';

// Build the fixture with the PRODUCTION encoder rather than hand-writing the
// string. Hand-written payloads were wrong twice while writing this file
// (missing "section", then missing "secret") and each wrong payload turns into
// a decodePayload failure that looks like a scanner bug. Deriving it means the
// test cannot drift from the schema.
const ENROL = encodeEnrolment({
  lrn: '107901160027',
  name: 'Dela Cruz',
  section: 'am',
  secret: 'JBSWY3DPEHPK3PXP',
});

const ROOT = fileURLToPath(new URL('..', import.meta.url));

let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) { pass++; console.log(`  ok    ${name}${detail ? ` — ${detail}` : ''}`); }
  else { fail++; console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
  return ok;
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
};

function serve(root) {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x');
      const rel = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
      const file = join(root, rel);
      if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
      const body = await readFile(file);
      res.writeHead(200, {
        'content-type': MIME[extname(file)] ?? 'application/octet-stream',
        // A cache or service worker would silently serve an old scanner, which
        // is the classic way a browser test lies about what it exercised.
        'cache-control': 'no-store',
      });
      res.end(body);
    } catch {
      res.writeHead(404).end('not found');
    }
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

async function waitReady(s, timeoutMs = 15000) {
  const until = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < until) {
    last = await s.eval('({ ready: window.__ready === true, err: window.__bootError ?? null })');
    if (last.ready) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`harness module never became ready${last?.err ? `: ${last.err}` : ''}`);
}

const SCENARIOS = [
  { key: 'upright', label: 'upright', video: {}, opts: {} },
  { key: 'rotated', label: 'rotated 90 deg', video: { turns: 1 }, opts: {} },
  { key: 'inverted', label: 'inverted (light-on-dark)', video: { invert: true }, opts: { inversion: 'attemptBoth' } },
  { key: 'glare', label: 'through a glare highlight', video: { glare: true }, opts: {} },
  { key: 'small', label: 'small in frame', video: { scale: 0.55 }, opts: {} },
  // The browser-side counterpart of the node downscaling test: proves
  // decodeWidth works against a real 640x480 camera frame, not a fixture.
  { key: 'upright', label: 'downscaled to 320px', video: {}, opts: { downscale: 320 } },
];

const { server, port } = await serve(ROOT);
const base = `http://127.0.0.1:${port}/e2e/harness.html`;
const written = [];

console.log('\nbrowser e2e — real scanner, real browser, fake camera');

try {
  const paths = {};
  for (const sc of SCENARIOS) {
    const tag = sc.label.replace(/[^a-z0-9]+/gi, '-');
    const p = join(tmpdir(), `aura-${tag}.y4m`);
    writeQrVideo(p, ENROL, { hold: 20, ...sc.video });
    paths[tag] = p;
    written.push(p);
  }

  // --- environment, then each scenario in its own browser ---------------
  //
  // One browser per scenario because the fake video file is chosen by a
  // command-line flag at launch. A fresh profile per launch avoids Chromium's
  // single-instance handoff, where a second launch with the same user-data-dir
  // quietly attaches to the first process instead of starting its own.
  for (const [i, sc] of SCENARIOS.entries()) {
    const tag = sc.label.replace(/[^a-z0-9]+/gi, '-');
    let handle;
    try {
      handle = await launch({ videoFile: paths[tag] });
      const s = await handle.cdp.newPage();
      await s.goto(base);
      await waitReady(s);

      if (i === 0) {
        const env = await s.eval('({ ua: navigator.userAgent, secure: window.isSecureContext, subtle: typeof crypto?.subtle?.importKey })');
        check('page runs in a secure context', env.secure === true,
          'localhost counts as secure, which is why this is testable off-device');
        check('browser is Chromium-family', /Chrome|Chromium|Edg/.test(env.ua), env.ua.slice(0, 46));
        const crypto = await s.eval('window.__auraCrypto()');
        check('real Web Crypto offers HMAC-SHA1', crypto.ok, crypto.ok ? `${crypto.bytes}-byte tag` : crypto.error);
      }

      const optArgs = Object.entries(sc.opts).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(', ');
      const r = await s.eval(`window.__aura({ timeoutMs: 20000${optArgs ? `, ${optArgs}` : ''} })`, { timeoutMs: 60000 });

      check(`decodes a ${sc.label} code from camera frames`, r.ok && r.decoded?.text === ENROL,
        r.ok ? `${r.elapsedMs}ms` : r.decoded ? `decoded wrong text: ${r.decoded.text}` : 'nothing decoded');

      if (i === 0) {
        check('decoded payload passes decodePayload validation', r.decoded?.valid === true,
          r.decoded?.valid ? 'aura://e accepted' : 'REJECTED by the real schema');
        check('scan completes promptly', r.ok && r.elapsedMs < 10000, `${r.elapsedMs}ms`);
      }

      await handle.close();
    } catch (e) {
      fail++;
      console.error(`  FAIL  ${sc.label} scenario — ${e.message}`);
      await handle?.close?.().catch(() => {});
    }
  }
} finally {
  server.close();
  for (const p of written) await rm(p, { force: true }).catch(() => {});
}

console.log(`\n${fail === 0 ? 'BROWSER E2E PASSED' : 'BROWSER E2E FAILED'} — ${pass} passed, ${fail} failed`);
console.log('  Reminder: this models the browser, not a physical lens or iOS WebKit.\n');
process.exit(fail === 0 ? 0 : 1);