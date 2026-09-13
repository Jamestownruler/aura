import { Sun, Moon, Users } from 'lucide-react';
import { getClass, getClasses } from '../data/db';
import type { ClassRecord, SectionId } from '../data/db';

/**
 * Classes are DATA (dynamic — imported class lists create them). This module
 * keeps only the batch vocabulary: display bits per period and the clock
 * hint. Class names/icons resolve from the store at render time.
 */

export function classIcon(record: ClassRecord) {
  if (record.period === 'am') return Sun;
  if (record.period === 'pm') return Moon;
  return Users;
}

export function periodLabel(record: ClassRecord): 'AM CLASS' | 'PM CLASS' | 'CLASS' {
  if (record.period === 'am') return 'AM CLASS';
  if (record.period === 'pm') return 'PM CLASS';
  return 'CLASS';
}

/** Store-backed lookup with icon/label derived from the batch period. */
export function getSection(id: SectionId): ClassRecord {
  const found = getClass(id);
  // Stale ids can survive a data reset — degrade to a placeholder card
  // instead of crashing the shell.
  return found ?? { id, name: 'Class', period: 'pm', mode: 'testing', createdAt: '' };
}

export function allClasses(): ClassRecord[] {
  return getClasses();
}

/** Default card highlight from the device clock — a hint, never a lock. */
export function suggestedPeriod(now: Date = new Date()): 'am' | 'pm' {
  return now.getHours() < 12 ? 'am' : 'pm';
}
