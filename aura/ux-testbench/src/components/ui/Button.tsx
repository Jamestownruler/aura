import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { haptic } from '../../data/utils';

/**
 * The one button. Every filled/outlined/text action on the bench renders
 * through this, so geometry, color and states cannot drift screen by screen.
 *
 * Contract (see docs/class-record-implementation-plan.md):
 * - primary: filled accent, one per screen/viewport
 * - secondary: surface + hairline
 * - quiet: text-only accent, still a 44px target
 * - danger: solid only for a final destructive confirmation
 * - `title`/`subtitle` switch to the action layout (icon tile + stacked copy)
 */

export type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'danger';
export type ButtonSize = 'md' | 'lg';

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'title'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Leading icon. Rendered as a tile in the action layout. */
  icon?: ReactNode;
  /** Action-layout title. When set, the button renders icon + title/subtitle. */
  title?: ReactNode;
  subtitle?: ReactNode;
  full?: boolean;
  /** Press haptic on activation (default on, like Tactile). */
  hapticOn?: boolean;
}

export function Button({
  variant = 'primary',
  size = 'md',
  icon,
  title,
  subtitle,
  full = true,
  hapticOn = true,
  className,
  children,
  onClick,
  type = 'button',
  ...rest
}: ButtonProps) {
  const classes = [
    'btn',
    `btn--${variant}`,
    `btn--${size}`,
    title ? 'btn--action' : '',
    full ? 'btn--full' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <button
      {...rest}
      type={type}
      className={classes}
      onClick={(event) => {
        if (hapticOn) haptic.select();
        onClick?.(event);
      }}
    >
      {icon && <span className="btn__icon">{icon}</span>}
      {title ? (
        <span className="btn__copy">
          <span className="btn__title">{title}</span>
          {subtitle && <span className="btn__subtitle">{subtitle}</span>}
        </span>
      ) : (
        children
      )}
    </button>
  );
}
