#!/usr/bin/env node
/**
 * Repo-wide Quality Control. Run after ANY change, before committing.
 *
 *   node aura/scripts/quality-control.mjs            all gates
 *   node aura/scripts/quality-control.mjs --fast     skip slow checks
 *   node aura/scripts/quality-control.mjs --fix      auto-fix what is safe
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
 *   3.7. AI-slop & safety gates: type-evasion, stubs, SQL interpolation, diff checks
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
const FIX = process.argv.includes('--fix');
const RUN_START = Date.now();

if (process.env.AURA_QC_RUNNING === '1') {
  console.log('  skip  quality-control already running in parent process');
  process.exit(0);
}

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
const fmtMs = (ms) => (ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`);
let currentStageStart = null;
const flushStageTime = () => {
  if (currentStageStart !== null) {
    const elapsed = Date.now() - currentStageStart;
    if (elapsed >= 500) console.log(`  ${C.grey}(${fmtMs(elapsed)})${C.reset}`);
  }
};
const stage = (n, t) => {
  flushStageTime();
  currentStageStart = Date.now();
  console.log(`\n${C.bold}${n}. ${t}${C.reset}`);
};

// ---------------------------------------------------------------- helpers

const git = (args, opts = {}) =>
  spawnSync('git', args, { cwd: REPO, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });

const gitOut = (args) => (git(args).stdout || '').trim();

const gitFiles = (args) =>
  gitOut(args).split('\n').filter((l) => l && !l.startsWith('*'));

// Workspace-wide tracked + untracked-but-not-ignored files (paths relative to WS).
const wsFiles = () =>
  gitFiles(['-C', WS, 'ls-files', '--cached', '--others', '--exclude-standard']);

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

  const tracked = wsFiles();
  let hits = 0;
  for (const file of tracked) {
    // Binary/irrelevant extensions carry no readable secrets.
    if (/\.(png|jpe?g|webp|gif|ttf|otf|woff2?|mp3|mp4|mov|apk|aab|zip|jar|tflite|h5|npy|bin|raw)$/i.test(file)) continue;
    let text;
    try { text = readFileSync(join(WS, file), 'utf8'); } catch { continue; }
    for (const { re, name } of PATTERNS) {
      if (re.test(text)) {
        fail(`possible ${name}`, file);
        hits++;
      }
    }
  }
  if (hits === 0) pass('no credential patterns in workspace files', `${tracked.length} files scanned`);
}

// ============================================================== 2. PII

stage(2, 'learner PII and binary data');

{
  // (a) The B5 problem, live: are the artefacts tracked or unignored?
  // B5 untracked them and verified it, but that work was never committed.
  const allWs = wsFiles();
  const trackedPii = allWs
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

  // (b) Any tracked or unignored SQLite DB.
  const trackedDb = allWs.filter((f) => /\.(db|sqlite3?)$/i.test(f));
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
  const trackedModules = allWs.filter((f) => /(^|\/)node_modules\//.test(f));
  if (trackedModules.length === 0) pass('no node_modules tracked');
  else fail(`${trackedModules.length} node_modules path(s) are tracked`, trackedModules.slice(0, 3).join(', '));

  // (f) Hardcoded rosters in scripts. Two one-off generators shipped with the
  //     whole 10-Betelgeuse roster (full names + LRNs) pasted into JS/Python
  //     and the PII check above could not see them: it only looked for the
  //     binary template formats. A script with five or more 12-digit LRN-like
  //     literals is almost certainly an embedded roster; read the gitignored
  //     roster/CSV instead.
  const embeddedRosters = [];
  for (const file of allWs.filter((f) => /(^|\/)scripts\/.*\.(js|mjs|py)$/.test(f))) {
    let text;
    try { text = readFileSync(join(WS, file), 'utf8'); } catch { continue; }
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

  // (g2) Agent tooling directories/files must stay gitignored.
  const AGENT_TOOLING_RE = /^(?:\.(?:agent|agents|claude|codex|cursor|devin|dsh|gemini|kiro|opencode|commandcode|impeccable)\/|skills-lock\.json$)/;
  const trackedAgentTooling = allWs.filter((f) => AGENT_TOOLING_RE.test(f));
  if (trackedAgentTooling.length === 0) pass('no agent tooling files tracked or unignored');
  else fail(`${trackedAgentTooling.length} agent tooling path(s) tracked or unignored`, trackedAgentTooling.slice(0, 3).join(', '));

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
        'purge deferred by decision — git filter-repo --invert-paths --path aura/docs/palm-v2-eval, before any push'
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
  if (FIX) {
    const fixer = join(HERE, 'fix-encoding.mjs');
    if (existsSync(fixer)) {
      spawnSync(process.execPath, [fixer, '--write'], { cwd: REPO, encoding: 'utf8' });
    }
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

  const all = [...walk(REPO), ...walk(join(WS, 'AuRA-QR'))];
  let bom = 0, mojibake = 0, scanned = 0;
  const bomFiles = [];
  for (const f of all) {
    if (!/\.(ts|tsx|js|mjs|jsx|py|css|html|json|md)$/i.test(f)) continue;
    let buf;
    try { buf = readFileSync(f); } catch { continue; }
    scanned++;
    if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
      bom++;
      bomFiles.push(relative(WS, f));
    }
    const text = buf.toString('utf8');
    if (hasMojibake(text)) {
      mojibake++;
      if (mojibake <= 3) console.log(`         ${C.dim}${relative(WS, f)}${C.reset}`);
    }
  }
  if (bom === 0) pass('no UTF-8 BOMs in source files', `${scanned} files scanned`);
  else {
    fail(`${bom} file(s) have a UTF-8 BOM`, 'run: node aura/scripts/quality-control.mjs --fix');
    for (const f of bomFiles.slice(0, 3)) console.log(`         ${C.dim}${f}${C.reset}`);
  }
  if (mojibake === 0) pass('no mojibake in source files');
  else fail(`${mojibake} file(s) contain mojibake (cp1252 round-trip)`, 'run: node aura/scripts/fix-encoding.mjs --write');

  // (c) debug logging left in committed code
  const allWsHygiene = wsFiles();
  const debugLeft = allWsHygiene
    .filter((f) => /\.(ts|tsx|js|mjs|jsx)$/.test(f) && !/(^|\/)(scripts|ux-testbench\/src\/sim)\//.test(f))
    .filter((f) => {
      try {
        const t = readFileSync(join(WS, f), 'utf8');
        return /console\.(log|debug)\(['"`](DEBUG|TODO|HACK|XXX|REMOVE)\b/i.test(t);
      } catch { return false; }
    });
  if (debugLeft.length === 0) pass('no DEBUG/TODO markers in app source');
  else warn(`${debugLeft.length} file(s) with DEBUG/TODO markers`, debugLeft.slice(0, 3).join(', '));

  // (d) conflict markers
  const conflicts = allWsHygiene.filter((f) => {
    if (/\.(png|jpe?g|webp|gif|ttf|otf|woff2?|mp3|mp4|mov|apk|aab|zip|jar|tflite|h5|npy|bin|raw)$/i.test(f)) return false;
    try {
      const t = readFileSync(join(WS, f), 'utf8');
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

  // (f) Pre-commit hook wired to Quality Control
  {
    const hookFile = join(WS, '.githooks', 'pre-commit');
    const hooksPath = gitOut(['-C', WS, 'config', '--get', 'core.hooksPath']);
    if (existsSync(hookFile) && hooksPath === '.githooks') {
      pass('pre-commit hook wired to quality-control');
    } else {
      warn('pre-commit hook not active in this clone', 'run: git config core.hooksPath .githooks');
    }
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
      for (const m of code.matchAll(/console\.(?:log|warn|error)\(/g)) {
        // Scan balanced parens so nested calls or "(id)" inside strings don't
        // truncate the log call early.
        let depth = 1, i = m.index + m[0].length;
        const limit = Math.min(code.length, i + 800);
        while (i < limit && depth > 0) {
          if (code[i] === '(') depth++;
          else if (code[i] === ')') depth--;
          i++;
        }
        const args = code.slice(m.index + m[0].length, i - 1);
        // Join string literals (backtick, single, or double quoted) so a
        // reject marker or name in any chunk is judged as one message.
        const chunks = [...args.matchAll(/`([^`]*)`|'([^']*)'|"([^"]*)"/g)]
          .map((c) => c[1] ?? c[2] ?? c[3]);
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
    if (!existsSync(phoneApp) || !existsSync(pinService) || !existsSync(rulesFile)) {
      warn('PIN parity inputs not found - parity gate skipped');
    } else {
      const phone = readFileSync(phoneApp, 'utf8');
      const kioskService = readFileSync(pinService, 'utf8');
      const kioskRules = readFileSync(rulesFile, 'utf8');
      const phoneDigits = /PIN_DIGITS\s*=\s*(\d+)/.exec(phone)?.[1];
      const phonePeriod = /PIN_PERIOD_SECONDS\s*=\s*(\d+)/.exec(phone)?.[1];
      const kioskDigits = /export const PIN_DIGITS\s*=\s*(\d+)/.exec(kioskRules)?.[1];
      const kioskPeriod = /export const PIN_PERIOD_SECONDS\s*=\s*(\d+)/.exec(kioskRules)?.[1];
      const serviceUsesConstants = /PIN_DIGITS/.test(kioskService) && /PIN_PERIOD_SECONDS/.test(kioskService);
      if (phoneDigits && kioskDigits && phonePeriod && kioskPeriod
        && phoneDigits === kioskDigits && phonePeriod === kioskPeriod && serviceUsesConstants) {
        pass('the phone and the kiosk agree on the PIN', `${kioskDigits} digits, ${kioskPeriod}s step`);
      } else {
        fail('the phone and the kiosk do not agree on the PIN',
          `phone: ${phoneDigits ?? '?'} digits / ${phonePeriod ?? '?'}s, kiosk: ${kioskDigits ?? '?'} digits / ${kioskPeriod ?? '?'}s`);
      }
    }

    // 4. QR PAYLOAD WIRE-FORMAT PARITY (kiosk qrPayloads.ts vs phone payloads.js).
    const kioskPayloadsFile = join(src, 'features', 'biometrics', 'qr', 'qrPayloads.ts');
    const phonePayloadsFile = join(WS, 'AuRA-QR', 'pwa', 'payloads.js');
    if (!existsSync(kioskPayloadsFile) || !existsSync(phonePayloadsFile)) {
      warn('QR payload parity inputs not found - skipped');
    } else {
      const kp = readFileSync(kioskPayloadsFile, 'utf8');
      const pp = readFileSync(phonePayloadsFile, 'utf8');
      const pick = (text, name) => new RegExp(`export const ${name}\\s*=\\s*([^;\\n]+)`).exec(text)?.[1]?.trim();
      const mismatches = [];
      for (const key of ['PAYLOAD_VERSION', 'PAYLOAD_SCHEME', 'MAX_PAYLOAD_CHARS']) {
        const kv = pick(kp, key);
        const pv = pick(pp, key);
        if (!kv || !pv || kv !== pv) mismatches.push(`${key}: kiosk=${kv ?? '?'} phone=${pv ?? '?'}`);
      }
      if (mismatches.length === 0) pass('the phone and the kiosk agree on QR payload constants');
      else fail('QR payload constants drifted between kiosk and phone', mismatches.join('; '));
    }

    // 5. SECRET STORAGE BOUNDARY: biometric QR/PIN modules must never use AsyncStorage.
    const asyncInBio = [];
    for (const f of gitFiles(['ls-files', '--', 'src/features/biometrics/qr', 'src/features/biometrics/pin'])) {
      if (!/\.tsx?$/.test(f)) continue;
      const abs = join(REPO, f);
      if (!existsSync(abs)) continue;
      if (/AsyncStorage/.test(readFileSync(abs, 'utf8'))) asyncInBio.push(f);
    }
    if (asyncInBio.length === 0) pass('QR and PIN modules do not touch AsyncStorage');
    else fail('AsyncStorage used in QR/PIN biometric module (secrets must use SecureStore/qr_secrets)', asyncInBio.join(', '));
  }

// ======================================= 3.7. AI-SLOP & SAFETY GATES

stage(3.7, 'AI-slop and safety gates');

{
  const srcFiles = gitFiles(['ls-files', '--', 'src']).filter((f) => /\.tsx?$/.test(f));

  // (a) Type-suppression directives in src/ (prevents silencing tsc instead of fixing types).
  const tsSuppress = [];
  const notImplStubs = [];
  const sqlInterp = [];
  const domGlobals = [];
  const bioMathRandom = [];
  const httpLocal = [];
  for (const f of srcFiles) {
    const abs = join(REPO, f);
    if (!existsSync(abs)) continue;
    const t = readFileSync(abs, 'utf8');
    if (/@ts-(?:ignore|expect-error|nocheck)\b/.test(t)) tsSuppress.push(f);
    if (/throw\s+new\s+Error\(\s*['"`](?:not implemented|todo|unimplemented)/i.test(t) || /\bTODO:\s*implement\b/i.test(t)) {
      notImplStubs.push(f);
    }
    for (const sm of t.matchAll(/\.(?:runAsync|getAllAsync|getFirstAsync|execAsync)\s*\(\s*`([^`]*)`/g)) {
      if (/\$\{/.test(sm[1]) && !/^\s*PRAGMA\s+user_version\s*=\s*\$\{DB_VERSION\}\s*$/i.test(sm[1])) {
        sqlInterp.push(f);
        break;
      }
    }
    if (/\b(?:document|localStorage|sessionStorage)\./.test(t)) domGlobals.push(f);
    if (f.startsWith('src/features/biometrics/') && /Math\.random\s*\(/.test(t)) bioMathRandom.push(f);
    if (/http:\/\/(?:localhost|127\.0\.0\.1|192\.168\.|10\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(t)) httpLocal.push(f);
  }
  if (tsSuppress.length === 0) pass('no @ts-ignore / @ts-expect-error / @ts-nocheck in src/');
  else fail(`${tsSuppress.length} file(s) suppress TypeScript checks`, tsSuppress.slice(0, 4).join(', '));

  if (notImplStubs.length === 0) pass('no unimplemented stub throws in src/');
  else fail(`${notImplStubs.length} file(s) contain unimplemented stubs`, notImplStubs.slice(0, 4).join(', '));

  if (sqlInterp.length === 0) pass('no SQL template-literal interpolation in src/');
  else fail(`${sqlInterp.length} file(s) interpolate values into SQLite queries`, sqlInterp.slice(0, 4).join(', '));

  if (domGlobals.length === 0) pass('no browser DOM globals (document/localStorage) in RN src/');
  else fail(`${domGlobals.length} RN file(s) reference browser DOM globals`, domGlobals.slice(0, 4).join(', '));

  if (bioMathRandom.length === 0) pass('no Math.random() in biometrics modules');
  else fail(`${bioMathRandom.length} biometric file(s) use Math.random() instead of CSPRNG`, bioMathRandom.slice(0, 4).join(', '));

  if (httpLocal.length === 0) pass('no hardcoded http://localhost or LAN IPs in src/');
  else fail(`${httpLocal.length} file(s) hardcode local/LAN HTTP URLs`, httpLocal.slice(0, 4).join(', '));

  // (a1b) Expo Router default export check + relative require() asset existence.
  const appNoDefault = [];
  const badRequires = [];
  const REQ_EXTS = ['', '.ts', '.tsx', '.js', '.mjs', '.json', '/index.ts', '/index.tsx', '/index.js'];
  for (const f of srcFiles) {
    const abs = join(REPO, f);
    if (!existsSync(abs)) continue;
    const t = readFileSync(abs, 'utf8');
    if (f.startsWith('src/app/') && !f.endsWith('+html.tsx') && !/export\s+default\b/.test(t)) {
      appNoDefault.push(f);
    }
    for (const rm of t.matchAll(/require\(\s*['"](\.\.?\/[^'"]+)['"]\s*\)/g)) {
      const targetBase = join(dirname(abs), rm[1]);
      if (!REQ_EXTS.some((ext) => existsSync(targetBase + ext))) {
        badRequires.push(`${f} -> ${rm[1]}`);
      }
    }
  }
  if (appNoDefault.length === 0) pass('all Expo Router files in src/app/ have a default export');
  else fail(`${appNoDefault.length} route file(s) missing default export`, appNoDefault.slice(0, 4).join(', '));

  if (badRequires.length === 0) pass('all relative require() paths in src/ resolve on disk');
  else fail(`${badRequires.length} broken relative require() path(s) in src/`, badRequires.slice(0, 4).join(' | '));

  // (a1c) Syntax check plain JS/MJS files not covered by tsc (AuRA-QR PWA + scripts).
  const jsToCheck = [
    ...gitFiles(['-C', WS, 'ls-files', '--', 'AuRA-QR/pwa/*.js', 'AuRA-QR/*.js']),
    ...gitFiles(['ls-files', '--', 'scripts/*.mjs']).map((f) => `aura/${f}`),
  ].filter((f) => !/\/vendor\//.test(f) && existsSync(join(WS, f)));
  const syntaxBad = [];
  for (const f of jsToCheck) {
    const r = spawnSync(process.execPath, ['--check', join(WS, f)], { encoding: 'utf8' });
    if (r.status !== 0) syntaxBad.push(f);
  }
  if (syntaxBad.length === 0) pass('plain JS/MJS syntax valid (AuRA-QR + scripts)', `${jsToCheck.length} files checked`);
  else fail(`${syntaxBad.length} JS/MJS file(s) failed node --check`, syntaxBad.slice(0, 4).join(', '));

  // (a1d) Circular runtime import detection across src/ (Metro crash prevention).
  {
    const srcRoot = join(REPO, 'src');
    const IMPORT_EXTS = ['', '.ts', '.tsx', '.js', '/index.ts', '/index.tsx'];
    const graph = new Map();
    for (const f of srcFiles) {
      const abs = join(REPO, f);
      if (!existsSync(abs)) continue;
      const t = readFileSync(abs, 'utf8');
      const deps = [];
      for (const im of t.matchAll(/(?:import|export)\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?['"](\.[^'"]+)['"]/g)) {
        if (/^\s*(?:import|export)\s+type\b/.test(im[0])) continue;
        const base = join(dirname(abs), im[1]);
        const hit = IMPORT_EXTS.map((e) => base + e).find((p) => existsSync(p) && statSync(p).isFile());
        if (hit) deps.push(hit);
      }
      graph.set(abs, deps);
    }
    const state = new Map(), stack = [], cycles = [];
    const dfs = (u) => {
      state.set(u, 1);
      stack.push(u);
      for (const v of (graph.get(u) || [])) {
        if (state.get(v) === 1) {
          const idx = stack.indexOf(v);
          cycles.push(stack.slice(idx).concat(v).map((p) => relative(srcRoot, p).replace(/\\/g, '/')).join(' -> '));
        } else if (!state.get(v)) {
          dfs(v);
        }
      }
      stack.pop();
      state.set(u, 2);
    };
    for (const f of graph.keys()) if (!state.get(f)) dfs(f);
    if (cycles.length === 0) pass('no circular runtime imports in src/', `${graph.size} files`);
    else fail(`${cycles.length} circular import(s) in src/`, cycles.slice(0, 3).join(' | '));
  }

  // (a1e) Purity boundary: Node-testable core modules must never import RN, Expo, or db.
  {
    const PURE_MODULES = [
      'src/features/biometrics/pin/pinRules.ts',
      'src/features/biometrics/qr/qrPayloads.ts',
      'src/features/biometrics/qr/hmacSha1.ts',
      'src/services/syncMerge.ts',
    ];
    const impure = [];
    for (const f of PURE_MODULES) {
      const abs = join(REPO, f);
      if (!existsSync(abs)) continue;
      const t = readFileSync(abs, 'utf8');
      if (/from\s+['"](?:react|react-native|expo-[^'"]+)['"]|services\/db/.test(t)) impure.push(f);
    }
    if (impure.length === 0) pass('pure Node-testable modules have zero RN/Expo/db imports');
    else fail('pure module imported RN/Expo/db (breaks Node unit tests)', impure.join(', '));
  }

  // (a1f) Dead-code / orphan-file & new unused-export detection.
  let unusedExportSet = new Set();
  {
    const srcRoot = join(REPO, 'src');
    const dcExts = ['', '.ts', '.tsx', '.js', '/index.ts', '/index.tsx'];
    const dcResolve = (fromFile, spec) => {
      const base = spec.startsWith('@/') ? join(srcRoot, spec.slice(2)) : join(dirname(fromFile), spec);
      return dcExts.map((e) => base + e).find((p) => existsSync(p) && statSync(p).isFile());
    };
    const callers = [
      ...srcFiles.map((f) => join(REPO, f)),
      ...walk(join(REPO, 'tests')).filter((f) => /\.(?:ts|tsx|js|mjs)$/.test(f)),
      ...walk(join(REPO, 'scripts')).filter((f) => /\.(?:ts|tsx|js|mjs)$/.test(f)),
    ];
    const adj = new Map();
    const usedByOther = new Map();
    for (const f of callers) {
      let t;
      try { t = readFileSync(f, 'utf8'); } catch { continue; }
      const deps = [];
      for (const m of t.matchAll(/(?:import|export)\s+([\s\S]*?)\s+from\s+['"](\.[^'"]+|@\/[^'"]+)['"]|import\s*\(\s*['"](\.[^'"]+|@\/[^'"]+)['"]\s*\)|require\(\s*['"](\.[^'"]+|@\/[^'"]+)['"]\s*\)/g)) {
        const spec = m[2] || m[3] || m[4];
        const hit = dcResolve(f, spec);
        if (!hit) continue;
        deps.push(hit);
        if (!usedByOther.has(hit)) usedByOther.set(hit, new Set());
        if (m[1]) {
          const clause = m[1];
          if (/\*\s+as\b|\*/.test(clause) || /^\s*(?:type\s+)?[A-Za-z_$][\w$]*/.test(clause)) usedByOther.get(hit).add('*');
          const braces = /\{([^}]*)\}/.exec(clause);
          if (braces) {
            for (const part of braces[1].split(',')) {
              const name = part.replace(/^\s*type\s+/, '').split(/\s+as\s+/)[0].trim();
              if (name) usedByOther.get(hit).add(name);
            }
          }
        } else {
          usedByOther.get(hit).add('*');
        }
      }
      adj.set(f, deps);
    }
    const appPrefix = join(srcRoot, 'app');
    const roots = callers.filter((f) => !f.startsWith(srcRoot) || f.startsWith(appPrefix));
    const seen = new Set(roots);
    const q = [...roots];
    while (q.length) {
      const u = q.shift();
      for (const v of (adj.get(u) || [])) if (!seen.has(v)) { seen.add(v); q.push(v); }
    }
    const orphans = srcFiles
      .filter((f) => !f.endsWith('.example.ts') && !f.endsWith('.d.ts') && !seen.has(join(REPO, f)));
    if (orphans.length === 0) pass('no orphan/unreachable files in src/', `${srcFiles.length} files`);
    else fail(`${orphans.length} unreachable orphan file(s) in src/`, orphans.slice(0, 4).join(', '));

    for (const f of srcFiles) {
      const abs = join(REPO, f);
      if (f.startsWith('src/app/') || !seen.has(abs)) continue;
      const used = usedByOther.get(abs) || new Set();
      if (used.has('*')) continue;
      const t = readFileSync(abs, 'utf8');
      for (const em of t.matchAll(/^export\s+(?:async\s+)?(?:function|const|let|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/gm)) {
        if (!used.has(em[1])) unusedExportSet.add(`aura/${f}:${em[1]}`);
      }
    }
  }

  // (a2) Expo Android permission pin (prevent silent manifest permission bloat).
  const appJsonPath = join(REPO, 'app.json');
  if (existsSync(appJsonPath)) {
    try {
      const appJson = JSON.parse(readFileSync(appJsonPath, 'utf8'));
      const perms = appJson?.expo?.android?.permissions ?? [];
      const expected = ['android.permission.CAMERA'];
      const ok = perms.length === expected.length && expected.every((p, i) => perms[i] === p);
      if (ok) pass('app.json Android permissions pinned', perms.join(', '));
      else fail('app.json Android permissions changed unexpectedly', `got [${perms.join(', ')}]`);
    } catch {
      fail('could not parse app.json for permission check');
    }
  }

  // (a3) Dependency vs lockfile parity.
  const pkgDiff = gitOut(['-C', WS, 'diff', 'HEAD', '--', 'aura/package.json']);
  if (pkgDiff && /"dependencies"|"devDependencies"|\^|\~/.test(pkgDiff)) {
    const changedNames = gitFiles(['-C', WS, 'diff', '--name-only', 'HEAD']);
    if (!changedNames.includes('aura/package-lock.json')) {
      warn('package.json dependencies changed without updating package-lock.json', 'run npm install if packages changed');
    }
  }

  // (b) Diff-aware checks on staged + unstaged additions (catches new slop without failing on legacy code).
  const diff = gitOut(['-C', WS, 'diff', 'HEAD', '--unified=0']);
  const addedTestSkips = [];
  const addedSlop = [];
  const addedConsoleLog = [];
  const addedDropTable = [];
  const addedHighEntropy = [];
  const addedUnusedExports = [];
  const oversized = [];
  const shannon = (s) => {
    const freq = new Map();
    for (const ch of s) freq.set(ch, (freq.get(ch) || 0) + 1);
    let h = 0;
    for (const c of freq.values()) { const p = c / s.length; h -= p * Math.log2(p); }
    return h;
  };
  let currentFile = '';
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ b/')) {
      currentFile = line.slice(6).trim();
      if (/^aura\/src\/.*\.(?:ts|tsx)$/.test(currentFile)) {
        const abs = join(WS, currentFile);
        if (existsSync(abs)) {
          const lineCount = readFileSync(abs, 'utf8').split('\n').length;
          if (lineCount > 500) oversized.push(`${currentFile} (${lineCount}L)`);
        }
      }
      continue;
    }
    if (!line.startsWith('+') || line.startsWith('+++')) continue;
    if (currentFile === 'aura/scripts/quality-control.mjs') continue;
    const added = line.slice(1);
    if (/(?:tests\/|AuRA-QR\/).*\.(?:js|mjs|ts|tsx)$/.test(currentFile)
      && /\b(?:test|it|describe)\.(?:skip|only)\s*\(/.test(added)) {
      addedTestSkips.push(currentFile);
    }
    if (/^aura\/src\/.*\.tsx?$/.test(currentFile)) {
      if (/\bas\s+any\b/.test(added)) addedSlop.push(`${currentFile} (as any)`);
      else if (/eslint-disable/.test(added)) addedSlop.push(`${currentFile} (eslint-disable)`);
      else if (/catch\s*(?:\([^)]*\))?\s*\{\s*\}/.test(added)) addedSlop.push(`${currentFile} (empty catch)`);
      else if (/[A-Za-z0-9_)\]]!\./.test(added)) addedSlop.push(`${currentFile} (non-null !.)`);
      if (/\bconsole\.log\s*\(/.test(added)) addedConsoleLog.push(currentFile);
      if (currentFile === 'aura/src/services/db.ts' && /\b(?:DROP\s+TABLE|TRUNCATE)\b/i.test(added)) {
        addedDropTable.push(added.trim().slice(0, 60));
      }
      const expMatch = /^export\s+(?:async\s+)?(?:function|const|let|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/.exec(added);
      if (expMatch && unusedExportSet.has(`${currentFile}:${expMatch[1]}`)) {
        addedUnusedExports.push(`${currentFile.replace(/^aura\//, '')}:${expMatch[1]}`);
      }
    }
    const secMatch = /(?:secret|api_?key|auth_?token|access_?token|private_?key)\s*[:=]\s*['"]([A-Za-z0-9+/=_-]{24,})['"]/i.exec(added);
    if (secMatch && !/example|placeholder|dummy|test/i.test(secMatch[1]) && shannon(secMatch[1]) >= 3.5) {
      addedHighEntropy.push(currentFile);
    }
  }
  if (addedTestSkips.length === 0) pass('no skipped/focused tests in current diff');
  else fail('current diff introduces .skip() or .only() in tests', [...new Set(addedTestSkips)].join(', '));

  if (addedSlop.length === 0) pass('no new as-any, !., eslint-disable, or empty catch in src/ diff');
  else warn(`${addedSlop.length} new type-evasion/silent-catch line(s) in src/ diff`, addedSlop.slice(0, 4).join(', '));

  if (addedConsoleLog.length === 0) pass('no new console.log() added in src/ diff');
  else warn(`${addedConsoleLog.length} new console.log() added in src/ diff`, [...new Set(addedConsoleLog)].slice(0, 4).join(', '));

  if (addedDropTable.length === 0) pass('no new DROP TABLE / TRUNCATE in db.ts diff');
  else warn(`destructive SQL added to db.ts diff`, addedDropTable[0]);

  if (addedHighEntropy.length === 0) pass('no high-entropy secret literals in current diff');
  else fail('possible hardcoded high-entropy secret in current diff', [...new Set(addedHighEntropy)].join(', '));

  if (addedUnusedExports.length === 0) pass('no new unused exports added in src/ diff');
  else warn(`${addedUnusedExports.length} new unused export(s) in src/ diff`, addedUnusedExports.slice(0, 4).join(', '));

  if (oversized.length === 0) pass('no oversized (>500L) files touched in src/ diff');
  else warn(`${oversized.length} oversized file(s) touched in src/ diff`, oversized.slice(0, 3).join(', '));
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
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split('\n')
        .map((l) => l.replace(/(^|[^:])\/\/.*$/, '$1'))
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
    if (FAST && label.startsWith('eslint (full')) {
      console.log(`  ${C.grey}skip  ${label} (--fast)${C.reset}`);
      return true;
    }
    const isShim = WIN && /\.(cmd|bat)$/i.test(cmd);
    const r = spawnSync(cmd, args, {
      cwd,
      encoding: 'utf8',
      timeout: 600000,
      shell: isShim,
      env: { ...process.env, AURA_QC_RUNNING: '1' },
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

  // ESLint ratchet: fail on any warning or error in added/modified src/ files (skip pure renames).
  const changedSrc = [
    ...gitFiles(['-C', WS, 'diff', '--name-only', '--diff-filter=AM', '-M', 'HEAD']),
    ...gitFiles(['-C', WS, 'ls-files', '--others', '--exclude-standard', '--', 'aura/src']),
  ]
    .filter((f) => /^aura\/src\/.*\.(?:ts|tsx)$/.test(f) && existsSync(join(WS, f)))
    .map((f) => f.replace(/^aura\//, ''));
  const uniqueChangedSrc = [...new Set(changedSrc)];
  if (uniqueChangedSrc.length > 0) {
    run(`eslint ratchet (${uniqueChangedSrc.length} changed src file(s), 0 warnings)`,
      process.platform === 'win32' ? 'npx.cmd' : 'npx',
      ['eslint', '--max-warnings=0', ...uniqueChangedSrc]);
  } else {
    pass('eslint ratchet (0 changed src files)');
  }

  run('eslint (full src, 0 errors expected)', process.platform === 'win32' ? 'npx.cmd' : 'npx',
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

flushStageTime();
const totalElapsed = fmtMs(Date.now() - RUN_START);
console.log('');
console.log(C.dim + '-'.repeat(64) + C.reset);
if (fails === 0) {
  console.log(`${C.green}${C.bold}QUALITY CONTROL PASSED${C.reset}${warns ? C.yellow + ` (${warns} warning${warns > 1 ? 's' : ''})` : ''}${C.dim}  ${totalElapsed}${C.reset}`);
} else {
  console.log(`${C.red}${C.bold}QUALITY CONTROL FAILED${C.reset} — ${fails} failure${fails > 1 ? 's' : ''}${warns ? C.yellow + `, ${warns} warnings` : ''}${C.dim}  ${totalElapsed}${C.reset}`);
  console.log('');
  for (const f of FAILURES) console.log(`  ${C.red}·${C.reset} ${f}`);
}
console.log(C.dim + '-'.repeat(64) + C.reset);

process.exit(fails === 0 ? 0 : 1);
