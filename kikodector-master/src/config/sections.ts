import { Sun, Moon, Users } from 'lucide-react-native';

/**
 * Classes are DATA (dynamic — the Enroll-new-Class import creates them, see
 * docs/enroll-new-class-plan.md). This module keeps only the batch
 * vocabulary: shared types, per-period display bits, and the clock hint.
 * Class records themselves live in the `classes` table (src/services/db.ts);
 * the migration seeds the two pilot classes with ids 'am'/'pm' so existing
 * students.section / attendance.section values stay valid.
 */

export type SectionId = string;
export type BatchPeriod = 'am' | 'pm';

export interface ClassRecord {
  id: SectionId;
  name: string;
  /** Batch slot — drives the Class Select clock hint and default deadline. */
  period: BatchPeriod;
  mode: 'regular' | 'testing';
  createdAt: string;
}

export function classIcon(record: Pick<ClassRecord, 'period'>) {
  if (record.period === 'am') return Sun;
  if (record.period === 'pm') return Moon;
  return Users;
}

export function periodLabel(record: Pick<ClassRecord, 'period'>): 'AM CLASS' | 'PM CLASS' | 'CLASS' {
  if (record.period === 'am') return 'AM CLASS';
  if (record.period === 'pm') return 'PM CLASS';
  return 'CLASS';
}

/** Default card highlight from the device clock — a hint, never a lock. */
export function suggestedPeriod(now: Date = new Date()): BatchPeriod {
  return now.getHours() < 12 ? 'am' : 'pm';
}
