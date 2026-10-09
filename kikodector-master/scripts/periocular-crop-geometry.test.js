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
  // Nose tip pushed far below the eye line => head turned off-axis.
  const turned = { left: levelFace.left, right: levelFace.right, nose: { x: 500, y: 700 } };
  const a = alignEyePair(turned.left, turned.right, turned.nose, levelFace.w, levelFace.h);
  const noseOffset = 700 - 500; // 200
  const wouldPass = noseOffset < OCULAR_FRONTAILITY_RATIO * 200; // 0.4*200 = 80
  check(
    'STEP 5 frontality gate REJECTS an off-axis face',
    a === null && !wouldPass,
    `nose offset ${noseOffset} vs limit ${(OCULAR_FRONTAILITY_RATIO * 200).toFixed(0)}`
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

// --- 6. step 4: canonical orientation is unambiguous -----------------------
{
  const a = alignEyePair(levelFace.left, levelFace.right, levelFace.nose, levelFace.w, levelFace.h);
  check(
    'STEP 4: left eye stays left of right eye in canonical space',
    a !== null && a.left.x < a.right.x,
    a ? `left.x=${a.left.x.toFixed(2)} right.x=${a.right.x.toFixed(2)} flipped=${a.flipped}` : 'rejected'
  );

  // Feed the eyes the other way round: the result must be mirrored so the
  // canonical order is preserved. This is what makes "flip left eyes" mean the
  // same thing on device as in training.
  const b = alignEyePair(levelFace.right, levelFace.left, levelFace.nose, levelFace.w, levelFace.h);
  check(
    'canonical order survives mirrored landmark input',
    b !== null && b.left.x < b.right.x && b.flipped !== a.flipped,
    b ? `flipped=${b.flipped} (should differ from ${a.flipped})` : 'rejected'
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
