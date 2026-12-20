import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { haptic } from '../../data/utils';

/**
 * Square 44x44 icon-only control: back buttons, hero actions, camera flip,
 * lock, demo close. `label` is required and becomes the accessible name.
 */
export type IconButtonVariant = 'outline' | 'ghost' | 'hero';

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  icon: ReactNode;
  label: string;
  variant?: IconButtonVariant;
  hapticOn?: boolean;
}

export function IconButton({
  icon,
  label,
  variant = 'outline',
  hapticOn = true,
  className,
  onClick,
  type = 'button',
  ...rest
}: IconButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      className={['icon-btn', `icon-btn--${variant}`, className ?? ''].filter(Boolean).join(' ')}
      aria-label={label}
      title={label}
      onClick={(event) => {
        if (hapticOn) haptic.select();
        onClick?.(event);
      }}
    >
      {icon}
    </button>
  );
}
