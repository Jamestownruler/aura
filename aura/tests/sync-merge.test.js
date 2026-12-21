const { mergeAttendanceRow, mergeStudentRow, validateBundle } = require('./syncMerge.js');
let failures = 0;
const check = (label, cond) => { if (cond) console.log('PASS', label); else { failures++; console.log('FAIL', label); } };

// attendance: newest timestamp wins
check('newer applies', mergeAttendanceRow('2026-09-12T08:00:00Z', '2026-09-13T08:00:00Z') === 'apply');
check('older skips', mergeAttendanceRow('2026-09-13T08:00:00Z', '2026-09-12T08:00:00Z') === 'skip');
check('equal skips (idempotent re-import)', mergeAttendanceRow('2026-09-13T08:00:00Z', '2026-09-13T08:00:00Z') === 'skip');
check('missing existing applies', mergeAttendanceRow(null, '2026-09-13T08:00:00Z') === 'apply');
check('missing incoming skips', mergeAttendanceRow('2026-09-13T08:00:00Z', null) === 'skip');
// students: same rules on updated_at
check('student newer applies', mergeStudentRow('2026-09-12', '2026-09-13') === 'apply');
check('student older skips', mergeStudentRow('2026-09-13', '2026-09-12') === 'skip');
check('student equal skips', mergeStudentRow('2026-09-13', '2026-09-13') === 'skip');
check('student fresh applies', mergeStudentRow(undefined, '2026-09-13') === 'apply');
// bundle validation
check('valid bundle passes', validateBundle({ format: 'aura-sync-v1', device_id: 'x', generated_at: 't', attendance: [], students: [], classes: [] }).ok === true);
check('wrong format rejected', validateBundle({ format: 'other' }).ok === false);
check('missing lists rejected', validateBundle({ format: 'aura-sync-v1', device_id: 'x', generated_at: 't' }).ok === false);
check('non-object rejected', validateBundle('nope').ok === false);
console.log(failures ? `\nFAILED — ${failures} failure(s)` : '\nOK — all checks passed');
process.exit(failures ? 1 : 0);
