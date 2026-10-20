import { Hand, KeyRound, ScanFace, Smartphone } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Avatar } from '../components/ui/Avatar';
import { Tactile } from '../components/ui/Tactile';
import type { AppPalette } from '../constants/theme';
import { useAppColors } from '../theme/ThemeContext';
import { haptic } from '../utils/haptics';
import { BackButton } from '../components/ui/BackButton';
import { Glass } from '../components/ui/Glass';
import { initializeFaceNetServiceWithRetry } from '../features/biometrics/face/faceNetService';
import { qrFactorService } from '../features/biometrics/qr/qrFactorService';
import { Biometric, Student } from '../types/attendance';

interface BiometricChoiceScreenProps {
  student: Student;
  onBack: () => void;
  onChoose: (choice: Biometric) => void;
  /**
   * The phone factor: it has its own screen, so it is its own callback rather
   * than a `Biometric`. Omitted where QR is not wired up.
   */
  onChooseQr?: () => void;
  /**
   * The rotating-PIN factor. It also has its own screen, and it needs the same
   * phone enrolment as the QR factor — the code it shows IS the phone's key,
   * just spelled out in digits instead of a QR.
   */
  onChoosePin?: () => void;
}

/**
 * Template availability for one biometric, mirroring
 * `enrollmentService.hasTemplate` for the positive case:
 *   true      -> a template is on file (bundled asset row or device vault)
 *   false     -> the row really says it is empty, so "no template" is safe
 *   undefined -> this Student carries no template info at all (stripped row),
 *                so the screen must not claim anything either way
 */
function templateState(student: Student, biometric: Biometric): boolean | undefined {
  const template = biometric === 'face' ? student.faceEmbedding : student.palmTemplate;
  if (Array.isArray(template)) return template.length > 0;
  const ratios = (template as { ratios?: number[] } | undefined)?.ratios;
  return Array.isArray(ratios) ? ratios.length > 0 : undefined;
}

export function BiometricChoiceScreen({ student, onBack, onChoose, onChooseQr, onChoosePin }: BiometricChoiceScreenProps) {
  // FaceNet init takes seconds with no feedback - busy state stops the
  // dead-feeling tap and double submissions.
  const [loadingFace, setLoadingFace] = useState(false);
  const colors = useAppColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const firstName = student.name.split(',')[0].trim();
  const faceState = templateState(student, 'face');
  const palmState = templateState(student, 'palm');
  // Read once, not per render: enrolling a phone is a teacher task, not
  // something that happens while a student is standing here.
  const [phoneEnrolled, setPhoneEnrolled] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void qrFactorService
      .hasFactor(student.lrn || student.id)
      .then((has) => {
        if (!cancelled) setPhoneEnrolled(has);
      })
      .catch((cause: unknown) => {
        console.warn('Could not read QR factor state:', cause);
      });
    return () => {
      cancelled = true;
    };
  }, [student.id, student.lrn]);
  // null = unknown: render no availability line rather than a wrong claim.
  const faceAvail =
    faceState === undefined
      ? null
      : faceState
        ? 'Face template saved.'
        : 'No face template, manual check-in.';
  const palmAvail =
    palmState === undefined
      ? null
      : palmState
        ? 'Palm template saved.'
        : 'No palm template, manual check-in.';
  const handleFaceChoice = async () => {
    if (loadingFace) return;
    setLoadingFace(true);
    try {
      console.log('Initializing FaceNet for face recognition (CPU-only to prevent camera conflicts)...');
      await initializeFaceNetServiceWithRetry(3);
      console.log('FaceNet initialized successfully with CPU-only delegate');
      onChoose("face");
    } catch (error) {
      console.error('Failed to initialize FaceNet:', error);
      // Still proceed to capture screen, error will be handled there
      onChoose("face");
    } finally {
      setLoadingFace(false);
    }
  };
  return (
    <SafeAreaView style={styles.plainScreen}>
      <View style={styles.captureHeader}>
        <BackButton onPress={onBack}/>
        <Text style={styles.captureHeaderTitle}>Check in as {firstName}</Text>
        <View style={styles.headerSpacer}/>
      </View>
      <View style={styles.centeredIntro}>
        <Avatar student={student}/>
        <Text numberOfLines={2} style={styles.choiceTitle}>{student.name}</Text>
        <Text style={styles.choiceSubtitle}>Pick how to check in.</Text>
      </View>
      <View style={styles.choiceStack}>
        <Tactile
          onPress={() => { haptic.select(); handleFaceChoice(); }}
          disabled={loadingFace}
          style={loadingFace ? styles.choiceBusy : undefined}
          accessibilityLabel="Check in with face"
          accessibilityRole="button"
          accessibilityState={{ disabled: loadingFace, busy: loadingFace }}
        >
          <Glass style={styles.choiceCard}>
            <View style={[styles.choiceIcon, { backgroundColor: colors.primaryTint }]}>
              <ScanFace size={27} color={colors.primary} strokeWidth={1.75}/>
            </View>
            <View style={styles.choiceCopy}>
              <Text style={styles.choiceLabel}>Face check-in</Text>
              <Text style={styles.choiceDetail}>
                {loadingFace ? "Loading face model. One moment." : "Look at the camera to verify."}
              </Text>
              {faceAvail !== null && (
                <Text style={[styles.choiceAvail, faceState === false && styles.choiceAvailMissing]}>
                  {faceAvail}
                </Text>
              )}
            </View>
            {loadingFace && <ActivityIndicator size="small" color={colors.primary} />}
          </Glass>
        </Tactile>
        <Tactile
          onPress={() => { haptic.select(); onChoose("palm"); }}
          accessibilityLabel="Check in with palm"
          accessibilityRole="button"
        >
          <Glass style={styles.choiceCard}>
            <View style={[styles.choiceIcon, { backgroundColor: colors.primaryTint }]}>
              <Hand size={27} color={colors.primary} strokeWidth={1.75}/>
            </View>
            <View style={styles.choiceCopy}>
              <Text style={styles.choiceLabel}>Palm check-in</Text>
              <Text style={styles.choiceDetail}>Hold your palm over the guide.</Text>
              {palmAvail !== null && (
                <Text style={[styles.choiceAvail, palmState === false && styles.choiceAvailMissing]}>
                  {palmAvail}
                </Text>
              )}
            </View>
          </Glass>
        </Tactile>
        {onChooseQr && (
          <Tactile
            onPress={() => { haptic.select(); onChooseQr(); }}
            accessibilityLabel="Check in with the phone app"
            accessibilityRole="button"
          >
            <Glass style={styles.choiceCard}>
              <View style={[styles.choiceIcon, { backgroundColor: colors.primaryTint }]}>
                <Smartphone size={27} color={colors.primary} strokeWidth={1.75}/>
              </View>
              <View style={styles.choiceCopy}>
                <Text style={styles.choiceLabel}>Phone check-in</Text>
                <Text style={styles.choiceDetail}>Scan the code on this screen with your phone.</Text>
                <Text style={[styles.choiceAvail, !phoneEnrolled && styles.choiceAvailMissing]}>
                  {phoneEnrolled ? 'Phone already set up.' : 'No phone set up yet, ask your teacher.'}
                </Text>
              </View>
            </Glass>
          </Tactile>
        )}
        {onChoosePin && (
          <Tactile
            onPress={() => { haptic.select(); onChoosePin(); }}
            accessibilityLabel="Check in by typing the number on your phone"
            accessibilityRole="button"
          >
            <Glass style={styles.choiceCard}>
              <View style={[styles.choiceIcon, { backgroundColor: colors.primaryTint }]}>
                <KeyRound size={27} color={colors.primary} strokeWidth={1.75}/>
              </View>
              <View style={styles.choiceCopy}>
                <Text style={styles.choiceLabel}>PIN check-in</Text>
                <Text style={styles.choiceDetail}>Type the 4-digit code from your phone.</Text>
                <Text style={[styles.choiceAvail, !phoneEnrolled && styles.choiceAvailMissing]}>
                  {phoneEnrolled ? 'Phone already set up.' : 'No phone set up yet, ask your teacher.'}
                </Text>
              </View>
            </Glass>
          </Tactile>
        )}
      </View>
    </SafeAreaView>
  );
}

const makeStyles = (c: AppPalette) => StyleSheet.create({
  plainScreen: {
    flex: 1,
    minHeight: '100%',
    backgroundColor: c.background,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 24,
  },
  captureHeader: {
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  captureHeaderTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: c.text,
  },
  headerSpacer: {
    width: 40,
  },
  centeredIntro: {
    alignItems: 'center',
    marginTop: 32,
  },
  choiceTitle: {
    color: c.text,
    fontSize: 28,
    fontWeight: '700',
    letterSpacing: -1,
    marginTop: 16,
    textAlign: 'center',
    paddingHorizontal: 16,
  },
  choiceSubtitle: {
    color: c.textSecondary,
    fontSize: 15,
    marginTop: 8,
  },
  choiceStack: {
    gap: 12,
    marginTop: 32,
  },
  choiceBusy: {
    opacity: 0.6,
  },
  choiceCard: {
    minHeight: 96,
    borderRadius: 20,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  choiceIcon: {
    width: 56,
    height: 56,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  choiceCopy: {
    flex: 1,
    minWidth: 0,
  },
  choiceLabel: {
    color: c.text,
    fontSize: 17,
    fontWeight: '700',
  },
  choiceDetail: {
    color: c.textSecondary,
    fontSize: 13,
    marginTop: 4,
  },
  choiceAvail: {
    color: c.success,
    fontSize: 12,
    fontWeight: '600',
    marginTop: 4,
  },
  choiceAvailMissing: {
    color: c.late,
  },
  });
