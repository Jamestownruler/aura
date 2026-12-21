import { BIOMETRIC_THRESHOLDS } from '../theme/tokens';

/**
 * Bench biometrics — the PLACEHOLDER pipeline behind the 1:1 GUI. No TFLite,
 * no embeddings: the camera is real, recognition is simulated. The sim walks
 * the SAME decision tree as CaptureScreen (manual fallback when a template is
 * missing, stranger gate, borderline retry, ridge strikes) so every state the
 * real app can show is reachable — with outcome forced via the demo sheet's
 * bench control.
 */

export type ScanOutcome = 'random' | 'pass' | 'fail';

const BENCH_OUTCOME_KEY = 'aura-bench-outcome';

export function loadScanOutcome(): ScanOutcome {
  const raw = localStorage.getItem(BENCH_OUTCOME_KEY);
  return raw === 'pass' || raw === 'fail' ? raw : 'random';
}

export function saveScanOutcome(outcome: ScanOutcome): void {
  localStorage.setItem(BENCH_OUTCOME_KEY, outcome);
}

const rand = (lo: number, hi: number) => lo + Math.random() * (hi - lo);

export type FaceScan =
  | { kind: 'gate_rejected'; message: string }
  | { kind: 'result'; confidence: number; matched: boolean; templateAvailable: boolean };

/** Face capture → same branches as CaptureScreen's face path. */
export function produceFaceScan(hasTemplate: boolean, threshold: number, outcome: ScanOutcome): FaceScan {
  if (!hasTemplate) {
    return { kind: 'result', confidence: 0, matched: false, templateAvailable: false };
  }
  if (outcome === 'random' && Math.random() < 0.1) {
    const gates = [
      'Move a little closer',
      'Too close. Step back a bit.',
      'Center your face in the frame',
    ];
    return { kind: 'gate_rejected', message: gates[Math.floor(Math.random() * gates.length)] };
  }
  let confidence: number;
  if (outcome === 'pass') confidence = rand(threshold + 0.05, Math.min(threshold + 0.16, 0.99));
  else if (outcome === 'fail') confidence = rand(Math.max(threshold - 0.08, 0.4), threshold - 0.02);
  else confidence = rand(0.3, 0.98);
  return { kind: 'result', confidence, matched: confidence >= threshold, templateAvailable: true };
}

export type PalmVerdict = 'match' | 'not_enrolled' | 'no_match';
export type PalmScan =
  | { kind: 'no_palm' }
  | { kind: 'result'; confidence: number; matched: boolean; templateAvailable: boolean; verdict: PalmVerdict };

/** Palm capture → bands drive the stranger gate / borderline / ridge copy. */
export function producePalmScan(
  hasTemplate: boolean,
  outcome: ScanOutcome,
  palmMatch: number = BIOMETRIC_THRESHOLDS.PALM_MATCH
): PalmScan {
  if (!hasTemplate) {
    return { kind: 'result', confidence: 0, matched: false, templateAvailable: false, verdict: 'no_match' };
  }
  if (outcome === 'random' && Math.random() < 0.08) {
    return { kind: 'no_palm' };
  }
  let confidence: number;
  if (outcome === 'pass') confidence = rand(palmMatch + 0.05, Math.min(palmMatch + 0.2, 0.99));
  else if (outcome === 'fail') confidence = rand(BIOMETRIC_THRESHOLDS.PALM_UNKNOWN + 0.02, palmMatch - 0.01);
  else confidence = rand(0.15, 0.95);
  const matched = confidence >= palmMatch;
  const verdict: PalmVerdict =
    confidence < BIOMETRIC_THRESHOLDS.PALM_UNKNOWN ? 'not_enrolled' : matched ? 'match' : 'no_match';
  return { kind: 'result', confidence, matched, templateAvailable: true, verdict };
}

/**
 * Enrollment capture — same pipeline story as EnrollmentCaptureScreen: pass
 * commits, a forced fail becomes the teacher-worded collision error.
 */
export function produceEnrollmentScan(outcome: ScanOutcome, kind: 'face' | 'palm'):
  | { ok: true }
  | { ok: false; message: string } {
  const pass = outcome === 'pass' || (outcome === 'random' ? Math.random() < 0.85 : false);
  if (pass) return { ok: true };
  return kind === 'face'
    ? { ok: false, message: 'This face is already enrolled as another student. Check the selected name, then try again.' }
    : { ok: false, message: 'This palm is already enrolled as another student. Check the selected name, then try again.' };
}
