import { NativeModules } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { toFileUri } from '../../../utils/fileUri';

/**
 * P6 liveness (facenet-rehab.md, aura-v1_5.md): blink + mouth-open challenges
 * via MediaPipe blendshapes.
 *
 * The kiosk captures a short burst of stills while prompting the student.
 * A genuine face shows the challenged scores traversing open/closed
 * territory; a printed photo is static and cannot produce the transition on
 * command. This is a presentation-attack HEURISTIC, not certified
 * antispoofing — wording matters to judges.
 *
 * Runs on the classic bridge (FaceDetectionModule.detectBlink — also returns
 * jawOpen since v1.5) — no Nitro codegen required.
 */

interface BlinkProbe {
  faceFound: boolean;
  blinkLeft: number;
  blinkRight: number;
  /** v1.5: 0 = shut, 1 = wide. Absent (old native) reads as 0. */
  jawOpen?: number;
}

/** v1.5 randomized challenge — mouth is primary (bigger signal, no limbs),
 * blink is the fallback (masks, miscalibration). */
export type LivenessChallenge = 'blink' | 'mouth';

export interface BlinkBurstResult {
  /** false = liveness probes were unavailable (old native build / missing
   * asset) — caller MUST fail open and proceed without liveness. */
  available: boolean;
  faceFound: boolean;
  blinked: boolean;
  /** per-burst-photo score series (0 = open, 1 = closed for blink; jaw openness for mouth) */
  blinkScores: number[];
  /** which challenge was assessed. */
  challenge: LivenessChallenge;
}

// Tuned LENIENT on purpose (2026-09-06): a missed challenge costs a genuine
// student a retry cycle; these bounds only need to separate "moved" from
// "static print". Raise strictness only with live logcat evidence.
// Mouth bars are PROVISIONAL (aura-v1_5.md calibration): jaw excursion is
// large, but resting baselines vary — confirm on 5+ live attempts.
const BLINK_CLOSED = 0.40;
const BLINK_OPEN = 0.30;
const MOUTH_OPEN = 0.30;
const MOUTH_CLOSED = 0.20;

const FACE_DETECTION = NativeModules.FaceDetectionModule as
  | { detectBlink?: (base64: string) => Promise<BlinkProbe> }
  | undefined;

// Fix-plan.md P3.13: a hung native call used to stall the whole burst.
function withProbeTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('detectBlink timed out')), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

export async function assessBlinkBurst(uris: string[]): Promise<BlinkBurstResult> {
  return assessLivenessBurst(uris, 'blink');
}

export async function assessLivenessBurst(
  uris: string[],
  challenge: LivenessChallenge
): Promise<BlinkBurstResult> {
  const failOpen = (): BlinkBurstResult => ({
    available: false,
    faceFound: false,
    blinked: false,
    blinkScores: [],
    challenge,
  });
  if (!FACE_DETECTION?.detectBlink || uris.length === 0) {
    console.warn('FACE LIVENESS: native detectBlink unavailable — fail-open');
    return failOpen();
  }
  const leftScores: number[] = [];
  const rightScores: number[] = [];
  const jawScores: number[] = [];
  let faceFound = false;
  for (const uri of uris) {
    try {
      const base64 = await FileSystem.readAsStringAsync(toFileUri(uri), {
        encoding: FileSystem.EncodingType.Base64,
      });
      const probe: BlinkProbe = await withProbeTimeout(
        FACE_DETECTION.detectBlink(base64),
        10000
      );
      faceFound = faceFound || probe.faceFound;
      leftScores.push(probe.blinkLeft ?? 0);
      rightScores.push(probe.blinkRight ?? 0);
      jawScores.push(probe.jawOpen ?? 0);
    } catch (error) {
      console.warn('Liveness probe failed for one burst frame:', error);
    }
  }
  // Genuine blink across the burst, per-FRAME both-eyes (fix-plan.md P3.13):
  // combined[i] = min(left, right) — a wink (one eye open) vetoes "closed",
  // where the old max() let it pass. A static print sits at one value
  // throughout and never traverses. Ordering: require an OPEN frame AFTER
  // the first closed frame (eyelids reopen in ~200ms; a monotonic lighting
  // drift open→closed never reopens). Floor is 2 successful frames — one
  // frame can never prove a transition.
  // Fail-open rule: if NO probe succeeded (old native build, missing
  // face_landmarker.task, camera hiccup), liveness is unavailable — never
  // lock students out for infrastructure. Only successful probes with no
  // blink transition count as a genuine liveness failure.
  if (leftScores.length === 0) {
    console.warn('FACE LIVENESS: no probe succeeded — fail-open');
    return { available: false, faceFound: false, blinked: false, blinkScores: [], challenge };
  }
  if (challenge === 'mouth') {
    // Mouth traversal: jaw must show clear motion past MOUTH_OPEN.
    // Accepts opening from closed, closing from open, or open-then-shut.
    // Static prints sit at one value throughout (delta < 0.10).
    const hasOpen = jawScores.some((v) => v >= MOUTH_OPEN);
    const hasClosed = jawScores.some((v) => v <= MOUTH_CLOSED);
    const jawDelta = (Math.max(...jawScores) - Math.min(...jawScores));
    const passed = faceFound && jawScores.length >= 2 && hasOpen && (hasClosed || jawDelta >= 0.15);
    return { available: true, faceFound, blinked: passed, blinkScores: jawScores, challenge };
  }
  const combined = leftScores.map((l, i) => Math.min(l, rightScores[i] ?? 0));
  const firstClosed = combined.findIndex((v) => v >= BLINK_CLOSED);
  const reopened =
    firstClosed >= 0 && combined.slice(firstClosed + 1).some((v) => v <= BLINK_OPEN);
  const closedAfterOpen =
    firstClosed > 0 && combined.slice(0, firstClosed).some((v) => v <= BLINK_OPEN);
  const blinked = faceFound && combined.length >= 2 && (reopened || closedAfterOpen);
  return { available: true, faceFound, blinked, blinkScores: combined, challenge };
}
