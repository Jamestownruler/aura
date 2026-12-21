import { AlertTriangle, Check, KeyRound, Smartphone } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BackButton } from '../components/ui/BackButton';
import { Glass } from '../components/ui/Glass';
import { Tactile } from '../components/ui/Tactile';
import type { AppPalette } from '../constants/theme';
import { QrCodeView } from '../features/biometrics/qr/QrCode';
import { qrFactorService } from '../features/biometrics/qr/qrFactorService';
import type { QrEnrolment } from '../features/biometrics/qr/qrFactorService';
import { normaliseLrn, type Section } from '../features/biometrics/qr/qrPayloads';
import { useAppColors } from '../theme/ThemeContext';
import { haptic } from '../utils/haptics';

/**
 * Kiosk QR enrolment (AuRA-QR/PWA-PLAN.md step 6e) â€” the teacher-facing
 * one-time setup that gives a student's phone its key.
 *
 * THE CODE ON THIS SCREEN IS A KEY, NOT A LABEL
 *   The enrolment payload is the only payload carrying the student's secret.
 *   Whoever photographs it can answer as that student until the secret is
 *   rotated, so this screen is deliberately a dead end: the code exists only
 *   while it is on screen, it cannot be re-opened without rotating the secret,
 *   and it says out loud not to photograph it.
 *
 * RE-ENROLLING IS THE NORMAL CASE
 *   A lost, replaced or wiped phone is not an error state. Enrolling again
 *   issues a NEW secret and the old phone stops verifying immediately â€” which
 *   is the whole recovery story, and why this list marks who is already set up
 *   instead of hiding them.
 */

export interface QrEnrollStudent {
  lrn: string;
  name: string;
  section: Section;
}

export function QrEnrollScreen({ students, onBack }: { students: QrEnrollStudent[]; onBack: () => void }) {
  const colors = useAppColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);

  const [target, setTarget] = useState<QrEnrollStudent | null>(null);
  const [issued, setIssued] = useState<QrEnrolment | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [enrolledLrns, setEnrolledLrns] = useState<Set<string>>(new Set());
  // A ref, not state: the guard has to be true the instant the tap lands, not
  // after a render. Two taps in one frame both read the same state.
  const startingRef = useRef(false);

  // Presence is read once per mount: re-enrolling rotates the secret, so the
  // list must not claim "already set up" for a student whose code is now gone.
  useEffect(() => {
    let cancelled = false;
    void qrFactorService
      .factorLrns()
      .then((lrns) => {
        if (!cancelled) setEnrolledLrns(new Set(lrns));
      })
      .catch((cause: unknown) => {
        console.warn('Could not read QR factor list:', cause);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const start = useCallback(
    async (student: QrEnrollStudent) => {
      // ONE ENROLMENT AT A TIME.
      //
      // Two taps inside the ~100ms database round-trip ran two concurrent
      // enrolments: two secrets generated, two writes to qr_secrets, and a
      // code on screen whose secret had already been superseded. Any student
      // who scanned the FIRST code ended up with a phone that could never
      // check in again, while the roster said "Enrolled" - a broken
      // enrolment with no way to see it.
      if (startingRef.current) return;
      startingRef.current = true;
      haptic.select();
      try {
        const enrolment = await qrFactorService.enrol({
          lrn: student.lrn,
          name: student.name,
          section: student.section,
        });
        setTarget(student);
        setIssued(enrolment);
        setError(null);
      } catch (cause) {
        console.error('Failed to enrol phone:', cause);
        setError(cause instanceof Error ? cause.message : 'Could not create a code for this student.');
      } finally {
        startingRef.current = false;
      }
    },
    [],
  );

  /**
   * Remove a phone enrolment outright.
   *
   * Not the same as re-enrolling: re-enrolling ROTATES the secret, so the old
   * phone silently stops working while the new one works. Removing says what
   * actually happened - this phone is not enrolled - and the learner can be
   * set up again from scratch.
   */
  const remove = useCallback(async (student: { lrn: string; name: string }) => {
    const firstName = student.name.split(',')[0].trim();
    // It asks first: the phone on the other side stops working the moment
    // this is done, and a teacher who taps the wrong row would otherwise
    // strand a student without noticing.
    const confirmed = await new Promise<boolean>((resolve) => {
      Alert.alert(
        `Remove ${firstName}'s phone?`,
        'The phone will stop working straight away, and they will need a new code to check in again.',
        [
          { text: 'Keep it', style: 'cancel', onPress: () => resolve(false) },
          { text: 'Remove', style: 'destructive', onPress: () => resolve(true) },
        ],
        { cancelable: true, onDismiss: () => resolve(false) },
      );
    });
    if (!confirmed) return;

    try {
      await qrFactorService.revoke(student.lrn);
      setEnrolledLrns((current) => {
        const next = new Set(current);
        // The DB keys are digits-stripped, so the local set has to match.
        next.delete(normaliseLrn(student.lrn));
        return next;
      });
      haptic.success();
    } catch (cause: unknown) {
      console.error('Could not remove the phone enrolment:', cause);
      Alert.alert('Could not remove', 'The phone enrolment was not removed. Try again.');
    }
  }, []);

  if (issued && target) {
    return (
      <SafeAreaView style={styles.screen}>
        <View style={styles.header}>
          <BackButton
            onPress={() => {
              setIssued(null);
              setTarget(null);
            }}
          />
          <Text style={styles.headerTitle}>Show this once</Text>
          <View style={styles.headerSpacer} />
        </View>

        <View style={styles.qrShow}>
          <Text style={styles.qrTitle} numberOfLines={1}>
            {target.name}
          </Text>
          {/* PURE black on PURE white â€” a tinted code renders, looks fine, and
              never scans. See QrCodeView. */}
          <View style={styles.qrCard}>
            <QrCodeView value={issued.payload} size={288} />
            <Text style={styles.qrCardFoot}>One-time setup code</Text>
          </View>

          <View style={styles.qrWarn}>
            <AlertTriangle size={16} color={colors.late} strokeWidth={2} />
            <Text style={styles.qrWarnText}>
              This code is {target.name.split(',')[0].trim()}&apos;s key. Show it once, in person, and do not photograph,
              print, or share it.
            </Text>
          </View>

          <Text style={styles.qrInstruction}>
            On the student&apos;s phone: open the AuRA check-in app, tap &quot;Scan enrolment code&quot;, and point the
            camera at this code.
          </Text>
          <Text style={styles.qrSubInstruction}>
            Add the app to the home screen first. On iPhone, only an installed app keeps its enrolment.
          </Text>

          <Tactile
            onPress={() => {
              haptic.success();
              setIssued(null);
              setTarget(null);
            }}
            accessibilityLabel="Done, the code is no longer shown"
            accessibilityRole="button"
          >
            <View style={styles.bigButton}>
              <Text style={styles.bigButtonText}>Done</Text>
            </View>
          </Tactile>
          <Text style={styles.autoHint}>
            Leaving this screen discards the code. To set up another phone, enrol the student again.
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.header}>
        <BackButton onPress={onBack} />
        <Text style={styles.headerTitle}>Phone check-in</Text>
        <View style={styles.headerSpacer} />
      </View>

      <View style={styles.intro}>
        <Text style={styles.headline}>Set up a student&apos;s phone.</Text>
        <Text style={styles.subtitle}>
          One scan per phone, done in person. Face and palm keep working. This one enrolment gives the student TWO
          ways in: the QR code the kiosk scans, and the 4-digit number they type when a camera cannot read a screen.
        </Text>
      </View>

      {error !== null && <Text style={styles.error}>{error}</Text>}

      <View style={styles.listWrap}>
        {students.length === 0 ? (
          <Text style={styles.empty}>No students on this device yet.</Text>
        ) : (
          <Glass style={styles.listGlass}>
            {/*
              A REAL ScrollView. This was a plain View with a maxHeight,
              which does not scroll - it CLIPS. With more students than fit,
              the ones below the fold were unreachable: no scroll, and the
              Glass has overflow hidden, so they were simply gone.

              The style is still called listScroll, which is the clue that a
              ScrollView used to be here and something replaced it with a
              View.
            */}
            <ScrollView
              style={styles.listScroll}
              contentContainerStyle={styles.listScrollContent}
              showsVerticalScrollIndicator={false}
            >
              {students.map((student) => {
                const has = enrolledLrns.has(normaliseLrn(student.lrn));
                return (
                  <View key={student.lrn} style={styles.row}>
                    {/*
                      THE TEXTS ARE NOT WRAPPED IN A FLEX: 1 VIEW.

                      Tactile renders:
                        <Pressable style={style}>
                          <Animated.View>{children}</Animated.View>
                        </Pressable>

                      The style lands on the Pressable, but the children sit
                      in a separate Animated.View - a COLUMN. A `flex: 1` child
                      in a column means grow in the HEIGHT, with a flexBasis
                      of 0%: it collapses to nothing.

                      The name and the LRN used to be in exactly that, which
                      is why the rows rendered tall and EMPTY, with the names
                      invisible and the row untappable. Now they are plain
                      Texts with no flex at all: they take their height from
                      their content, and their width from the row, which
                      is a ROW, so it works.
                    */}
                    <Tactile
                      style={styles.rowMain}
                      onPress={() => {
                        void start(student);
                      }}
                      accessibilityLabel={`Enrol ${student.name}'s phone`}
                      accessibilityRole="button"
                    >
                      <Text style={styles.rowName} numberOfLines={1}>
                        {student.name}
                      </Text>
                      <Text style={styles.rowId} numberOfLines={1}>
                        LRN {student.lrn}
                      </Text>
                    </Tactile>
                    {has ? (
                      // The way to UNDO an enrolment.
                      //
                      // Without this, a phone that was set up for the wrong
                      // learner, or a phone that has been lost, could only be
                      // fixed by re-enrolling over it - and re-enrolling
                      // ROTATES the secret, so the old phone stops working
                      // anyway. Removing it outright says what actually
                      // happened: this phone is not enrolled.
                      <Tactile
                        style={[styles.chip, styles.chipOn, styles.chipButton]}
                        onPress={() => {
                          void remove(student);
                        }}
                        accessibilityLabel={`Remove ${student.name}'s phone. This student is enrolled.`}
                        accessibilityRole="button"
                      >
                        <Check size={13} color={colors.success} strokeWidth={3} />
                        <Text style={[styles.chipText, styles.chipTextOn]}>Enrolled</Text>
                        <Text style={styles.chipRemove}>remove</Text>
                      </Tactile>
                    ) : (
                      // The "Set up" chip was a plain View that LOOKED like a
                      // button: a phone icon and the word "Set up" in a
                      // bordered pill. Tapping it did nothing, because a
                      // status label is not a control - and a status label
                      // that reads as an action is a trap, not a label.
                      //
                      // So it IS the action now. Both the name and the chip
                      // start the enrolment, and the chip says so out loud to
                      // a screen reader.
                      <Tactile
                        style={[styles.chip, styles.chipOff, styles.chipButton]}
                        onPress={() => {
                          void start(student);
                        }}
                        accessibilityLabel={`Set up ${student.name}'s phone`}
                        accessibilityRole="button"
                      >
                        <Smartphone size={13} color={colors.textSecondary} strokeWidth={2} />
                        <Text style={styles.chipText}>Set up</Text>
                      </Tactile>
                    )}
                  </View>
                );
              })}
            </ScrollView>
          </Glass>
        )}
      </View>

      <View style={styles.note}>
        <View style={[styles.noteIcon, { backgroundColor: colors.primaryTint }]}>
          <KeyRound size={21} color={colors.primary} />
        </View>
        <Text style={styles.noteText}>
          Each phone&apos;s key stays on this device. Re-enrolling a student issues a new key and the old phone stops working.
          That is how a lost phone is handled.
        </Text>
      </View>
    </SafeAreaView>
  );
}

const makeStyles = (c: AppPalette) =>
  StyleSheet.create({
    screen: {
      flex: 1,
      minHeight: '100%',
      backgroundColor: c.background,
      paddingHorizontal: 16,
      paddingTop: 16,
      paddingBottom: 24,
    },
    header: { height: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    headerTitle: { fontSize: 15, fontWeight: '700', color: c.text },
    headerSpacer: { width: 44 },

    intro: { marginTop: 8, marginBottom: 12 },
    headline: { fontSize: 22, fontWeight: '700', letterSpacing: -0.4, color: c.text },
    subtitle: { fontSize: 15, color: c.textSecondary, lineHeight: 21, marginTop: 4 },

    error: { fontSize: 13, fontWeight: '600', color: c.danger, marginBottom: 8 },

    listWrap: { flex: 1, minHeight: 0 },
    // The Glass is the BOUNDED BOX: it takes the space the screen has left,
    // up to 380. The ScrollView inside it then has a height to scroll
    // within. Without a bounded parent a ScrollView just grows to fit its
    // content, and nothing scrolls.
    listGlass: { flex: 1, maxHeight: 380, borderRadius: 18, overflow: 'hidden' },
    listScroll: { flex: 1 },
    // The last row must not sit flush against the rounded clip.
    listScrollContent: { paddingBottom: 10 },
    row: {
      minHeight: 64,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderBottomWidth: 1,
      borderBottomColor: c.hairline,
    },
    /**
     * The tappable name. flex: 1 makes it take the width left over by the
     * chip; the Texts inside it carry no flex, so they take their height from
     * their content. Putting a `flex: 1` child inside a Tactile is what made
     * this row invisible - see the comment in the markup.
     */
    rowMain: { flex: 1, minWidth: 0 },
    rowName: { fontSize: 15, fontWeight: '600', color: c.text },
    rowId: { fontSize: 13, color: c.textSecondary, marginTop: 2 },

    chip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 999,
      borderWidth: 1,
    },
    chipOff: { borderColor: c.hairline, backgroundColor: c.surface },
    chipOn: { borderColor: c.success },
    /** The chip is a control when it says "Set up" or "remove". */
    chipButton: { paddingVertical: 12 },
    chipText: { fontSize: 11, fontWeight: '700', color: c.textSecondary },
    chipTextOn: { color: c.success },
    /** The action, set apart from the state inside the same control. */
    chipRemove: {
      fontSize: 11,
      fontWeight: '700',
      color: c.textSecondary,
      borderLeftWidth: 1,
      borderLeftColor: c.hairline,
      paddingLeft: 6,
      marginLeft: 1,
    },

    empty: { fontSize: 14, color: c.textSecondary, textAlign: 'center', marginTop: 24 },

    note: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, marginTop: 14 },
    noteIcon: {
      width: 44,
      height: 44,
      borderRadius: 14,
      alignItems: 'center',
      justifyContent: 'center',
    },
    noteText: { flex: 1, fontSize: 13, fontWeight: '500', color: c.textSecondary, lineHeight: 18 },

    qrShow: { flex: 1, alignItems: 'center', paddingTop: 8 },
    qrTitle: { fontSize: 22, fontWeight: '700', letterSpacing: -0.4, color: c.text, marginBottom: 12 },
    qrCard: { backgroundColor: '#ffffff', borderRadius: 20, padding: 14, alignItems: 'center' },
    qrCardFoot: { marginTop: 10, fontSize: 11, fontWeight: '600', letterSpacing: 0.6, color: '#6b6b7a' },
    qrWarn: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 8,
      maxWidth: 340,
      marginTop: 20,
      padding: 12,
      borderRadius: 14,
      backgroundColor: c.lateTint,
    },
    qrWarnText: { flex: 1, fontSize: 13, lineHeight: 18, color: c.late },
    qrInstruction: {
      maxWidth: 340,
      marginTop: 16,
      fontSize: 14,
      lineHeight: 20,
      textAlign: 'center',
      color: c.textSecondary,
    },
    qrSubInstruction: {
      maxWidth: 340,
      marginTop: 8,
      fontSize: 13,
      lineHeight: 18,
      textAlign: 'center',
      color: c.textSecondary,
    },
    bigButton: {
      width: '100%',
      height: 56,
      marginTop: 20,
      borderRadius: 18,
      backgroundColor: c.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    bigButtonText: { fontSize: 17, fontWeight: '700', color: '#ffffff' },
    autoHint: { fontSize: 13, color: c.textSecondary, textAlign: 'center', marginTop: 12 },
  });