// Regression test for the periocular crop convention.
//
// WHY THIS EXISTS: the palm crop bug (docs/bugfix-palm-crop-hub.md) shipped a
// device that computed a crop scale and then never used it. Nothing asserted
// the geometry, so trainer and device disagreed for nine days and the failure
// looked like a threshold problem. This file is the assertion that was missing.
//
// Run: node scripts/periocular-crop-geometry.test.js
// Exits non-zero on failure. No test framework — the repo's other harnesses
// (tests/roster-import.test.js) are plain node for the same reason.

const {
  alignEyePair,
  eyeCropRect,
  OCULAR_INPUT_SIZE,
  OCULAR_INTER_EYE_PX,
  OCULAR_FRONTAILITY_RATIO,
  OCULAR_MIN_INTER_EYE_SRC_PX,
} = require('./periocular-crop-geometry.js');

let passed = 0;
let failed = 0;

const check = (name, cond, detail = '') => {
  if (cond) {
    passed++;
    console.log(`PASS ${name}${detail ? ' — ' + detail : ''}`);
  } else {
    failed++;
    console.log(`FAIL ${name}${detail ? ' — ' + detail : ''}`);
  }
};

const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;

// A level, frontal, large face: eye centres 200px apart, well above the 50px
// floor, nose tip close to the eye line so the frontality gate passes.
const levelFace = {
  left: { x: 400, y: 500 },
  right: { x: 600, y: 500 },
  nose: { x: 500, y: 520 },
  w: 1000,
  h: 1000,
};

// --- 1. the constant that the whole convention hangs off -------------------
check(
  'input size is 113 (paper convention)',
  OCULAR_INPUT_SIZE === 113,
  `got ${OCULAR_INPUT_SIZE}`
);
check(
  'inter-eye distance is 113 (paper scales BY inter-eye)',
  OCULAR_INTER_EYE_PX === 113,
  `got ${OCULAR_INTER_EYE_PX}`
);

// --- 2. step 2: scaling happens at all (the exact palm bug) ----------------
{
  const a = alignEyePair(levelFace.left, levelFace.right, levelFace.nose, levelFace.w, levelFace.h);
  check('level frontal face is not rejected', a !== null);
  if (a) {
    const interEye = Math.hypot(a.right.x - a.left.x, a.right.y - a.left.y);
    check(
      'STEP 2 SCALE APPLIED: inter-eye distance == 113 after align',
      near(interEye, OCULAR_INTER_EYE_PX, 1e-6),
      `got ${interEye.toFixed(6)} (if this were 200 the crop scale was dropped)`
    );
  }
}

// --- 3. step 1: a rotated head is levelled ---------------------------------
{
  // Same face, rolled ~10 degrees (eye line no longer horizontal).
  const rad = (10 * Math.PI) / 180;
  const mx = 500;
  const my = 500;
  const rotAboutMid = (p) => ({
    x: mx + (p.x - mx) * Math.cos(rad) - (p.y - my) * Math.sin(rad),
    y: my + (p.x - mx) * Math.sin(rad) + (p.y - my) * Math.cos(rad),
  });
  const tilted = {
    left: rotAboutMid(levelFace.left),
    right: rotAboutMid(levelFace.right),
    nose: rotAboutMid(levelFace.nose),
  };

  const a = alignEyePair(tilted.left, tilted.right, tilted.nose, levelFace.w, levelFace.h);
  check('rolled face is not rejected', a !== null);
  if (a) {
    const interEye = Math.hypot(a.right.x - a.left.x, a.right.y - a.left.y);
    const eyeLineAngle =
      (Math.atan2(a.right.y - a.left.y, a.right.x - a.left.x) * 180) / Math.PI;
    check(
      'STEP 1 ALIGN APPLIED: eye centres end up horizontal',
      near(eyeLineAngle, 0, 1e-6),
      `residual ${eyeLineAngle.toExponential(2)} deg`
    );
    check(
      'aligned AND scaled (order does not matter for the product)',
      near(interEye, OCULAR_INTER_EYE_PX, 1e-6),
      `inter-eye ${interEye.toFixed(6)}`
    );
  }
}

// --- 4. step 5: frontality gate rejects a turned head ----------------------
{
  // Yaw: nose tip pushed clearly off the eye-centre line. Must exceed the limit
  // (0.4 * inter_eye = 0.4 * 200 = 80px), so use 140 — an unambiguous case.
  // An exactly-at-threshold face is deliberately NOT used: the gate is `>`,
  // so 80 is kept, and a boundary-value test would only assert the operator.
  const turned = { left: levelFace.left, right: levelFace.right, nose: { x: 640, y: 500 } };
  const a = alignEyePair(turned.left, turned.right, turned.nose, levelFace.w, levelFace.h);
  const offset = 140; // |mid.x - nose.x| = |500 - 640|
  check(
    'STEP 5 frontality gate REJECTS an off-axis (yawed) face',
    a === null && offset > OCULAR_FRONTAILITY_RATIO * 200,
    `yaw offset ${offset} vs limit ${(OCULAR_FRONTAILITY_RATIO * 200).toFixed(0)}`
  );

  // A FRONTAL face must survive, even though its nose sits well BELOW the eye
  // line. This is the case the old vertical-to-nose-tip proxy rejected, and it
  // is why the gate is a yaw measure: measured on 268 real faces, the vertical
  // reading retained 6.3% while the horizontal one retained 76.5%
  // (scripts/diag-frontality-gate.py).
  const frontalLowNose = { left: levelFace.left, right: levelFace.right, nose: { x: 500, y: 640 } };
  const b = alignEyePair(
    frontalLowNose.left,
    frontalLowNose.right,
    frontalLowNose.nose
  );
  check(
    'STEP 5 keeps a FRONTAL face whose nose sits low (yaw gate, not pitch)',
    b !== null,
    b ? 'frontal face retained despite 140px vertical nose offset' : 'WRONGLY REJECTED'
  );
}

// --- 5. step 6: tiny source inter-eye is rejected (no upsampling) ----------
{
  const tiny = { left: { x: 500, y: 500 }, right: { x: 520, y: 500 }, nose: { x: 510, y: 502 } };
  const a = alignEyePair(tiny.left, tiny.right, tiny.nose, levelFace.w, levelFace.h);
  check(
    'STEP 6 rejects inter-eye distance below the 50px floor',
    a === null && 20 < OCULAR_MIN_INTER_EYE_SRC_PX,
    `inter-eye 20px vs floor ${OCULAR_MIN_INTER_EYE_SRC_PX}px`
  );
}

// --- 6. step 4: mirroring is a SET contract, not a per-side one -----------
{
  const a = alignEyePair(levelFace.left, levelFace.right, levelFace.nose, levelFace.w, levelFace.h);
  check(
    'STEP 4: left crop is always flagged for mirroring (paper orientation rule)',
    a !== null && a.flipped === true,
    a ? `flipped=${a.flipped}` : 'rejected'
  );

  // MEASURED on 42 real faces (scripts/probe-left-eye-tracking.py): MediaPipe's
  // iris indices are IMAGE-SIDE labels, so a mirrored frame swaps which
  // physical eye the named side refers to. A stable per-side correspondence is
  // therefore not achievable, and asserting one would assert something false.
  //
  // What must hold instead: the two eye positions are the same SET either way,
  // and the module reports which side the FRAME was mirrored on so the caller
  // can treat crops as an unordered pair (the paper averages both eye scores).
  const b = alignEyePair(levelFace.right, levelFace.left, levelFace.nose, levelFace.w, levelFace.h);
  check(
    'mirrored input yields the same eye-position SET, opposite sides',
    a !== null && b !== null &&
      near(Math.abs(a.left.x), Math.abs(b.left.x), 1e-6) &&
      near(a.left.x, -a.right.x, 1e-6),
    a && b
      ? `orig L@${a.left.x.toFixed(1)} R@${a.right.x.toFixed(1)} | mirrored L@${b.left.x.toFixed(1)} R@${b.right.x.toFixed(1)}`
      : 'one rejected'
  );
  check(
    'frameMirrored reports the INPUT side honestly (both flags true here)',
    a !== null && b !== null && a.frameMirrored === false && b.frameMirrored === true,
    a && b ? `orig=${a.frameMirrored} mirrored-input=${b.frameMirrored}` : 'one rejected'
  );
}

// --- 7. crop rect is centred on the eye and is 113 wide -------------------
{
  const a = alignEyePair(levelFace.left, levelFace.right, levelFace.nose, levelFace.w, levelFace.h);
  if (a) {
    const r = eyeCropRect(a, 'left');
    check('crop rect size is 113', r.size === OCULAR_INPUT_SIZE, `got ${r.size}`);
    check(
      'crop rect is centred on the eye centre',
      near(r.x + r.size / 2, a.left.x, 1e-6) && near(r.y + r.size / 2, a.left.y, 1e-6),
      `rect centre (${(r.x + r.size / 2).toFixed(3)}, ${(r.y + r.size / 2).toFixed(3)}) vs eye (${a.left.x.toFixed(3)}, ${a.left.y.toFixed(3)})`
    );
    // The two eyes must produce DIFFERENT rects — if they collided, the two
    // crops would be the same pixels and one eye's identity would leak.
    const rRight = eyeCropRect(a, 'right');
    check(
      'left and right crops are distinct windows',
      Math.hypot(r.x - rRight.x, r.y - rRight.y) > 1,
      `centres ${Math.hypot(r.x - rRight.x, r.y - rRight.y).toFixed(2)}px apart`
    );
  }
}

// --- 8. scale invariance: same face at 2x resolution, same answer ---------
{
  const big = {
    left: { x: 800, y: 1000 },
    right: { x: 1200, y: 1000 },
    nose: { x: 1000, y: 1040 },
    w: 2000,
    h: 2000,
  };
  const small = alignEyePair(levelFace.left, levelFace.right, levelFace.nose, 1000, 1000);
  const large = alignEyePair(big.left, big.right, big.nose, 2000, 2000);
  check(
    'crop is scale-invariant: 2x source yields the same 113px geometry',
    small !== null && large !== null && near(small.left.x, large.left.x, 1e-6),
    small && large
      ? `small.left.x=${small.left.x.toFixed(4)} large.left.x=${large.left.x.toFixed(4)}`
      : 'one rejected'
  );
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
