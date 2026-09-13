import { DetectedFace } from './faceDetectionBridge';

export type FaceGoldilocksStatus =
  | 'OPTIMAL'
  | 'NO_FACE'
  | 'MULTIPLE_FACES'
  | 'TOO_FAR'
  | 'TOO_CLOSE'
  | 'OFF_CENTER';

export interface FaceGoldilocksResult {
  ok: boolean;
  status: FaceGoldilocksStatus;
  message: string;
}

/**
 * Goldilocks zone policy for face captures.
 *
 * The whole-image FaceNet pipeline is only reliable when the photo
 * composition resembles enrollment photos: one person, reasonably
 * framed. These gates enforce that before any embedding is computed.
 *
 * Areas are fractions of the captured frame; a well-framed selfie at
 * arm's length typically has a face box of ~10-30% of the frame.
 */
export const FACE_GOLDILOCKS = {
  /** Min fraction of frame the face box should cover */
  MIN_FACE_AREA: 0.05,
  /** Max fraction of frame the face box may cover */
  MAX_FACE_AREA: 0.5,
  /** Allowed horizontal band for the face-box center (fraction of width) */
  CENTER_X_MIN: 0.2,
  CENTER_X_MAX: 0.8,
  /** Allowed vertical band for the face-box center (fraction of height) */
  CENTER_Y_MIN: 0.1,
  CENTER_Y_MAX: 0.9,
} as const;

export const evaluateFaceGoldilocks = (faces: DetectedFace[]): FaceGoldilocksResult => {
  if (faces.length === 0) {
    return {
      ok: false,
      status: 'NO_FACE',
      message: 'No face detected — make sure your face is visible and well lit.',
    };
  }

  if (faces.length > 1) {
    return {
      ok: false,
      status: 'MULTIPLE_FACES',
      message: 'Multiple faces detected — check in one person at a time.',
    };
  }

  const face = faces[0];
  const area = face.width * face.height;
  const centerX = face.xMin + face.width / 2;
  const centerY = face.yMin + face.height / 2;

  if (area < FACE_GOLDILOCKS.MIN_FACE_AREA) {
    return {
      ok: false,
      status: 'TOO_FAR',
      message: 'Face is too small — move closer to the camera.',
    };
  }

  if (area > FACE_GOLDILOCKS.MAX_FACE_AREA) {
    return {
      ok: false,
      status: 'TOO_CLOSE',
      message: 'Face is too close — move back a little.',
    };
  }

  if (
    centerX < FACE_GOLDILOCKS.CENTER_X_MIN ||
    centerX > FACE_GOLDILOCKS.CENTER_X_MAX ||
    centerY < FACE_GOLDILOCKS.CENTER_Y_MIN ||
    centerY > FACE_GOLDILOCKS.CENTER_Y_MAX
  ) {
    return {
      ok: false,
      status: 'OFF_CENTER',
      message: 'Face is off-center — position yourself inside the guide.',
    };
  }

  return {
    ok: true,
    status: 'OPTIMAL',
    message: `Face detected (${(area * 100).toFixed(0)}% of frame).`,
  };
};
