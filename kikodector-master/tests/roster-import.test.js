/* Offline verification of the ECR roster parser (docs/roster-import.md).
 *
 * Promoted from .zcode-tmp/ (2026-09-15, docs/bugfix-round-2.md B6) so it is a
 * first-class `npm test` target instead of a dotfolder nobody opens.
 *
 * Fixture resolution: the official DepEd ECR template is NOT redistributed in
 * this repo (it is a blank DepEd workbook, but the dev copy carries a filled
 * SUBJECT). Resolve in order — env override, the original dev-machine copy,
 * then the blank template the web bench already serves. Only the two
 * SUBJECT assertions depend on a filled copy; they SKIP when absent instead of
 * failing, so the suite is green on any machine.
 */
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const { parseEclassRecord, generatePlaceholderLrn } = require('./rosterImport.js');

const CANDIDATES = [
  process.env.AURA_ECR_SAMPLE,
  'C:/Users/alexa/Downloads/GRADE-7-10_MATHEMATICS.xlsx',
  path.join(__dirname, '..', 'ux-testbench', 'public', 'sample-ecr.xlsx'),
].filter(Boolean);

const SAMPLE = CANDIDATES.find((candidate) => fs.existsSync(candidate));
if (!SAMPLE) {
  console.log('SKIP ECR parser suite — no ECR template found. Set AURA_ECR_SAMPLE to run it.');
  process.exit(0);
}
console.log('ECR fixture:', SAMPLE);

const FILLED = path.join(__dirname, 'filled-ecr.xlsx');
const GARBAGE = path.join(__dirname, 'garbage.xlsx');

let failures = 0;
let skipped = 0;
function check(label, cond, detail) {
  if (cond) { console.log('PASS', label); }
  else { failures++; console.log('FAIL', label, detail !== undefined ? JSON.stringify(detail) : ''); }
}
/** Assertion that only holds for a SUBJECT-filled ECR copy. */
function checkSubject(label, cond, detail) {
  if (subjectFilled) check(label, cond, detail);
  else { skipped++; console.log('SKIP', label, '(fixture has no SUBJECT value)'); }
}

// ---- 0. Does this fixture carry a SUBJECT value? (dev copy: yes; blank: no)
const subjectProbe = parseEclassRecord(fs.readFileSync(SAMPLE).toString('base64'));
const subjectFilled = subjectProbe.ok && typeof subjectProbe.meta.subject === 'string' && subjectProbe.meta.subject.length > 0;

// ---- 1. The real, blank sample: structure parses, zero learners
const blankB64 = fs.readFileSync(SAMPLE).toString('base64');
const blank = parseEclassRecord(blankB64);
check('blank: ok=true', blank.ok === true, blank.ok ? blank : 'error');
if (blank.ok) {
  check('blank: 0 students', blank.students.length === 0, blank.students.length);
  checkSubject('blank: subject read', blank.meta.subject === 'MATHEMATICS', blank.meta);
}

// ---- 2. Synthesize a filled ECR and parse it
const wb = XLSX.readFile(SAMPLE, { cellFormula: true });
const ws = wb.Sheets['INPUT DATA'];
const put = (addr, v) => { ws[addr] = { t: 's', v }; };
put('D4', 'NCR');                          // REGION value
put('M4', 'CITY DIVISION');                // DIVISION value
put('G5', 'SAINT BERNARD SCHOOL');         // SCHOOL NAME value
put('U5', '300123');                       // SCHOOL ID value
put('AE5', '2026-2027');                   // SCHOOL YEAR value
put('G7', '10-RIZAL');                     // GRADE & SECTION value
put('S7', 'MR. DELA CRUZ');                // TEACHER value
const males = ['REYES, JUAN M.', 'SANTOS, PEDRO R.', 'DELA CRUZ, JOSE', 'OCAMPO, LIAM A.', 'REYES, JUAN M.', 'TORRES, ANDRES P.', 'NO COMMA PEDRO'];
const females = ['CRUZ, ANGELICA P.', 'ABAD, MARIA CLARA S.', 'FLORES, JASMINE R.', 'MENDOZA, ANA PATRICIA V.'];
males.forEach((n, i) => put('B' + (12 + i), n));
females.forEach((n, i) => put('B' + (63 + i), n));
XLSX.writeFile(wb, FILLED);

const filled = parseEclassRecord(fs.readFileSync(FILLED).toString('base64'));
check('filled: ok=true', filled.ok === true, filled.ok ? filled.warnings : 'error');
if (filled.ok) {
  const s = filled.students;
  check('filled: 11 students', s.length === 11, s.length);
  check('filled: genders split 7M/4F', s.filter(x => x.gender === 'M').length === 7 && s.filter(x => x.gender === 'F').length === 4, s.map(x => x.gender).join(','));
  check('filled: name order preserved (male block first)', s[0].name === 'REYES, JUAN M.' && s[10].name === 'MENDOZA, ANA PATRICIA V.', s.map(x => x.name));
  check('filled: LRNs are 12 digits, prefix 9', s.every(x => /^9\d{11}$/.test(x.lrn)), s.map(x => x.lrn));
  const reyes = s.filter(x => x.name === 'REYES, JUAN M.');
  check('filled: duplicate-name students get distinct IDs', reyes.length === 2 && reyes[0].lrn !== reyes[1].lrn, reyes.map(x => x.lrn));
  check('filled: meta extracted', filled.meta.schoolName === 'SAINT BERNARD SCHOOL' && filled.meta.gradeSection === '10-RIZAL' && filled.meta.teacher === 'MR. DELA CRUZ' && filled.meta.schoolId === '300123' && filled.meta.schoolYear === '2026-2027' && filled.meta.region === 'NCR' && filled.meta.division === 'CITY DIVISION', filled.meta);
  check('filled: no-comma warning fired exactly once', filled.warnings.length === 1 && filled.warnings[0].includes('NO COMMA PEDRO'), filled.warnings);

  // stability: re-parse → identical IDs (re-import merges, never duplicates)
  const again = parseEclassRecord(fs.readFileSync(FILLED).toString('base64'));
  check('stability: second parse yields identical LRNs', again.ok && again.students.every((x, i) => x.lrn === s[i].lrn));

  // determinism of the generator itself
  check('generator: deterministic', generatePlaceholderLrn('REYES, JUAN M.', 'M', 0) === s[0].lrn);
}

// ---- 3. Garbage workbook → friendly error
const gwb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(gwb, XLSX.utils.aoa_to_sheet([['hello'], ['world']]), 'Sheet1');
XLSX.writeFile(gwb, GARBAGE);
const garbage = parseEclassRecord(fs.readFileSync(GARBAGE).toString('base64'));
check('garbage: ok=false with ECR message', garbage.ok === false && garbage.error.includes('INPUT DATA'), garbage);

// ---- 4. Raw bytes path (Uint8Array) equals base64 path
const raw = parseEclassRecord(new Uint8Array(fs.readFileSync(SAMPLE)));
check('raw-bytes path works', raw.ok === true && raw.students.length === 0);



// ---- 5. Regression: blank template must not return neighboring LABELS as values
const blankMeta = parseEclassRecord(fs.readFileSync(SAMPLE).toString('base64'));
check('blank: gradeSection not "TEACHER:"', blankMeta.ok && blankMeta.meta.gradeSection === undefined, blankMeta.ok ? blankMeta.meta : null);
check('blank: teacher/region/division empty', blankMeta.ok && !blankMeta.meta.teacher && !blankMeta.meta.region && !blankMeta.meta.division, blankMeta.ok ? blankMeta.meta : null);
checkSubject('blank: subject still read', blankMeta.ok && blankMeta.meta.subject === 'MATHEMATICS');

// ---- 5b. SUBJECT stays unread when the fixture has no SUBJECT value
if (!subjectFilled) {
  check('blank: empty subject leaves meta.subject unset', blankMeta.ok && !blankMeta.meta.subject);
}

// ---- 6. Section-scoped placeholder ids (Gemini audit item 3)
const r1 = generatePlaceholderLrn('REYES, JUAN M.', 'M', 0, 'c_classA');
const r2 = generatePlaceholderLrn('REYES, JUAN M.', 'M', 0, 'c_classB');
check('section-scoped: different classes -> different ids', r1 !== r2, [r1, r2]);
check('section-scoped: same class -> same id', generatePlaceholderLrn('REYES, JUAN M.', 'M', 0, 'c_classA') === r1);
const provisional = filled.ok ? filled.students[0].lrn : '';
check('section-scoped: no section = provisional (stable)', generatePlaceholderLrn('REYES, JUAN M.', 'M', 0) === provisional);
console.log(
  failures
    ? `\nFAILED — ${failures} failure(s)${skipped ? `, ${skipped} skipped` : ''}`
    : `\nOK — all checks passed${skipped ? ` (${skipped} skipped)` : ''}`
);
process.exit(failures ? 1 : 0);

