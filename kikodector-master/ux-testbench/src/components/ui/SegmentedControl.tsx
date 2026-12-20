import type { ReactNode } from 'react';
import { haptic } from '../../data/utils';

/**
 * One-of-N selector: SF2 format, appearance, ridge mode, bench outcomes.
 * The active option is a tint + accent border, never a second filled button.
 */
export interface SegmentedOption<T extends string = string> {
  value: T;
  label: ReactNode;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className,
}: {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  className?: string;
}) {
  return (
    <div className={['seg', className ?? ''].filter(Boolean).join(' ')} role="group" aria-label={ariaLabel}>
      {options.map((option) => {
        const on = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            className={`seg__option ${on ? 'is-on' : ''}`}
            aria-pressed={on}
            onClick={() => {
              haptic.select();
              onChange(option.value);
            }}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
