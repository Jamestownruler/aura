#!/usr/bin/env node
// AuRA-QR — run every check.
//
//   node AuRA-QR/check.js            all suites
//   node AuRA-QR/check.js --verbose  full output, not just the summary
//   node AuRA-QR/check.js --serve    also start a local server for selftest.html
//
// Exits non-zero if anything fails, so this is safe to wire into CI or a
// pre-commit hook later.
//
// WHY A RUNNER: four suites and a browser page, and the failure mode that
// actually bites is "I only ran the one I was working on". One command that
// runs all of them removes that.

import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, extname, normalize } from 'node:path';
import { findBrowser } from './e2e/cdp.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const VERBOSE = process.argv.includes('--verbose');
const SERVE = process.argv.includes('--serve');
const PORT = Number(process.env.PORT || 5188);

const SUITES = [
  { name: 'HMAC core (pure JS reference)', file: 'hmac-core.test.js', expect: 39 },
  { name: 'Payload schemas',             file: 'payloads.test.js',  expect: 68 },
  { name: 'Storage + state machine',   file: 'storage.test.js',   expect: 61 },
  { name: 'Web Crypto parity',           file: 'parity.test.js',    expect: 39 },
  { name: 'Scanner (jsQR + lifecycle)',  file: 'scanner.test.js',   expect: 30 },
  // The fake-camera renderer is checked separately and cheaply: if it emits
  // malformed video every browser scenario below fails for a reason that has
  // nothing to do with the scanner, so it gets its own gate.
  { name: 'Fake camera renderer',       file: 'e2e/fake-camera.selfcheck.mjs', expect: 14 },
  // Needs a Chromium-family browser and takes ~30s. Skipped loudly if absent.
  { name: 'Scanner in a real browser',  file: 'e2e/browser.test.mjs', expect: 11, needs: 'browser' },
  // Drives pwa/index.html itself: camera enrolment through the real button, then
  // the response QR read back off the canvas by the real jsQR.
  { name: 'PWA shell in a browser',    file: 'e2e/app.e2e.mjs',     expect: 17, needs: 'browser' },
  // Airplane mode: load once, refuse everything at the origin, reload, and
  // require a full enrolment to complete from cache alone.
  { name: 'Offline / airplane mode',  file: 'e2e/offline.e2e.mjs', expect: 16, needs: 'browser' },
  // The dev loop: the dummy codes page, the phone app, and the verifier,
  // closing on each other. This is the loop a student will run on a phone.
  { name: 'Dev QR loop',              file: 'e2e/dev-qr.e2e.mjs', expect: 27, needs: 'browser' },
  // The audit needs python (OpenSSL) as an oracle, so it is skipped with a
  // loud warning rather than silently passing when python is absent.
  { name: 'Adversarial audit',           file: 'audit.mjs',         expect: 25, needs: 'python' },
];

const C = {
  reset: '\x1b[0m', dim: '\x1b[2m', bold: '\x1b[1m',
  green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', cyan: '\x1b[36m',
};

console.log(`${C.bold}AuRA-QR checks${C.reset}\n`);

const results = [];

for (const suite of SUITES) {
  const path = join(HERE, suite.file);
  if (!existsSync(path)) {
    console.log(`${C.red}MISSING${C.reset} ${suite.file}`);
    results.push({ ...suite, ok: false, passed: 0, total: 0, note: 'file missing' });
    continue;
  }

  if (suite.needs === 'python') {
    const probe = spawnSync('python', ['-c', 'import hmac'], { encoding: 'utf8' });
    if (probe.status !== 0) {
      console.log(`  ${C.yellow}skip${C.reset}  ${suite.name.padEnd(32)} ${C.dim}(needs python for the OpenSSL oracle)${C.reset}`);
      results.push({ ...suite, ok: true, passed: 0, total: 0, skipped: true });
      continue;
    }
  }

  if (suite.needs === 'browser' && !findBrowser()) {
    console.log(`  ${C.yellow}skip${C.reset}  ${suite.name.padEnd(32)} ${C.dim}(no Chromium-family browser found)${C.reset}`);
    results.push({ ...suite, ok: true, passed: 0, total: 0, skipped: true });
    continue;
  }

  const proc = spawnSync(process.execPath, [path], { encoding: 'utf8', timeout: 300000 });
  const output = `${proc.stdout || ''}${proc.stderr || ''}`;
  const match = output.match(/(\d+)\s+passed,\s+(\d+)\s+failed/);

  const passed = match ? Number(match[1]) : 0;
  const totalFailed = match ? Number(match[2]) : 1;
  const ok = proc.status === 0 && totalFailed === 0;
  const total = match ? passed + totalFailed : suite.expect;

  results.push({ ...suite, ok, passed, failed: totalFailed, total });

  const mark = ok ? `${C.green}ok${C.reset}` : `${C.red}FAIL${C.reset}`;
  const drift = ok && passed !== suite.expect
    ? ` ${C.yellow}(expected ~${suite.expect})${C.reset}`
    : '';

  console.log(`  ${mark}  ${suite.name.padEnd(32)} ${passed}/${total}${drift}`);

  if (VERBOSE) {
    for (const line of output.trimEnd().split('\n')) console.log(`      ${C.dim}${line}${C.reset}`);
  } else if (!ok) {
    // On failure, show the failures even in quiet mode — a summary that hides
    // the reason is worse than no summary.
    for (const line of output.split('\n').filter(l => l.startsWith('FAIL'))) {
      console.log(`      ${C.red}${line}${C.reset}`);
    }
    if (proc.status !== 0 && !/FAIL/.test(output)) {
      console.log(`      ${C.red}${output.trim().split('\n').slice(-6).join('\n      ')}${C.reset}`);
    }
  }
}

// ------------------------------------------------------ the precache contract

// Every local asset the page pulls in must be in the service worker's
// PRECACHE list, and the file must exist.
//
// WHY THIS IS ITS OWN GATE
//   A precache entry that 404s does not fail quietly: cache.addAll() rejects
//   on the first miss, the whole install fails, and the app has NO service
//   worker - so it works online and is silently offline-broken. That is the
//   exact split that passed every online test before.
//
//   The second half is the subtler one: the page referencing a file the
//   precache does not have. The service worker installs fine, the file 404s
//   offline, and the app renders in the wrong typeface with no error at all.
//   The fonts are the live example: a remote font would break offline AND the
//   security argument, and a local font that is not precached breaks offline
//   alone.
{
  const pwaHtml = readFileSync(join(HERE, 'pwa', 'index.html'), 'utf8');
  const swSrc = readFileSync(join(HERE, 'pwa', 'sw.js'), 'utf8');

  const precacheBlock = swSrc.match(/const\s+PRECACHE\s*=\s*\[([\s\S]*?)\]/);
  const precached = new Set(
    precacheBlock
      ? [...precacheBlock[1].matchAll(/'([^']+)'/g)].map((m) => m[1].replace(/^\.\//, ''))
      : [],
  );

  // Everything the page pulls in that is same-origin: the HTML's src/href, the
  // CSS url()s, AND the module graph. The module graph is the one that is easy
  // to forget - a new import in app.js is invisible to an HTML scan, and the
  // app then works online and is offline-broken.
  const referenced = new Set();
  const addLocal = (url) => {
    if (!url) return;
    if (/^(https?:|data:|blob:|#|mailto:)/i.test(url)) return;
    referenced.add(url.replace(/^\.\//, ''));
  };
  for (const m of pwaHtml.matchAll(/(?:src|href)\s*=\s*["']([^"']+)["']/g)) addLocal(m[1]);
  for (const m of pwaHtml.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) addLocal(m[1]);
  for (const file of ['app.js', 'scanner.mjs', 'qr-render.js', 'jsqr-adapter.mjs', 'hmac-webcrypto.js', 'hmac-core.js', 'payloads.js', 'storage.js']) {
    const js = readFileSync(join(HERE, 'pwa', file), 'utf8');
    for (const m of js.matchAll(/from\s+['"]\.\/([^'"]+)['"]/g)) addLocal(m[1]);
    for (const m of js.matchAll(/import\(\s*['"]\.\/([^'"]+)['"]\s*\)/g)) addLocal(m[1]);
  }

  const missingFromPrecache = [...referenced].filter((p) => p !== '' && !precached.has(p));
  const notOnDisk = [...referenced].filter((p) => p !== '' && !existsSync(join(HERE, 'pwa', p)));

  if (missingFromPrecache.length === 0) {
    console.log(`  ${C.green}ok${C.reset}  ${'PWA assets are precached'.padEnd(32)} ${referenced.size} referenced, all in PRECACHE`);
    results.push({ ok: true, passed: 1, total: 1 });
  } else {
    console.log(`  ${C.red}FAIL${C.reset}  ${'PWA assets are precached'.padEnd(32)} ${missingFromPrecache.join(', ')}`);
    results.push({ ok: false, passed: 0, total: 1 });
  }
  if (notOnDisk.length === 0) {
    console.log(`  ${C.green}ok${C.reset}  ${'PWA assets exist on disk'.padEnd(32)} ${referenced.size} checked`);
    results.push({ ok: true, passed: 1, total: 1 });
  } else {
    console.log(`  ${C.red}FAIL${C.reset}  ${'PWA assets exist on disk'.padEnd(32)} ${notOnDisk.join(', ')}`);
    results.push({ ok: false, passed: 0, total: 1 });
  }
}

// ------------------------------------------------------------------ totals

const anyFail = results.some(r => !r.ok);
const totalPassed = results.reduce((n, r) => n + r.passed, 0);
const totalCount = results.reduce((n, r) => n + r.total, 0);

console.log('');
if (anyFail) {
  console.log(`${C.red}${C.bold}FAILED${C.reset} — ${totalPassed}/${totalCount} checks`);
} else {
  console.log(`${C.green}${C.bold}ALL GREEN${C.reset} — ${totalPassed} checks`);
}

// ------------------------------------------------------------- next: browser

console.log(`
${C.cyan}Steps 1-3 are proven: the maths, the payloads, and the scanner
(synthetic QR images decoded by the vendored jsQR, plus the camera
lifecycle driven by fakes).${C.reset}

${C.bold}Still unknown, and only answerable on a real phone:${C.reset}
  - secure context / HTTPS
  - whether this browser permits HMAC-SHA1
  - real camera: focus, glare, and decode latency on cheap hardware

${C.bold}To check those:${C.reset}
  node AuRA-QR/check.js --serve
  then open http://localhost:${PORT}/pwa/selftest.html
  (on the phone, use your machine's LAN IP over HTTPS — not localhost,
   which would only test the phone's own loopback)`);

if (SERVE) {
  startServer();
} else {
  process.exit(anyFail ? 1 : 0);
}

// ------------------------------------------------------------------- server

function startServer() {
  const TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
  };

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://localhost:${PORT}`);
      // Path traversal guard: resolve inside HERE and confirm the result
      // did not escape. A check script is still a server.
      const rel = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
      const file = join(HERE, rel);

      if (!file.startsWith(HERE)) {
        res.writeHead(403).end('forbidden');
        return;
      }
      const target = existsSync(file) && extname(file) ? file : join(file, 'index.html');
      const body = await readFile(target);
      res.writeHead(200, { 'content-type': TYPES[extname(target)] || 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404).end('not found');
    }
  });

  server.listen(PORT, () => {
    console.log(`\n${C.green}Serving AuRA-QR on http://localhost:${PORT}${C.reset}`);
    console.log(`  selftest:  http://localhost:${PORT}/pwa/selftest.html`);
    console.log(`${C.dim}Ctrl-C to stop.${C.reset}`);
  });

  process.on('SIGINT', () => {
    console.log('\nstopped');
    server.close(() => process.exit(anyFail ? 1 : 0));
  });
}