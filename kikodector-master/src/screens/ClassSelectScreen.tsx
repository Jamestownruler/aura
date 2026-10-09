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

export type ClassCardVariant = 'resting' | 'suggested' | 'selected';

interface ClassSelectScreenProps {
  /** Pre-highlighted class id from last session (never auto-skips the picker). */
  initialSelection?: SectionId | null;
  /** Clock hint: before noon, the AM batch is the natural pick. */
  now?: Date;
  onContinue: (section: SectionId) => void;
}

/**
 * Class Select — dynamic classes (docs/enroll-new-class-plan.md): one card
 * per class in the store, then the dashed "Enroll new class" door on the
 * side. Check-in path: pick a class → Continue. Setup path: PIN → import a
 * DepEd E-Class Record → name/batch review → guided enrollment session.
 * No entrance stagger. Motion on this screen: press only.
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
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [enrollStage, setEnrollStage] = useState<'picker' | 'gate' | 'flow' | 'session'>('picker');
  const [setupSection, setSetupSection] = useState<SectionId | null>(null);
  const hintPeriod = useMemo(() => suggestedPeriod(now), [now]);
  const activeClass = selected ? classes.find((c) => c.id === selected) : undefined;
  const activeCount = activeClass ? counts[activeClass.id] : undefined;

  useEffect(() => {
    let cancelled = false;
    dbService.getClasses().then(async (rows) => {
      if (cancelled) return;
      setClasses(rows);
      try {
        const entries = await Promise.all(
          rows.map(async (record) => {
            try {
              const result = await dbService.getSectionEnrollmentCounts(record.id);
              return [record.id, result.total] as const;
            } catch {
              return null;
            }
          })
        );
        if (cancelled) return;
        const next: Record<string, number> = {};
        for (const entry of entries) {
          if (entry) next[entry[0]] = entry[1];
        }
        setCounts(next);
      } catch (error) {
        console.error('Failed to load enrollment counts:', error);
      }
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

        <Text style={styles.headline}>
          Which class is checking in
        </Text>
        <Text style={styles.subhead}>
          Morning and afternoon batches keep separate records.
        </Text>

        <View style={styles.cardStack} accessibilityLabel="Class selection">
          {classes.map((record) => {
            const isSelected = selected === record.id;
            const variant: ClassCardVariant = isSelected
              ? 'selected'
              : (selected === null && record.period === hintPeriod ? 'suggested' : 'resting');
            return (
              <View key={record.id} style={styles.cardCell}>
                <ClassCard
                  record={record}
                  variant={variant}
                  total={counts[record.id]}
                  onPress={() => {
                    haptic.select();
                    setSelected(record.id);
                  }}
                />
              </View>
            );
          })}

          {/* The setup door: same anatomy as the class cards, dashed border
              marks it as an action rather than a class. */}
          <View style={[styles.cardCell, styles.doorCell]}>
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
                <UserPlus size={20} color={colors.textSecondary} strokeWidth={1.75} />
              </View>
              <View style={styles.enrollNewCopy}>
                <Text style={styles.enrollNewTitle}>Enroll new class</Text>
                <Text style={styles.enrollNewSubtitle}>Import an E-Class Record (.xlsx)</Text>
              </View>
            </Tactile>
          </View>
        </View>
      </ScrollView>

      <View style={styles.footer}>
        <Text
          style={styles.selectionNote}
          accessibilityLiveRegion="polite"
          numberOfLines={1}
        >
          {activeClass
            ? (activeCount !== undefined
              ? `${activeClass.name}, ${activeCount} learners. Continue to find your name.`
              : `${activeClass.name}, Continue to find your name.`)
            : 'Pick a class to continue.'}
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

const ClassCard = memo(function ClassCard({
  record,
  variant,
  total,
  onPress,
}: {
  record: ClassRecord;
  variant: ClassCardVariant;
  total?: number;
  onPress: () => void;
}) {
  const colors = useAppColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const Icon = classIcon(record);
  const isSelected = variant === 'selected';
  const lateRule = record.mode === 'regular' ? 'late after 9:00 am.' : 'late after 12:40 pm.';

  return (
    <Tactile
      onPress={onPress}
      style={[
        styles.card,
        isSelected ? styles.cardSelected : styles.cardResting,
      ]}
      accessibilityLabel={`${periodLabel(record)} ${record.name}`}
      accessibilityRole="button"
      accessibilityState={{ selected: isSelected }}
    >
      <View style={styles.cardRow}>
        <View style={[styles.iconTile, isSelected && styles.iconTileSelected]}>
          {/* lucide component lookup — stable module identity, not a render-time component */}
          {/* eslint-disable-next-line react-hooks/static-components */}
          <Icon
            size={20}
            color={isSelected ? colors.primary : colors.textSecondary}
            strokeWidth={1.75}
          />
        </View>
        <View style={styles.cardCopy}>
          <Text style={[styles.cardBadgeText, isSelected && styles.cardBadgeTextSelected]}>
            {periodLabel(record)}
          </Text>
          <Text numberOfLines={1} style={styles.cardName}>{record.name}</Text>
          {total !== undefined && (
            <Text style={styles.cardMeta}>{total} learners, {lateRule}</Text>
          )}
          {variant === 'suggested' && (
            <Text style={styles.suggestedChip}>Suggested</Text>
          )}
        </View>
        {isSelected && (
          <View style={styles.cardCheck}>
            <Check size={14} color="#FFFFFF" strokeWidth={3} />
          </View>
        )}
      </View>
    </Tactile>
  );
});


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
    // Resting cards sit on the surface with a hairline edge; the selected
    // card is a tint wash with a 2px tint ring (RN has no inset shadow).
    cardResting: {
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.hairline,
      ...Shadows.card,
    },
    cardSelected: {
      backgroundColor: c.primaryTint,
      borderWidth: 2,
      borderColor: c.tintRing,
    },
    iconTile: {
      width: 44,
      height: 44,
      borderRadius: 14,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.hairline,
    },
    iconTileSelected: {
      backgroundColor: c.surface,
      borderColor: 'transparent',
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
    cardMeta: {
      fontSize: 13,
      fontWeight: '500',
      color: c.textSecondary,
      marginTop: 4,
    },
    suggestedChip: {
      alignSelf: 'flex-start',
      marginTop: 6,
      paddingVertical: 3,
      paddingHorizontal: 8,
      borderRadius: 999,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.hairline,
      fontSize: 11,
      fontWeight: '700',
      letterSpacing: 0.4,
      color: c.textSecondary,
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
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.hairline,
    },
    enrollNewCopy: {
      flex: 1,
      minWidth: 0,
    },
    enrollNewTitle: {
      fontSize: 18,
      fontWeight: '700',
      letterSpacing: -0.4,
      color: c.text,
      flexShrink: 1,
    },
    enrollNewSubtitle: {
      fontSize: 13,
      color: c.textSecondary,
      marginTop: 3,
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
