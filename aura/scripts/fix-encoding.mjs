#!/usr/bin/env node
/**
 * Strip UTF-8 BOMs and repair cp1252 mojibake in source files.
 *
 * WHY THIS EXISTS
 *   Twice during the periocular work, PowerShell's Set-Content round-trip
 *   silently corrupted files: it added a BOM (which makes python's ast.parse
 *   throw "invalid non-printable character U+FEFF") and mangled "§" into "U+00C2 U+00A7".
 *   Both were found by scripts/quality-control.mjs, which is the only reason this exists.
 *
 *   The BOM is the dangerous one: it is invisible in an editor and breaks any
 *   tool that reads the file strictly.
 *
 * WHAT IT FIXES
 *   - leading UTF-8 BOM                                     (always safe)
 *   - "U+00C2 U+00A7" -> "§",  "â€”" -> "—",  "U+00C3 U+00A9" -> "é"   (mojibake)
 *
 * WHAT IT REFUSES TO TOUCH
 *   Files with a U+FFFD replacement character. Those lost bytes in a way that
 *   cannot be reconstructed from the damaged text, and guessing would replace a
 *   visible bug with an invisible one. It reports them instead.
 *
 * Usage:
 *   node scripts/fix-encoding.js          report only
 *   node scripts/fix-encoding.js --write  apply
 *
 * Exit non-zero if anything needed fixing but --write was not passed.
 */

import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const WS = join(REPO, '..');
const WRITE = process.argv.includes('--write');

const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', '.expo', '.gradle', '.idea',
  '.kotlin', 'coverage', '__pycache__', '.zcode-tmp', 'data-external',
]);

const EXT = /\.(ts|tsx|js|mjs|jsx|cjs|py|css|html|json|md|yml|yaml)$/i;

// Mojibake pairs, built from CODE POINTS rather than written as literals.
//
// This is not stylistic. The first version wrote them as literal strings
// ("U+00C2 U+00A7", "â€”"), which meant this file CONTAINED the very sequences it searches
// for — so it reported itself as needing cleaning, and with --write it would
// have rewritten its own search table into garbage. Encoding the patterns as
// code points means they can never appear literally in this file.
//
// Why these pairs: "§" is U+00A7; cp1252 decodes its UTF-8 bytes (0xC2 0xA7)
// as "U+00C2 U+00A7", so the corruption is always U+00C2 + the original char. Likewise
// U+00C3 + char for the 0xC3 lead byte, and the U+00E2 U+20AC pair that
// cp1252 produces from the 0xE2 lead byte of a 3-byte sequence.
const cp = (...codes) => String.fromCodePoint(...codes);

const MOJIBAKE = [
  [cp(0x00c2, 0x00a7), cp(0x00a7)],  // U+00C2 U+00A7  -> §
  [cp(0x00e2, 0x20ac, 0x2014), cp(0x2014)],  // â€”  -> —
  [cp(0x00e2, 0x20ac, 0x2013), cp(0x2013)],  // â€“  -> –
  [cp(0x00e2, 0x20ac, 0x00a6), cp(0x2026)],  // U+00E2 U+20AC U+00A6  -> …
  [cp(0x00e2, 0x20ac, 0x2122), cp(0x2019)],  // U+00E2 U+20AC U+2122  -> ’
  [cp(0x00c3, 0x00a9), cp(0x00e9)],  // U+00C3 U+00A9  -> é
  [cp(0x00c3, 0x00b1), cp(0x00f1)],  // U+00C3 U+00B1  -> ñ
  [cp(0x00c3, 0x00b3), cp(0x00f3)],  // U+00C3 U+00B3  -> ó
  [cp(0x00c3, 0x00a1), cp(0x00e1)],  // U+00C3 U+00A1  -> á
  [cp(0x00c3, 0x00ad), cp(0x00ed)],  // U+00C3 U+00AD  -> í
  [cp(0x00c3, 0x00b1), cp(0x00f1)],  // duplicate-safe
];

function walk(dir, acc = [], depth = 0) {
  if (depth > 12) return acc;
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return acc; }
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) walk(full, acc, depth + 1);
    } else if (e.isFile() && EXT.test(e.name)) {
      acc.push(full);
    }
  }
  return acc;
}

const fixed = [];
const unrecoverable = [];

const ROOTS = [REPO, join(WS, 'AuRA-QR')].filter((d) => existsSync(d));
for (const file of ROOTS.flatMap((d) => walk(d))) {
  const rel = relative(WS, file);
  let buf;
  try { buf = readFileSync(file); } catch { continue; }

  const hadBom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
  let text = buf.toString('utf8');
  if (hadBom) text = text.slice(1);

  let changed = hadBom;
  for (const [bad, good] of MOJIBAKE) {
    if (text.includes(bad)) { text = text.split(bad).join(good); changed = true; }
  }

  if (!changed) continue;

  if (text.includes('\ufffd')) {
    unrecoverable.push(rel);
    continue;
  }

  fixed.push({ rel, hadBom });
  if (WRITE) {
    // Write WITHOUT a BOM, LF endings, utf8. setEncoding is explicit because
    // this whole script exists because a tool chose the wrong one.
    writeFileSync(file, text, { encoding: 'utf8' });
  }
}

if (fixed.length === 0 && unrecoverable.length === 0) {
  console.log('encoding clean — nothing to do');
  process.exit(0);
}

console.log(`${WRITE ? 'fixed' : 'would fix'} ${fixed.length} file(s):`);
for (const f of fixed) {
  const what = f.hadBom ? 'BOM' : 'mojibake';
  console.log(`  ${WRITE ? 'cleaned' : 'needs cleaning'}  ${f.rel}${WRITE ? '' : '  (' + what + ')'}`);
}

if (unrecoverable.length > 0) {
  console.log(`\n${unrecoverable.length} file(s) contain U+FFFD replacement characters —`);
  console.log('bytes were lost in a way that cannot be reconstructed. Manual review:');
  for (const f of unrecoverable) console.log(`  ${f}`);
}

if (!WRITE && fixed.length > 0) {
  console.log('\nre-run with --write to apply');
  process.exit(1);
}
process.exit(unrecoverable.length > 0 ? 1 : 0);