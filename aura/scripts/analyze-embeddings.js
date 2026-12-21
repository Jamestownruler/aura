#!/usr/bin/env node
/**
 * Pairwise cosine similarity matrix over enrolled FaceNet embeddings.
 * Reports genuine vs impostor score distributions and suggests thresholds.
 * Usage: node scripts/analyze-embeddings.js [path-to-embeddings.json]
 */

const fs = require('fs');
const path = require('path');

const input = process.argv[2] || path.join(__dirname, '..', 'betelgeuse-embeddings-python.json');
const raw = JSON.parse(fs.readFileSync(path.resolve(input), 'utf8'));

const cosine = (a, b) => {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) || 1);
};

const ids = Object.keys(raw).filter((k) => Array.isArray(raw[k]) && raw[k].length > 0);
if (ids.length < 2) {
  console.error('Need at least 2 enrolled embeddings. Found:', ids.length);
  process.exit(1);
}

console.log(`Students: ${ids.length}, dims: ${raw[ids[0]].length}\n`);

let genuine = [];
let impostor = [];

for (let i = 0; i < ids.length; i++) {
  for (let j = i + 1; j < ids.length; j++) {
    const s = cosine(raw[ids[i]], raw[ids[j]]);
    // NOTE: with one image per student, every pair is an "impostor" pair.
    // Genuine scores require multiple images per student.
    impostor.push({ a: ids[i], b: ids[j], s });
  }
}

impostor.sort((x, y) => y.s - x.s);

const stats = (arr) => {
  const mean = arr.reduce((s, v) => s + v, 0) / arr.length;
  const sd = Math.sqrt(arr.reduce((s, v) => s + (v - mean) ** 2, 0) / arr.length);
  return { mean, sd };
};

const imp = impostor.map((p) => p.s);
const { mean, sd } = stats(imp);

console.log('=== IMPOSTOR distribution (all pairs are different students) ===');
console.log(`max:    ${imp[0].toFixed(4)}`);
console.log(`mean:   ${mean.toFixed(4)}`);
console.log(`stddev: ${sd.toFixed(4)}`);
console.log(`min:    ${imp[imp.length - 1].toFixed(4)}\n`);

console.log('=== TOP-10 most confusable pairs ===');
for (const p of impostor.slice(0, 10)) {
  console.log(`  ${p.s.toFixed(4)}  ${p.a} <-> ${p.b}`);
}

// With no genuine-pair data, set threshold above worst-case impostor plus margin.
const suggested = imp[0] + 0.03;
console.log('\n=== Suggested thresholds ===');
console.log(`Face verify threshold (biometricDecision): >= ${Math.max(0.5, suggested).toFixed(3)}`);
console.log(`  (= max impostor ${imp[0].toFixed(3)} + 0.03 margin)`);
console.log('To measure GENUINE scores, capture 2+ images per student and re-run.');
