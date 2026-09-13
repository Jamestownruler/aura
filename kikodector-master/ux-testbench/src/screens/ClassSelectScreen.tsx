import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, FileSpreadsheet, UserPlus } from 'lucide-react';
import { BackButton, Brand, Glass, Tactile } from '../components/atoms';
import { PinGateScreen } from '../components/PinGate';
import { EnrollmentSessionScreen } from './EnrollmentSessionScreen';
import { allClasses, classIcon, getSection, periodLabel, suggestedPeriod } from '../config/sections';
import { findClassByName, getAllStudents, getStudentsForSection, newClassId, upsertClass, upsertStudent } from '../data/db';
import type { ClassRecord, SectionId } from '../data/db';
import { getInitials, haptic } from '../data/utils';
import { normalizeName, parseEclassRecord } from '../services/rosterImport';
import type { EclassMeta, ParsedStudent } from '../services/rosterImport';

/**
 * Class Select — dynamic classes (docs/enroll-new-class-plan.md): one card
 * per class in the store, plus the dashed "Enroll new Class" door on the
 * side. Check-in path: pick a class → Continue. Setup path: PIN → import a
 * DepEd E-Class Record → name/batch review → guided enrollment session.
 */
export function ClassSelectScreen({
  initialSelection, now, onContinue,
}: {
  initialSelection: SectionId | null;
  now: Date;
  onContinue: (section: SectionId) => void;
}) {
  const [selected, setSelected] = useState<SectionId | null>(initialSelection ?? null);
  // lastSection loads from storage after mount — adopt it once it arrives.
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
          <div className="eyebrow fade-in">ATTENDANCE</div>
          <div className="headline fade-in" style={{ animationDelay: '60ms' }}>Choose your class.</div>
          <div className="subhead fade-in" style={{ animationDelay: '120ms' }}>
            Select the session you're checking in for.
          </div>
          <div className="card-stack" aria-label="Class selection">
            {classes.map((record, index) => (
              <ClassCard
                key={record.id}
                record={record}
                index={index}
                selected={selected === record.id}
                isHint={selected === null && record.period === hintPeriod}
                onPress={() => { haptic.select(); setSelected(record.id); }}
              />
            ))}

            <div className="card-cell card-cell-door fade-down" style={{ animationDelay: `${140 + classes.length * 60}ms` }}>
              <Tactile
                className="enroll-new-card"
                onClick={() => { haptic.select(); setEnrollStage('gate'); }}
                ariaLabel="Enroll new class"
              >
                <div className="enroll-new-icon"><UserPlus size={20} /></div>
                <div className="enroll-new-title">Enroll new Class</div>
              </Tactile>
            </div>
          </div>
        </div>
      </div>

      <div className="select-footer">
        <div className="selection-note" aria-live="polite">
          {activeClass ? `${activeClass.name} selected` : 'Select a class to continue'}
        </div>
        <Tactile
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

function ClassCard({ record, index, selected, isHint, onPress }: {
  record: ClassRecord;
  index: number;
  selected: boolean;
  isHint: boolean;
  onPress: () => void;
}) {
  const Icon = classIcon(record);
  const count = getStudentsForSection(record.id).length;
  return (
    <div className="card-cell fade-down" style={{ animationDelay: `${140 + index * 60}ms` }}>
      <Tactile
        onClick={onPress}
        className={`class-card ${selected ? 'selected' : 'resting'} ${isHint && !selected ? 'hint' : ''}`}
        ariaLabel={`${periodLabel(record)} ${record.name}`}
        ariaSelected={selected}
      >
        <div className="icon-tile">
          <Icon size={20} color={selected ? 'var(--primary)' : 'var(--text-secondary)'} strokeWidth={2} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className={`card-badge-text ${selected ? 'selected' : ''}`}>{periodLabel(record)}</div>
          <div className="card-name">{record.name}</div>
        </div>
        {selected && (
          <div className="card-check pop-in">
            <Check size={14} color="#FFFFFF" strokeWidth={3} />
          </div>
        )}
      </Tactile>
    </div>
  );
}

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
          <div className="setup-intro fade-down">
            <div className="eyebrow">CLASS SETUP</div>
            <div className="headline">Import the class list.</div>
            <div className="subhead">
              Open your DepEd E-Class Record — it names the class and lists the learners.
            </div>
          </div>

          <Tactile
            className="import-hero-card"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
            ariaLabel="Import a class list file"
          >
            <div className="import-hero-icon"><FileSpreadsheet size={26} /></div>
            <div className="import-hero-title">{busy ? 'Reading file…' : 'Choose a class-list file'}</div>
            <div className="import-hero-subtitle">DepEd E-Class Record (.xlsx)</div>
          </Tactile>

          {error && <div className="import-error fade-in">{error}</div>}

          <button type="button" className="link-press" onClick={() => { haptic.select(); setFileName(''); setMeta(null); setStudents([]); setWarnings([]); setName(''); setStep('review'); }}>
            Start with an empty class
          </button>
        </div>
      ) : (
        <div className="setup-scroll">
          <div className="setup-intro fade-down">
            <div className="eyebrow">{fileName || 'EMPTY CLASS'}</div>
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
                “{existingClass.name}” already exists — imported learners merge into it.
              </div>
            )}

            {meta && (
              <div style={{ marginTop: 12 }}>
                {[meta.schoolName, meta.teacher, meta.schoolYear ? `SY ${meta.schoolYear}` : undefined]
                  .filter(Boolean)
                  .map((line) => <div key={line} className="preview-meta">{line}</div>)}
                <div className="preview-count">
                  {students.length > 0
                    ? `${students.length} learners · ${students.filter((s) => s.gender === 'M').length} M / ${students.filter((s) => s.gender === 'F').length} F`
                    : 'No learner names in this file'}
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
                AM — regular schedule
              </button>
              <button type="button" className={`format-option ${period === 'pm' ? 'on' : ''}`}
                onClick={() => { haptic.select(); setPeriod('pm'); }} aria-pressed={period === 'pm'}>
                PM — testing schedule
              </button>
            </div>
          </Glass>

          <button type="button" className="big-button" disabled={busy} onClick={commit}
            aria-label="Create class and start enrolling">
            {existingClass ? `Merge & enroll in ${existingClass.name}` : 'Create class & start enrolling'}
          </button>
        </div>
      )}
    </div>
  );
}
