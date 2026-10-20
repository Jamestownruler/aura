import { Check, CircleCheck, ShieldCheck, Sparkles } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import Reanimated, { ZoomIn } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { AppPalette } from '../constants/theme';
import { useAppColors, useThemeMode } from '../theme/ThemeContext';
import { Avatar } from '../components/ui/Avatar';
import { Brand } from '../components/ui/Brand';
import { CheckInMethod, Student } from '../types/attendance';

// Contactless flow: the student walks away after this screen; it returns to
// home on its own so the next student can step up. Done still works.
// 6s dwell matches ErrorScreen so both result screens feel like one system.
const AUTO_RETURN_SECONDS = 6;

interface SuccessScreenProps {
  student: Student;
  biometric: CheckInMethod;
  late: boolean;
  matchScore?: number;
  matchBar?: number;
  onDone: () => void;
}

export function SuccessScreen({ student, biometric, late, matchScore, matchBar, onDone }: SuccessScreenProps) {
  const colors = useAppColors();
  const { mode } = useThemeMode();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const color = late ? colors.danger : colors.success;
  const circleBackground = late ? 'rgba(220, 38, 38, 0.12)' : 'rgba(22, 163, 74, 0.12)';
  const [secondsLeft, setSecondsLeft] = useState(AUTO_RETURN_SECONDS);
  // Smooth depleting bar synced to the countdown (JS-driven; 4s window).
  const barProgress = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    Animated.timing(barProgress, {
      toValue: 0,
      duration: AUTO_RETURN_SECONDS * 1000,
      useNativeDriver: false,
    }).start();
  }, [barProgress]);
  // Hold the callback in a ref: index re-renders every second (clock) and
  // recreates this prop â€” listing it in the effect deps would reset the
  // timer each tick and the auto-return would never fire.
  const onDoneRef = useRef(onDone);
  // Latest-ref sync after render â€” never during it (react-hooks/refs).
  useEffect(() => {
    onDoneRef.current = onDone;
  });

  useEffect(() => {
    if (secondsLeft <= 0) {
      onDoneRef.current();
      return;
    }
    const t = setTimeout(() => setSecondsLeft((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [secondsLeft]);

  return (
    <SafeAreaView style={styles.plainScreen}>
      <View style={styles.successTop}>
        <Brand scheme={mode === 'dark' ? 'aurora' : 'light'}/>
        <ShieldCheck size={21} color={color} strokeWidth={1.75}/>
      </View>
      <View style={styles.successBody}>
        <Reanimated.View entering={ZoomIn.duration(420)} style={[styles.successCircle, { backgroundColor: circleBackground }]}>
          <CircleCheck size={52} color={color} strokeWidth={1.75}/>
          <View style={styles.sparkle}>
            <Sparkles size={17} color={color} strokeWidth={1.75}/>
          </View>
        </Reanimated.View>
        <Text style={[styles.successEyebrow, { color }]}>
          {late ? "Checked in late" : "Checked in on time"}
        </Text>
        <Text style={styles.successTitle}>
          {late ? "Recorded as late." : "You're checked in."}
        </Text>
        <Text style={styles.successSubtitle}>
          {biometric === "face"
            ? "Face check confirmed."
            : biometric === "palm"
              ? "Palm check confirmed."
              : biometric === "pin"
                ? "Number confirmed."
                : "Phone code confirmed."}
        </Text>
        <View style={styles.successCard}>
          <Avatar student={student}/>
          <View style={styles.studentCopy}>
            <Text style={styles.studentName}>{student.name}</Text>
            <Text style={styles.studentId}>LRN {student.id}</Text>
          </View>
          <Check size={20} color={color} strokeWidth={1.75}/>
        </View>
      </View>
      <Pressable
        onPress={onDone}
        style={[styles.doneButton, { backgroundColor: color }]}
        accessibilityLabel="Back to home"
        accessibilityRole="button"
      >
        <Text style={styles.doneButtonText}>Done ({secondsLeft}s)</Text>
      </Pressable>
      <View style={[styles.barTrack, { backgroundColor: late ? 'rgba(220, 38, 38, 0.15)' : 'rgba(22, 163, 74, 0.15)' }]}>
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
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 24,
  },
  successTop: {
    height: 48,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  successBody: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: -32,
  },
  successCircle: {
    width: 112,
    height: 112,
    borderRadius: 56,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sparkle: {
    position: 'absolute',
    right: -2,
    top: 4,
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: c.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  successEyebrow: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 1.1,
    marginTop: 24,
  },
  successTitle: {
    color: c.text,
    fontSize: 34,
    fontWeight: '700',
    letterSpacing: -1.4,
    marginTop: 8,
  },
  successSubtitle: {
    color: c.textSecondary,
    fontSize: 17,
    marginTop: 8,
    textAlign: 'center',
    lineHeight: 24,
  },
  successCard: {
    width: '100%',
    maxWidth: 340,
    borderRadius: 16,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 24,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.hairline,
  },
  studentCopy: {
    flex: 1,
    minWidth: 0,
  },
  studentName: {
    color: c.text,
    fontSize: 15,
    fontWeight: '600',
  },
  studentId: {
    color: c.textSecondary,
    fontSize: 13,
    marginTop: 4,
  },
  doneButton: {
    height: 56,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  doneButtonText: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '700',
  },
  barTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(22, 163, 74, 0.15)',
    marginTop: 10,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    borderRadius: 2,
  },
  });
