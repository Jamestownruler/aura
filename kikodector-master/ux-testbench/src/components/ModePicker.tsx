import type { Mode } from '../theme/tokens';
import { Glass } from './atoms';

/** ModePicker — port of components/ui/ModePicker.tsx (inline = tablet pane). */
export function ModePicker({ mode, late, onChange, inline }: {
  mode: Mode;
  late: boolean;
  onChange: (mode: Mode) => void;
  inline?: boolean;
}) {
  return (
    <Glass className={`mode-picker ${inline ? 'inline' : ''}`}>
      <button
        type="button"
        className={`mode-button ${mode === 'regular' ? (late ? 'mode-btn-on-danger' : 'mode-btn-on-success') : ''}`}
        onClick={() => onChange('regular')}
      >
        <span className={`mode-text ${mode === 'regular' ? 'active' : ''}`}>Regular · 9 AM</span>
      </button>
      <button
        type="button"
        className={`mode-button ${mode === 'testing' ? (late ? 'mode-btn-on-danger' : 'mode-btn-on-success') : ''}`}
        onClick={() => onChange('testing')}
      >
        <span className={`mode-text ${mode === 'testing' ? 'active' : ''}`}>Testing · 12:40</span>
      </button>
    </Glass>
  );
}
