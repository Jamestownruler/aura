import type { ReactNode } from 'react';

/** Small state/selection mark. Tint means selected; semantic tones are state. */
export function Chip({
  children,
  selected,
  className,
}: {
  children: ReactNode;
  selected?: boolean;
  className?: string;
}) {
  return (
    <span className={['chip', selected ? 'is-selected' : '', className ?? ''].filter(Boolean).join(' ')}>
      {children}
    </span>
  );
}

export type StatusTone = 'success' | 'late' | 'danger' | 'neutral' | 'primary';

/** Uppercase status label: logged, on time, late, enrolled, preview. */
export function StatusPill({
  children,
  tone = 'neutral',
  className,
}: {
  children: ReactNode;
  tone?: StatusTone;
  className?: string;
}) {
  return (
    <span className={['status-pill', `status-pill--${tone}`, className ?? ''].filter(Boolean).join(' ')}>
      {children}
    </span>
  );
}
