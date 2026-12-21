/**
 * EXAMPLE ROSTER — copy this file to `src/config/localStudents.ts` and fill it
 * in. The real `localStudents.ts` is gitignored because it carries learner
 * names, LRNs and biometric templates; it must never be committed
 * (docs/bugfix-round-2.md B5).
 *
 *   cp src/config/localStudents.example.ts src/config/localStudents.ts
 *
 * An EMPTY array is a valid starting state: create a class from an E-Class
 * Record import (Class Select → Enroll new Class) and enroll learners on the
 * device. This file is self-contained on purpose — the real one imports the
 * `betelgeuse-*-*.json` asset galleries, which a fresh clone may not have.
 *
 * `ridgeCode` is the 1.7-2 base64 CompCode reference (v6). It is optional:
 * absent = ridge fusion skips = documented plain-1.7 behaviour. Generate with
 * scripts/generate-palm-ridge-codes.py.
 */
export interface LocalStudent {
  name: string;
  lrn: string;
  gender: 'M' | 'F';
  section?: string;
  /** 512-dim FaceNet embedding of the cropped face. Empty = not enrolled. */
  faceEmbedding: number[];
  /** 128-dim PalmNet embedding. Empty = not enrolled. */
  palmTemplate: number[];
  /** 1.7-2 base64 CompCode (6400 bytes) — absent => fusion skips. */
  ridgeCode?: string;
}

export const LOCAL_STUDENTS: LocalStudent[] = [
  // Example shape — replace with your class, or leave empty and import an ECR:
  // {
  //   name: 'Dela Cruz, Jose',
  //   lrn: '136000000001',
  //   gender: 'M',
  //   section: 'am',
  //   faceEmbedding: [],
  //   palmTemplate: [],
  //   ridgeCode: undefined,
  // },
];

/**
 * Mirrors the real file's behaviour exactly (swap must be behaviour-neutral):
 * drop entries with no face template, and in __DEV__ warn on the ones dropped
 * plus any malformed LRN instead of failing silently.
 */
export function getLocalStudents(): LocalStudent[] {
  if (__DEV__) {
    for (const student of LOCAL_STUDENTS) {
      if (!/^\d{12}$/.test(student.lrn)) {
        console.warn(`[localStudents] LRN should be 12 digits: ${student.name} (${student.lrn})`);
      }
      if (student.faceEmbedding.length === 0 || student.palmTemplate.length === 0) {
        console.warn(
          `[localStudents] missing ` +
            `${student.faceEmbedding.length === 0 ? 'face ' : ''}` +
            `${student.palmTemplate.length === 0 ? 'palm ' : ''}template — dropped from matcher candidates`
        );
      }
    }
  }
  return LOCAL_STUDENTS.filter((student) => student.faceEmbedding.length > 0);
}