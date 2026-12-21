// JS side of the trainer/device parity check. Reads landmark sets as JSON on
// stdin, writes the JS geometry module's answer as JSON on stdout.
//
// The pairing is deliberate: scripts/periocular-crop-geometry.js is the DEVICE
// contract (what the app will do at inference time); build-ocular-crops.py is
// the TRAINER transform. If they disagree, the model is trained on crops the
// device cannot reproduce — the exact failure mode of the palm crop bug
// (docs/bugfix-palm-crop-hub.md §5), which shipped because nothing asserted it.
//
// Usage: node scripts/check-ocular-parity.mjs < cases.json

import { alignEyePair } from './periocular-crop-geometry.js';

let raw = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) raw += chunk;

const cases = JSON.parse(raw);
const results = [];

for (const c of cases) {
  const a = alignEyePair(
    { x: c.left[0], y: c.left[1] },
    { x: c.right[0], y: c.right[1] },
    { x: c.nose[0], y: c.nose[1] }
  );
  if (a === null) {
    results.push(null);
    continue;
  }
  results.push({
    left: [a.left.x, a.left.y],
    right: [a.right.x, a.right.y],
    flipped: a.flipped,
    frameMirrored: a.frameMirrored,
  });
}

process.stdout.write(JSON.stringify({ results }));
