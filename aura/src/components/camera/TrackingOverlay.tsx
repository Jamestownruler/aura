import Animated, { useAnimatedStyle, withTiming } from 'react-native-reanimated';
import { StyleSheet } from 'react-native';
import type { LiveTracking } from '../../hooks/useLiveTracking';

/**
 * Live goldilocks ring + spotlight: follows the detected face/hand at 60fps
 * via shared values (no React re-renders). Amber while tracking, green when
 * locked, dim white while searching. On lock, the area OUTSIDE the detection
 * box turns white (the "crop" moment); while searching it is dark stage dim.
 */
export function TrackingOverlay({ live }: { live: LiveTracking }) {
  const ring = useAnimatedStyle(() => {
    const pad = live.width.value * 0.18; // ring slightly larger than box
    const color =
      live.status.value === 2 ? '#16A34A' : live.status.value === 1 ? '#D97706' : 'rgba(255,255,255,0.45)';
    return {
      left: Math.max((live.x.value - pad) * live.containerW.value, 4),
      top: Math.max((live.y.value - pad) * live.containerH.value, 4),
      width: (live.width.value + pad * 2) * live.containerW.value,
      height: (live.height.value + pad * 2) * live.containerH.value,
      borderColor: color,
      shadowColor: color,
      opacity: live.count.value <= 0 ? 0 : 1,
    };
  });

  // Box edges in container px (same pad as the ring so the clear window
  // matches what the ring encircles). MUST be a worklet: every caller runs
  // on the UI runtime, and plain JS functions are unreachable from there
  // (worklets ≥0.10 hard-crash otherwise — seen live 2026-09-07).
  const box = () => {
    'worklet';
    const pad = live.width.value * 0.18;
    const left = Math.max((live.x.value - pad) * live.containerW.value, 4);
    const top = Math.max((live.y.value - pad) * live.containerH.value, 4);
    const width = Math.min((live.width.value + pad * 2) * live.containerW.value, live.containerW.value - left);
    const height = Math.min((live.height.value + pad * 2) * live.containerH.value, live.containerH.value - top);
    return { left, top, width, height };
  };

  // Spotlight fill: dark stage dim while searching, white crop on lock.
  const dimStyle = useAnimatedStyle(() => ({
    backgroundColor: withTiming(
      live.status.value === 2 ? 'rgba(255,255,255,0.9)' : 'rgba(11,11,18,0.32)',
      { duration: 180 }
    ),
    opacity: withTiming(live.count.value > 0 ? 1 : 0, { duration: 200 }),
  }));

  const topBand = useAnimatedStyle(() => {
    const b = box();
    return { left: 0, top: 0, width: '100%', height: Math.max(b.top, 0) };
  });
  const bottomBand = useAnimatedStyle(() => {
    const b = box();
    return { left: 0, top: b.top + b.height, width: '100%', height: Math.max(live.containerH.value - b.top - b.height, 0) };
  });
  const leftBand = useAnimatedStyle(() => {
    const b = box();
    return { left: 0, top: b.top, width: Math.max(b.left, 0), height: b.height };
  });
  const rightBand = useAnimatedStyle(() => {
    const b = box();
    return {
      left: b.left + b.width,
      top: b.top,
      width: Math.max(live.containerW.value - b.left - b.width, 0),
      height: b.height,
    };
  });

  const cornerTL = useAnimatedStyle(() => {
    const b = box();
    return { left: b.left, top: b.top };
  });
  const cornerTR = useAnimatedStyle(() => {
    const b = box();
    return { left: b.left + b.width - CORNER, top: b.top };
  });
  const cornerBL = useAnimatedStyle(() => {
    const b = box();
    return { left: b.left, top: b.top + b.height - CORNER };
  });
  const cornerBR = useAnimatedStyle(() => {
    const b = box();
    return { left: b.left + b.width - CORNER, top: b.top + b.height - CORNER };
  });

  return (
    <>
      <Animated.View pointerEvents="none" style={[styles.band, dimStyle, topBand]} />
      <Animated.View pointerEvents="none" style={[styles.band, dimStyle, bottomBand]} />
      <Animated.View pointerEvents="none" style={[styles.band, dimStyle, leftBand]} />
      <Animated.View pointerEvents="none" style={[styles.band, dimStyle, rightBand]} />
      {/* rounded inner corners: dim pieces with a single rounded corner carve
          the square window corners into 22px arcs */}
      <Animated.View pointerEvents="none" style={[styles.band, dimStyle, styles.cornerTL, cornerTL]} />
      <Animated.View pointerEvents="none" style={[styles.band, dimStyle, styles.cornerTR, cornerTR]} />
      <Animated.View pointerEvents="none" style={[styles.band, dimStyle, styles.cornerBL, cornerBL]} />
      <Animated.View pointerEvents="none" style={[styles.band, dimStyle, styles.cornerBR, cornerBR]} />
      <Animated.View pointerEvents="none" style={[styles.ring, ring]} />
    </>
  );
}

const CORNER = 22;

const styles = StyleSheet.create({
  ring: {
    position: 'absolute',
    borderWidth: 3,
    borderRadius: 22,
    shadowOpacity: 0.8,
    shadowOffset: { width: 0, height: 0 },
    shadowRadius: 12,
    elevation: 0,
  },
  band: {
    position: 'absolute',
  },
  cornerTL: {
    width: CORNER,
    height: CORNER,
    borderTopLeftRadius: CORNER,
  },
  cornerTR: {
    width: CORNER,
    height: CORNER,
    borderTopRightRadius: CORNER,
  },
  cornerBL: {
    width: CORNER,
    height: CORNER,
    borderBottomLeftRadius: CORNER,
  },
  cornerBR: {
    width: CORNER,
    height: CORNER,
    borderBottomRightRadius: CORNER,
  },
});
