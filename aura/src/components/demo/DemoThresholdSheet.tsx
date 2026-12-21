import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BIOMETRIC_THRESHOLDS } from '../../config/biometricThresholds';
import type { AppPalette } from '../../constants/theme';
import { useAppColors } from '../../theme/ThemeContext';
import type { RidgeFusionMode } from '../../features/biometrics/palm/palmMatcher';
import { haptic } from '../../utils/haptics';

export const DEMO_FACE_RANGE = { min: 0.5, max: 0.95 } as const;
// Fix-plan.md P0.4: min was 0.15 — below PALM_RETRY_FLOOR (0.25) and
// PALM_UNKNOWN (0.35), which inverted the fusion band and the stranger gate.
// Floor 0.35 keeps any settable bar above both.
export const DEMO_PALM_RANGE = { min: 0.35, max: 0.8 } as const;

export function snapCosine(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value * 100) / 100));
}

export function demoThresholdsDirty(faceMatch: number, palmMatch: number): boolean {
  return (
    snapCosine(faceMatch, DEMO_FACE_RANGE.min, DEMO_FACE_RANGE.max) !== BIOMETRIC_THRESHOLDS.FACE_MATCH
    || snapCosine(palmMatch, DEMO_PALM_RANGE.min, DEMO_PALM_RANGE.max) !== BIOMETRIC_THRESHOLDS.PALM_MATCH
  );
}

interface DemoThresholdSheetProps {
  visible: boolean;
  faceMatch: number;
  palmMatch: number;
  onChangeFace: (value: number) => void;
  onChangePalm: (value: number) => void;
  /** 1.7-2 ridge fusion: 'demo' = accept-only booster, 'general' = two-way. */
  ridgeMode: RidgeFusionMode;
  onChangeRidgeMode: (value: RidgeFusionMode) => void;
  /** 1.7-2 on-screen green ridge debug view. */
  ridgeView: boolean;
  onChangeRidgeView: (value: boolean) => void;
  onReset: () => void;
  onClose: () => void;
}

export function DemoThresholdSheet({
  visible,
  faceMatch,
  palmMatch,
  onChangeFace,
  onChangePalm,
  ridgeMode,
  onChangeRidgeMode,
  ridgeView,
  onChangeRidgeView,
  onReset,
  onClose,
}: DemoThresholdSheetProps) {
  const colors = useAppColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const dirty = demoThresholdsDirty(faceMatch, palmMatch);
  const insets = useSafeAreaInsets();

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close demo thresholds"/>
        <View style={[styles.sheet, { paddingBottom: 20 + insets.bottom }]}>
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.sheetScroll}>
          <View style={styles.handle}/>
          <Text style={styles.kicker}>DEMO</Text>
          <Text style={styles.title}>Demo thresholds</Text>
          <Text style={styles.lede}>
            Lower bars accept more easily. Student records never change.
          </Text>

          <CosineSlider
            label="Face"
            value={faceMatch}
            min={DEMO_FACE_RANGE.min}
            max={DEMO_FACE_RANGE.max}
            calibrated={BIOMETRIC_THRESHOLDS.FACE_MATCH}
            onChange={onChangeFace}
          />
          <CosineSlider
            label="Palm"
            value={palmMatch}
            min={DEMO_PALM_RANGE.min}
            max={DEMO_PALM_RANGE.max}
            calibrated={BIOMETRIC_THRESHOLDS.PALM_MATCH}
            onChange={onChangePalm}
          />

          <View style={styles.ridgeBlock}>
            <Text style={styles.ridgeKicker}>PALM SECOND OPINION</Text>
            <View style={styles.ridgeRow}>
              <View style={styles.ridgeInfo}>
                <Text style={styles.ridgeLabel}>Fusion mode</Text>
                <Text style={styles.ridgeHint}>
                  Demo mode: palm ridges can only confirm a match. General
                  mode: they can also reject one.
                </Text>
              </View>
              <View style={styles.ridgeSeg}>
                <Pressable
                  onPress={() => { haptic.select(); onChangeRidgeMode('demo'); }}
                  style={[styles.ridgeSegBtn, ridgeMode === 'demo' && styles.ridgeSegBtnOn]}
                  accessibilityLabel="Ridge fusion demo mode"
                >
                  <Text style={[styles.ridgeSegText, ridgeMode === 'demo' && styles.ridgeSegTextOn]}>
                    Demo
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => { haptic.select(); onChangeRidgeMode('general'); }}
                  style={[styles.ridgeSegBtn, ridgeMode === 'general' && styles.ridgeSegBtnOn]}
                  accessibilityLabel="Ridge fusion general mode"
                >
                  <Text style={[styles.ridgeSegText, ridgeMode === 'general' && styles.ridgeSegTextOn]}>
                    General
                  </Text>
                </Pressable>
              </View>
            </View>
            <Pressable
              onPress={() => { haptic.select(); onChangeRidgeView(!ridgeView); }}
              style={styles.ridgeRow}
              accessibilityLabel="Toggle ridge debug view"
            >
              <View style={styles.ridgeInfo}>
                <Text style={styles.ridgeLabel}>Ridge view</Text>
                <Text style={styles.ridgeHint}>
                  Show the green ridge picture from the last close call.
                </Text>
              </View>
              <View style={[styles.ridgeSwitch, ridgeView && styles.ridgeSwitchOn]}>
                <View style={[styles.ridgeKnob, ridgeView && styles.ridgeKnobOn]} />
              </View>
            </Pressable>
          </View>

          <Pressable
            onPress={() => { haptic.select(); onReset(); }}
            disabled={!dirty}
            style={[styles.reset, !dirty && styles.resetDisabled]}
            accessibilityLabel="Reset thresholds to defaults"
            accessibilityRole="button"
            accessibilityState={{ disabled: !dirty }}
          >
            <Text style={[styles.resetText, !dirty && styles.resetTextDisabled]}>
              Reset to defaults
            </Text>
          </Pressable>
          <Pressable
            onPress={() => { haptic.select(); onClose(); }}
            style={[styles.reset, styles.done]}
            accessibilityLabel="Close demo thresholds"
            accessibilityRole="button"
          >
            <Text style={[styles.resetText, styles.doneText]}>Done</Text>
          </Pressable>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function CosineSlider({
  label,
  value,
  min,
  max,
  calibrated,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  calibrated: number;
  onChange: (value: number) => void;
}) {
  const colors = useAppColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const trackRef = useRef<View>(null);
  const [trackW, setTrackW] = useState(1);
  const originXRef = useRef(0);
  const widthRef = useRef(1);
  const onChangeRef = useRef(onChange);
  const rangeRef = useRef({ min, max });
  // Latest-prop sync after render — never during it (react-hooks/refs).
  useEffect(() => {
    onChangeRef.current = onChange;
    rangeRef.current = { min, max };
  });

  const measureTrack = () => {
    trackRef.current?.measureInWindow((x, _y, width) => {
      if (width > 0) {
        originXRef.current = x;
        widthRef.current = width;
        setTrackW(width);
      }
    });
  };

  const applyPageX = (pageX: number) => {
    const { min: lo, max: hi } = rangeRef.current;
    const width = widthRef.current || 1;
    const ratio = Math.min(1, Math.max(0, (pageX - originXRef.current) / width));
    onChangeRef.current(snapCosine(lo + ratio * (hi - lo), lo, hi));
  };

  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (event) => {
          haptic.select();
          const pageX = event.nativeEvent.pageX;
          trackRef.current?.measureInWindow((x, _y, width) => {
            if (width > 0) {
              originXRef.current = x;
              widthRef.current = width;
              setTrackW(width);
            }
            applyPageX(pageX);
          });
        },
        onPanResponderMove: (event) => {
          applyPageX(event.nativeEvent.pageX);
        },
      }),
    []
  );

  const span = max - min;
  const ratio = span <= 0 ? 0 : (value - min) / span;
  const calibratedRatio = span <= 0 ? 0 : (calibrated - min) / span;
  const thumbLeft = ratio * trackW - 12;
  const tickLeft = calibratedRatio * trackW - 1;

  return (
    <View style={styles.sliderBlock}>
      <View style={styles.sliderHeader}>
        <Text style={styles.sliderLabel}>{label}</Text>
        <Text style={styles.sliderValue}>{value.toFixed(2)}</Text>
      </View>
      <View
        ref={trackRef}
        style={styles.trackHit}
        onLayout={measureTrack}
        {...pan.panHandlers}
      >
        <View style={styles.track} pointerEvents="none">
          <View style={[styles.fill, { width: Math.max(0, ratio * trackW) }]}/>
          <View style={[styles.calibratedTick, { left: tickLeft }]}/>
          <View style={[styles.thumb, { left: thumbLeft }]}/>
        </View>
      </View>
      <View style={styles.axis}>
        <Text style={styles.axisLabel}>easier {min.toFixed(2)}</Text>
        <Text style={styles.axisHint}>default {calibrated.toFixed(2)}</Text>
        <Text style={styles.axisLabel}>{max.toFixed(2)} harder</Text>
      </View>
    </View>
  );
}

const makeStyles = (c: AppPalette) => StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(11, 11, 18, 0.45)',
  },
  sheet: {
    backgroundColor: c.surface,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 28,
    maxHeight: '86%',
  },
  sheetScroll: {
    paddingBottom: 4,
  },
  handle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: c.hairline,
    marginBottom: 16,
  },
  kicker: {
    color: c.late,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.4,
  },
  title: {
    color: c.text,
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: -0.4,
    marginTop: 4,
  },
  lede: {
    color: c.textSecondary,
    fontSize: 13,
    lineHeight: 18,
    marginTop: 8,
    marginBottom: 20,
  },
  sliderBlock: {
    marginBottom: 20,
  },
  sliderHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  sliderLabel: {
    color: c.text,
    fontSize: 15,
    fontWeight: '700',
  },
  sliderValue: {
    color: c.primary,
    fontFamily: 'JetBrains Mono Bold',
    fontSize: 18,
  },
  trackHit: {
    height: 36,
    justifyContent: 'center',
  },
  track: {
    height: 8,
    borderRadius: 4,
    backgroundColor: c.hairline,
    overflow: 'visible',
  },
  fill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: 4,
    backgroundColor: c.primary,
  },
  calibratedTick: {
    position: 'absolute',
    top: -4,
    width: 2,
    height: 16,
    backgroundColor: c.text,
    opacity: 0.45,
  },
  thumb: {
    position: 'absolute',
    top: -8,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: c.surface,
    borderWidth: 3,
    borderColor: c.primary,
  },
  axis: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 8,
  },
  axisLabel: {
    color: c.textSecondary,
    fontSize: 11,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  axisHint: {
    color: c.textSecondary,
    fontSize: 11,
  },
  reset: {
    height: 48,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.hairline,
    marginTop: 12,
  },
  done: {
    backgroundColor: c.primary,
  },
  resetDisabled: {
    opacity: 0.45,
  },
  resetText: {
    color: c.text,
    fontSize: 15,
    fontWeight: '700',
  },
  resetTextDisabled: {
    color: c.textSecondary,
  },
  doneText: {
    color: '#FFFFFF',
  },
  ridgeBlock: {
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: c.hairline,
  },
  ridgeKicker: {
    color: c.success,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.5,
    marginBottom: 8,
  },
  ridgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
  },
  ridgeInfo: {
    flex: 1,
    paddingRight: 12,
  },
  ridgeLabel: {
    color: c.text,
    fontSize: 14,
    fontWeight: '600',
  },
  ridgeHint: {
    color: c.textSecondary,
    fontSize: 11,
    marginTop: 2,
  },
  ridgeSeg: {
    flexDirection: 'row',
    backgroundColor: c.hairline,
    borderRadius: 10,
    padding: 2,
  },
  ridgeSegBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  ridgeSegBtnOn: {
    backgroundColor: c.success,
  },
  ridgeSegText: {
    color: c.textSecondary,
    fontSize: 12,
    fontWeight: '700',
  },
  ridgeSegTextOn: {
    color: '#FFFFFF',
  },
  ridgeSwitch: {
    width: 46,
    height: 26,
    borderRadius: 13,
    backgroundColor: c.hairline,
    padding: 2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  ridgeSwitchOn: {
    backgroundColor: c.success,
    justifyContent: 'flex-end',
  },
  ridgeKnob: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#FFFFFF',
  },
  ridgeKnobOn: {
    backgroundColor: '#FFFFFF',
  },
  });
