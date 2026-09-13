import { LocalStudent } from '../../../config/localStudents';
import { BIOMETRIC_THRESHOLDS } from '../../../config/biometricThresholds';
import { Student } from '../../../types/attendance';

export interface FaceMatchResult {
  matched: boolean;
  student: Student | null;
  confidence: number;
  reason: string;
}

/**
 * Calculate cosine similarity between two embeddings
 * Normalizes both vectors before calculation to handle non-normalized embeddings
 * Supports both 128-dim (older FaceNet) and 512-dim (FaceNet512) embeddings
 */
export const calculateCosineSimilarity = (embeddingA: number[], embeddingB: number[]): number => {
  if (embeddingA.length !== embeddingB.length) {
    console.warn(`Embedding dimension mismatch: ${embeddingA.length} vs ${embeddingB.length}`);
    return 0;
  }

  // Support migration from 128-dim to 512-dim embeddings
  if (embeddingA.length !== 128 && embeddingA.length !== 512) {
    console.warn(`Unexpected embedding dimension: ${embeddingA.length}, expected 128 or 512`);
    return 0;
  }

  // L2 normalize both vectors
  const normalize = (vec: number[]) => {
    const magnitude = Math.sqrt(vec.reduce((sum, val) => sum + val * val, 0));
    if (magnitude === 0) return vec;
    return vec.map(val => val / magnitude);
  };

  const normalizedA = normalize(embeddingA);
  const normalizedB = normalize(embeddingB);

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
 * 1:1 face score against one claimed identity. Attendance check-in
 * selects the student first, so verification is against that template
 * only — not "whoever in the gallery ranks first".
 */
export const scoreSelectedFace = (
  queryEmbedding: number[],
  student: LocalStudent | undefined | null
): number => {
  if (!student?.faceEmbedding || student.faceEmbedding.length === 0) return 0;
  return calculateCosineSimilarity(queryEmbedding, student.faceEmbedding);
};

/**
 * Find the best matching student from a list of candidates
 */
export const findBestFaceMatch = (
  queryEmbedding: number[],
  students: LocalStudent[],
  threshold: number = BIOMETRIC_THRESHOLDS.FACE_MATCH
): FaceMatchResult => {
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
    if (!student.faceEmbedding || student.faceEmbedding.length === 0) {
      continue;
    }

    const similarity = calculateCosineSimilarity(queryEmbedding, student.faceEmbedding);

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
      reason: `Face matched with ${(bestConfidence * 100).toFixed(1)}% confidence`,
    };
  }

  return {
    matched: false,
    student: bestMatch ? localStudentToStudent(bestMatch) : null,
    confidence: bestConfidence,
    reason: bestConfidence > 0
      ? `Best match was ${(bestConfidence * 100).toFixed(1)}% confidence, below threshold of ${(threshold * 100).toFixed(1)}%`
      : 'No suitable face match found',
  };
};

/**
 * Batch match a query embedding against multiple students
 */
export const batchFaceMatch = (
  queryEmbedding: number[],
  students: LocalStudent[],
  threshold: number = BIOMETRIC_THRESHOLDS.FACE_MATCH
): { student: Student; confidence: number; matched: boolean }[] => {
  return students.map((student) => {
    if (!student.faceEmbedding || student.faceEmbedding.length === 0) {
      return {
        student: localStudentToStudent(student),
        confidence: 0,
        matched: false,
      };
    }

    const similarity = calculateCosineSimilarity(queryEmbedding, student.faceEmbedding);
    return {
      student: localStudentToStudent(student),
      confidence: similarity,
      matched: similarity >= threshold,
    };
  }).sort((a, b) => b.confidence - a.confidence);
};
