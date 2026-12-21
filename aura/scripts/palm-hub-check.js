// Scratch analysis (Node twin of scripts/diagnose-palm-hub.py, py unavailable here):
// is any shipped palm template a "hub" — i.e. does it score suspiciously high
// against ALL other templates? Hubness would explain "every hand passes as X"
// while a normal template still rejects correctly.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const ASSETS = path.join(ROOT, 'assets');
const ROSTER = path.join(ROOT, 'docs', 'palm-v2-eval', 'roster.csv');

function loadRoster() {
  const out = {};
  const lines = fs.readFileSync(ROSTER, 'utf8').split(/\r?\n/).filter(Boolean);
  const header = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const lrnIdx = header.indexOf('lrn');
  const nameIdx = header.indexOf('name');
  for (const line of lines.slice(1)) {
    const cells = line.split(',');
    const lrn = (cells[lrnIdx] || '').trim();
    const name = (cells[nameIdx] || '').trim();
    if (lrn && name) out[lrn] = name;
  }
  return out;
}

const norm = (v) => {
  const m = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  return m > 0 ? v.map((x) => x / m) : v;
};
const cos = (a, b) => {
  const na = norm(a), nb = norm(b);
  let d = 0;
  for (let i = 0; i < na.length; i++) d += na[i] * nb[i];
  return d;
};
const mean = (a) => {
  const n = a.length;
  const out = new Array(a[0].length).fill(0);
  for (const v of a) for (let i = 0; i < v.length; i++) out[i] += v[i] / n;
  return out;
};

const roster = loadRoster();
const files = fs.readdirSync(ASSETS).filter((f) => /^betelgeuse-palm-embeddings.*\.json$/.test(f));
const ANT = '107901160027';

for (const file of files) {
  const raw = JSON.parse(fs.readFileSync(path.join(ASSETS, file), 'utf8'));
  const keys = Object.keys(raw).filter((k) => Array.isArray(raw[k]) && raw[k].length > 0);
  const dims = new Set(keys.map((k) => raw[k].length));
  const centroid = mean(keys.map((k) => raw[k]));

  const stats = keys.map((k) => {
    const sims = keys.filter((o) => o !== k).map((o) => cos(raw[k], raw[o]));
    const sorted = [...sims].sort((a, b) => b - a);
    return {
      lrn: k,
      name: roster[k] || k,
      meanImp: sims.reduce((s, x) => s + x, 0) / sims.length,
      maxImp: sorted[0],
      p90Imp: sorted[Math.floor(sorted.length * 0.1)],
      selfDim: raw[k].length,
      toCentroid: cos(raw[k], centroid),
    };
  });

  console.log(`\n=== ${file} — ${keys.length} templates, dims ${[...dims].join('/')} ===`);
  const ranked = [...stats].sort((a, b) => b.meanImp - a.meanImp);
  console.log('  top hubness (mean cosine to the other templates):');
  for (const s of ranked.slice(0, 6)) {
    console.log(
      `    ${s.name.padEnd(30)} meanImp=${s.meanImp.toFixed(4)} maxImp=${s.maxImp.toFixed(4)} ` +
        `p90=${s.p90Imp.toFixed(4)} toCentroid=${s.toCentroid.toFixed(4)}`
    );
  }
  console.log('  bottom 3 harness check (should be lowest):');
  for (const s of ranked.slice(-3)) {
    console.log(`    ${s.name.padEnd(30)} meanImp=${s.meanImp.toFixed(4)} maxImp=${s.maxImp.toFixed(4)}`);
  }
  const ant = stats.find((s) => s.lrn === ANT);
  if (ant) {
    const rank = ranked.findIndex((s) => s.lrn === ANT) + 1;
    console.log(
      `  ANTIOLA: meanImp=${ant.meanImp.toFixed(4)} maxImp=${ant.maxImp.toFixed(4)} ` +
        `toCentroid=${ant.toCentroid.toFixed(4)} rank=${rank}/${ranked.length}`
    );
    console.log(
      '  ANTIOLA vs every other template: ' +
        stats
          .filter((s) => s.lrn !== ANT)
          .map((s) => cos(raw[ANT], raw[s.lrn]))
          .sort((a, b) => b - a)
          .map((v) => v.toFixed(3))
          .join(' ')
    );
  } else {
    console.log('  ANTIOLA: absent from this file');
  }
}
