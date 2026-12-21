import { Student } from '../types/student';
import { getInitials, getAvatarPalette } from '../utils/avatarUtils';
import { LOCAL_STUDENTS } from './localStudents';

/**
 * EXAMPLE — copy to `src/config/rosterData.ts` (which is gitignored alongside
 * `localStudents.ts` because it is derived from learner data):
 *
 *   cp src/config/rosterData.example.ts src/config/rosterData.ts
 *
 * No other edits needed — it derives everything from LOCAL_STUDENTS.
 */

export const TOTAL_STUDENTS = LOCAL_STUDENTS.length;

/**
 * Template fields are passed through so the choice screen reports availability
 * from the same rows the matcher uses: non-empty = present, empty = missing,
 * undefined = unknown (never claimed as missing).
 */
export function buildRoster(
  entries: {
    name: string;
    lrn: string;
    gender: 'M' | 'F';
    faceEmbedding?: number[];
    palmTemplate?: number[];
  }[],
): Student[] {
  return entries.map((student, index) => {
    const [avatar, avatarText] = getAvatarPalette(index);
    return {
      name: student.name,
      id: student.lrn,
      gender: student.gender,
      initials: getInitials(student.name),
      avatar,
      avatarText,
      faceEmbedding: student.faceEmbedding,
      palmTemplate: student.palmTemplate,
    };
  });
}

export const students: Student[] = buildRoster(LOCAL_STUDENTS);