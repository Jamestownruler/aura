import { LOCAL_STUDENTS, LocalStudent } from '../config/localStudents';
import { dbService, StoredEnrollment } from './db';
import type { SectionId } from '../config/sections';

export type { StoredEnrollment };
export type EnrollmentMap = Record<string, StoredEnrollment>;

export const enrollmentService = {
  async loadEnrollments(): Promise<EnrollmentMap> {
    return dbService.loadEnrollmentMap();
  },

  async saveEnrollment(lrn: string, enrollment: StoredEnrollment): Promise<void> {
    await dbService.upsertStudent(lrn, enrollment);
  },

  /**
   * Build the candidate list used by biometric matchers, scoped to one class:
   * that class's bundled roster rows with locally re-enrolled templates
   * overriding bundled counterparts, plus DB-only enrolled students appended.
   * No section = bundled LOCAL_STUDENTS only (legacy callers).
   */
  async getMatcherCandidates(section?: SectionId): Promise<LocalStudent[]> {
    // B7 (docs/bugfix-round-2.md): tombstoned learners are gone from every
    // roster and matcher surface — the bundled cohort otherwise re-merges on
    // every load, with templates still matchable.
    const suppressed = await dbService.getSuppressedStudentLrns();
    const bundled = (section
      ? LOCAL_STUDENTS.filter((student) => (student.section ?? 'am') === section)
      : LOCAL_STUDENTS
    ).filter((student) => !suppressed.has(student.lrn));
    const enrollments = section
      ? await dbService.loadEnrollmentMapForSection(section)
      : await this.loadEnrollments();

    const candidates: LocalStudent[] = bundled.map((student) => {
      const enrolled = enrollments[student.lrn];
      if (!enrolled) return student;
      const devicePalm =
        enrolled.palmTemplate && enrolled.palmTemplate.length > 0
          ? enrolled.palmTemplate
          : student.palmTemplate;
      return {
        ...student,
        name: enrolled.name || student.name,
        gender: enrolled.gender ?? student.gender,
        faceEmbedding:
          enrolled.faceEmbedding && enrolled.faceEmbedding.length > 0
            ? enrolled.faceEmbedding
            : student.faceEmbedding,
        palmTemplate: devicePalm,
        // B1: the ridge reference must pair with the palm template actually in
        // use. A device capture replaces the bundled code (with the freshly
        // extracted one, or with none → fusion skips) — never a stale
        // Python-generated code against a new device template.
        ridgeCode:
          enrolled.palmTemplate && enrolled.palmTemplate.length > 0
            ? enrolled.ridgeCode
            : student.ridgeCode,
      };
    });

    for (const [lrn, enrolled] of Object.entries(enrollments)) {
      if (candidates.some((student) => student.lrn === lrn)) continue;
      if (suppressed.has(lrn)) continue;
      candidates.push({
        name: enrolled.name,
        lrn,
        gender: enrolled.gender ?? 'M',
        section,
        faceEmbedding: enrolled.faceEmbedding ?? [],
        palmTemplate: enrolled.palmTemplate ?? [],
        ridgeCode: enrolled.ridgeCode,
      });
    }

    return candidates;
  },

  /** Enrolled/total counts for a class card ("5 of 23 enrolled"). */
  async getSectionCounts(section: SectionId): Promise<{ enrolled: number; total: number }> {
    return dbService.getSectionEnrollmentCounts(section);
  },

  async deleteEnrollment(lrn: string): Promise<void> {
    await dbService.deleteStudent(lrn);
    console.log(`Deleted enrollment for LRN ${lrn}`);
  },

  async deleteAllEnrollments(): Promise<void> {
    await dbService.deleteAllStudents();
    console.log('Deleted all local enrollments');
  },

  hasTemplate(student: LocalStudent | undefined | null, biometric: 'face' | 'palm'): boolean {
    if (!student) return false;
    const template = biometric === 'face' ? student.faceEmbedding : student.palmTemplate;
    return Array.isArray(template) && template.length > 0;
  },
};
