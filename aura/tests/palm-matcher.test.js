// Pure palm matcher cohort/margin guard + full-res quality metric tests.
//
// RUN
//   node --import ./tests/register-ts.mjs tests/palm-matcher.test.js
//
// Both modules are pure math (no RN/Expo imports) so they must stay
// Node-testable; this locks the near-tie threshold behavior and the
// full-resolution Laplacian variance contract.

import {
  assessPalmCohortGuard,
} from '../src/features/biometrics/palm/palmMatcher.ts';
import {
  PALM_QUALITY_FLOOR,
  assessPalmQualityFromGray,
  qualityRejectReason,
} from '../src/features/biometrics/palm/palmQuality.ts';
import { BIOMETRIC_THRESHOLDS } from '../src/config/biometricThresholds.ts';

let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  if (cond) {
    passed++;
    console.log(`PASS ${name}${detail ? ` - ${detail}` : ''}`);
  } else {
    failed++;
    console.log(`FAIL ${name}${detail ? ` - ${detail}` : ''}`);
  }
};
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// ---- palm cohort/margin guard ----
const mk = (lrn, palmTemplate) => ({
  name: `Student ${lrn}`,
  lrn,
  gender: 'F',
  faceEmbedding: [],
  palmTemplate,
});
const A = mk('100000000001', [1, 0]);
const B = mk('100000000002', [0.6, 0.8]); // cosine 0.6 to query
const C = mk('100000000003', [0, 1]); // cosine 0 to query
const query = [1, 0];

{
  const g = assessPalmCohortGuard(query, A, [A, B, C]);
  check('guard returns result for claimed template', g !== null);
  check('selfScore is cosine to claimed', near(g.selfScore, 1));
  check('best other excludes claimed', g.bestOtherId === B.lrn && near(g.bestOtherScore, 0.6));
  check('margin = self - bestOther', near(g.margin, 0.4));
  check('clear winner not nearTie', g.nearTie === false);
  check('cohort mean/std over non-claimed', near(g.cohortMean, 0.3) && near(g.cohortStd, 0.3));
  check('cohortZ is AS-norm probe statistic', near(g.cohortZ, (1 - 0.3) / 0.3, 1e-4));
}

{
  const top1 = assessPalmCohortGuard(query, A, [A, B, C], 1);
  check('topK=1 uses highest other only', near(top1.cohortMean, 0.6) && top1.cohortStd === 0);
  check('zero cohort std guarded with epsilon', near(top1.cohortZ, 40));
}

{
  const dup = mk('100000000004', [1, 0]);
  const g = assessPalmCohortGuard(query, A, [A, dup]);
  check('identical other template is nearTie', g.nearTie === true && near(g.margin, 0));
}

{
  const claimed = mk('100000000005', [0.5, Math.sqrt(3) / 2]);
  const g = assessPalmCohortGuard(query, claimed, [claimed, A]);
  check('other template outranking claimed is nearTie', g.nearTie === true && near(g.margin, -0.5));
}

{
  const g = assessPalmCohortGuard(query, A, [A]);
  check('no other templates -> margin=self, no nearTie', g !== null && g.bestOtherId === null &&
    near(g.bestOtherScore, 0) && near(g.margin, 1) && g.nearTie === false && g.cohortZ === 0);
}

check('missing claimed template returns null',
  assessPalmCohortGuard(query, { ...A, palmTemplate: [] }, [A]) === null);
check('PALM_MARGIN threshold is the promoted 0.03 bar',
  BIOMETRIC_THRESHOLDS.PALM_MARGIN === 0.03);

// ---- full-resolution quality gate ----
{
  const flat = new Float32Array(160 * 160).fill(120);
  const q = assessPalmQualityFromGray(flat, 160, 160);
  check('flat ROI sharp=0', q.sharp === 0 && q.contrast === 0 && q.luma === 120);
  check('flat ROI rejected as blurry', qualityRejectReason(q)?.startsWith('blurry'));
}

{
  const W = 160;
  const chk = new Float32Array(W * W);
  for (let y = 0; y < W; y++) {
    for (let x = 0; x < W; x++) chk[y * W + x] = (x + y) % 2 === 0 ? 60 : 200;
  }
  const q = assessPalmQualityFromGray(chk, W, W);
  check('full-res Laplacian variance on checkerboard', near(q.sharp, 313600, 1e-3),
    `sharp=${q.sharp}`);
  check('sharp ROI passes gate', qualityRejectReason(q) === null);
  check('floor is full-res 18.0', PALM_QUALITY_FLOOR.sharp === 18);
}

{
  const q = assessPalmQualityFromGray(new Float32Array(4), 2, 2);
  check('tiny input does not crash / NaN', q.sharp === 0 && Number.isFinite(q.luma));
  check('high-clip ROI rejected as glare', (() => {
    const clip = new Float32Array(160 * 160);
    for (let i = 0; i < clip.length; i++) clip[i] = i % 2 === 0 ? 0 : 255;
    return qualityRejectReason(assessPalmQualityFromGray(clip, 160, 160))?.startsWith('glare');
  })());
}

console.log(`${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
