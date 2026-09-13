import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import { memo, useEffect, useMemo, useState } from 'react';
import { Check, UserPlus } from 'lucide-react-native';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Brand } from '../components/ui/Brand';
import { PinGateScreen } from '../components/ui/PinGate';
import { EnrollmentSessionScreen } from './EnrollmentSessionScreen';
import { Tactile } from '../components/ui/Tactile';
import { NewClassFlow } from './NewClassFlow';
import { classIcon, periodLabel, suggestedPeriod } from '../config/sections';
import type { ClassRecord, SectionId } from '../config/sections';
import { dbService } from '../services/db';
import { BorderRadius, Shadows, Type } from '../constants/theme';
import type { AppPalette } from '../constants/theme';
import { useAppColors } from '../theme/ThemeContext';
import { haptic } from '../utils/haptics';

interface ClassSelectScreenProps {
  /** Pre-highlighted class id from last session (never auto-skips the picker). */
  initialSelection?: SectionId | null;
  /** Clock hint: before noon, the AM batch is the natural pick. */
  now?: Date;
  onContinue: (section: SectionId) => void;
}

/**
 * Class Select — dynamic classes (docs/enroll-new-class-plan.md): one card
 * per class in the store, then the dashed "Enroll new Class" door on the
 * side. Check-in path: pick a class → Continue. Setup path: PIN → import a
 * DepEd E-Class Record → name/batch review → guided enrollment session.
 */
function ClassSelectScreenBase({
  initialSelection,
  now,
  onContinue,
}: ClassSelectScreenProps) {
  const colors = useAppColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [selected, setSelected] = useState<SectionId | null>(
    initialSelection ?? null
  );
  // lastSection loads from SQLite after mount — adopt it once it arrives
  // (never overrides a pick the teacher already made this session). One-shot
  // async adoption: the cascading-render concern doesn't apply.
  useEffect(() => {
    if (initialSelection && selected === null) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSelected(initialSelection);
    }
  }, [initialSelection, selected]);
  // Classes are data — reloaded whenever the setup flow closes so a freshly
  // created class appears without a remount.
  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [enrollStage, setEnrollStage] = useState<'picker' | 'gate' | 'flow' | 'session'>('picker');
  const [setupSection, setSetupSection] = useState<SectionId | null>(null);
  const hintPeriod = useMemo(() => suggestedPeriod(now), [now]);
  const activeClass = selected ? classes.find((c) => c.id === selected) : undefined;

  useEffect(() => {
    let cancelled = false;
    dbService.getClasses().then((rows) => {
      if (!cancelled) setClasses(rows);
    }).catch((error) => console.error('Failed to load classes:', error));
    return () => {
      cancelled = true;
    };
  }, [enrollStage]);

  if (enrollStage === 'gate') {
    return (
      <SafeAreaView style={styles.plainScreen} edges={['top', 'left', 'right']}>
        <PinGateScreen
          context="enroll"
          title="Enroll new class"
          onUnlocked={() => setEnrollStage('flow')}
          onExit={() => setEnrollStage('picker')}
        />
      </SafeAreaView>
    );
  }
  if (enrollStage === 'flow') {
    return (
      <SafeAreaView style={styles.plainScreen} edges={['top', 'left', 'right']}>
        <NewClassFlow
          onBack={() => setEnrollStage('picker')}
          onStart={(section) => {
            setSetupSection(section);
            setEnrollStage('session');
          }}
        />
      </SafeAreaView>
    );
  }
  if (enrollStage === 'session' && setupSection) {
    return (
      <SafeAreaView style={styles.plainScreen} edges={['top', 'left', 'right']}>
        <EnrollmentSessionScreen
          section={setupSection}
          onLock={() => setEnrollStage('gate')}
          onExit={() => setEnrollStage('picker')}
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={styles.screen}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.topBar}>
          <Brand />
        </View>

        <Animated.Text entering={FadeIn} style={styles.eyebrow}>
          ATTENDANCE
        </Animated.Text>
        <Animated.Text entering={FadeIn.delay(60)} style={styles.headline}>
          Choose your class.
        </Animated.Text>
        <Animated.Text entering={FadeIn.delay(120)} style={styles.subhead}>
          Select the session you&apos;re checking in for.
        </Animated.Text>

        <View style={styles.cardStack} accessibilityLabel="Class selection">
          {classes.map((record, index) => (
            <View key={record.id} style={styles.cardCell}>
              <ClassCard
                record={record}
                index={index}
                selected={selected === record.id}
                isHint={selected === null && record.period === hintPeriod}
                onPress={() => {
                  haptic.select();
                  setSelected(record.id);
                }}
              />
            </View>
          ))}

          {/* The setup door: same anatomy as the class cards, dashed border
              marks it as an action rather than a class. */}
          <View style={[styles.cardCell, styles.doorCell]}>
            <Animated.View entering={FadeInDown.delay(140 + classes.length * 60).duration(240)} style={styles.cardCellInner}>
              <Tactile
                onPress={() => {
                  haptic.select();
                  setEnrollStage('gate');
                }}
                style={styles.enrollNewCard}
                accessibilityLabel="Enroll new class"
                accessibilityRole="button"
              >
                <View style={styles.enrollNewIcon}>
                  <UserPlus size={20} color={colors.primary} strokeWidth={2} />
                </View>
                <Text style={styles.enrollNewTitle}>Enroll new Class</Text>
              </Tactile>
            </Animated.View>
          </View>
        </View>
      </ScrollView>

      <View style={styles.footer}>
        <Text
          style={styles.selectionNote}
          accessibilityLiveRegion="polite"
          numberOfLines={1}
        >
          {activeClass ? `${activeClass.name} selected` : 'Select a class to continue'}
        </Text>
        <Tactile
          disabled={!selected}
          onPress={() => {
            if (!selected) return;
            haptic.success();
            onContinue(selected);
          }}
          style={styles.continuePress}
          accessibilityLabel="Continue to attendance"
          accessibilityRole="button"
          accessibilityState={{ disabled: !selected }}
        >
          <View style={[styles.continueButton, !selected && styles.continueDisabled]}>
            <Text style={styles.continueText}>Continue</Text>
          </View>
        </Tactile>
      </View>
    </SafeAreaView>
  );
}

function ClassCard({
  record,
  index,
  selected,
  isHint,
  onPress,
}: {
  record: ClassRecord;
  index: number;
  selected: boolean;
  isHint: boolean;
  onPress: () => void;
}) {
  const colors = useAppColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const Icon = classIcon(record);

  return (
    <Animated.View entering={FadeInDown.delay(140 + index * 60).duration(240)} style={styles.cardCellInner}>
      <Tactile
        onPress={onPress}
        style={[
          styles.card,
          selected ? styles.cardSelected : styles.cardResting,
          isHint && !selected && styles.cardHint,
        ]}
        accessibilityLabel={`${periodLabel(record)} ${record.name}`}
        accessibilityRole="button"
        accessibilityState={{ selected }}
      >
        <View style={styles.cardRow}>
          <View style={[styles.iconTile, selected && styles.iconTileSelected]}>
            {/* lucide component lookup — stable module identity, not a render-time component */}
            {/* eslint-disable-next-line react-hooks/static-components */}
            <Icon
              size={20}
              color={selected ? colors.primary : colors.textSecondary}
              strokeWidth={2}
            />
          </View>
          <View style={styles.cardCopy}>
            <Text style={[styles.cardBadgeText, selected && styles.cardBadgeTextSelected]}>
              {periodLabel(record)}
            </Text>
            <Text numberOfLines={1} style={styles.cardName}>{record.name}</Text>
          </View>
          {selected && (
            <Animated.View entering={FadeIn.springify().damping(16)} style={styles.cardCheck}>
              <Check size={14} color="#FFFFFF" strokeWidth={3} />
            </Animated.View>
          )}
        </View>
      </Tactile>
    </Animated.View>
  );
}


const makeStyles = (c: AppPalette) =>
  StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: c.background,
    },
    plainScreen: {
      flex: 1,
      backgroundColor: c.background,
    },
    scroll: {
      paddingHorizontal: 20,
      paddingTop: 18,
      paddingBottom: 24,
      maxWidth: 860,
      width: '100%',
      alignSelf: 'center',
    },
    topBar: {
      marginBottom: 40,
    },
    eyebrow: {
      ...Type.micro,
      color: c.primary,
      letterSpacing: 1.2,
    },
    headline: {
      ...Type.display,
      color: c.text,
      marginTop: 10,
    },
    subhead: {
      ...Type.body,
      color: c.textSecondary,
      marginTop: 12,
      maxWidth: 280,
    },
    // Cards flow side by side on wide screens and wrap (never squish) on
    // narrow ones; the Enroll-new-Class door rides on the same row.
    cardStack: {
      marginTop: 36,
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 14,
    },
    cardCell: {
      flexGrow: 1,
      flexShrink: 1,
      flexBasis: 250,
      minWidth: 0,
    },
    // The action door is not a class card — cap it so a wrapped row reads as
    // a side door instead of a stretched full-width slab.
    doorCell: {
      flexGrow: 0,
      flexShrink: 1,
      flexBasis: 250,
      maxWidth: 320,
    },
    cardCellInner: {
      flex: 1,
    },
    card: {
      borderRadius: BorderRadius.xl,
      padding: 20,
      minHeight: 132,
      overflow: 'hidden',
      flex: 1,
    },
    cardRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      flex: 1,
    },
    // Clay depth IS state: unselected cards rest, the selected card lifts
    // (same key light as the roster slabs), hint cards breathe slightly.
    cardResting: {
      backgroundColor: c.surface,
      ...Shadows.card,
    },
    cardSelected: {
      backgroundColor: c.primaryTint,
      ...Shadows.raised,
    },
    cardHint: {
      opacity: 0.88,
    },
    iconTile: {
      width: 44,
      height: 44,
      borderRadius: 14,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primaryTint,
    },
    iconTileSelected: {
      backgroundColor: c.surface,
    },
    cardCopy: {
      flex: 1,
      minWidth: 0,
    },
    cardBadgeText: {
      ...Type.caption,
      color: c.textSecondary,
      letterSpacing: 1.1,
      fontWeight: '700',
    },
    cardBadgeTextSelected: {
      color: c.primary,
    },
    cardCheck: {
      width: 24,
      height: 24,
      borderRadius: 12,
      backgroundColor: c.primary,
      alignItems: 'center',
      justifyContent: 'center',
      position: 'absolute',
      top: 16,
      right: 16,
    },
    cardName: {
      fontSize: 24,
      fontWeight: '700',
      letterSpacing: -0.5,
      color: c.text,
      marginTop: 2,
    },
    enrollNewCard: {
      borderRadius: BorderRadius.xl,
      padding: 20,
      minHeight: 132,
      flex: 1,
      backgroundColor: c.surface,
      borderWidth: 1.5,
      borderColor: c.hairline,
      borderStyle: 'dashed',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
    },
    enrollNewIcon: {
      width: 44,
      height: 44,
      borderRadius: 14,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primaryTint,
    },
    enrollNewTitle: {
      fontSize: 18,
      fontWeight: '700',
      letterSpacing: -0.4,
      color: c.text,
      flexShrink: 1,
    },
    footer: {
      paddingHorizontal: 20,
      paddingTop: 8,
      paddingBottom: 8,
      maxWidth: 860,
      width: '100%',
      alignSelf: 'center',
    },
    selectionNote: {
      ...Type.caption,
      color: c.textSecondary,
      textAlign: 'center',
      marginBottom: 12,
      minHeight: 18,
    },
    continuePress: {
      borderRadius: BorderRadius.lg,
    },
    continueButton: {
      minHeight: 56,
      borderRadius: BorderRadius.lg,
      backgroundColor: c.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    continueDisabled: {
      opacity: 0.25,
    },
    continueText: {
      color: c.textOnBrand,
      fontSize: 16,
      fontWeight: '700',
    },
  });

export const ClassSelectScreen = memo(ClassSelectScreenBase);
