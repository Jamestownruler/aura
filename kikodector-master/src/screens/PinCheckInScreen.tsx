import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { KeyRound } from 'lucide-react-native';
import { BackButton } from '../components/ui/BackButton';
import { Avatar } from '../components/ui/Avatar';
import { PinPad } from '../components/ui/PinPad';
import { Tactile } from '../components/ui/Tactile';
import { pinFactorService } from '../features/biometrics/pin/pinFactorService';
import { PIN_DIGITS } from '../features/biometrics/pin/pinRules';
import type { AppPalette } from '../constants/theme';
import { useAppColors } from '../theme/ThemeContext';
import { haptic } from '../utils/haptics';
import type { Student } from '../types/attendance';

/**
 * The rotating-PIN check-in — the QR factor with the camera taken out.
 *
 * THE STUDENT READS THE CODE OFF THEIR PHONE AND TYPES IT IN
 *   The phone shows a 4-digit code that changes every 60 seconds, derived from
 *   the SAME secret the QR factor uses. So this is not a new credential and
 *   not a weaker one: it is the same proof of the same thing, for the student
 *   whose screen the kiosk's camera cannot read, or whose camera is broken.
 *
 * THE CODE IS SHOWN, NOT HIDDEN
 *   The settings PIN gate hides its digits, because it is a password. This is
 *   the opposite: the student is copying four digits off another screen, so
 *   they need to see what they typed to check it before the kiosk accepts it.
 *
 * EVERY FAILURE IS VISIBLE
 *   A wrong code says how many tries are left. A lockout says how long. A
 *   replay says the code was already used. Silence would leave a student
 *   standing at the kiosk guessing what went wrong.
 */

export interface PinCheckInResult {
  matched: boolean;
  reason: string;
}

interface PinCheckInScreenProps {
  student: Student;
  onBack: () => void;
  onResult: (result: PinCheckInResult) => void;
}

/** How often the lockout countdown refreshes. */
const TICK_MS = 1000;

export function PinCheckInScreen({ student, onBack, onResult }: PinCheckInScreenProps) {
  const colors = useAppColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const lrn = student.lrn || student.id;
  const firstName = student.name.split(',')[0].trim();

  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('Read the number on your phone and type it here.');
  const [tone, setTone] = useState<'info' | 'bad'>('info');
  const [lockedForMs, setLockedForMs] = useState(0);
  const [triesLeft, setTriesLeft] = useState<number | null>(null);

  // The lockout countdown, and the remaining tries, refreshed while the
  // student is waiting. Both come from the stored state, so a student who
  // walks away and comes back sees the truth rather than a stale message.
  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      void pinFactorService.lockedForMs(lrn).then((ms) => {
        if (!cancelled) setLockedForMs(ms);
      });
      void pinFactorService.attemptsRemaining(lrn).then((n) => {
        if (!cancelled) setTriesLeft(n);
      });
    };
    refresh();
    const timer = setInterval(refresh, TICK_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [lrn]);

  const submit = useCallback(
    async (typed: string) => {
      if (busy) return;
      setBusy(true);
      try {
        const result = await pinFactorService.verify(lrn, typed);
        if (result.matched) {
          haptic.success();
          onResult({ matched: true, reason: '' });
          return;
        }
        haptic.error();
        setTone('bad');
        setMessage(result.reason);
        setLockedForMs(result.lockedForMs);
        setTriesLeft(result.attemptsLeft);
        // Clear the typed digits so the next attempt starts fresh.
        setCode('');
      } catch (error) {
        console.error('PIN verification failed:', error);
        setTone('bad');
        setMessage('Could not check that code. Try again.');
        setCode('');
      } finally {
        setBusy(false);
      }
    },
    [busy, lrn, onResult]
  );

  const locked = lockedForMs > 0;
  const lockSeconds = Math.ceil(lockedForMs / 1000);

  return (
    <SafeAreaView style={styles.plainScreen}>
      <View style={styles.header}>
        <BackButton onPress={onBack} disabled={busy} />
        <Text style={styles.headerTitle}>PIN check-in</Text>
        <View style={styles.headerSpacer} />
      </View>

      <View style={styles.intro}>
        <Avatar student={student} small />
        <Text style={styles.title}>{student.name}</Text>
        <Text style={styles.subtitle}>
          Step 1 of 1 — read the number on your phone and type it
        </Text>
      </View>

      <View style={styles.body}>
        <View style={styles.codeCard}>
          <View style={styles.codeIcon}>
            <KeyRound size={22} color={colors.primary} strokeWidth={1.75} />
          </View>
          <Text style={styles.codeCardText}>
            Open your AuRA QR app. It shows a 4-digit number that changes every minute. Type it here.
          </Text>
        </View>

        <View style={[styles.statusBox, tone === 'bad' && styles.statusBoxBad]}>
          <Text style={[styles.statusText, tone === 'bad' && styles.statusTextBad]}>
            {locked ? `Locked for ${lockSeconds}s. Wait, then try again.` : message}
          </Text>
          {!locked && triesLeft !== null && triesLeft <= 3 && tone === 'bad' && (
            <Text style={styles.triesText}>
              {triesLeft} {triesLeft === 1 ? 'try' : 'tries'} left
            </Text>
          )}
        </View>

        <PinPad
          value={code}
          onChange={setCode}
          onComplete={(value) => void submit(value)}
          disabled={busy || locked}
          length={PIN_DIGITS}
          showDigits
        />

        {triesLeft !== null && !locked && triesLeft < 5 && (
          <Text style={styles.footNote}>
            {triesLeft} {triesLeft === 1 ? 'try' : 'tries'} left before a short wait.
          </Text>
        )}

        <Tactile
          onPress={() => {
            haptic.select();
            setCode('');
            setTone('info');
            setMessage('Read the number on your phone and type it here.');
          }}
          style={styles.clearButton}
          accessibilityLabel="Clear the typed code"
          accessibilityRole="button"
        >
          <Text style={styles.clearButtonText}>Clear</Text>
        </Tactile>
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
    header: {
      height: 48,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    headerTitle: {
      fontSize: 15,
      fontWeight: '700',
      color: c.text,
    },
    headerSpacer: {
      width: 40,
    },
    intro: {
      alignItems: 'center',
      marginTop: 16,
    },
    title: {
      color: c.text,
      fontSize: 22,
      fontWeight: '700',
      letterSpacing: -0.4,
      marginTop: 12,
      textAlign: 'center',
    },
    subtitle: {
      color: c.textSecondary,
      fontSize: 14,
      marginTop: 6,
      textAlign: 'center',
    },
    body: {
      alignItems: 'center',
      marginTop: 18,
      gap: 14,
      width: '100%',
    },
    codeCard: {
      width: '100%',
      maxWidth: 340,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      padding: 14,
      borderRadius: 16,
      backgroundColor: c.surface,
    },
    codeIcon: {
      width: 40,
      height: 40,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primaryTint,
    },
    codeCardText: {
      flex: 1,
      color: c.textSecondary,
      fontSize: 13,
      lineHeight: 18,
    },
    statusBox: {
      width: '100%',
      maxWidth: 340,
      backgroundColor: c.surface,
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderRadius: 12,
    },
    statusBoxBad: {
      backgroundColor: c.dangerTint,
    },
    statusText: {
      fontSize: 14,
      color: c.text,
      textAlign: 'center',
    },
    statusTextBad: {
      color: c.danger,
    },
    triesText: {
      fontSize: 12,
      color: c.textSecondary,
      textAlign: 'center',
      marginTop: 4,
    },
    footNote: {
      fontSize: 12,
      color: c.textSecondary,
      textAlign: 'center',
    },
    clearButton: {
      paddingVertical: 10,
      paddingHorizontal: 18,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: c.hairline,
    },
    clearButtonText: {
      fontSize: 14,
      fontWeight: '600',
      color: c.text,
    },
  });
