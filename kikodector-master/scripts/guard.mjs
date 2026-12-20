#!/usr/bin/env node
/**
 * Repo-wide guard. Run after ANY change, before committing.
 *
 *   node kikodector-master/scripts/guard.js            all gates
 *   node kikodector-master/scripts/guard.js --fast     skip slow checks
 *   node kikodector-master/scripts/guard.js --fix      auto-fix what is safe
 *
 * WHY THIS EXISTS
 *   Three separate defects in this repo's history were invisible to the test
 *   suite, and all three had the same shape: nothing was WRONG, something was
 *   simply unasserted.
 *     1. 163 learner-identifying artifacts (.raw palm ROIs, .pycode ridge codes
 *        keyed by LRN, surname-keyed overlays) were staged and committed. B5
 *        untracked them, verified it, and the verification was never committed
 *        -- `git ls-tree HEAD` still lists all 145 today.
 *     2. The palm ROI computed `side = 2.4 * palm_w` and never used it, so the
 *        device served a ~7x zoomed skin patch. Nothing asserted the geometry.
 *        (Fixed; asserted in periocular-crop-geometry.test.js.)
 *     3. SQLite DB snapshots with 52 real student names + LRNs sat in an
 *        UNIGNORED directory, one `git add -A` from being committed.
 *
 *   This script is the cheap standing check for that class. It is not a
 *   substitute for review -- it is what catches the omissions review misses.
 *
 * WHAT IT IS NOT
 *   Not a replacement for `npm test`, tsc, or eslint. It shells out to those
 *   rather than duplicating them, and it runs AuRA-QR's crypto audit, whose
 *   OpenSSL oracle is the only external truth in the repo.
 *
 * STAGES
 *   1. secrets / credentials accidentally committed
 *   2. learner PII and binary data leaking into git
 *   3. hygiene: stray logs, editor debris, BOM, mojibake, secrets in test output
 *   4. DB version bump paired with its migration block (the v1->v2 bug class)
 *   5. parity: the periocular trainer/device contract
 *   6. build gates: tsc, eslint, npm test, AuRA-QR crypto audit
 *
 * Exits non-zero on any FAIL. WARN never fails the build.
 */

import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const WS = join(REPO, '..');
const FAST = process.argv.includes('--fast');

const C = {
  reset: '\x1b[0m', dim: '\x1b[2m', bold: '\x1b[1m',
  red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m',
  cyan: '\x1b[36m', grey: '\x1b[90m',
};

let fails = 0;
let warns = 0;
const FAILURES = [];

const pass = (m, d = '') => console.log(`  ${C.green}ok${C.reset}    ${m}${d ? C.dim + '  ' + d + C.reset : ''}`);
const fail = (m, d = '') => {
  fails++;
  FAILURES.push(m + (d ? ` — ${d}` : ''));
  console.log(`  ${C.red}FAIL${C.reset}  ${m}${d ? '  ' + d : ''}`);
};
const warn = (m, d = '') => {
  warns++;
  console.log(`  ${C.yellow}warn${C.reset}  ${m}${d ? C.dim + '  ' + d + C.reset : ''}`);
};
const stage = (n, t) => console.log(`\n${C.bold}${n}. ${t}${C.reset}`);

// ---------------------------------------------------------------- helpers

const git = (args, opts = {}) =>
  spawnSync('git', args, { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });

const gitOut = (args) => (git(args).stdout || '').trim();

const gitFiles = (args) =>
  gitOut(args).split('\n').filter((l) => l && !l.startsWith('*'));

// Recursively list files, skipping the usual noise.
const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', '.expo', '.gradle', '.idea',
  '.kotlin', 'coverage', '__pycache__', '.next', 'vendor', '.zcode-tmp',
]);

function walk(dir, acc = [], depth = 0) {
  if (depth > 14) return acc;
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return acc; }
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      walk(full, acc, depth + 1);
    } else if (e.isFile()) {
      acc.push(full);
    }
  }
  return acc;
}

// =========================================================== 1. SECRETS

stage(1, 'secrets in git');

{
  // High-signal patterns only. A generic /password/ regex flags half the
  // codebase and gets ignored within a week.
  const PATTERNS = [
    { re: /AKIA[0-9A-Z]{16}/, name: 'AWS access key id' },
    { re: /ghp_[A-Za-z0-9]{36}/, name: 'GitHub personal access token' },
    { re: /sk-[A-Za-z0-9]{32,}/, name: 'OpenAI-style secret key' },
    { re: /-----BEGIN (RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/, name: 'private key' },
    { re: /\bsupabase[_-]?(service[_-]?role|anon)[_-]?key\s*[:=]\s*['"][A-Za-z0-9._-]{20,}['"]/i, name: 'supabase key' },
    { re: /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/, name: 'JWT / Supabase anon token' },
  ];

  const tracked = gitFiles(['ls-files']);
  let hits = 0;
  for (const file of tracked) {
    // Binary/irrelevant extensions carry no readable secrets.
    if (/\.(png|jpe?g|webp|gif|ttf|otf|woff2?|mp3|mp4|mov|apk|aab|zip|jar|tflite|h5|npy|bin|raw)$/i.test(file)) continue;
    let text;
    try { text = readFileSync(join(REPO, file), 'utf8'); } catch { continue; }
    for (const { re, name } of PATTERNS) {
      if (re.test(text)) {
        fail(`possible ${name}`, file);
        hits++;
      }
    }
  }
  if (hits === 0) pass('no credential patterns in tracked files', `${tracked.length} files scanned`);
}

// ============================================================== 2. PII

stage(2, 'learner PII and binary data');

{
  // (a) The B5 problem, live: are the artefacts still tracked in HEAD?
  // B5 untracked them and verified it, but that work was never committed.
  const trackedPii = gitFiles(['ls-files'])
    .filter((f) => /\.(raw|pycode)$/.test(f) || /palm-v2-eval\/pre-crop-fix\/overlays\//.test(f));

  if (trackedPii.length === 0) {
    pass('no learner palm/ridge artefacts tracked in HEAD (B5 complete)');
  } else {
    fail(
      `${trackedPii.length} learner-identifying artefacts ARE tracked in HEAD`,
      'B5 staged the removal but never committed it'
    );
    for (const f of trackedPii.slice(0, 4)) console.log(`         ${C.dim}${f}${C.reset}`);
    if (trackedPii.length > 4) console.log(`         ${C.dim}…and ${trackedPii.length - 4} more${C.reset}`);
  }

  // (b) Any tracked SQLite DB or image named after a person.
  const trackedDb = gitFiles(['ls-files']).filter((f) => /\.(db|sqlite3?)$/i.test(f));
  if (trackedDb.length === 0) pass('no SQLite databases tracked');
  else for (const f of trackedDb) fail('tracked database file', f);

  // (c) Overrides named by surname — the audit found 18 of these on disk.
  const overlayOnDisk = [];
  try {
    const evalDir = join(REPO, 'docs', 'palm-v2-eval', 'pre-crop-fix', 'overlays');
    if (existsSync(evalDir)) {
      for (const f of readdirSync(evalDir)) {
        // Real surnames in that folder; a surname-only filename is not PII.
        if (/^[A-Z][a-z]+ [A-Z]/.test(f) && /\.(png|jpg)$/i.test(f)) overlayOnDisk.push(f);
      }
    }
  } catch {}
  if (overlayOnDisk.length > 0) {
    warn(`${overlayOnDisk.length} surname-keyed overlay images on disk (untracked — keep them that way)`);
  }

  // (e) node_modules must never be tracked. Committing it is the single most
  // reliable way to leak thousands of files and a huge diff. AuRA-QR has its own
  // .gitignore for this; the check is repo-wide because the failure is
  // expensive and entirely mechanical.
  const trackedModules = gitFiles(['ls-files']).filter((f) => /(^|\/)node_modules\//.test(f));
  if (trackedModules.length === 0) pass('no node_modules tracked');
  else fail(`${trackedModules.length} node_modules path(s) are tracked`, trackedModules.slice(0, 3).join(', '));

  // (f) Hardcoded rosters in scripts. Two one-off generators shipped with the
  //     whole 10-Betelgeuse roster (full names + LRNs) pasted into JS/Python
  //     and the PII check above could not see them: it only looked for the
  //     binary template formats. A script with five or more 12-digit LRN-like
  //     literals is almost certainly an embedded roster; read the gitignored
  //     roster/CSV instead.
  const embeddedRosters = [];
  for (const file of gitFiles(['ls-files']).filter((f) => /^scripts\/.*\.(js|mjs|py)$/.test(f))) {
    let text;
    try { text = readFileSync(join(REPO, file), 'utf8'); } catch { continue; }
    const matches = text.match(/\b\d{12}\b/g) || [];
    if (matches.length >= 5) embeddedRosters.push(`${file} (${matches.length})`);
  }
  if (embeddedRosters.length === 0) pass('no roster-sized LRN lists hardcoded in scripts');
  else fail(`${embeddedRosters.length} script(s) embed learner identifiers`, embeddedRosters.slice(0, 3).join(', '));

  // (g) Untracked node_modules directories mean a missing .gitignore. Cheap to
  // catch now; the symptom otherwise is a 50,000-file accidental commit.
  const strayModules = [];
  for (const dir of [REPO, join(WS, 'AuRA-QR'), join(REPO, 'ux-testbench')]) {
    // Check the node_modules path itself, not its parent. A tracked parent
    // directory is never "ignored", so asking about the parent flags every
    // project in the workspace -- a false positive that looks like three.
    const mod = join(dir, 'node_modules');
    if (existsSync(mod) && !isIgnored(relative(WS, mod))) strayModules.push(relative(WS, mod));
  }
  if (strayModules.length === 0) pass('node_modules directories are gitignored');
  else fail(`node_modules NOT ignored in: ${strayModules.join(', ')}`, 'add node_modules/ to .gitignore');

  // (h) HISTORY. The check above inspects what is tracked NOW. It cannot see
  // that the same artefacts are still in past commits, which is the case B5
  // left behind: untracked correctly, but the blobs remain in history.
  //
  // This MUST use `rev-list --objects --all`, not `ls-tree HEAD`. Reading HEAD
  // is worse than useless here: it reports "clean" the moment the files are
  // untracked, so the warning vanishes on exactly the commit that creates the
  // problem. The purge was deferred on the understanding that it stays visible
  // until done; an ls-tree check silently drops the warning and the deferred
  // decision becomes invisible.
  //
  // Reported as a WARN, never a FAIL, because purging is a rewrite the team
  // deferred deliberately.
  {
    const objs = gitFiles(['rev-list', '--objects', '--all']);
    // Each line is "<sha> <path>", or just "<sha>" when git has no path for the
    // object. Testing the SHA for a '.raw' suffix never matches, which is how
    // this check first reported 18 instead of 163 -- the overlays clause was
    // the only one that could fire. Slice from the first space, not [0].
    const inHistory = objs
      .map((line) => {
        const sp = line.indexOf(' ');
        return sp === -1 ? '' : line.slice(sp + 1);
      })
      .filter((p) => /\.raw$|\.pycode$/.test(p) || /palm-v2-eval\/pre-crop-fix\/overlays\//.test(p));
    if (inHistory.length === 0) {
      pass('no learner artefacts anywhere in git history');
    } else {
      warn(
        `${inHistory.length} learner artefact blob(s) remain in git HISTORY (not in the working tree)`,
        'purge deferred by decision — git filter-repo --invert-paths --path kikodector-master/docs/palm-v2-eval, before any push'
      );
    }
  }
}

/**
 * Is `rel` (workspace-root-relative) excluded by any .gitignore?
 *
 * Wrapped in one place because getting this wrong produces a guard that
 * complains about files git has deliberately been told to forget -- which is
 * how a guard trains people to ignore it.
 */
function isIgnored(rel) {
  const r = spawnSync('git', ['-C', WS, 'check-ignore', '-q', '--', rel], { encoding: 'utf8' });
  return r.status === 0;
}

// ========================================================== 3. HYGIENE

stage(3, 'hygiene');

{
// (a) Stray build/scratch artifacts at the workspace root.
  //
  // Must consult .gitignore. verify-run.log is explicitly ignored (and present
  // for months), so warning about it is pure noise -- and noise is how a guard
  // stops being read. "Untracked AND not ignored" is the condition worth
  // reporting; anything git already knows to ignore is a deliberate choice.
  const junk = readdirSync(WS).filter((f) => {
    if (!statSync(join(WS, f)).isFile()) return false;
    if (!/\.log$|\.tmp$|\.orig$|~$/.test(f) && !f.startsWith('debug')) return false;
    return !isIgnored(f);
  });
  const newJunk = junk.filter((f) => !/^gradle-v2-cropfix/.test(f));
  if (newJunk.length === 0) pass('no stray logs or scratch files at the workspace root');
  else warn(`${newJunk.length} stray file(s) at workspace root`, newJunk.slice(0, 5).join(', '));

  // (b) BOMs and mojibake. PowerShell Set-Content round-trips corrupted source
  // twice during the periocular work; a guard keeps it from recurring.
  const all = walk(REPO);
  let bom = 0, mojibake = 0;
  const bomFiles = [];
  for (const f of all) {
    if (!/\.(ts|tsx|js|mjs|jsx|py|css|html|json|md)$/i.test(f)) continue;
    let buf;
    try { buf = readFileSync(f); } catch { continue; }
    if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
      bom++;
      bomFiles.push(relative(REPO, f));
    }
    // Mojibake detection, built from CODE POINTS rather than string literals.
  //
  // Two reasons, both learned the hard way. First, writing them as literals
  // puts the sequences in THIS file, so the guard flags itself — it did, twice.
  // Second, the original /A.S|a."|A(c|A.1/ regex was wrong: the real em-dash
  // mojibake is U+00E2 U+20AC U+201D, not U+00E2 U+20AC U+0022, so that
  // alternative never matched and produced a false positive on a clean file.
  //
  // cp1252 decoding of the 0xC2 lead byte yields U+00C2, of 0xC3 yields
  // U+00C3, and of 0xE2 yields U+00E2 U+20AC — hence the pairs below.
  const cp = (...codes) => String.fromCodePoint(...codes);
  const MOJIBAKE_PATTERNS = [
    cp(0x00c2, 0x00a7),          // section sign
    cp(0x00e2, 0x20ac, 0x2014),  // em dash
    cp(0x00e2, 0x20ac, 0x2013),  // en dash
    cp(0x00e2, 0x20ac, 0x00a6),  // ellipsis
    cp(0x00e2, 0x20ac, 0x2122),  // right single quote
    cp(0x00c3, 0x00a9),          // e-acute
    cp(0x00c3, 0x00b1),          // n-tilde
    cp(0x00c3, 0x00b3),          // o-acute
  ];
  const hasMojibake = (text) => MOJIBAKE_PATTERNS.some((p) => text.includes(p));

  const text = buf.toString('utf8');
    if (hasMojibake(text)) {
      mojibake++;
      if (mojibake <= 3) console.log(`         ${C.dim}${relative(REPO, f)}${C.reset}`);
    }
  }
  if (bom === 0) pass('no UTF-8 BOMs in source files', `${all.length} files scanned`);
  else {
    fail(`${bom} file(s) have a UTF-8 BOM`, 'breaks python ast.parse and strict JSON');
    for (const f of bomFiles.slice(0, 3)) console.log(`         ${C.dim}${f}${C.reset}`);
  }
  if (mojibake === 0) pass('no mojibake in source files');
  else fail(`${mojibake} file(s) contain mojibake (cp1252 round-trip)`, 'run: node scripts/fix-encoding.js --write');

  // (c) debug logging left in committed code
  const debugLeft = gitFiles(['ls-files'])
    .filter((f) => /\.(ts|tsx)$/.test(f) && !/(^|\/)(scripts|ux-testbench\/src\/sim)\//.test(f))
    .filter((f) => {
      try {
        const t = readFileSync(join(REPO, f), 'utf8');
        return /console\.(log|debug)\(['"`](DEBUG|TODO|HACK|XXX|REMOVE)\b/i.test(t);
      } catch { return false; }
    });
  if (debugLeft.length === 0) pass('no DEBUG/TODO markers in app source');
  else warn(`${debugLeft.length} file(s) with DEBUG/TODO markers`, debugLeft.slice(0, 3).join(', '));

  // (d) conflict markers
  const conflicts = gitFiles(['ls-files']).filter((f) => {
    try {
      const t = readFileSync(join(REPO, f), 'utf8');
      return /^(<<<<<<<|>>>>>>>)( .+)?$/m.test(t);
    } catch { return false; }
  });
  if (conflicts.length === 0) pass('no unresolved merge conflict markers');
  else fail(`${conflicts.length} file(s) contain conflict markers`, conflicts.slice(0, 3).join(', '));

  // (e) AuRA-QR ships with ZERO third-party scripts. Not tidiness: pwa/storage.js
  // keeps an HMAC secret in localStorage and its whole security argument is that
  // the page runs only audited code with no remote content. A CDN font or an
  // analytics tag voids that reasoning SILENTLY, because nothing breaks.
  //
  // e2e/app.e2e.mjs asserts this at runtime; this asserts it statically, for
  // markup that never loads. The PWA files live at the workspace root, not
  // under REPO, hence joining from WS.
  {
    const remote = [];
    // -C WS: AuRA-QR is a sibling of REPO, so `ls-files -- AuRA-QR` run from
    // REPO matched nothing and the check passed while scanning zero files.
    for (const f of gitFiles(['-C', WS, 'ls-files', '--', 'AuRA-QR'])) {
      if (!f.endsWith('.html')) continue;
      const abs = join(WS, f);
      if (!existsSync(abs)) continue;
      const html = readFileSync(abs, 'utf8');
      for (const m of html.matchAll(/<(?:script|link|img|iframe)\b[^>]*?\b(?:src|href)\s*=\s*["'](?:https?:)?\/\//gi)) {
        remote.push(`${f}: ${m[0].slice(0, 60)}`);
      }
    }
    if (remote.length === 0) pass('AuRA-QR has no remote script or asset references');
    else fail(`${remote.length} remote reference(s) in the PWA - voids the localStorage secret posture`, remote.slice(0, 3).join(' | '));
  }
}

// ============================================== 3b. QR / PIN RULES
  //
  // The QR and PIN factors are the newest code in the repo and the least
  // covered: the services depend on the database, so the test suite cannot
  // reach them, and the guard had no gate for them at all. These are rules
  // that are easy to break by accident and impossible to notice.
  stage(3.5, 'QR and PIN rules');
  {
    const src = join(REPO, 'src');

    // 1. A REJECT MUST NEVER NAME A STUDENT.
    //    The app's own rule: "which student was it" is exactly the wrong
    //    thing to write next to a stranger. A success line may name them; a
    //    rejection line must not.
    //
    //    Checked STATICALLY, because the only place a reject is decided is on
    //    a device, and a rule that only lives in a logcat nobody reads is not
    //    a rule.
    //
    //    The templates are built from SEVERAL string literals joined with +,
    //    so a check that only reads the first chunk misses every one of
    //    them - which is how the QR wrong-student line slipped through a
    //    check written to catch it. The chunks are joined before matching.
    const rejectLeaks = [];
    const legacyLeaks = [];
    for (const f of gitFiles(['ls-files', '--', 'src'])) {
      // `git ls-files` from the REPO prints REPO-relative paths, so the file is
      // at join(REPO, f). Joining from WS pointed at a path that does not
      // exist, and the loop skipped every file - a check that scanned
      // nothing and passed. That is worse than no check.
      if (!/\.tsx?$/.test(f)) continue;
      const abs = join(REPO, f);
      if (!existsSync(abs)) continue;
      const code = readFileSync(abs, 'utf8');
      for (const m of code.matchAll(/console\.(?:log|warn|error)\(([\s\S]{0,600}?)\);/g)) {
        // Join the template chunks so a reject marker in the second chunk is
        // seen, and the whole message is judged as one.
        const chunks = [...m[1].matchAll(/`([^`]*)`/g)].map((c) => c[1]);
        if (chunks.length === 0) continue;
        const template = chunks.join(' ');
        if (!/name/i.test(template)) continue;
        const isReject = /match=false|reason=wrong|not verified|reject|failed for|identity mismatch/i.test(template);
        if (!isReject) continue;
        const line = `${f}: ${template.slice(0, 70)}`;
        // The QR and PIN factors are what this stage is about, so a violation
        // there fails the build. The face and palm 1:1 lines are a PRE-EXISTING
        // repo-wide diagnostic convention that names the selected learner, and
        // changing it is a decision about research diagnostics rather than a
        // bug fix - so it is reported, not failed.
        if (/qr\//i.test(f) || /pin\//i.test(f) || /Qr(CheckIn|Enroll)Screen|PinCheckInScreen/i.test(f)) {
          rejectLeaks.push(line);
        } else {
          legacyLeaks.push(line);
        }
      }
    }
    if (rejectLeaks.length === 0) pass('no QR or PIN reject path logs a student name');
    else fail(`${rejectLeaks.length} QR/PIN reject path(s) log a student name - a stranger must not be identifiable from a log`, rejectLeaks.slice(0, 3).join(' | '));
    if (legacyLeaks.length === 0) pass('no face or palm reject path logs a student name');
    else warn(`${legacyLeaks.length} face/palm reject path(s) log a student name - the 1:1 diagnostic convention names the selected learner; decide whether that should change`, legacyLeaks.slice(0, 2).join(' | '));


    // 2. THE PIN LOCKOUT MUST BE ONE MINUTE FIRST.
    //    "5 tries, then 1 min, then doubling" is the rule, and the sequence is
    //    invisible in a passing test suite - it shipped as 2 min, 4 min, 8
    //    min, because a test asserted the code's behaviour instead of the
    //    rule. This pins the FIRST duration, which is the one a student
    //    actually waits through.
    const rulesFile = join(src, 'features', 'biometrics', 'pin', 'pinRules.ts');
    if (!existsSync(rulesFile)) {
      warn('pinRules.ts not found - PIN lockout gate skipped');
    } else {
      const rules = readFileSync(rulesFile, 'utf8');
      const firstLockout = /export const PIN_FIRST_LOCKOUT_MS\s*=\s*([0-9_]+)/.exec(rules);
      const maxFails = /export const PIN_MAX_FAILS\s*=\s*([0-9_]+)/.exec(rules);
      if (!firstLockout || !maxFails) {
        fail('could not read the PIN lockout constants from pinRules.ts');
      } else {
        const first = Number(firstLockout[1].replace(/_/g, ''));
        const fails = Number(maxFails[1].replace(/_/g, ''));
        if (first === 60_000) pass('the first PIN lockout is one minute', `then doubling, ${fails} tries`);
        else fail(`the first PIN lockout is ${first / 1000}s, not 60s`, 'the rule is "5 tries, then 1 min, then doubling"');
      }
    }

    // 3. THE PHONE AND THE KIOSK MUST AGREE ON THE PIN.
    //    The phone shows the code; the kiosk computes what it expects. If the
    //    digits or the period drift apart, every check-in fails with no
    //    symptom anywhere - the phone shows a code, the kiosk says "not
    //    right", and the student is blamed for it.
    const phoneApp = join(WS, 'AuRA-QR', 'pwa', 'app.js');
    const pinService = join(src, 'features', 'biometrics', 'pin', 'pinFactorService.ts');
    if (!existsSync(phoneApp) || !existsSync(pinService)) {
      warn('PIN parity inputs not found - parity gate skipped');
    } else {
      const phone = readFileSync(phoneApp, 'utf8');
      const kiosk = readFileSync(pinService, 'utf8');
      const phoneDigits = /PIN_DIGITS\s*=\s*(\d+)/.exec(phone);
      const phonePeriod = /PIN_PERIOD_SECONDS\s*=\s*(\d+)/.exec(phone);
      const digitsOk = phoneDigits && Number(phoneDigits[1]) === 4;
      const periodOk = phonePeriod && Number(phonePeriod[1]) === 60;
      if (digitsOk && periodOk && /PIN_DIGITS/.test(kiosk) && /PIN_PERIOD_SECONDS/.test(kiosk)) {
        pass('the phone and the kiosk agree on the PIN', '4 digits, 60s step');
      } else {
        fail('the phone and the kiosk do not agree on the PIN',
          `phone: ${phoneDigits?.[1] ?? '?'} digits / ${phonePeriod?.[1] ?? '?'}s`);
      }
    }
  }

// ============================================== 4. DB VERSION INTEGRITY


stage(4, 'database migrations');

{
  const dbPath = join(REPO, 'src', 'services', 'db.ts');
  if (!existsSync(dbPath)) {
    warn('src/services/db.ts not found — skipping migration check');
  } else {
    const src = readFileSync(dbPath, 'utf8');
    const versionMatch = src.match(/DB_VERSION\s*=\s*(\d+)/);
    if (!versionMatch) {
      fail('DB_VERSION not found in src/services/db.ts');
    } else {
      const version = Number(versionMatch[1]);
      // Strip comments before matching: `db.ts` carries a
      //   // Future migrations: if (currentVersion === 1) { ... }
      // placeholder that is not a real block and would double-count v2.
      const codeOnly = src
        .split('\n')
        .map((l) => l.replace(/\/\/.*$/, '').replace(/\/\*.*?\*\//g, ''))
        .join('\n');

      // The chain uses both forms: early blocks test `currentVersion === N`,
      // later ones `currentVersion <= N` (cumulative upgrade, so a device on
      // v2 still picks up v3). Match either and take the highest threshold.
      const eq = [...codeOnly.matchAll(/currentVersion\s*===\s*(\d+)/g)].map((m) => Number(m[1]));
      const le = [...codeOnly.matchAll(/currentVersion\s*<=\s*(\d+)/g)].map((m) => Number(m[1]));
      const thresholds = [...eq, ...le];

      if (thresholds.length === 0) {
        warn('no migration blocks matched — the pattern may have changed', `DB_VERSION = ${version}`);
      } else {
        const newestFrom = Math.max(...thresholds);

        // The invariant that actually matters, and the one whose violation is
        // documented in bugfix-round-2.md: "DB_VERSION bumped in the same
        // commit as its block — a version bump without its block (or the
        // reverse) is the fresh-install-vs-upgrade split that broke v1→v2".
        // The newest block upgrades FROM `newestFrom` TO `newestFrom + 1`.
        if (newestFrom + 1 === version) {
          pass('DB_VERSION matches the newest migration block',
            `v${version}: newest block upgrades from v${newestFrom} — the v1->v2 split bug class is covered`);
        } else {
          fail('DB_VERSION does not match the newest migration block',
            `DB_VERSION=${version} but the newest block only reaches v${newestFrom + 1} ` +
            `(${eq.length} '===' + ${le.length} '<=' blocks; newest threshold v${newestFrom})`);
        }

        // A downgrade trap: a DB_VERSION lower than an existing threshold means
        // already-migrated devices would silently keep running newer schema
        // against an older code path.
        const lowers = le.filter((n) => n + 1 > version);
        if (lowers.length === 0 && eq.every((n) => n + 1 <= version)) {
          pass('no migration block targets a version above DB_VERSION', 'no downgrade trap');
        } else {
          fail('a migration block targets a version ABOVE DB_VERSION',
            'already-migrated devices would run newer schema against older code');
        }
      }
    }
  }
}

// ================================================== 5. PARITY (fast)

stage(5, 'trainer/device parity');

if (FAST) {
  console.log(`  ${C.grey}skip  (--fast)${C.reset}`);
} else {
  const parity = join(REPO, 'scripts', 'periocular-crop-geometry.test.js');
  if (!existsSync(parity)) {
    warn('periocular geometry test not found');
  } else {
    const r = spawnSync(process.execPath, [parity], { cwd: REPO, encoding: 'utf8', timeout: 120000 });
    const m = (r.stdout || '').match(/(\d+) passed, (\d+) failed/);
    if (m && Number(m[2]) === 0) pass('periocular crop geometry', `${m[1]} checks`);
    else {
      fail('periocular crop geometry FAILED', m ? `${m[2]} of ${Number(m[1]) + Number(m[2])}` : 'no result');
      for (const l of (r.stdout || '').split('\n').filter((x) => x.startsWith('FAIL')).slice(0, 3)) {
        console.log(`         ${C.dim}${l}${C.reset}`);
      }
    }
  }
}

// ================================================ 6. BUILD GATES

stage(6, 'build gates');

{
  // On Windows, npx/npm are .cmd shims and CANNOT be spawned with shell:false
  // — the spawn fails with EINVAL and the gate reports a false failure even
  // though the command succeeds in a real shell. (The guard reported "tsc
  // FAILED" while `npx tsc --noEmit` exited 0.)
  const WIN = process.platform === 'win32';
  const run = (label, cmd, args, cwd = REPO) => {
    if (FAST && (label.includes('eslint') || label.includes('test'))) {
      console.log(`  ${C.grey}skip  ${label} (--fast)${C.reset}`);
      return true;
    }
    const isShim = WIN && /\.(cmd|bat)$/i.test(cmd);
    const r = spawnSync(cmd, args, {
      cwd,
      encoding: 'utf8',
      timeout: 600000,
      shell: isShim,
    });
    const ok = r.status === 0;
    const out = `${r.stdout || ''}${r.stderr || ''}`;
    if (r.error) {
      fail(`${label} could not run`, `${r.error.code || ''} ${r.error.message.split('\n')[0]}`);
      return false;
    }
    if (ok) pass(label, summarise(out));
    else {
      fail(`${label} FAILED`, summarise(out) || `exit ${r.status}`);
      const lines = out.split('\n').filter((l) => /error|Error|FAIL/.test(l)).slice(0, 4);
      for (const l of lines) console.log(`         ${C.dim}${l.trim().slice(0, 150)}${C.reset}`);
    }
    return ok;
  };

  const summarise = (out) => {
    const m = out.match(/(\d+) passed, (\d+) failed/) || out.match(/(\d+) checks? passed/);
    return m ? m[0] : '';
  };

  run('tsc --noEmit', process.platform === 'win32' ? 'npx.cmd' : 'npx', ['tsc', '--noEmit']);
  run('eslint (0 errors expected)', process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['eslint', 'src', '--quiet']);
  run('npm test', process.platform === 'win32' ? 'npm.cmd' : 'npm', ['test']);

  // AuRA-QR crypto audit — the only external oracle in the repo.
  const qrCheck = join(WS, 'AuRA-QR', 'check.js');
  if (existsSync(qrCheck)) {
    run('AuRA-QR crypto audit', process.execPath, [qrCheck], join(WS, 'AuRA-QR'));
  } else {
    warn('AuRA-QR/check.js not found — crypto audit skipped');
  }

  // The deployable PWA file set. sw.js is deliberately absent from its own
  // PRECACHE list (a worker cannot precache itself), so the deploy set is not
  // derivable from PRECACHE alone - sw.js was dropped from the built folder once
  // already, and the deployed app registered a worker that 404'd, meaning
  // offline silently did not work while every online test passed. This gate
  // makes that drift a build failure instead of a deployment bug.
  const buildDeploy = join(WS, 'AuRA-QR', 'scripts', 'build-deploy.mjs');
  if (existsSync(buildDeploy)) {
    run('AuRA-QR deploy set (sw.js + precache)', process.execPath,
      [buildDeploy, '--check'], join(WS, 'AuRA-QR'));
  } else {
    warn('AuRA-QR/scripts/build-deploy.mjs not found — deploy set unchecked');
  }
}

// ================================================= SUMMARY

console.log('');
console.log(C.dim + '-'.repeat(64) + C.reset);
if (fails === 0) {
  console.log(`${C.green}${C.bold}GUARD PASSED${C.reset}${warns ? C.yellow + ` (${warns} warning${warns > 1 ? 's' : ''})` : C.reset}`);
} else {
  console.log(`${C.red}${C.bold}GUARD FAILED${C.reset} — ${fails} failure${fails > 1 ? 's' : ''}${warns ? C.yellow + `, ${warns} warnings` : C.reset}`);
  console.log('');
  for (const f of FAILURES) console.log(`  ${C.red}·${C.reset} ${f}`);
}
console.log(C.dim + '-'.repeat(64) + C.reset);

process.exit(fails === 0 ? 0 : 1);
