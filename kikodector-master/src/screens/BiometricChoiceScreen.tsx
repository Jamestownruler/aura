import { Hand, ScanFace } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Avatar } from '../components/ui/Avatar';
import { Tactile } from '../components/ui/Tactile';
import type { AppPalette } from '../constants/theme';
import { useAppColors } from '../theme/ThemeContext';
import { haptic } from '../utils/haptics';
import { BackButton } from '../components/ui/BackButton';
import { Glass } from '../components/ui/Glass';
import { initializeFaceNetServiceWithRetry } from '../features/biometrics/face/faceNetService';
import { Biometric, Student } from '../types/attendance';

interface BiometricChoiceScreenProps {
  student: Student;
  onBack: () => void;
  onChoose: (choice: Biometric) => void;
}

export function BiometricChoiceScreen({ student, onBack, onChoose }: BiometricChoiceScreenProps) {
  // FaceNet init takes seconds with no feedback — busy state stops the
  // dead-feeling tap and double submissions.
  const [loadingFace, setLoadingFace] = useState(false);
  const colors = useAppColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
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
        <Text style={styles.captureHeaderTitle}>Select biometric</Text>
        <View style={styles.headerSpacer}/>
      </View>
      <View style={styles.centeredIntro}>
        <Avatar student={student}/>
        <Text numberOfLines={2} style={styles.choiceTitle}>{student.name}</Text>
        <Text style={styles.choiceSubtitle}>Choose how you want to check in.</Text>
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
              <ScanFace size={27} color={colors.primary}/>
            </View>
            <View style={styles.choiceCopy}>
              <Text style={styles.choiceLabel}>Face attendance</Text>
              <Text style={styles.choiceDetail}>
                {loadingFace ? "Loading face model..." : "Look at the camera to verify."}
              </Text>
            </View>
          </Glass>
        </Tactile>
        <Tactile
          onPress={() => { haptic.select(); onChoose("palm"); }}
          accessibilityLabel="Check in with palm"
          accessibilityRole="button"
        >
          <Glass style={styles.choiceCard}>
            <View style={[styles.choiceIcon, { backgroundColor: colors.primaryTint }]}>
              <Hand size={27} color={colors.primary}/>
            </View>
            <View style={styles.choiceCopy}>
              <Text style={styles.choiceLabel}>Palm attendance</Text>
              <Text style={styles.choiceDetail}>Hold your palm over the guide.</Text>
            </View>
          </Glass>
        </Tactile>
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
  });
