/**
 * Pure palm ROI quality gate (no React Native / Expo imports so Node tests
 * can exercise it directly). Mirrors scripts/palm-ridge-preprocess.py's
 * full-resolution metrics.
 */
export interface PalmQuality {
  sharp: number;
  luma: number;
  clipHiPct: number;
  contrast: number;
}

export const PALM_QUALITY_FLOOR = {
  /**
   * Full-resolution Laplacian variance floor (gray 0..255, 4-neighbour
   * Laplacian with BORDER_REFLECT_101), matching the cv2.Laplacian default
   * used by scripts/palm-ridge-preprocess.py's quality_reject gate.
   *
   * Recalibrated 2026-12-26 from the 40x40 nearest-neighbour downsample:
   * on docs/palm-v2-eval/ablation/roi_fixed.png the old 40x40 metric read
   * 5531 (still 3937 at Gaussian sigma 0.6) while full-res drops ~947 -> ~178,
   * and the off-axis bad crop roi_off90 reads ~9.5 full-res (was 147 old).
   * A 4x decimation aliases exactly the fine palmar creases this gate is
   * supposed to reject. Floor 18.0 is the documented conservative live gate
   * in palm-ridge-preprocess.py; the bridge's two-strike rule still lets a
   * soft frame score after two guided rejections (no hard lockout).
   */
  sharp: 18.0,
  lumaMax: 235.0,
  clipHiMax: 15.0,
  // Relaxed 8.0 -> 5.0 on 2026-09-07: live front-camera genuine scored
  // 0.6302 (MATCH) at contrast 9 — relaxed floor stops bouncing real students.
  // Still blocks truly flat frames; re-tighten only with live-score evidence.
  contrastMin: 5.0,
} as const;

const laplacianVarianceReflect101 = (
  g: ArrayLike<number>,
  width: number,
  height: number,
): number => {
  // One-step neighbours only, so a single reflection is enough for w,h >= 2.
  const at = (yy: number, xx: number): number => {
    const ry = yy < 0 ? -yy : yy >= height ? 2 * (height - 1) - yy : yy;
    const rx = xx < 0 ? -xx : xx >= width ? 2 * (width - 1) - xx : xx;
    return g[ry * width + rx];
  };
  let sum = 0;
  let sumSq = 0;
  const n = width * height;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const lap = at(y - 1, x) + at(y + 1, x) + at(y, x - 1) + at(y, x + 1)
        - 4 * g[y * width + x];
      sum += lap;
      sumSq += lap * lap;
    }
  }
  const mean = n > 0 ? sum / n : 0;
  return n > 0 ? Math.max(0, sumSq / n - mean * mean) : 0;
};

export function assessPalmQualityFromGray(
  gray: Float32Array | number[],
  width: number,
  height: number,
): PalmQuality {
  const g = gray as ArrayLike<number>;
  const n = width * height;
  let sum = 0;
  let sumSq = 0;
  let clipHi = 0;
  for (let i = 0; i < n; i++) {
    const v = g[i];
    sum += v;
    sumSq += v * v;
    if (v > 245) clipHi++;
  }
  const mean = n > 0 ? sum / n : 0;
  const variance = n > 0 ? Math.max(0, sumSq / n - mean * mean) : 0;
  // Laplacian variance on the full 160x160 ROI (no downsample): fine creases
  // / motion blur survive at this resolution. BORDER_REFLECT_101 on edge
  // pixels mirrors cv2.Laplacian(src, CV_64F) used by the Python gate.
  const sharp = width >= 2 && height >= 2
    ? laplacianVarianceReflect101(g, width, height)
    : 0;
  return {
    sharp,
    luma: mean,
    clipHiPct: n > 0 ? (clipHi / n) * 100 : 0,
    contrast: Math.sqrt(variance),
  };
}

export function qualityRejectReason(q: PalmQuality): string | null {
  if (q.sharp < PALM_QUALITY_FLOOR.sharp) return 'blurry — hold steady';
  if (q.luma > PALM_QUALITY_FLOOR.lumaMax || q.clipHiPct > PALM_QUALITY_FLOOR.clipHiMax) {
    return 'glare — reduce flash / angle';
  }
  if (q.contrast < PALM_QUALITY_FLOOR.contrastMin) return 'flat light — add light, avoid wash';
  return null;
}
