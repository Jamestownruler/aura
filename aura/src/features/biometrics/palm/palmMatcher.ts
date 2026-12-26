import type { LocalStudent } from '../../../config/localStudents';
import { BIOMETRIC_THRESHOLDS } from '../../../config/biometricThresholds';
import { base64ToBytes, ridgeHamming } from './palmRidge';
import type { Student } from '../../../types/attendance';

export interface PalmMatchResult {
  matched: boolean;
  student: Student | null;
  confidence: number;
  reason: string;
  /**
   * PalmNet 1.7 three-state verdict (optional so existing consumers are
   * untouched): 'match' = accepted; 'not_enrolled' = best score below
   * PALM_UNKNOWN — this palm belongs to nobody in the roster, so retrying
   * the capture is pointless; 'no_match' = in between — could be a washed
   * or badly lit genuine palm, retry is reasonable.
   */
  verdict?: 'match' | 'not_enrolled' | 'no_match';
}

/**
 * Calculate cosine similarity between two PalmNet embeddings.
 * Templates and live queries both come from assets/palmnet-v1_7.tflite via
 * scripts/train-palmnet-v2.py --backbone smallcnn (128-d, L2-normalized).
 */
export const calculatePalmSimilarity = (templateA: number[], templateB: number[]): number => {
  if (templateA.length !== templateB.length) {
    console.warn(`Palm embedding dimension mismatch: ${templateA.length} vs ${templateB.length}`);
    return 0;
  }

  // L2 normalize both vectors
  const normalize = (vec: number[]) => {
    const magnitude = Math.sqrt(vec.reduce((sum, val) => sum + val * val, 0));
    if (magnitude === 0) return vec;
    return vec.map(val => val / magnitude);
  };

  const normalizedA = normalize(templateA);
  const normalizedB = normalize(templateB);

  // Calculate dot product for cosine similarity
  let dotProduct = 0;
  for (let i = 0; i < normalizedA.length; i++) {
    dotProduct += normalizedA[i] * normalizedB[i];
  }

  return dotProduct;
};

/**
 * Convert LocalStudent to Student type for UI compatibility
 */
const localStudentToStudent = (localStudent: LocalStudent): Student => {
  return {
    id: localStudent.lrn,
    name: localStudent.name,
    gender: localStudent.gender,
    initials: localStudent.name.split(' ').map(n => n[0]).join('').substring(0, 2),
    avatar: '',
    avatarText: localStudent.name.split(' ').map(n => n[0]).join('').substring(0, 2),
    faceEmbedding: localStudent.faceEmbedding,
    palmTemplate: localStudent.palmTemplate
  };
};

/**
 * 1:1 palm score against one claimed identity. Attendance check-in
 * selects the student first, so verification is against that template
 * only — not "whoever in the gallery ranks first".
 */
export const scoreSelectedPalm = (
  queryTemplate: number[],
  student: LocalStudent | undefined | null
): number => {
  if (!student?.palmTemplate || student.palmTemplate.length === 0) return 0;
  return calculatePalmSimilarity(queryTemplate, student.palmTemplate);
};

/**
 * Ridge/CompCode borderline fusion (PalmNet 1.7-2, docs/palm-1_7-2-plan.md).
 *
 * Runs ONLY in the borderline band (PALM_RETRY_FLOOR <= self < PALM_MATCH)
 * where the embedding matcher's mistakes live: the ridge code is a second,
 * geometrically-derived opinion that survives water film far better than
 * global luma. Students without a ridge template always 'skip' (plain 1.7).
 *
 * Modes (homescreen demo menu toggle):
 *   'demo'    — accept-only booster: ridge agreement can RESCUE a borderline
 *               score, never block one. Safest for a live demo.
 *   'general' — two-way: agreement accepts, strong disagreement (hamming >=
 *               PALM_RIDGE_REJECT) rejects outright (a stranger stays a
 *               stranger on retry).
 */
export type RidgeFusionMode = 'demo' | 'general';
export type RidgeFusionVerdict = 'accept' | 'reject' | 'retry' | 'skip';

export interface RidgeFusionOutcome {
  verdict: RidgeFusionVerdict;
  /** Hamming distance of the comparison, null when skipped without one. */
  hamming: number | null;
}

export const fuseRidgeBorderline = (
  selfScore: number,
  liveCode: Uint8Array | null,
  templateCode: string | null | undefined,
  mode: RidgeFusionMode
): RidgeFusionOutcome => {
  if (selfScore >= BIOMETRIC_THRESHOLDS.PALM_MATCH) return { verdict: 'skip', hamming: null };
  if (selfScore < BIOMETRIC_THRESHOLDS.PALM_RETRY_FLOOR) return { verdict: 'skip', hamming: null };
  if (!liveCode || liveCode.length === 0 || !templateCode) {
    return { verdict: 'skip', hamming: null };
  }
  const hamming = ridgeHamming(liveCode, base64ToBytes(templateCode));
  if (hamming <= BIOMETRIC_THRESHOLDS.PALM_RIDGE_ACCEPT) return { verdict: 'accept', hamming };
  if (mode === 'general' && hamming >= BIOMETRIC_THRESHOLDS.PALM_RIDGE_REJECT) {
    return { verdict: 'reject', hamming };
  }
  return { verdict: 'retry', hamming };
};

/** Borderline cohort/margin guard result (see assessPalmCohortGuard). */
export interface PalmCohortGuard {
  selfScore: number;
  /** Highest similarity among OTHER enrolled students (0 when none). */
  bestOtherScore: number;
  /** LRN of that other student, or null when no other template exists. */
  bestOtherId: string | null;
  /** selfScore - bestOtherScore; <= 0 means another template outranks claimed. */
  margin: number;
  /** Top-K non-claimed cohort mean/std (AS-norm probe side). */
  cohortMean: number;
  cohortStd: number;
  /** (selfScore - cohortMean) / max(cohortStd, 0.01); 0 with no cohort. */
  cohortZ: number;
  /** True when another enrolled template is within PALM_MARGIN of the claimed score. */
  nearTie: boolean;
}

const COHORT_TOP_K = 5;

/**
 * Borderline cohort/margin guard (P7 hubness + AS-norm direction, 2026-12-26).
 *
 * The 1:1 claimed-identity path can be fooled in the borderline band when a
 * hub-like template (or another enrolled classmate) scores nearly as high as
 * the claimed one. `margin` is the direct self-vs-best-other separation;
 * `cohortZ` is the AS-norm-direction probe statistic over the top-K highest
 * non-claimed enrolled scores. The decision uses the conservative margin bar
 * (PALM_MARGIN, the old warn-only 0.03) only inside the borderline branch;
 * straight accepts and the cohortZ evidence log are untouched until live
 * data can calibrate a z floor. Pure math — no RN imports (Node-testable).
 */
export const assessPalmCohortGuard = (
  queryTemplate: number[],
  claimed: LocalStudent | null | undefined,
  candidates: LocalStudent[],
  topK: number = COHORT_TOP_K,
): PalmCohortGuard | null => {
  if (!claimed?.palmTemplate || claimed.palmTemplate.length === 0) return null;
  const selfScore = calculatePalmSimilarity(queryTemplate, claimed.palmTemplate);
  const otherScores: { id: string; score: number }[] = [];
  for (const student of candidates) {
    if (!student.palmTemplate || student.palmTemplate.length === 0) continue;
    if (student.lrn === claimed.lrn) continue;
    otherScores.push({
      id: student.lrn,
      score: calculatePalmSimilarity(queryTemplate, student.palmTemplate),
    });
  }
  otherScores.sort((a, b) => b.score - a.score);
  const bestOtherScore = otherScores.length > 0 ? otherScores[0].score : 0;
  const bestOtherId = otherScores.length > 0 ? otherScores[0].id : null;
  const margin = selfScore - bestOtherScore;

  const k = Math.max(1, Math.min(topK, otherScores.length));
  const top = otherScores.slice(0, k);
  let cohortMean = 0;
  let cohortStd = 0;
  let cohortZ = 0;
  if (top.length > 0) {
    cohortMean = top.reduce((sum, v) => sum + v.score, 0) / top.length;
    const varTop = top.reduce((sum, v) => sum + (v.score - cohortMean) ** 2, 0) / top.length;
    cohortStd = Math.sqrt(varTop);
    cohortZ = (selfScore - cohortMean) / Math.max(cohortStd, 0.01);
  }
  return {
    selfScore,
    bestOtherScore,
    bestOtherId,
    margin,
    cohortMean,
    cohortStd,
    cohortZ,
    nearTie: otherScores.length > 0 && margin <= BIOMETRIC_THRESHOLDS.PALM_MARGIN,
  };
};

/**
 * Find the best matching student from a list of candidates using palm templates
 */
export const findBestPalmMatch = (
  queryTemplate: number[],
  students: LocalStudent[],
  threshold: number = BIOMETRIC_THRESHOLDS.PALM_MATCH
): PalmMatchResult => {
  if (students.length === 0) {
    return {
      matched: false,
      student: null,
      confidence: 0,
      reason: 'No students available for matching',
    };
  }

  let bestMatch: LocalStudent | null = null;
  let bestConfidence = 0;

  for (const student of students) {
    if (!student.palmTemplate || student.palmTemplate.length === 0) {
      continue;
    }

    const similarity = calculatePalmSimilarity(queryTemplate, student.palmTemplate);

    if (similarity > bestConfidence) {
      bestConfidence = similarity;
      bestMatch = student;
    }
  }

  if (bestMatch && bestConfidence >= threshold) {
    return {
      matched: true,
      student: localStudentToStudent(bestMatch),
      confidence: bestConfidence,
      reason: `Palm matched with ${(bestConfidence * 100).toFixed(1)}% confidence`,
      verdict: 'match',
    };
  }

  const notEnrolled = bestConfidence < BIOMETRIC_THRESHOLDS.PALM_UNKNOWN;
  return {
    matched: false,
    student: bestMatch ? localStudentToStudent(bestMatch) : null,
    confidence: bestConfidence,
    reason: notEnrolled
      ? `Palm not recognized as an enrolled student (best ${(bestConfidence * 100).toFixed(1)}%)`
      : bestConfidence > 0
        ? `Best match was ${(bestConfidence * 100).toFixed(1)}% confidence, below threshold of ${(threshold * 100).toFixed(1)}%`
        : 'No suitable palm match found',
    verdict: bestConfidence > 0 ? (notEnrolled ? 'not_enrolled' : 'no_match') : undefined,
  };
};

/**
 * Batch match a query template against multiple students
 */
export const batchPalmMatch = (
  queryTemplate: number[],
  students: LocalStudent[],
  threshold: number = BIOMETRIC_THRESHOLDS.PALM_MATCH
): { student: Student; confidence: number; matched: boolean }[] => {
  return students.map((student) => {
    if (!student.palmTemplate || student.palmTemplate.length === 0) {
      return {
        student: localStudentToStudent(student),
        confidence: 0,
        matched: false,
      };
    }

    const similarity = calculatePalmSimilarity(queryTemplate, student.palmTemplate);
    return {
      student: localStudentToStudent(student),
      confidence: similarity,
      matched: similarity >= threshold,
    };
  }).sort((a, b) => b.confidence - a.confidence);
};
