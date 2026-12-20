import type { ReactNode } from 'react';
import { haptic } from '../../data/utils';

/**
 * One roster/menu/choice row: leading mark, title + subtitle, trailing slot.
 * Renders as a button when it does something, a div when it is only a row.
 * State is read from the is-selected tint rule / is-logged muting, not from
 * elevation.
 */
export function ListRow({
  leading,
  title,
  subtitle,
  trailing,
  onClick,
  selected,
  logged,
  danger,
  disabled,
  ariaLabel,
  className,
}: {
  leading?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  trailing?: ReactNode;
  onClick?: () => void;
  selected?: boolean;
  logged?: boolean;
  danger?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
}) {
  const classes = [
    'list-row',
    selected ? 'is-selected' : '',
    logged ? 'is-logged' : '',
    danger ? 'list-row--danger' : '',
    disabled ? 'is-disabled' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  const content = (
    <>
      {leading && <span className="list-row__leading">{leading}</span>}
      <span className="list-row__copy">
        <span className="list-row__title">{title}</span>
        {subtitle && <span className="list-row__sub">{subtitle}</span>}
      </span>
      {trailing && <span className="list-row__trailing">{trailing}</span>}
    </>
  );

  if (!onClick) {
    return <div className={classes}>{content}</div>;
  }

  return (
    <button
      type="button"
      className={classes}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => {
        haptic.select();
        onClick();
      }}
    >
      {content}
    </button>
  );
}

/** Hairline-bounded stack for rows. */
export function ListStack({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={['list-stack', className ?? ''].filter(Boolean).join(' ')}>{children}</div>;
}
