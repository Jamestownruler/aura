import { useEffect, useState } from 'react';
import { ArrowLeftRight, Clock3, Moon, Settings, Sun } from 'lucide-react';
import type { Mode } from '../theme/tokens';
import { Brand } from './atoms';
import { useThemeMode } from '../theme/ThemeContext';
import { formatCurrentTime, formatDate, getDeadline } from '../data/utils';
import { IconButton } from './ui';

/** Hero - port of components/ui/Hero.tsx. Class Record: ink-blue field, ruled
 *  texture, class chip, squared clock block. No gradients, no orbs. */
export function Hero({ mode, late, onSettingsPress, onSwitchClass, className }: {
  mode: Mode;
  late: boolean;
  onSettingsPress?: () => void;
  onSwitchClass?: () => void;
  className?: string;
}) {
  const deadline = mode === 'regular' ? '9:00 AM' : '12:40 PM';
  const formattedDate = formatDate(new Date());
  const { mode: themeMode, toggle: toggleTheme } = useThemeMode();

  return (
    <div className="hero">
      <div className="hero-topbar">
        <div className="hero-brand">
          <Brand />
          {onSwitchClass && (
            <button type="button" className="hero-chip" onClick={onSwitchClass}
              aria-label={`Switch class (current: ${className ?? ''})`}>
              {className ? <span className="hero-chip-text">{className}</span> : null}
              <ArrowLeftRight size={13} strokeWidth={2} />
            </button>
          )}
        </div>
        <div className="hero-actions">
          <IconButton
            variant="hero"
            icon={themeMode === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
            label={themeMode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            onClick={toggleTheme}
          />
          <IconButton
            variant="hero"
            icon={<Settings size={18} />}
            label="Settings"
            onClick={onSettingsPress}
          />
        </div>
      </div>
      <div className="hero-bottom">
        <div className="hero-copy">
          <div className="hero-date">{formattedDate}</div>
          <div className="hero-title">{late ? 'You are late.' : 'Take attendance.'}</div>
          <div className="hero-subtitle">
            {late ? 'Attendance is now marked late.' : `Attendance closes at ${deadline}.`}
          </div>
        </div>
        <ProgressClock mode={mode} late={late} />
      </div>
    </div>
  );
}

/** ProgressClock - port of components/ui/ProgressClock.tsx (day-progress block). */
export function ProgressClock({ mode, late }: { mode: Mode; late: boolean }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  const deadline = getDeadline(mode, now);
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const progress = Math.min(1, Math.max(0, (now.getTime() - start.getTime()) / (deadline.getTime() - start.getTime())));
  const time = formatCurrentTime(now);
  const cutoff = mode === 'regular' ? 'Late after: 9:00 AM' : 'Late after: 12:40 PM';

  return (
    <div className="clock-frame" aria-label={`Current time ${time}. ${late ? 'Absent' : cutoff}`}>
      <div className="clock-content">
        <span className="clock-word"><Clock3 size={12} strokeWidth={1.75} /> CLOCK</span>
        <span className="clock-time">{time}</span>
        <span className={`clock-cutoff ${late ? 'late' : ''}`}>{late ? 'Absent' : cutoff}</span>
        <span className="clock-track" aria-hidden>
          <span
            className={`clock-fill ${late ? 'late' : ''}`}
            style={{ width: `${Math.round(progress * 100)}%` }}
          />
        </span>
      </div>
    </div>
  );
}
