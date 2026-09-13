import { Mode } from '../types/attendance';

export function getDeadline(mode: Mode, now: Date): Date {
  const deadline = new Date(now);
  if (mode === "regular") {
    deadline.setHours(9, 0, 0, 0);
  } else {
    deadline.setHours(12, 40, 0, 0);
  }
  return deadline;
}

export function formatCurrentTime(now: Date): string {
  return now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true });
}

export function formatDate(now: Date): string {
  return now.toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long' }).toUpperCase();
}

export function isLate(mode: Mode, now: Date): boolean {
  const deadline = getDeadline(mode, now);
  return now >= deadline;
}

/**
 * Calendar-day key in DEVICE-LOCAL time (YYYY-MM-DD).
 * School attendance days follow local time; toISOString() buckets by UTC,
 * which shifts Philippine mornings onto the previous day.
 */
export function toLocalDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${year}-${month}-${day}`;
}