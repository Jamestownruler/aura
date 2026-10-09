import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Check, FileSpreadsheet, UserPlus } from 'lucide-react';
import { BackButton, Brand, Glass, Tactile } from '../components/atoms';
import { PinGateScreen } from '../components/PinGate';
import { EnrollmentSessionScreen } from './EnrollmentSessionScreen';
import { allClasses, classIcon, getSection, periodLabel, suggestedPeriod } from '../config/sections';
import { findClassByName, getAllStudents, getStudentsForSection, newClassId, upsertClass, upsertStudent } from '../data/db';
import type { ClassRecord, SectionId } from '../data/db';
import { haptic } from '../data/utils';
import { normalizeName, parseEclassRecord } from '../services/rosterImport';
import type { EclassMeta, ParsedStudent } from '../services/rosterImport';

export type ClassCardVariant = 'resting' | 'suggested' | 'selected';

/**
 * Class Select — dynamic classes (docs/enroll-new-class-plan.md): one card
 * per class in the store, plus the dashed "Enroll new class" door.
 * Check-in path: pick a class, Continue. Setup path: PIN, import a
 * DepEd E-Class Record, name/batch review, guided enrollment session.
 * No entrance stagger. Motion on this screen: press only.
 */
export function ClassSelectScreen({
  initialSelection, now, onContinue,
}: {
  initialSelection: SectionId | null;
  now: Date;
  onContinue: (section: SectionId) => void;
}) {
  const [selected, setSelected] = useState<SectionId | null>(initialSelection ?? null);
  // lastSection loads from storage after mount, adopt it once it arrives.
  useEffect(() => {
    if (initialSelection && selected === null) {
      setSelected(initialSelection);
    }
  }, [initialSelection, selected]);
  const [enrollStage, setEnrollStage] = useState<'picker' | 'gate' | 'flow' | 'session'>('picker');
  const [setupSection, setSetupSection] = useState<SectionId | null>(null);
  const classes = useMemo(() => allClasses(), [enrollStage]);
  const hintPeriod = useMemo(() => suggestedPeriod(now), [now]);
  const activeClass = selected ? classes.find((c) => c.id === selected) : undefined;
  const activeCount = activeClass ? getStudentsForSection(activeClass.id).length : 0;

  if (enrollStage === 'gate') {
    return (
      <div className="app">
        <PinGateScreen
          context="enroll"
          title="Enroll new class"
          onUnlocked={() => setEnrollStage('flow')}
          onExit={() => setEnrollStage('picker')}
        />
      </div>
    );
  }
  if (enrollStage === 'flow') {
    return (
      <NewClassFlow
        onBack={() => setEnrollStage('picker')}
        onStart={(section) => {
          setSetupSection(section);
          setEnrollStage('session');
        }}
      />
    );
  }
  if (enrollStage === 'session' && setupSection) {
    return (
      <EnrollmentSessionScreen
        section={setupSection}
        onLock={() => setEnrollStage('gate')}
        onExit={() => setEnrollStage('picker')}
      />
    );
  }

  return (
    <div className="screen" style={{ padding: 0 }}>
      <div className="select-scroll">
        <div className="select-inner">
          <div style={{ marginBottom: 40 }}>
            <Brand />
          </div>
          <div className="headline">Which class is checking in</div>
          <div className="subhead">
            Morning and afternoon batches keep separate records.
          </div>
          <div className="card-stack" aria-label="Class selection">
            {classes.map((record) => {
              const isSelected = selected === record.id;
              const variant: ClassCardVariant = isSelected
                ? 'selected'
                : (selected === null && record.period === hintPeriod ? 'suggested' : 'resting');
              return (
                <ClassCard
                  key={record.id}
                  record={record}
                  variant={variant}
                  onPress={() => { haptic.select(); setSelected(record.id); }}
                />
              );
            })}

            <div className="card-cell card-cell-door">
              <Tactile
                variant="card"
                className="enroll-new-card"
                onClick={() => { haptic.select(); setEnrollStage('gate'); }}
                ariaLabel="Enroll new class"
              >
                <div className="enroll-new-icon"><UserPlus size={20} strokeWidth={1.75} /></div>
                <div style={{ minWidth: 0 }}>
                  <div className="enroll-new-title">Enroll new class</div>
                  <div className="enroll-new-subtitle">Import an E-Class Record (.xlsx)</div>
                </div>
              </Tactile>
            </div>
          </div>
        </div>
      </div>

      <div className="select-footer">
        <div className="selection-note" aria-live="polite">
          {activeClass ? `${activeClass.name}, ${activeCount} learners. Continue to find your name.` : 'Pick a class to continue.'}
        </div>
        <Tactile
          variant="primary"
          disabled={!selected}
          className="continue-press"
          ariaLabel="Continue to attendance"
          onClick={() => { if (selected) { haptic.success(); onContinue(selected); } }}
        >
          <div className="continue-button">Continue</div>
        </Tactile>
      </div>
    </div>
  );
}

const ClassCard = memo(function ClassCard({ record, variant, onPress }: {
  record: ClassRecord;
  variant: ClassCardVariant;
  onPress: () => void;
}) {
  const Icon = classIcon(record);
  const count = getStudentsForSection(record.id).length;
  const lateRule = record.mode === 'regular' ? 'Late after 9:00 AM' : 'Late after 12:40 PM';
  const isSelected = variant === 'selected';
  return (
    <div className="card-cell">
      <Tactile
        variant="card"
        onClick={onPress}
        className={`class-card ${isSelected ? 'selected' : 'resting'}`}
        ariaLabel={`${periodLabel(record)} ${record.name}`}
        ariaSelected={isSelected}
      >
        <div className="icon-tile">
          <Icon size={20} color={isSelected ? 'var(--primary)' : 'var(--text-secondary)'} strokeWidth={1.75} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className={`card-badge-text ${isSelected ? 'selected' : ''}`}>{periodLabel(record)}</div>
          <div className="card-name">{record.name}</div>
          <div className="card-meta">{count} learners, {lateRule.toLowerCase()}.</div>
          {variant === 'suggested' && <span className="suggested-chip">Suggested</span>}
        </div>
        {isSelected && (
          <div className="card-check">
            <Check size={14} color="#FFFFFF" strokeWidth={3} />
          </div>
        )}
      </Tactile>
    </div>
  );
});

/**
 * The setup pipeline, import-first: the DepEd E-Class Record defines the
 * class — its GRADE & SECTION header prefills the editable name. A name that
 * matches an existing class merges into it; otherwise a new class is created.
 * The batch pick (AM/PM) drives the clock hint and the default deadline.
 */
function NewClassFlow({ onBack, onStart }: {
  onBack: () => void;
  onStart: (section: SectionId) => void;
}) {
  const [step, setStep] = useState<'import' | 'review'>('import');
  const [fileName, setFileName] = useState('');
  const [meta, setMeta] = useState<EclassMeta | null>(null);
  const [students, setStudents] = useState<ParsedStudent[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [period, setPeriod] = useState<'am' | 'pm'>('am');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Single pass over parsed rows (was two filter passes).
  let male = 0;
  let female = 0;
  for (const s of students) {
    if (s.gender === 'M') male += 1;
    else female += 1;
  }

  const handleFile = async (file: File | undefined) => {
    if (!file || busy) return;
    setBusy(true);
    setError(null);
    try {
      const buffer = await file.arrayBuffer();
      const parsed = parseEclassRecord(new Uint8Array(buffer));
      if (!parsed.ok) {
        setError(parsed.error);
        return;
      }
      setFileName(file.name);
      setMeta(parsed.meta);
      setStudents(parsed.students);
      setWarnings(parsed.warnings);
      setName(parsed.meta.gradeSection ?? '');
      setStep('review');
    } catch (err) {
      console.error('Roster import failed:', err);
      setError('Could not read that file. Export the E-Class Record from Excel as .xlsx and try again.');
    } finally {
      setBusy(false);
    }
  };

  const commit = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const trimmedName = name.trim() || 'New class';
      const existingClassRecord = findClassByName(trimmedName);
      const id = existingClassRecord?.id ?? newClassId();
      upsertClass({
        id,
        name: trimmedName,
        period,
        mode: period === 'am' ? 'regular' : 'testing',
        createdAt: existingClassRecord?.createdAt ?? new Date().toISOString(),
      });
      // Adopt enrolled identities by name (same policy as the session
      // importer) so re-importing a seeded class upgrades it in place
      // instead of minting duplicate placeholder ids.
      const existing = new Map<string, string>();
      for (const candidate of getAllStudents()) {
        const key = normalizeName(candidate.name);
        if (key && !existing.has(key)) existing.set(key, candidate.lrn);
      }
      const adoptedByName = new Map<string, number>();
      const usedLrns = new Set<string>();
      for (const student of students) {
        const key = normalizeName(student.name);
        const occurrence = adoptedByName.get(key) ?? 0;
        adoptedByName.set(key, occurrence + 1);
        const match = occurrence === 0 ? existing.get(key) : undefined;
        const lrn = match && !usedLrns.has(match) ? match : student.lrn;
        usedLrns.add(lrn);
        upsertStudent(lrn, {
          name: student.name,
          gender: student.gender,
          section: id,
        });
      }
      haptic.success();
      onStart(id);
    } finally {
      setBusy(false);
    }
  };

  const existingClass = name.trim() ? findClassByName(name) : undefined;

  return (
    <div className="screen">
      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv,application/octet-stream"
        style={{ display: 'none' }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          void handleFile(file);
        }}
      />

      <div className="capture-header">
        <BackButton onClick={() => { if (step === 'review') { setStep('import'); } else { onBack(); } }} />
        <span className="capture-header-title">Enroll new class</span>
        <div className="header-spacer" />
      </div>

      {step === 'import' ? (
        <div className="setup-scroll">
          <div className="setup-intro">
            <div className="headline">Import the class list.</div>
            <div className="subhead">
              Open the E-Class Record. The file names the class and lists the learners.
            </div>
          </div>

          <Tactile
            variant="card"
            className="import-hero-card"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
            ariaLabel="Import a class list file"
          >
            <div className="import-hero-icon"><FileSpreadsheet size={26} strokeWidth={1.75} /></div>
            <div className="import-hero-title">{busy ? 'Reading file…' : 'Choose a class-list file'}</div>
            <div className="import-hero-subtitle">DepEd E-Class Record (.xlsx)</div>
          </Tactile>

          {error && <div className="import-error">{error}</div>}

          <button type="button" className="link-press" onClick={() => { haptic.select(); setFileName(''); setMeta(null); setStudents([]); setWarnings([]); setName(''); setStep('review'); }}>
            Start with an empty class
          </button>
        </div>
      ) : (
        <div className="setup-scroll">
          <div className="setup-intro">
            <div className="headline">Name this class.</div>
          </div>

          <Glass className="review-card">
            <label className="date-label" htmlFor="new-class-name">Class name</label>
            <input
              id="new-class-name"
              className="text-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={meta?.gradeSection ?? 'e.g. 10-Rizal'}
              autoFocus
            />
            {existingClass && (
              <div className="date-answer-hint" style={{ marginTop: 8 }}>
                “{existingClass.name}” already exists. Imported learners merge into it.
              </div>
            )}

            {meta && (
              <div style={{ marginTop: 12 }}>
                {[meta.schoolName, meta.teacher, meta.schoolYear ? `SY ${meta.schoolYear}` : undefined]
                  .filter(Boolean)
                  .map((line) => <div key={line} className="preview-meta">{line}</div>)}
                <div className="preview-count">
                  {students.length > 0
                    ? `${students.length} learners, ${male} M and ${female} F.`
                    : 'No learner names in this file.'}
                </div>
                {warnings.map((warning) => (
                  <div key={warning} className="preview-warn">{warning}</div>
                ))}
              </div>
            )}

            <div className="date-label" style={{ marginTop: 16 }}>Batch</div>
            <div className="format-row">
              <button type="button" className={`format-option ${period === 'am' ? 'on' : ''}`}
                onClick={() => { haptic.select(); setPeriod('am'); }} aria-pressed={period === 'am'}>
                AM, regular schedule
              </button>
              <button type="button" className={`format-option ${period === 'pm' ? 'on' : ''}`}
                onClick={() => { haptic.select(); setPeriod('pm'); }} aria-pressed={period === 'pm'}>
                PM, testing schedule
              </button>
            </div>
          </Glass>

          <button type="button" className="big-button" disabled={busy} onClick={commit}
            aria-label="Create class and start enrolling">
            {existingClass ? `Merge and enroll in ${existingClass.name}` : 'Create class and start enrolling'}
          </button>
        </div>
      )}
    </div>
  );
}
