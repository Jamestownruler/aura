import { memo, useMemo } from 'react';
import { Check, Download, Fingerprint, Settings, Wrench } from 'lucide-react';
import { Avatar } from '../components/atoms';
import { Hero } from '../components/Hero';
import { ModePicker } from '../components/ModePicker';
import type { Mode } from '../theme/tokens';
import type { CheckIn, Student } from '../components/atoms';
import { useAppLayout } from '../theme/ThemeContext';
import { Button, ListRow, StatusPill } from '../components/ui';

/**
 * Port of src/screens/HomeScreen.tsx - phone scroll + tablet two-pane.
 * Class Record: the hero is the one bold element; the roster is a hairline
 * list where the selected row is the only tint on screen.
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
    <div className="screen home" style={{ padding: 0, position: 'relative' }}>
      <Hero mode={mode} late={late} onSettingsPress={onSettings} onSwitchClass={onSwitchClass} className={className} />
      {tablet ? (
        <div className="home-tablet tablet" key="tablet">
          <div className="tablet-roster-pane">
            <Roster selected={selected} checkedIn={records} roster={roster} onSelect={onSelect} tablet />
          </div>
          <div className="tablet-action-pane">
            <BiometricButton late={late} selected={selected} onPress={onBiometric} />
            {onExport && <ExportButton onPress={onExport} />}
            <div className="tablet-mode-row">
              <ModePicker mode={mode} late={late} onChange={onMode} inline />
            </div>
            {!selected && <div className="selection-prompt">Find your name above, then continue.</div>}
          </div>
        </div>
      ) : (
        <div className="home-scroll" key="phone">
          <Roster selected={selected} checkedIn={records} roster={roster} onSelect={onSelect} />
          <BiometricButton late={late} selected={selected} onPress={onBiometric} />
          {onExport && <ExportButton onPress={onExport} />}
          {!selected && <div className="selection-prompt">Find your name above, then continue.</div>}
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
      <div className="roster">
        <div className="roster-scroll">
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
    <ListRow
      leading={<Avatar student={student} small />}
      title={student.name}
      subtitle={<>LRN <span className="mono">{student.id}</span></>}
      trailing={
        isLogged ? (
          <StatusPill tone="neutral">
            <Check size={11} strokeWidth={2.75} />
            Logged
          </StatusPill>
        ) : isSelected ? (
          <Check size={19} color="var(--primary)" strokeWidth={2.5} />
        ) : null
      }
      selected={isSelected}
      logged={isLogged}
      ariaLabel={`Select ${student.name}`}
      onClick={() => onSelect(student)}
    />
  );
});

function BiometricButton({ late, selected, onPress }: {
  late: boolean;
  selected: Student | null;
  onPress: () => void;
}) {
  return (
    <Button
      size="lg"
      className="home-action"
      icon={<Fingerprint size={22} />}
      title="Select biometric"
      subtitle={late ? 'Late check-in will be recorded' : 'Check in with face or palm'}
      disabled={!selected}
      aria-label="Continue to biometric check-in"
      onClick={onPress}
    />
  );
}

function ExportButton({ onPress }: { onPress: () => void }) {
  return (
    <Button
      variant="secondary"
      size="lg"
      className="home-action"
      icon={<Download size={22} />}
      title="Export attendance"
      subtitle="Save the attendance file (SF2)"
      aria-label="Export attendance file"
      onClick={onPress}
    />
  );
}

function DemoFab({ dirty, onPress }: { dirty: boolean; onPress: () => void }) {
  return (
    <button type="button" className="demo-fab" onClick={onPress} aria-label="Demo thresholds">
      <Settings size={21} strokeWidth={1.75} />
      <span className="demo-wrench"><Wrench size={10} strokeWidth={2.75} /></span>
      {dirty ? <span className="demo-dot" /> : null}
    </button>
  );
}
