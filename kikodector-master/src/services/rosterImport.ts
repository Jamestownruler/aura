import * as XLSX from 'xlsx';

/**
 * DepEd E-Class Record (ECR) roster importer — Phase D of class-select-plan.md.
 *
 * The real class list teachers hand over is the official ECR workbook
 * (DepEd Order 8, s. 2015): one workbook per subject with an "INPUT DATA"
 * sheet that carries the roster. Verified against GRADE-7-10_MATHEMATICS.xlsx
 * (see docs/roster-import.md for the pinned cell contract):
 *
 *   - Learner names are typed into column B of INPUT DATA, split into a
 *     "MALE" block (rows 12–61) and a "FEMALE" block (rows 63–112).
 *   - The ECR has NO LRN column anywhere — LRNs live in LIS/SF1. The importer
 *     therefore adopts an existing enrolled identity when the normalized name
 *     matches (commit side), and otherwise derives a stable placeholder
 *     12-digit ID so re-imports merge instead of duplicating.
 *   - Subject, quarterly grades, and the DO NOT DELETE config are ignored —
 *     the roster is the same across every subject workbook, so importing the
 *     Math and English ECRs of one class yields the same students, not copies.
 *
 * Pure SheetJS: no react-native/expo imports, so this file compiles and runs
 * in plain Node for offline verification against real ECR files.
 */

export interface ParsedStudent {
  /** Cleaned display name, e.g. "Reyes, Juan Miguel R." */
  name: string;
  gender: 'M' | 'F';
  /** Stable placeholder ID (generated), NOT a real DepEd LRN. */
  lrn: string;
}

export interface EclassMeta {
  schoolName?: string;
  schoolId?: string;
  schoolYear?: string;
  region?: string;
  division?: string;
  gradeSection?: string;
  teacher?: string;
  subject?: string;
}

export type EclassParseResult =
  | { ok: true; meta: EclassMeta; students: ParsedStudent[]; warnings: string[] }
  | { ok: false; error: string };

// Label → meta key. Scanned on the first rows of INPUT DATA; the value is the
// first non-empty cell to the right of the label (label and value cells are
// separate merged regions in the official template).
const META_LABELS: { label: string; key: keyof EclassMeta }[] = [
  { label: 'SCHOOL NAME', key: 'schoolName' },
  { label: 'SCHOOL ID', key: 'schoolId' },
  { label: 'SCHOOL YEAR', key: 'schoolYear' },
  { label: 'REGION', key: 'region' },
  { label: 'DIVISION', key: 'division' },
  { label: 'GRADE & SECTION', key: 'gradeSection' },
  { label: 'TEACHER', key: 'teacher' },
  { label: 'SUBJECT', key: 'subject' },
];

const MALE_MARKER = /^MALE\b/i;
const FEMALE_MARKER = /^FEMALE\b/i;

/**
 * Placeholder LRN policy (docs/roster-import.md): the ECR carries no LRN, so
 * generated IDs are 12 digits prefixed with '9' (real 12-digit LRNs are never
 * minted by this app). FNV-1a over normalized name + gender + section +
 * constant salt — CONSTANT salt so re-imports are stable even when school
 * metadata is filled in later. `sectionId` scopes the hash so two same-named
 * learners in different classes can never collide on the attendance
 * (lrn, school_date, section) key; omit it only for provisional pre-commit
 * ids. Changing the derivation would fork identities on re-import.
 */
const LRN_SALT = 'AURA-ECR-V1';

function fnv1a(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** Stable 12-digit placeholder for a learner who has no real LRN yet. */
export function generatePlaceholderLrn(
  normalizedName: string,
  gender: 'M' | 'F',
  occurrence: number,
  sectionId?: string
): string {
  const h1 = fnv1a(`${normalizedName}|${gender}|${sectionId ?? ''}|${LRN_SALT}`);
  const h2 = fnv1a(`${LRN_SALT}|${occurrence}|${normalizedName}|${gender}|${sectionId ?? ''}`);
  const combined = (BigInt(h1) * 4294967296n + BigInt(h2)) % 100000000000n; // 11 digits
  return '9' + combined.toString().padStart(11, '0');
}

/** Uppercase, whitespace-collapsed form used for identity matching. */
export function normalizeName(name: string): string {
  return name.replace(/\s+/g, ' ').trim().toUpperCase();
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).replace(/\s+/g, ' ').trim();
}

function findInputDataSheet(wb: XLSX.WorkBook): XLSX.WorkSheet | null {
  // Official name first (trailing spaces exist in the wild).
  const byName = wb.SheetNames.find((name) => name.trim().toUpperCase() === 'INPUT DATA');
  if (byName) return wb.Sheets[byName];
  // Variant ECRs renamed the sheet — fall back on the title cell text.
  for (const name of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, defval: '' });
    const title = cellText(rows[0]?.[0]);
    if (title.toUpperCase().includes('INPUT DATA SHEET')) return wb.Sheets[name];
  }
  return null;
}

/** First non-empty cell to the right of a label within the same row. */
/** True when a cell is itself one of the meta labels (e.g. "TEACHER:") —
 *  a value scan must skip past neighboring labels, never return them. */
function isMetaLabel(text: string): boolean {
  const upper = text.toUpperCase();
  return META_LABELS.some(({ label }) => upper.startsWith(label));
}

function valueAfterLabel(rows: unknown[][], rowIdx: number, labelCol: number): string {
  for (let c = labelCol + 1; c < Math.min(labelCol + 13, rows[rowIdx].length); c++) {
    const text = cellText(rows[rowIdx][c]);
    if (!text) continue;
    if (isMetaLabel(text)) continue; // blank template — hit the next label, keep looking
    return text;
  }
  return '';
}

export function parseEclassRecord(data: string | Uint8Array): EclassParseResult {
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(data, typeof data === 'string' ? { type: 'base64' } : { type: 'array' });
  } catch {
    return { ok: false, error: 'Could not read that file as a spreadsheet. Export it from Excel as .xlsx and try again.' };
  }

  const ws = findInputDataSheet(wb);
  if (!ws) {
    return {
      ok: false,
      error: 'No "INPUT DATA" sheet found — this file is not a DepEd E-Class Record. Open the class list workbook (.xlsx) your school uses for grades.',
    };
  }

  const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });

  // ---------------------------------------------------------------- meta
  const meta: EclassMeta = {};
  outer: for (const { label, key } of META_LABELS) {
    for (let r = 0; r < Math.min(rows.length, 12); r++) {
      const row = rows[r] ?? [];
      for (let c = 0; c < row.length; c++) {
        if (cellText(row[c]).toUpperCase().startsWith(label)) {
          const value = valueAfterLabel(rows, r, c);
          if (value) meta[key] = value;
          continue outer;
        }
      }
    }
  }
  // "SUBJECT: MATHEMATICS" — recorded for the preview only; the roster is
  // identical across subject workbooks (class-select-plan: ignore subject).

  // ---------------------------------------------------------------- roster
  const students: ParsedStudent[] = [];
  const warnings: string[] = [];
  const nameOccurrences = new Map<string, number>();
  let gender: 'M' | 'F' | null = null;
  let sawMaleMarker = false;
  let sawFemaleMarker = false;

  for (let r = 0; r < rows.length; r++) {
    const nameCell = cellText(rows[r]?.[1]); // column B

    if (MALE_MARKER.test(nameCell)) {
      gender = 'M';
      sawMaleMarker = true;
      continue;
    }
    if (FEMALE_MARKER.test(nameCell)) {
      gender = 'F';
      sawFemaleMarker = true;
      continue;
    }
    if (!gender) continue;

    // Skip blanks (hidden spare rows for transferees), stray numbers, and a
    // stray second marker inside a block.
    if (!nameCell || !/\p{L}/u.test(nameCell)) continue;

    const normalized = normalizeName(nameCell);
    if (!normalized) continue;

    const occurrence = nameOccurrences.get(normalized) ?? 0;
    nameOccurrences.set(normalized, occurrence + 1);
    // Placeholder is only a fallback — the commit step adopts a real LRN when
    // the name matches an already-enrolled student (bundled roster included).
    students.push({
      name: nameCell,
      gender,
      lrn: generatePlaceholderLrn(normalized, gender, occurrence),
    });

    if (!nameCell.includes(',')) {
      warnings.push(`"${nameCell}" has no comma — check it is surname first (e.g. "Reyes, Juan M.").`);
    }
  }

  if (!sawMaleMarker && !sawFemaleMarker) {
    return {
      ok: false,
      error: 'The INPUT DATA sheet has no MALE/FEMALE learner blocks. This may be a modified ECR — import the official template your school uses.',
    };
  }
  if (students.length === 0) {
    return {
      ok: true,
      meta,
      students,
      warnings,
    }; // blank official template — the screen shows an empty-import state
  }
  if (!sawFemaleMarker && students.length >= 40) {
    warnings.push('Only a MALE block was found — if this class has female learners, check the ECR.');
  }

  return { ok: true, meta, students, warnings };
}
