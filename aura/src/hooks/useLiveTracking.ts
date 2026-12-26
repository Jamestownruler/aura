import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useFrameOutput } from 'react-native-vision-camera';
import {
  runOnJS,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';
import { NitroModules } from 'react-native-nitro-modules';
import type { Frame } from 'react-native-vision-camera/lib/specs/instances/Frame.nitro';
import type { FaceFrameDetector } from '../specs/FaceFrameDetector.nitro';
import type { PalmFrameDetector } from '../specs/PalmFrameDetector.nitro';
import { haptic } from '../utils/haptics';

/**
 * Live goldilocks tracking over camera frames.
 *
 * A Nitro hybrid object (PalmFrameDetector / FaceFrameDetector) runs
 * MediaPipe per-frame; this hook evaluates the goldilocks policy in the
 * worklet, drives shared values for the 60fps overlay, and fires
 * auto-capture after N consecutive in-zone frames.
 *
 * Everything runs on the worklet thread — zero React re-renders per frame.
 */

export type LiveStatus = 0 | 1 | 2; // 0 searching, 1 tracking, 2 locked

const GOOD_FRAMES_TO_CAPTURE = 10; // ~0.7s at 15fps
// Inter-frame steadiness (palm): the normalized box may drift at most 4% of
// frame per ~60ms detection and resize at most 5% of frame. A sweeping hand
// fails the gate instead of locking lock-then-blur; the configured
// good-frame window must still accumulate consecutively once steady.
const MAX_CENTER_STEP = 0.04;
const MAX_SIZE_STEP = 0.05;

export interface LiveTracking {
  /** Normalized box of the dominant face/hand. */
  x: SharedValue<number>;
  y: SharedValue<number>;
  width: SharedValue<number>;
  height: SharedValue<number>;
  /** Detection count this frame (for MULTIPLE_FACES). */
  count: SharedValue<number>;
  /** 0 searching, 1 tracking, 2 locked. */
  status: SharedValue<LiveStatus>;
  /** Container pixel size — set by the overlay via onLayout. */
  containerW: SharedValue<number>;
  containerH: SharedValue<number>;
  /** 0..1 lock progress (goodFrames/needed) for the kiosk meter. */
  progress: SharedValue<number>;
  /** VisionCamera v5 frame output, passed to the Camera via `outputs`. */
  frameOutput: ReturnType<typeof useFrameOutput>;
  /** Pause tracking (during capture/processing). */
  setPaused: (v: boolean) => void;
  /** Reset the stable-frame counter (after capture). */
  reset: () => void;
}

const DETECTOR_HYBRID_NAME = {
  detectFaceFrame: 'FaceFrameDetector',
  detectHandFrame: 'PalmFrameDetector',
} as const;

export function useLiveTracking(opts: {
  pluginName: 'detectFaceFrame' | 'detectHandFrame';
  paused: SharedValue<boolean>;
  onStable: () => void;
  onStatusChange?: (status: LiveStatus) => void;
  minArea?: number;
  maxArea?: number;
  goodFramesToCapture?: number;
  /** Require frame-to-frame center/size steadiness before counting good frames. */
  requireSteady?: boolean;
}): LiveTracking {
  const x = useSharedValue(0.35);
  const y = useSharedValue(0.3);
  const width = useSharedValue(0.3);
  const height = useSharedValue(0.3);
  const count = useSharedValue(0);
  const status = useSharedValue<LiveStatus>(0);
  const containerW = useSharedValue(1);
  const containerH = useSharedValue(1);
  const goodFrames = useSharedValue(0);
  const fired = useSharedValue(false);
  const progress = useSharedValue(0);
  const prevCx = useSharedValue(0);
  const prevCy = useSharedValue(0);
  const prevW = useSharedValue(0);
  const prevH = useSharedValue(0);
  const hasPrev = useSharedValue(0);

  // Shared values stay out of hook deps (the immutability rule forbids
  // modifying hook arguments), so they are bundled behind a stable ref.
  // Their identity never changes, so capturing the bundle once is safe.
  const liveRef = useRef({
    x,
    y,
    width,
    height,
    count,
    status,
    goodFrames,
    fired,
    progress,
    prevCx,
    prevCy,
    prevW,
    prevH,
    hasPrev,
    paused: opts.paused,
  });

  const minArea = opts.minArea ?? 0.05;
  const maxArea = opts.maxArea ?? 0.55;
  const framesNeeded = opts.goodFramesToCapture ?? GOOD_FRAMES_TO_CAPTURE;
  const requireSteady = opts.requireSteady ?? false;

  // stable refs for worklet callbacks
  const stableRef = useRef(opts.onStable);
  const statusRef = useRef(opts.onStatusChange);
  useEffect(() => {
    stableRef.current = opts.onStable;
    statusRef.current = opts.onStatusChange;
  }, [opts.onStable, opts.onStatusChange]);

  const fireStable = useCallback(() => {
    haptic.lockOn();
    stableRef.current();
  }, []);
  const fireStatus = useCallback((s: number) => {
    statusRef.current?.(s as LiveStatus);
  }, []);

  // Nitro hybrid object — created on the JS thread, then used synchronously
  // inside the frame worklet below.
  const detector = useMemo(() => {
    return NitroModules.createHybridObject<
      PalmFrameDetector | FaceFrameDetector
    >(DETECTOR_HYBRID_NAME[opts.pluginName]);
  }, [opts.pluginName]);

  const onFrame = useCallback(
    (frame: Frame) => {
      'worklet';
      const L = liveRef.current;
      if (L.paused.value) {
        L.goodFrames.value = 0;
        L.progress.value = 0;
        L.hasPrev.value = 0;
        frame.dispose();
        return;
      }

      const res = detector.detect(frame);
      frame.dispose();
      if (res == null) return;

      L.count.value = res.count;
      if (res.count <= 0) {
        L.goodFrames.value = Math.max(0, L.goodFrames.value - 1);
        L.progress.value = Math.min(L.goodFrames.value / framesNeeded, 1);
        L.hasPrev.value = 0;
        if (L.goodFrames.value === 0 && L.status.value !== 0) {
          L.status.value = 0;
          L.fired.value = false;
          runOnJS(fireStatus)(0);
        }
        return;
      }

      L.x.value = res.x;
      L.y.value = res.y;
      L.width.value = res.width;
      L.height.value = res.height;

      // Goldilocks geometry — same policy as the post-capture gates.
      const area = res.width * res.height;
      const cx = res.x + res.width / 2;
      const cy = res.y + res.height / 2;
      let steady = true;
      if (requireSteady) {
        if (L.hasPrev.value === 1) {
          const dCx = Math.abs(cx - L.prevCx.value);
          const dCy = Math.abs(cy - L.prevCy.value);
          const dW = Math.abs(res.width - L.prevW.value);
          const dH = Math.abs(res.height - L.prevH.value);
          steady = dCx <= MAX_CENTER_STEP && dCy <= MAX_CENTER_STEP
            && dW <= MAX_SIZE_STEP && dH <= MAX_SIZE_STEP;
        } else {
          steady = false; // first detection establishes the reference
        }
        L.prevCx.value = cx;
        L.prevCy.value = cy;
        L.prevW.value = res.width;
        L.prevH.value = res.height;
        L.hasPrev.value = 1;
      }
      const inSize = area >= minArea && area <= maxArea;
      const inCenter = cx >= 0.2 && cx <= 0.8 && cy >= 0.1 && cy <= 0.9;
      const single = res.count === 1;

      const ok = inSize && inCenter && single && steady;
      if (!ok) {
        L.goodFrames.value = Math.max(0, L.goodFrames.value - 1);
        L.progress.value = Math.min(L.goodFrames.value / framesNeeded, 1);
        if (L.status.value !== 1) {
          L.status.value = 1;
          L.fired.value = false;
          runOnJS(fireStatus)(1);
        }
        return;
      }

      L.goodFrames.value += 1;
      L.progress.value = Math.min(L.goodFrames.value / framesNeeded, 1);
      if (L.status.value !== 2) {
        L.status.value = 2;
        runOnJS(fireStatus)(2);
      }
      if (L.goodFrames.value >= framesNeeded && !L.fired.value) {
        L.fired.value = true;
        L.goodFrames.value = 0;
        L.progress.value = 0;
        runOnJS(fireStable)();
      }
    },
    [liveRef, detector, minArea, maxArea, framesNeeded, requireSteady, fireStable, fireStatus]
  );

  const onFrameDropped = useCallback(() => {
    'worklet';
    // A dropped frame is a gap in the steadiness window; restart the
    // reference so drift across the gap can't count as continuous motion.
    liveRef.current.hasPrev.value = 0;
  }, [liveRef]);

  const frameOutput = useFrameOutput({
    pixelFormat: 'yuv',
    onFrame,
    onFrameDropped,
  });

  const setPaused = useCallback((v: boolean) => {
    const L = liveRef.current;
    L.paused.value = v;
    if (v) {
      L.goodFrames.value = 0;
        L.progress.value = 0;
      L.fired.value = false;
      L.hasPrev.value = 0;
    }
  }, []);

  const reset = useCallback(() => {
    const L = liveRef.current;
    L.goodFrames.value = 0;
        L.progress.value = 0;
    L.fired.value = false;
    L.hasPrev.value = 0;
  }, []);

  return {
    x,
    y,
    width,
    height,
    count,
    status,
    containerW,
    containerH,
    progress,
    frameOutput,
    setPaused,
    reset,
  };
}