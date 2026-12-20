import type { CSSProperties, ReactNode } from 'react';

/** Resting surface: hairline box, no shadow. */
export function Card({
  children,
  className,
  style,
}: {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <div className={['card', className ?? ''].filter(Boolean).join(' ')} style={style}>
      {children}
    </div>
  );
}

/** The one floating surface a screen may have (dialog content). */
export function Dialog({
  children,
  className,
  ariaLabel,
}: {
  children: ReactNode;
  className?: string;
  ariaLabel: string;
}) {
  return (
    <div className={['dialog', className ?? ''].filter(Boolean).join(' ')} role="alertdialog" aria-label={ariaLabel}>
      {children}
    </div>
  );
}

/** Bottom sheet surface (demo controls). */
export function Sheet({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={['sheet', className ?? ''].filter(Boolean).join(' ')}>{children}</div>;
}
