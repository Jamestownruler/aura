import type { Mode } from '../theme/tokens';
import { SegmentedControl } from './ui';

/** ModePicker - port of components/ui/ModePicker.tsx (inline = tablet pane). */
export function ModePicker({ mode, onChange, inline }: {
  mode: Mode;
  late: boolean;
  onChange: (mode: Mode) => void;
  inline?: boolean;
}) {
  return (
    <div className={`mode-picker ${inline ? 'inline' : ''}`}>
      <SegmentedControl
        ariaLabel="Attendance mode"
        value={mode}
        onChange={onChange}
        options={[
          { value: 'regular', label: 'Regular · 9 AM' },
          { value: 'testing', label: 'Testing · 12:40' },
        ]}
      />
    </div>
  );
}
