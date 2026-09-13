import type { Mode } from '../theme/tokens';

/** 1:1 port of src/utils/timeUtils.ts */
export function getDeadline(mode: Mode, now: Date): Date {
  const deadline = new Date(now);
  if (mode === 'regular') deadline.setHours(9, 0, 0, 0);
  else deadline.setHours(12, 40, 0, 0);
  return deadline;
}

export function formatCurrentTime(now: Date): string {
  return now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
}

export function formatDate(now: Date): string {
  return now.toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long' }).toUpperCase();
}

export function isLate(mode: Mode, now: Date): boolean {
  return now >= getDeadline(mode, now);
}

/** Device-local YYYY-MM-DD (Philippine mornings must not bucket to UTC). */
export function toLocalDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** 1:1 port of src/utils/avatarUtils.ts */
const avatarPalette: [string, string][] = [
  ['#DCEEFF', '#155BC1'], ['#DCFCE7', '#167A3F'], ['#F3E8FF', '#7928CA'], ['#FFE8D3', '#B64A10'],
  ['#FFE3E8', '#B4234B'], ['#D7F7F9', '#087A91'], ['#FEF3C7', '#9A6700'], ['#E4E8FF', '#4545B5'],
];

export function getAvatarPalette(index: number): [string, string] {
  return avatarPalette[index % avatarPalette.length];
}

export function getInitials(name: string): string {
  const pieces = name.replace(/[^a-zA-Z ]/g, ' ').trim().split(/\s+/).filter(Boolean);
  return `${pieces[0]?.[0] ?? 'A'}${pieces.at(-1)?.[0] ?? 'U'}`.toUpperCase();
}

/** Web stand-in for src/utils/haptics.ts — vibration where supported. */
export const haptic = {
  select: () => navigator.vibrate?.(8),
  success: () => navigator.vibrate?.([12, 30, 12]),
  error: () => navigator.vibrate?.([30, 40, 30]),
  lockOn: () => navigator.vibrate?.(18),
};

/** Web stand-in for src/utils/voice.ts — fixed phrases via speechSynthesis. */
export type VoiceClip =
  | 'welcome' | 'move_closer' | 'move_back' | 'center' | 'no_face'
  | 'multiple' | 'no_palm' | 'rejected' | 'export_done';

const CLIP_TEXT: Record<VoiceClip, string> = {
  welcome: 'Welcome to Aura.',
  move_closer: 'Please move closer.',
  move_back: 'Please move back a little.',
  center: 'Please center your face.',
  no_face: 'No face detected.',
  multiple: 'Multiple faces detected.',
  no_palm: 'No palm detected. Show your palm over the guide.',
  rejected: 'Sorry, we could not recognize you.',
  export_done: 'Export complete.',
};

let voiceEnabled = true;

export function playVoice(clip: VoiceClip): void {
  if (!voiceEnabled || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(CLIP_TEXT[clip]);
  utter.rate = 0.95;
  utter.pitch = 1.05;
  window.speechSynthesis.speak(utter);
}

/** Personalized TTS line — same tuning as expo-speech config (rate 0.88, pitch 1.12). */
export function speakPersonal(text: string): void {
  if (!voiceEnabled || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = 'en-US';
  utter.rate = 0.88;
  utter.pitch = 1.12;
  window.speechSynthesis.speak(utter);
}

/** Autoplay policies block speech before a gesture — warm up on first input. */
export function warmUpVoice(): void {
  const unlock = () => {
    if ('speechSynthesis' in window) {
      const u = new SpeechSynthesisUtterance(' ');
      u.volume = 0;
      window.speechSynthesis.speak(u);
    }
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
}
