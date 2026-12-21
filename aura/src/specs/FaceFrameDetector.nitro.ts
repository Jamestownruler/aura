import type { HybridObject } from 'react-native-nitro-modules'
import type { Frame } from 'react-native-vision-camera/lib/specs/instances/Frame.nitro'
import type { DetectionBox } from './DetectionBox'

/**
 * Live per-frame face detector (MediaPipe BlazeFace).
 *
 * Runs inside a VisionCamera `useFrameOutput` worklet and returns the
 * dominant face's normalized bounding box + face count, or `null` when
 * nothing was detected this frame.
 */
export interface FaceFrameDetector extends HybridObject<{ ios: 'swift'; android: 'kotlin' }> {
  /**
   * Detect faces in the given camera frame.
   * The returned box is normalized (0..1) relative to the upright,
   * display-oriented frame.
   */
  detect(frame: Frame): DetectionBox | null
}