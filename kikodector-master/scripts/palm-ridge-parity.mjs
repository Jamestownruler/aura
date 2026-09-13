/**
 * PalmNet 1.7-2 §4 parity harness (Node side) — runs the REAL shipping
 * pipeline (src/features/biometrics/palm/palmRidge.ts) against the Python
 * template file, on ROIs dumped by scripts/palm-ridge-parity.py.
 *
 * Gates:
 *   1. clean-ROI cross-implementation hamming < 0.05 (TS mirror is faithful)
 *   2. ship-pairing distributions (TS live codes vs PY templates) for
 *      genuine (wash views) / impostor (cross-student) — final RIDGE bars.
 *
 * Run:  py -3.12 scripts/palm-ridge-parity.py && node scripts/palm-ridge-parity.mjs
 * Node >= 23.6 strips TS types natively; no build step.
 */

import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import * as pr from '../src/features/biometrics/palm/palmRidge.ts';

const DIR = './docs/palm-v2-eval/ridge-parity';
const REPORT = './docs/palm-v2-eval/ridge-fusion-report.txt';

const loadRoi = (file) => {
  const bytes = readFileSync(`${DIR}/${file}`);
  const f = new Float32Array(pr.RIDGE_IN * pr.RIDGE_IN * 3);
  for (let i = 0; i < f.length; i++) f[i] = bytes[i];
  return f;
};

const students = readdirSync(DIR)
  .filter((f) => f.endsWith('.raw') && !f.includes('.w'))
  .map((f) => f.replace('.raw', ''))
  .sort();

if (students.length === 0) {
  console.error('No ROI dumps found — run scripts/palm-ridge-parity.py first.');
  process.exit(2);
}

const lines = [];
const log = (s) => { lines.push(s); console.log(s); };

log('=============== RIDGE PARITY (TS live pipeline vs PY templates) ===============');
log(`students: ${students.length}`);

// Gate 1: clean-ROI cross-implementation hamming
let worst = 0;
let worstLrn = '';
let meanSum = 0;
const tsClean = new Map();
for (const lrn of students) {
  const ts = pr.extractRidgeCode(loadRoi(`${lrn}.raw`));
  tsClean.set(lrn, ts);
  const py = new Uint8Array(readFileSync(`${DIR}/${lrn}.pycode`));
  const h = pr.ridgeHamming(ts, py);
  meanSum += h;
  if (h > worst) { worst = h; worstLrn = lrn; }
}
const meanH = meanSum / students.length;
log(`\nGATE cross-implementation hamming (clean ROIs): worst=${worst.toFixed(4)} (${worstLrn}) ` +
    `mean=${meanH.toFixed(4)} -> ${worst < 0.05 ? 'PASS (< 0.05)' : 'FAIL (>= 0.05)'}`);

// Ship-pairing genuine: TS on wash views vs own PY template
const viewFiles = readdirSync(DIR).filter((f) => f.endsWith('.raw') && f.includes('.w'));
const g = [];
for (const f of viewFiles) {
  const lrn = f.split('.w')[0];
  const ts = pr.extractRidgeCode(loadRoi(f));
  const py = new Uint8Array(readFileSync(`${DIR}/${lrn}.pycode`));
  g.push(pr.ridgeHamming(ts, py));
}
g.sort((a, b) => a - b);
const q = (arr, p) => arr[Math.min(arr.length - 1, Math.floor(p * arr.length))];

// Ship-pairing impostor: TS clean codes vs OTHER students' PY templates
const im = [];
for (const ka of students) {
  for (const kb of students) {
    if (ka === kb) continue;
    const py = new Uint8Array(readFileSync(`${DIR}/${kb}.pycode`));
    im.push(pr.ridgeHamming(tsClean.get(ka), py));
  }
}
im.sort((a, b) => a - b);

log(`\nship-pairing genuine (wash views, n=${g.length}): p50=${q(g, 0.5).toFixed(4)} ` +
    `p95=${q(g, 0.95).toFixed(4)} max=${g[g.length - 1].toFixed(4)}`);
log(`ship-pairing impostor (cross, n=${im.length}): p50=${q(im, 0.5).toFixed(4)} ` +
    `p99=${q(im, 0.99).toFixed(4)} p99.9=${q(im, 0.999).toFixed(4)} max=${im[im.length - 1].toFixed(4)}`);

// RIDGE_ACCEPT: genuine p95 (rescues most genuine borderline frames).
// RIDGE_REJECT: midpoint of genuine-max and impostor-p50 — ABOVE every
// measured genuine view (no false rejects) yet BELOW half the impostor
// pairs (General mode actually rejects strangers). p99.9 would make reject
// fire on ~0.1% of impostors — effectively never.
const accept = Math.max(q(g, 0.95), 0.05);
const reject = Math.min((g[g.length - 1] + q(im, 0.5)) / 2, 0.9);
log(`\nfinal bars from SHIP pairing: RIDGE_ACCEPT=${Math.floor(accept * 100) / 100} ` +
    `RIDGE_REJECT=${Math.floor(reject * 100) / 100}`);
log(`bar rationale: genuine max=${g[g.length - 1].toFixed(3)} < REJECT < impostor p50=${q(im, 0.5).toFixed(3)}`);
log(`separation check: genuine p95 (${q(g, 0.95).toFixed(3)}) << impostor p50 (${q(im, 0.5).toFixed(3)}) ` +
    `-> ${q(g, 0.95) < q(im, 0.5) ? 'SEPARABLE' : 'OVERLAP — do not ship fusion'}`);

writeFileSync(REPORT, lines.join('\n') + '\n');
console.log(`\nWrote ${REPORT}`);
process.exit(worst < 0.05 ? 0 : 1);
