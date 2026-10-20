import { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BackButton } from '../components/ui/BackButton';
import { Avatar } from '../components/ui/Avatar';
import { PinPad } from '../components/ui/PinPad';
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
 *   they need to SEE what they typed to check it against the phone.
 *
 * EVERY FAILURE IS VISIBLE
 *   A wrong code says how many tries are left. A lockout says how long. A
 *   replay says the code was already used. Silence would leave a student
 *   standing at the kiosk guessing what went wrong.
 *
 * IT IS THE QR SCREEN, WITH A KEYPAD
 *   Same header, same intro, same body rhythm, same type sizes. The two
 *   screens are siblings in the same flow and a student moves between them,
 *   so they must not look like two different products.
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
  const [message, setMessage] = useState('It changes every minute, and works once.');
  const [tone, setTone] = useState<'info' | 'bad'>('info');
  const [lockedForMs, setLockedForMs] = useState(0);

  // The lockout countdown, refreshed while the student is waiting. It comes
  // from the stored state, so a student who walks away and comes back sees
  // the truth rather than a stale message.
  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      void pinFactorService.lockedForMs(lrn).then((ms) => {
        if (!cancelled) setLockedForMs(ms);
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
        // Clear the typed digits so the next attempt starts fresh. The keypad
        // has a backspace, but after a refusal the next attempt is a new one.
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
        <Text style={styles.subtitle}>Type the number on your phone</Text>
      </View>

      {/*
        Scrollable, because the keypad is tall and a short phone would clip
        its bottom row. A student who cannot reach the last digit cannot
        check in at all, which is the dead end docs/kiosk-mode.md forbids.

        The scroll is only needed on a small screen; on a normal one the
        content fits and nothing moves.
      */}
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.body}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.statusBox, tone === 'bad' && !locked && styles.statusBoxBad]}>
          <Text style={[styles.statusText, tone === 'bad' && !locked && styles.statusTextBad]}>
            {locked ? `Locked for ${lockSeconds}s. Wait, then try again.` : message}
          </Text>
        </View>

        <PinPad
          value={code}
          onChange={setCode}
          onComplete={(value) => void submit(value)}
          disabled={busy || locked}
          length={PIN_DIGITS}
          showDigits
        />
      </ScrollView>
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
      fontSize: 24,
      fontWeight: '700',
      letterSpacing: -0.5,
      marginTop: 12,
      textAlign: 'center',
    },
    subtitle: {
      color: c.textSecondary,
      fontSize: 14,
      marginTop: 6,
      textAlign: 'center',
    },
    scroll: {
      flex: 1,
    },
    body: {
      alignItems: 'center',
      paddingTop: 20,
      paddingBottom: 12,
      gap: 14,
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
  });
