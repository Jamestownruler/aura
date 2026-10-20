import { AlertCircle, ShieldAlert, X } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import Reanimated, { ZoomIn } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { AppPalette } from '../constants/theme';
import { useAppColors, useThemeMode } from '../theme/ThemeContext';
import { Brand } from '../components/ui/Brand';
import { CheckInMethod } from '../types/attendance';

// Contactless flow: after a rejection the kiosk returns to home on its own
// (longer dwell than success so the reason is readable). Try Again still
// works instantly.
const AUTO_RETURN_SECONDS = 6;

interface ErrorScreenProps {
  biometric: CheckInMethod;
  onRetry: () => void;
  /** Auto-return destination (home) when the student walks away. */
  onAutoReturn: () => void;
  matchScore?: number;
  matchBar?: number;
  /**
   * Why this attempt failed, when the reason is worth telling the student.
   * Face/palm rejections have no useful reason to give (the answer is "try
   * again, better"); a QR rejection does — "that code is for another student"
   * is actionable, and leaving it out sends them round the loop again.
   */
  message?: string;
}

export function ErrorScreen({ biometric, onRetry, onAutoReturn, matchScore, matchBar, message }: ErrorScreenProps) {
  const colors = useAppColors();
  const { mode } = useThemeMode();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const color = colors.danger;
  const circleBackground = 'rgba(220, 38, 38, 0.12)';
  const [secondsLeft, setSecondsLeft] = useState(AUTO_RETURN_SECONDS);
  // Smooth depleting bar synced to the countdown (JS-driven; 6s window).
  const barProgress = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    Animated.timing(barProgress, {
      toValue: 0,
      duration: AUTO_RETURN_SECONDS * 1000,
      useNativeDriver: false,
    }).start();
  }, [barProgress]);
  // Ref for the same reason as SuccessScreen: index's 1s clock re-creates
  // this prop every tick; effect deps on it would stall the countdown.
  const onAutoReturnRef = useRef(onAutoReturn);
  // Latest-ref sync after render — never during it (react-hooks/refs).
  useEffect(() => {
    onAutoReturnRef.current = onAutoReturn;
  });

  useEffect(() => {
    if (secondsLeft <= 0) {
      onAutoReturnRef.current();
      return;
    }
    const t = setTimeout(() => setSecondsLeft((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [secondsLeft]);

  return (
    <SafeAreaView style={styles.plainScreen}>
      <View style={styles.errorTop}>
        <Brand scheme={mode === 'dark' ? 'aurora' : 'light'}/>
        <ShieldAlert size={21} color={color} strokeWidth={1.75}/>
      </View>
      <View style={styles.errorBody}>
        <Reanimated.View entering={ZoomIn.duration(420)} style={[styles.errorCircle, { backgroundColor: circleBackground }]}>
          <AlertCircle size={52} color={color} strokeWidth={1.75}/>
          <View style={styles.sparkle}>
            <X size={17} color={color} strokeWidth={1.75}/>
          </View>
        </Reanimated.View>
        <Text style={styles.errorEyebrow}>
          {biometric === 'qr' || biometric === 'pin' ? 'Not verified' : 'Not recognized'}
        </Text>
        <Text style={styles.errorTitle}>
          {biometric === 'qr'
            ? 'That code did not verify.'
            : biometric === 'pin'
              ? 'That number did not verify.'
              : 'We could not match that scan.'}
        </Text>
        <Text style={styles.errorSubtitle}>
          {message
            ? message
            : biometric === 'face'
              ? "Face the camera in good light and try again."
              : biometric === 'palm'
                ? "Hold your palm steady in good light and try again."
                : biometric === 'pin'
                  ? "Read the number on your phone again. It changes every minute."
                  : "Ask your phone for a fresh code and scan it again."}
        </Text>
        <View style={styles.errorCard}>
          <View style={styles.tipIcon}>
            <AlertCircle size={20} color={color} strokeWidth={1.75}/>
          </View>
          <View style={styles.tipCopy}>
            <Text style={styles.tipTitle}>Tips for a better scan</Text>
            <Text style={styles.tipText}>
              {biometric === "face" 
                ? "Good lighting, face the camera directly." 
                : "Hold your palm flat inside the frame."}
            </Text>
          </View>
        </View>
      </View>
      <Pressable
        onPress={onRetry}
        style={[styles.retryButton, { backgroundColor: color }]}
        accessibilityLabel="Try scanning again"
        accessibilityRole="button"
      >
        <Text style={styles.retryButtonText}>Try Again</Text>
      </Pressable>
      <Pressable
        onPress={onAutoReturn}
        style={styles.homeButton}
        accessibilityLabel="Back to home"
        accessibilityRole="button"
      >
        <Text style={styles.homeButtonText}>Back to home</Text>
      </Pressable>
      <Text style={styles.autoReturnText}>
        Returning to home in {secondsLeft}s
      </Text>
      <View style={styles.barTrack}>
        <Animated.View
          style={[
            styles.barFill,
            {
              backgroundColor: color,
              width: barProgress.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }),
            },
          ]}
        />
      </View>
    </SafeAreaView>
  );
}

const makeStyles = (c: AppPalette) =>
  StyleSheet.create({
  plainScreen: {
    flex: 1,
    minHeight: '100%',
    backgroundColor: c.background,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 24,
  },
  errorTop: {
    height: 48,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  errorBody: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: -34,
  },
  errorCircle: {
    width: 112,
    height: 112,
    borderRadius: 56,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sparkle: {
    position: 'absolute',
    right: -2,
    top: 3,
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: c.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorEyebrow: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 1.1,
    marginTop: 28,
  },
  errorTitle: {
    color: c.text,
    fontSize: 34,
    fontWeight: '700',
    letterSpacing: -1.4,
    marginTop: 6,
  },
  errorSubtitle: {
    color: c.textSecondary,
    fontSize: 17,
    marginTop: 8,
    textAlign: 'center',
    lineHeight: 24,
  },
  errorCard: {
    width: '100%',
    maxWidth: 340,
    borderRadius: 20,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    marginTop: 28,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.hairline,
  },
  tipIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: 'rgba(215, 0, 21, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tipCopy: {
    flex: 1,
    minWidth: 0,
  },
  tipTitle: {
    color: c.text,
    fontSize: 15,
    fontWeight: '600',
  },
  tipText: {
    color: c.textSecondary,
    fontSize: 13,
    marginTop: 2,
    lineHeight: 18,
  },
  retryButton: {
    height: 56,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  homeButton: {
    height: 48,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 10,
  },
  homeButtonText: {
    color: c.textSecondary,
    fontSize: 15,
    fontWeight: '700',
  },
  retryButtonText: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '700',
  },
  autoReturnText: {
    color: c.textSecondary,
    fontSize: 12,
    textAlign: 'center',
    marginTop: 10,
  },
  barTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(220, 38, 38, 0.12)',
    marginTop: 6,
    alignSelf: 'stretch',
    marginHorizontal: 24,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    borderRadius: 2,
  },
  });
