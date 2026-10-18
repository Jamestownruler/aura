import { memo, useMemo } from 'react';
import { Check, Download, Fingerprint, Settings, Sparkles, Wrench } from 'lucide-react';
import { Avatar, Tactile } from '../components/atoms';
import { Glass } from '../components/atoms';
import { Hero } from '../components/Hero';
import { ModePicker } from '../components/ModePicker';
import type { Mode } from '../theme/tokens';
import type { CheckIn, Student } from '../components/atoms';
import { haptic } from '../data/utils';
import { useAppLayout } from '../theme/ThemeContext';

/**
 * Port of src/screens/HomeScreen.tsx — phone scroll + tablet two-pane.
 * Structure polish (`.home--polish`): squared geometry and the duplicate
 * learner counter dropped. Palette stays the original Aurora system.
 */
export function HomeScreen({
  mode, late, selected, records, roster, onMode, onSelect, onBiometric,
  onExport, onSettings, onSwitchClass, onDemo, demoDirty, className,
}: {
  mode: Mode;
  late: boolean;
  selected: Student | null;
  records: CheckIn[];
  roster?: Student[];
  onMode: (mode: Mode) => void;
  onSelect: (student: Student) => void;
  onBiometric: () => void;
  onExport?: () => void;
  onSettings?: () => void;
  onSwitchClass?: () => void;
  onDemo?: () => void;
  demoDirty?: boolean;
  className?: string;
}) {
  const { layout } = useAppLayout();
  const tablet = layout === 'tablet';

  return (
    <div className="screen home--polish" style={{ padding: 0, position: 'relative' }}>
      <Hero mode={mode} late={late} onSettingsPress={onSettings} onSwitchClass={onSwitchClass} className={className} />
      {tablet ? (
        <div className={`home-tablet ${tablet ? 'tablet' : ''}`} key="tablet">
          <div className="tablet-roster-pane">
            <Roster selected={selected} checkedIn={records} roster={roster} onSelect={onSelect} tablet />
          </div>
          <div className="tablet-action-pane">
            <BiometricButton late={late} selected={selected} onPress={onBiometric} />
            {onExport && <ExportButton onPress={onExport} />}
            <div className="tablet-mode-row">
              <ModePicker mode={mode} late={late} onChange={onMode} inline />
            </div>
            {!selected && (
              <div className="selection-prompt">Find your name above, then continue.</div>
            )}
          </div>
        </div>
      ) : (
        <div className="home-scroll" key="phone">
          <Roster selected={selected} checkedIn={records} roster={roster} onSelect={onSelect} />
          <BiometricButton late={late} selected={selected} onPress={onBiometric} />
          {onExport && <ExportButton onPress={onExport} />}
          {!selected && (
            <div className="selection-prompt">Find your name above, then continue.</div>
          )}
        </div>
      )}
      {!tablet && <ModePicker mode={mode} late={late} onChange={onMode} />}
      {onDemo && <DemoFab dirty={Boolean(demoDirty)} onPress={onDemo} />}
    </div>
  );
}

function Roster({ selected, checkedIn, roster, onSelect, tablet }: {
  selected: Student | null;
  checkedIn: CheckIn[];
  roster?: Student[];
  onSelect: (student: Student) => void;
  tablet?: boolean;
}) {
  const rosterStudents = useMemo(
    () => [...(roster ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })),
    [roster]
  );
  // Memoized lookup so rows depend on primitives, not rebuilt arrays.
  const loggedIds = useMemo(() => new Set(checkedIn.map((item) => item.id)), [checkedIn]);
  const loggedCount = loggedIds.size;
  return (
    <div className={`section ${tablet ? 'tablet' : ''}`}>
      <div className="section-header">
        <div>
          <div className="section-title">Find your name</div>
          <div className="section-hint">{rosterStudents.length} learners, {loggedCount} checked in.</div>
        </div>
      </div>
      <Glass className="roster-glass">
        <div className="roster-scroll">
          <div className="roster-content">
            {rosterStudents.length === 0 && (
              <div className="empty-state">
                <div className="empty-text">No learners in this class yet. Import the roster to begin.</div>
              </div>
            )}
            {rosterStudents.map((student) => (
              <RosterRow
                key={student.id}
                student={student}
                isSelected={selected?.id === student.id}
                isLogged={loggedIds.has(student.id)}
                onSelect={onSelect}
              />
            ))}
          </div>
        </div>
      </Glass>
    </div>
  );
}

const RosterRow = memo(function RosterRow({ student, isSelected, isLogged, onSelect }: {
  student: Student;
  isSelected: boolean;
  isLogged: boolean;
  onSelect: (student: Student) => void;
}) {
  return (
    <Tactile
      variant="row"
      onClick={() => { haptic.select(); onSelect(student); }}
      className={`student-row ${isLogged ? 'settled' : 'raised'} ${isSelected ? 'selected' : ''}`}
      ariaLabel={`Select ${student.name}`}
      ariaSelected={isSelected}
    >
      <div className="row-inner">
        <Avatar student={student} small />
        <div className="student-copy">
          <div className={`student-name ${isLogged ? 'logged' : ''}`}>{student.name}</div>
          <div className="student-id">LRN {student.id}</div>
        </div>
        {isLogged ? (
          <div className="logged-pill">
            <Check size={12} strokeWidth={2.75} />
            Logged
          </div>
        ) : isSelected ? (
          <Check size={19} color="var(--primary)" strokeWidth={2.5} />
        ) : null}
      </div>
    </Tactile>
  );
});

function BiometricButton({ late, selected, onPress }: {
  late: boolean;
  selected: Student | null;
  onPress: () => void;
}) {
  return (
    <Tactile
      variant="primary"
      disabled={!selected}
      className={`action-press ${!selected ? 'disabled' : ''}`}
      ariaLabel="Continue to biometric check-in"
      onClick={onPress}
    >
      <div className={`action-button ${late ? 'action-bg-late' : 'action-bg-primary'}`}
        style={late ? { background: 'var(--danger)' } : undefined}>
        <div className="action-icon"><Fingerprint size={23} color="#FFFFFF" strokeWidth={1.75} /></div>
        <div className="action-copy">
          <div className="action-title">Select biometric</div>
          <div className="action-subtitle">Check in with face or palm</div>
        </div>
        <Sparkles size={19} color="#FFFFFF" strokeWidth={1.75} />
      </div>
    </Tactile>
  );
}

function ExportButton({ onPress }: { onPress: () => void }) {
  return (
    <Tactile variant="quiet" className="action-press" ariaLabel="Export attendance file" onClick={onPress}>
      <div className="action-button action-bg-chip export-button secondary">
        <div className="export-icon"><Download size={23} color="currentColor" strokeWidth={1.75} /></div>
        <div className="action-copy">
          <div className="export-title">Export attendance</div>
          <div className="export-subtitle">Save the attendance file (SF2)</div>
        </div>
      </div>
    </Tactile>
  );
}

function DemoFab({ dirty, onPress }: { dirty: boolean; onPress: () => void }) {
  return (
    <button type="button" className="demo-fab" onClick={onPress} aria-label="Demo thresholds">
      <Settings size={22} color="#FFFFFF" strokeWidth={1.75} />
      <div className="demo-wrench"><Wrench size={11} color="#FFFFFF" strokeWidth={2.75} /></div>
      {dirty ? <div className="demo-dot" /> : null}
    </button>
  );
}
