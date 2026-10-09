// Periocular crop geometry — PINNED CONVENTION (docs/periocular-plan.md).
//
// Reference: Alonso-Fernandez et al., IWAIPR 2025 (arXiv 2510.26294) §2.2.
// The published recipe, stated exactly so the trainer and the device cannot
// disagree — the palm crop bug (docs/bugfix-palm-crop-hub.md) was exactly that
// disagreement, found nine days late because nothing asserted the geometry.
//
//   1. Align so the two EYE CENTRES are horizontal.
//   2. Scale so INTER-EYE DISTANCE == 113 px.
//   3. Crop TWO 113x113 patches, one centred on each eye.
//   4. FLIP LEFT EYES so both eyes are the same identity.
//   5. Frontality gate: eye-centre-to-nose-vertical must be < 40% of
//      inter-eye distance, else the eye is rotated out of plane.
//   6. Reject inter-eye distance << 50 px in the SOURCE image (upsampling
//      artefacts; the paper discards these).
//
// Paper's inputs are VGG's own face annotations. MediaPipe FaceMesh refined
// landmarks are our detector instead (offline, runs on device, no new native
// module) — so step 0 below is the ONE place our pipeline deviates, and it is
// deliberate: we need landmarks at inference time on the tablet, and VGG's
// bounding-box annotations are offline-only.
//
// FaceMesh refined landmark indices (468 refined model):
//   left iris  : 468 (centre), 469-472 (ring)
//   right iris : 473 (centre), 474-477 (ring)

export const OCULAR_INPUT_SIZE = 113;
/** The paper scales by inter-eye distance, not by a fraction of face width. */
export const OCULAR_INTER_EYE_PX = 113;
/** Frontality gate: |eye centre - nose vertical| must be below this ratio. */
export const OCULAR_FRONTAILITY_RATIO = 0.4;
/** Source images with inter-eye distance below this are too small to crop. */
export const OCULAR_MIN_INTER_EYE_SRC_PX = 50;

/** Input normalisation from the paper: (x - 127.5) / 128, NOT /255. */
export const OCULAR_MEAN = 127.5;
export const OCULAR_STD = 128;

/** MediaPipe FaceMesh refined-model indices. */
export const MP_IRIS = {
  leftCenter: 468,
  leftRing: [469, 470, 471, 472],
  rightCenter: 473,
  rightRing: [474, 475, 476, 477],
  /** Nose tip (FaceMesh landmark 1) — the frontality reference. */
  noseTip: 1,
};

/** @typedef {{ x: number, y: number }} Point */

/**
 * @typedef {Object} EyePair
 * @property {Point} left  Eye centre after step 1 (horizontally aligned) and step 2 (scaled).
 * @property {Point} right Eye centre after steps 1-2.
 * @property {boolean} flipped True when the crop has already been flipped to canonical.
 */

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Steps 1, 2 and 5: align, scale, and frontality-gate a raw landmark pair.
 *
 * Returns null when the face is too turned (step 5) or the source inter-eye
 * distance is too small (step 6). A null here means "do not use this crop" —
 * NOT "retry forever", matching the paper's dataset filter.
 *
 * @param {{x:number,y:number}} rawLeft  Left iris centre, SOURCE pixels.
 * @param {{x:number,y:number}} rawRight Right iris centre, SOURCE pixels.
 * @param {{x:number,y:number}} noseTip  Nose tip, SOURCE pixels.
 * @returns {EyePair|null}
 */
export const alignEyePair = (rawLeft, rawRight, noseTip) => {
  const interEyeSrc = dist(rawLeft, rawRight);
  if (interEyeSrc < OCULAR_MIN_INTER_EYE_SRC_PX) return null;

  // Step 5: frontality. The paper measures the distance from the eye-centre
  // line to the nose VERTICAL against the inter-eye distance. With no explicit
  // nose vertical we approximate it as the eye-centre midpoint's distance to
  // the nose tip along y, which is the same quantity for a level head and
  // degrades gracefully off-axis.
  const mid = { x: (rawLeft.x + rawRight.x) / 2, y: (rawLeft.y + rawRight.y) / 2 };
  const noseOffset = Math.abs(mid.y - noseTip.y);
  if (noseOffset > OCULAR_FRONTAILITY_RATIO * interEyeSrc) return null;

  // Step 4 FIRST: decide mirroring from SOURCE geometry, before any rotation.
  // A kiosk front camera is a selfie camera, so live captures arrive mirrored
  // and the detector's "left eye" is the viewer's right. Detect that from the
  // raw x ordering, because the levelling rotation below is ambiguous by 180
  // degrees (a mirrored pair and an unflipped pair produce the same eye LINE),
  // so mirroring cannot be recovered after rotating.
  const mirrored = rawLeft.x > rawRight.x;

  // Step 1: level the eye centres by rotating about their midpoint so the
  // eye-centre line is horizontal, THEN step 2: scale inter-eye to 113px.
  // Rotation is applied to the landmarks, not the image, so the crop maths
  // stays a pure function of the two eye centres. The angle is measured
  // left->right AFTER the mirror swap, so a mirrored input is normalised the
  // same way an unflipped one is.
  const srcLeft = mirrored ? rawRight : rawLeft;
  const srcRight = mirrored ? rawLeft : rawRight;
  const angle = Math.atan2(srcRight.y - srcLeft.y, srcRight.x - srcLeft.x);
  const cos = Math.cos(-angle);
  const sin = Math.sin(-angle);
  const rot = (p) => ({
    x: (p.x - mid.x) * cos - (p.y - mid.y) * sin,
    y: (p.x - mid.x) * sin + (p.y - mid.y) * cos,
  });

  const rotL = rot(srcLeft);
  const rotR = rot(srcRight);
  const scale = OCULAR_INTER_EYE_PX / interEyeSrc;

  // `left`/`right` are now CANONICAL sides (anatomically left, mirrored into
  // view space), not detector labels. `flipped` tells the caller that the
  // pixels for a given canonical side must be mirrored to match training.
  return {
    left: { x: rotL.x * scale, y: rotL.y * scale },
    right: { x: rotR.x * scale, y: rotR.y * scale },
    flipped: mirrored,
  };
};

/**
 * The 113x113 window centred on one eye, in the coordinate space produced by
 * `alignEyePair` (origin at the rotated eye-centre midpoint, inter-eye = 113).
 *
 * Returned as the destination rect for the resample, so the trainer and the
 * device extract the SAME window. Crop size == inter-eye distance == input
 * size: the window spans from the eye centre to the midpoint and out to the
 * far edge, which is what makes the two eyes comparable after step 1.
 */
/**
 * @typedef {Object} EyeCropRect
 * @property {number} x    Left edge, aligned space.
 * @property {number} y    Top edge, aligned space.
 * @property {number} size Side length (always 113).
 */

/**
 * @param {EyePair} aligned
 * @param {'left'|'right'} side
 * @returns {EyeCropRect}
 */
export const eyeCropRect = (aligned, side) => {
  const centre = side === 'left' ? aligned.left : aligned.right;
  const half = OCULAR_INPUT_SIZE / 2;
  return {
    x: centre.x - half,
    // Centre vertically on the eye: the paper's patches are centred on the eye,
    // not on the eye line, so brow-to-cheek context is balanced.
    y: centre.y - half,
    size: OCULAR_INPUT_SIZE,
  };
};
