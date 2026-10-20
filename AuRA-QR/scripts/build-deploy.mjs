/**
 * Assemble the exact folder that gets deployed, and fail loudly if it does not
 * match what the service worker expects.
 *
 * WHY THIS EXISTS RATHER THAN A LIST IN DEPLOY.md
 *   The deploy set was previously written down as prose, so nothing checked it.
 *   sw.js was left out of the folder: it is not in its own PRECACHE list (a
 *   service worker cannot precache itself), so it looked optional, and the
 *   deployed app registered a worker that 404'd - meaning offline silently did
 *   not work, while every online test still passed. The same shape of bug as the
 *   precache drift vendor-deps.mjs already guards against.
 *
 *   So the set is derived, not typed: PRECACHE plus sw.js plus _headers, and
 *   `sw.js` / `_headers` are asserted present rather than assumed.
 *
 *   Run:  node scripts/build-deploy.mjs [--out DIR] [--check]
 */

import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PWA = join(ROOT, 'pwa');

const argv = process.argv.slice(2);
const CHECK = argv.includes('--check');
const outArg = argv.indexOf('--out');
const OUT = resolve(ROOT, outArg !== -1 ? argv[outArg + 1] : 'dist-deploy');

// A missing sw.js is the exact failure this script exists to catch, so report
// it in the same shape as every other failure rather than as a stack trace.
if (!existsSync(join(PWA, 'sw.js'))) {
  console.error('MISSING from pwa/: sw.js');
  console.error('  The app registers ./sw.js; without it the deployment is online-only.');
  process.exit(1);
}

/**
 * Read PRECACHE out of sw.js rather than duplicating it. The service worker is
 * the thing that decides what the app needs offline, so it is the authority; a
 * second hand-written copy is the thing that rots.
 */
const readPrecache = () => {
  const src = readFileSync(join(PWA, 'sw.js'), 'utf8');
  const block = src.match(/const\s+PRECACHE\s*=\s*\[([\s\S]*?)\]/);
  if (!block) throw new Error('could not find the PRECACHE array in pwa/sw.js');
  return [...block[1].matchAll(/'([^']+)'/g)].map((m) => m[1].replace(/^\.\//, '')).filter(Boolean);
};

/**
 * Files that must ship but are NOT in PRECACHE.
 *   sw.js     - a worker cannot precache itself; it is fetched by the register()
 *               call, and without it the app is online-only.
 *   _headers  - Cloudflare Pages cache rules. Absent, the deployment still
 *               works, but sw.js gets CDN-cached and updates never land.
 *   _redirects - Cloudflare Pages routing rules. Absent, /index.html 308s to
 *               /, which breaks an installed web app whose start_url is
 *               ./index.html (the launcher gets ERR_FAILED).
 */
const EXTRA = ['sw.js', '_headers', '_redirects'];

/** Present in pwa/ but deliberately NOT shipped. Listed so drift is visible. */
const TEST_ONLY = ['selftest.html', 'vectors.js'];

const precache = readPrecache();
const files = [...new Set([...precache, ...EXTRA])].sort();

const missing = files.filter((f) => !existsSync(join(PWA, f)));
if (missing.length) {
  console.error(`MISSING from pwa/: ${missing.join(', ')}`);
  process.exit(1);
}

const leaked = files.filter((f) => TEST_ONLY.some((t) => f.endsWith(t)));
if (leaked.length) {
  console.error(`TEST-ONLY files selected for deploy: ${leaked.join(', ')}`);
  process.exit(1);
}

const sizeOf = (f) => statSync(join(PWA, f)).size;
const total = files.reduce((n, f) => n + sizeOf(f), 0);

if (CHECK) {
  console.log(`deploy set OK - ${files.length} files, ${(total / 1024).toFixed(0)} KB`);
  for (const f of files) console.log(`  ${f}`);
  process.exit(0);
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
for (const f of files) {
  const dest = join(OUT, f);
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(join(PWA, f), dest);
}

console.log(`built ${OUT}`);
for (const f of files) console.log(`  ${f}`);
console.log(`${files.length} files, ${(total / 1024).toFixed(0)} KB`);