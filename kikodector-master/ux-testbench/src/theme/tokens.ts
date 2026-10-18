/**
 * Design tokens — 1:1 port of src/constants/theme.ts (Aurora clay system).
 * Colors land in CSS variables (styles.css); JS reads them only where the RN
 * app reads palette objects inline (gradients, hero orbs).
 */

export const Aurora = {
  500: '#6E6EE8',
  600: '#5B5BD6',
  700: '#4A4AC2',
  100: '#EDEDFC',
  50: '#F5F5FE',
} as const;

export const BIOMETRIC_THRESHOLDS = {
  FACE_MATCH: 0.75,
  PALM_MATCH: 0.6,
  PALM_RETRY_FLOOR: 0.25,
  PALM_RIDGE_ACCEPT: 0.14,
  PALM_RIDGE_REJECT: 0.49,
  PALM_UNKNOWN: 0.35,
  PALM_COLLISION: 0.73,
  FACE_COLLISION: 0.82,
} as const;

export type Mode = 'regular' | 'testing';
export type Biometric = 'face' | 'palm';
/**
 * How a check-in was verified. QR is the student's PHONE, not a biometric — it
 * is a second factor for the cases face and palm cannot cover, so it is stored
 * as its own method and never folded into one of theirs.
 */
export type CheckInMethod = Biometric | 'qr';
export type RidgeFusionMode = 'demo' | 'general';

export const DEMO_FACE_RANGE = { min: 0.5, max: 0.95 } as const;
export const DEMO_PALM_RANGE = { min: 0.35, max: 0.8 } as const;

export function snapCosine(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value * 100) / 100));
}

export function demoThresholdsDirty(faceMatch: number, palmMatch: number): boolean {
  return (
    snapCosine(faceMatch, DEMO_FACE_RANGE.min, DEMO_FACE_RANGE.max) !== BIOMETRIC_THRESHOLDS.FACE_MATCH ||
    snapCosine(palmMatch, DEMO_PALM_RANGE.min, DEMO_PALM_RANGE.max) !== BIOMETRIC_THRESHOLDS.PALM_MATCH
  );
}

/**
 * Type scale (sans throughout, no serif on kiosk):
 * display 34/800/1.05/tight (Welcome AuRA only),
 * headline 28-30/800/1.08/tight (one per screen max),
 * title 20-22/700/1.15/slight tight (cards, dialogs),
 * body 15-17/400-500/1.5/neutral, footnote 13/500/1.4,
 * caps label 11/700/1.3/wide, uppercase only inside eyebrow budget.
 * Line length under 80 chars. Body never takes negative tracking.
 */
export const Motion = {
  pressScale: 0.97,
  /** Pointer-down highlight lands within this budget (apple-design). */
  pressMs: 100,
  /** Screen switch cross-fade ceiling. No slides, no stagger. */
  screenFadeMs: 150,
  staggerMs: 30,
} as const;

/** Contactless kiosk result screens both dwell 6s (SuccessScreen/ErrorScreen). */
export const AUTO_RETURN_SECONDS = 6;
