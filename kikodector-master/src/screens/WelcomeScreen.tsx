import { memo, useMemo } from 'react';
import { Check, FileSpreadsheet, Fingerprint, Shield, Users } from 'lucide-react-native';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Tactile } from '../components/ui/Tactile';
import { storageService } from '../services/storageService';
import { Type } from '../constants/theme';
import type { AppPalette } from '../constants/theme';
import { useAppColors } from '../theme/ThemeContext';
import { haptic } from '../utils/haptics';

const FEATURES = [
  {
    icon: Shield,
    title: 'Four ways to check in',
    desc: 'Face, palm, a scan from your phone, or a number from it.',
  },
  {
    icon: Users,
    title: 'Lists stay on this device',
    desc: 'Import the E-Class Record once, check in offline after that.',
  },
  {
    icon: Check,
    title: 'SF2 file when you need it',
    desc: 'Export the attendance sheet for the class you picked.',
  },
] as const;

/**
 * WelcomeScreen — first touch for AuRA.
 * Left-aligned narrow column. Hero holds 4 elements max: mark, headline,
 * subtext, one CTA. Feature block uses hairline dividers (no tinted tiles
 * competing with the brand mark). No entrance animation.
 */
function WelcomeScreenBase({
  onContinue,
  onSettings,
}: {
  onContinue: () => void;
  onSettings?: () => void;
}) {
  const colors = useAppColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);

  const handleContinue = () => {
    // Mark welcome as shown so first-time users skip it on relaunch.
    storageService
      .loadSettings()
      .then((saved) => storageService.saveSettings({ ...saved, welcomeShown: true }))
      .catch((error) => console.error('Failed to remember welcome:', error));
    haptic.select();
    onContinue();
  };

  return (
    <SafeAreaView edges={['top', 'bottom', 'left', 'right']} style={styles.screen}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.hero}>
          <View style={styles.logo}>
            <Fingerprint size={48} color={colors.primary} strokeWidth={1.5} />
          </View>
          <Text style={styles.title}>AuRA</Text>
          <Text style={styles.subtitle}>Face, palm or phone check-in for your DepEd class.</Text>
          <Text style={styles.steps}>Pick your class, find your name, check in.</Text>
        </View>

        <View style={styles.features}>
          {FEATURES.map((feature) => {
            const Icon = feature.icon;
            return (
              <View key={feature.title} style={styles.featureRow}>
                <View style={styles.featureIcon}>
                  <Icon size={20} color={colors.textSecondary} strokeWidth={1.75} />
                </View>
                <View style={styles.featureCopy}>
                  <Text style={styles.featureTitle}>{feature.title}</Text>
                  <Text style={styles.featureDesc}>{feature.desc}</Text>
                </View>
              </View>
            );
          })}
        </View>

        <View style={styles.note}>
          <FileSpreadsheet size={16} color={colors.textSecondary} strokeWidth={1.75} />
          <Text style={styles.noteText}>Demo build. Records stay on this device.</Text>
        </View>

        <Tactile
          onPress={handleContinue}
          style={styles.primaryPress}
          accessibilityLabel="Continue to class selection"
          accessibilityRole="button"
        >
          <View style={styles.primaryButton}>
            <Text style={styles.primaryText}>Get started</Text>
          </View>
        </Tactile>

        {onSettings && (
          <TouchableOpacity
            onPress={() => {
              haptic.select();
              onSettings();
            }}
            style={styles.quietLink}
            accessibilityLabel="Open settings"
            accessibilityRole="button"
          >
            <Text style={styles.quietText}>Settings</Text>
          </TouchableOpacity>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const makeStyles = (c: AppPalette) =>
  StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: c.background,
    },
    scroll: {
      paddingHorizontal: 16,
      paddingTop: 16,
      paddingBottom: 48,
      maxWidth: 480,
      width: '100%',
      alignSelf: 'center',
      flexGrow: 1,
      justifyContent: 'center',
    },
    hero: {
      alignItems: 'flex-start',
      gap: 6,
      marginBottom: 20,
    },
    logo: {
      width: 72,
      height: 72,
      borderRadius: 22,
      backgroundColor: c.primaryTint,
      alignItems: 'center',
      justifyContent: 'center',
    },
    title: {
      ...Type.welcome,
      color: c.text,
    },
    subtitle: {
      fontSize: 16,
      fontWeight: '500',
      lineHeight: 24,
      color: c.textSecondary,
      marginTop: 4,
    },
    steps: {
      ...Type.caption,
      color: c.textSecondary,
      marginTop: 8,
    },
    features: {
      borderTopWidth: 1,
      borderTopColor: c.hairline,
      marginBottom: 20,
    },
    featureRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 14,
      paddingVertical: 12,
      borderBottomWidth: 1,
      borderBottomColor: c.hairline,
    },
    featureIcon: {
      width: 40,
      height: 40,
      borderRadius: 14,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.hairline,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 2,
    },
    featureCopy: {
      flex: 1,
      gap: 2,
    },
    featureTitle: {
      fontSize: 16,
      fontWeight: '700',
      letterSpacing: -0.3,
      color: c.text,
    },
    featureDesc: {
      fontSize: 14,
      fontWeight: '400',
      lineHeight: 21,
      color: c.textSecondary,
    },
    note: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingVertical: 4,
      marginBottom: 20,
    },
    noteText: {
      ...Type.caption,
      color: c.textSecondary,
      flexShrink: 1,
    },
    primaryPress: {
      borderRadius: 16,
    },
    primaryButton: {
      minHeight: 52,
      borderRadius: 16,
      backgroundColor: c.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    primaryText: {
      color: c.textOnBrand,
      fontSize: 16,
      fontWeight: '700',
    },
    quietLink: {
      minHeight: 44,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 12,
    },
    quietText: {
      fontSize: 15,
      fontWeight: '600',
      color: c.textSecondary,
    },
  });

export const WelcomeScreen = memo(WelcomeScreenBase);
