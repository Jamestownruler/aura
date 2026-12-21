import type { ReactNode } from 'react';
import { ChevronLeft } from 'lucide-react';
import { IconButton } from './IconButton';

/**
 * Canonical screen header: back on the left, centered title, one right slot.
 * Replaces the three header patterns that were drifting apart.
 */
export function ScreenHeader({
  title,
  onBack,
  backDisabled,
  right,
}: {
  title: string;
  onBack?: () => void;
  backDisabled?: boolean;
  right?: ReactNode;
}) {
  return (
    <header className="screen-header">
      {onBack ? (
        <IconButton
          variant="ghost"
          icon={<ChevronLeft size={22} />}
          label="Go back"
          onClick={onBack}
          disabled={backDisabled}
        />
      ) : (
        <span className="screen-header__spacer" />
      )}
      <span className="screen-header__title">{title}</span>
      <span className="screen-header__right">{right}</span>
    </header>
  );
}
