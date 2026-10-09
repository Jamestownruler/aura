import { useEffect, useState } from 'react';
import { ArrowLeftRight, Clock3, Moon, Settings, Sun } from 'lucide-react';
import type { Mode } from '../theme/tokens';
import { Brand } from './atoms';
import { useThemeMode } from '../theme/ThemeContext';
import { formatCurrentTime, formatDate, getDeadline } from '../data/utils';

/** Hero — port of components/ui/Hero.tsx (gradient, orbs, class chip, clock). */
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
    <div className={`hero ${late ? 'grad-late' : 'grad-regular'}`}>
      <div className="hero-orb a" />
      <div className="hero-orb b" />
      <div className="hero-topbar">
        <div className="hero-brand">
          <Brand />
          {onSwitchClass && (
            <button type="button" className="class-chip" onClick={onSwitchClass}
              aria-label={`Switch class (current: ${className ?? ''})`}>
              {className ? <span className="class-chip-text">{className}</span> : null}
              <ArrowLeftRight size={13} strokeWidth={2.0} />
            </button>
          )}
        </div>
        <div className="hero-actions">
          <button type="button" className="hero-round" onClick={toggleTheme}
            aria-label={themeMode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}>
            {themeMode === 'dark' ? <Sun size={19} strokeWidth={1.75} /> : <Moon size={19} strokeWidth={1.75} />}
          </button>
          <button type="button" className="hero-round" onClick={onSettingsPress} aria-label="Settings">
            <Settings size={19} strokeWidth={1.75} />
          </button>
        </div>
      </div>
      <div className="hero-bottom">
        <div className="hero-copy">
          <div className="hero-date">{formattedDate}</div>
          <div className="hero-title">{late ? 'You are late.' : 'Take attendance.'}</div>
          <div className="hero-subtitle">{late ? 'Attendance is now marked late.' : `Attendance closes at ${deadline}.`}</div>
        </div>
        <ProgressClock mode={mode} late={late} />
      </div>
    </div>
  );
}

/** ProgressClock — port of components/ui/ProgressClock.tsx (day-progress ring). */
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
      <div
        className={`clock-progress ${late ? 'late' : 'ontime'}`}
        style={{ opacity: 0.28 + progress * 0.72 }}
      />
      <div className="clock-content">
        <Clock3 size={14} strokeWidth={1.75} />
        <div className="clock-word">CLOCK</div>
        <div className="clock-time">{time}</div>
        <div className={`clock-cutoff ${late ? 'late' : ''}`}>{late ? 'Absent' : cutoff}</div>
      </div>
    </div>
  );
}
