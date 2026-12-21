/**
 * A normalized detection bounding box in frame coordinates (0..1).
 * `count` lets the JS goldilocks policy reject multi-target frames.
 */
export interface DetectionBox {
  x: number
  y: number
  width: number
  height: number
  count: number
}