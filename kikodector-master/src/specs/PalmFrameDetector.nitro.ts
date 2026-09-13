import type { HybridObject } from 'react-native-nitro-modules'
import type { Frame } from 'react-native-vision-camera/lib/specs/instances/Frame.nitro'
import type { DetectionBox } from './DetectionBox'

/**
 * Live per-frame palm detector (MediaPipe Hand Landmarker).
 *
 * Runs inside a VisionCamera `useFrameOutput` worklet and returns the
 * dominant hand's normalized bounding box + hand count, or `null` when
 * nothing was detected this frame.
 */
export interface PalmFrameDetector extends HybridObject<{ ios: 'swift'; android: 'kotlin' }> {
  /**
   * Detect hands in the given camera frame.
   * The returned box is normalized (0..1) relative to the upright,
   * display-oriented frame.
   */
  detect(frame: Frame): DetectionBox | null
}