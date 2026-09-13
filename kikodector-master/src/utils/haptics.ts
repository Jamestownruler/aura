import * as Haptics from 'expo-haptics';

/**
 * Semantic haptic events — the app speaks in intents, not raw impacts.
 * One place to tune the entire tactile personality.
 */
export const haptic = {
  /** Light selection feedback: picking a student, choosing an option. */
  select(): void {
    Haptics.selectionAsync().catch(() => {});
  },

  /** The goldilocks zone locked on — face/hand is perfectly framed. */
  lockOn(): void {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
  },

  /** Attendance recorded successfully. */
  success(): void {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  },

  /** Verification rejected / something failed. */
  error(): void {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
  },

  /** Shutter press — capture moment. */
  capture(): void {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
  },
};
