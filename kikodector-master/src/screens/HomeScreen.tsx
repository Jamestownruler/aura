import { memo, useMemo } from 'react';
import { Check, Download, Fingerprint, Settings, Sparkles, Wrench } from 'lucide-react-native';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Avatar } from '../components/ui/Avatar';
import { Glass } from '../components/ui/Glass';
import { Hero } from '../components/ui/Hero';
import { ModePicker } from '../components/ui/ModePicker';
import { Tactile } from '../components/ui/Tactile';
import { Chip, MaxContentWidth, Shadows } from '../constants/theme';
import type { AppPalette } from '../constants/theme';
import { useAppColors, useAppLayout } from '../theme/ThemeContext';
import { haptic } from '../utils/haptics';
import { students } from '../config/rosterData';
import { CheckIn, Mode, Student } from '../types/attendance';

interface HomeScreenProps {
  mode: Mode;
  late: boolean;
  selected: Student | null;
  records: CheckIn[];
  roster?: Student[];
  onMode: (mode: Mode) => void;
  onSelect: (student: Student) => void;
  onBiometric: () => void;
  onExport?: () => void;
  onSettings?: () => void;
  onSwitchClass?: () => void;
  onDemo?: () => void;
  demoDirty?: boolean;
  /** Active class name for the switch-class affordance. */
  className?: string;
}

function HomeScreenBase({
  mode,
  late,
  selected,
  records,
  roster,
  onMode,
  onSelect,
  onBiometric,
  onExport,
  onSettings,
  onSwitchClass,
  onDemo,
  demoDirty,
  className,
}: HomeScreenProps) {
  const colors = useAppColors();
  const { layout } = useAppLayout();
  const tablet = layout === 'tablet';
  const styles = useMemo(() => makeStyles(colors, tablet), [colors, tablet]);
  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={styles.screen}>
      <Hero mode={mode} late={late} onSettingsPress={onSettings} onSwitchClass={onSwitchClass} className={className}/>
      {tablet ? (
        <View style={styles.tabletColumns} key="tablet">
          <View style={styles.tabletRosterPane} pointerEvents="box-none">
            <Roster selected={selected} checkedIn={records} roster={roster} onSelect={onSelect} tablet={true}/>
          </View>
          <View style={styles.tabletActionPane} pointerEvents="box-none">
            <BiometricButton late={late} selected={selected} onPress={() => { haptic.select(); onBiometric(); }}/>
            {onExport && <ExportButton onPress={() => { haptic.select(); onExport(); }} />}
            <View style={styles.tabletModeRow}>
              <ModePicker mode={mode} late={late} onChange={(m) => { haptic.select(); onMode(m); }} inline={true}/>
            </View>
            {!selected && (
              <Text style={styles.selectionPrompt}>
                Find your name above, then continue.
              </Text>
            )}
          </View>
        </View>
      ) : (
      <ScrollView contentContainerStyle={styles.homeScroll} showsVerticalScrollIndicator={false} key="phone">
        <Roster selected={selected} checkedIn={records} roster={roster} onSelect={onSelect}/>
        <BiometricButton late={late} selected={selected} onPress={() => { haptic.select(); onBiometric(); }}/>
        {onExport && <ExportButton onPress={() => { haptic.select(); onExport(); }} />}
        {!selected && (
          <Text style={styles.selectionPrompt}>
            Find your name above, then continue.
          </Text>
        )}
      </ScrollView>
      )}
      {!tablet && <ModePicker mode={mode} late={late} onChange={(m) => { haptic.select(); onMode(m); }}/>}
      {onDemo && <DemoFab dirty={Boolean(demoDirty)} onPress={() => { haptic.select(); onDemo(); }} />}
    </SafeAreaView>
  );
}

function Roster({ selected, checkedIn, roster, onSelect, tablet }: { selected: Student | null; checkedIn: CheckIn[]; roster?: Student[]; onSelect: (student: Student) => void; tablet?: boolean }) {
  const colors = useAppColors();
  const styles = useMemo(() => makeStyles(colors, Boolean(tablet)), [colors, tablet]);
  const rosterStudents = useMemo(
    () => [...(roster ?? students)].sort((a, b) =>
      a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })
    ),
    [roster]
  );
  // Memoized lookup so rows depend on primitives, not rebuilt arrays.
  const loggedIds = useMemo(() => new Set(checkedIn.map((item) => item.id)), [checkedIn]);
  const loggedCount = loggedIds.size;
  return (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <View>
          <Text style={styles.sectionTitle}>Find your name</Text>
          <Text style={styles.sectionHint}>{rosterStudents.length} learners, {loggedCount} checked in.</Text>
        </View>
        <Text style={styles.counter}>{rosterStudents.length} learners</Text>
      </View>
      <Glass style={tablet ? styles.rosterGlassTablet : styles.rosterGlass}>
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.rosterContent}
          nestedScrollEnabled={true}
        >
          {rosterStudents.length === 0 && (
            <View style={styles.emptyState}>
              <Text style={styles.emptyText}>No learners in this class yet. Import the roster to begin.</Text>
            </View>
          )}
          {rosterStudents.map((student) => (
            <RosterRow
              key={student.id}
              student={student}
              isSelected={selected?.id === student.id}
              isLogged={loggedIds.has(student.id)}
              onSelect={onSelect}
            />
          ))}
        </ScrollView>
      </Glass>
    </View>
  );
}

const RosterRow = memo(function RosterRow({ student, isSelected, isLogged, onSelect }: {
  student: Student;
  isSelected: boolean;
  isLogged: boolean;
  onSelect: (student: Student) => void;
}) {
  const colors = useAppColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <Tactile
      onPress={() => { haptic.select(); onSelect(student); }}
      style={[styles.studentRow, isLogged ? styles.studentRowLogged : styles.studentRowRaised, isSelected && styles.studentSelected]}
      accessibilityLabel={`Select ${student.name}`}
      accessibilityRole="button"
      accessibilityState={{ selected: isSelected }}
    >
      <View style={styles.rowInner}>
        <Avatar student={student} small/>
        <View style={styles.studentCopy}>
          <Text numberOfLines={1} style={[styles.studentName, isLogged && styles.studentNameLogged]}>{student.name}</Text>
          <Text style={styles.studentId}>LRN {student.id}</Text>
        </View>
        {isLogged ? (
          <View style={styles.loggedPill}>
            <Check size={12} color={colors.success} strokeWidth={2.75}/>
            <Text style={styles.loggedText}>Logged</Text>
          </View>
        ) : isSelected ? (
          <Check size={19} color={colors.primary} strokeWidth={2.5}/>
        ) : null}
      </View>
    </Tactile>
  );
});

function BiometricButton({ late, selected, onPress }: { late: boolean; selected: Student | null; onPress: () => void }) {
  const colors = useAppColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <Tactile
      disabled={!selected}
      onPress={onPress}
      style={[styles.actionPress, !selected && styles.disabled]}
      accessibilityLabel="Continue to check-in - choose face, palm, phone or PIN"
      accessibilityRole="button"
      accessibilityState={{ disabled: !selected }}
    >
      <View style={[styles.actionButton, { backgroundColor: late ? colors.danger : colors.primary }]}>
        <View style={styles.actionIcon}>
          <Fingerprint size={23} color="#FFFFFF" strokeWidth={1.75}/>
        </View>
        <View style={styles.actionCopy}>
          <Text style={styles.actionTitle}>Choose how to check in</Text>
          <Text style={styles.actionSubtitle}>Face, palm, phone or PIN</Text>
        </View>
        <Sparkles size={19} color="#FFFFFF" strokeWidth={1.75}/>
      </View>
    </Tactile>
  );
}

function ExportButton({ onPress }: { onPress: () => void }) {
  const colors = useAppColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <Tactile
      onPress={onPress}
      style={styles.actionPress}
      accessibilityLabel="Export attendance file"
      accessibilityRole="button"
    >
      <View style={[styles.actionButton, styles.exportButton]}>
        <View style={styles.exportIcon}>
          <Download size={23} color={colors.textSecondary} strokeWidth={1.75}/>
        </View>
        <View style={styles.actionCopy}>
          <Text style={styles.exportTitle}>Export attendance</Text>
          <Text style={styles.exportSubtitle}>Save the attendance file (SF2)</Text>
        </View>
      </View>
    </Tactile>
  );
}

function DemoFab({ dirty, onPress }: { dirty: boolean; onPress: () => void }) {
  const colors = useAppColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <Pressable
      accessibilityLabel="Demo thresholds"
      onPress={onPress}
      style={({ pressed }) => [styles.demoFab, pressed && styles.demoFabPressed]}
    >
      <Settings size={22} color="#FFFFFF" strokeWidth={1.75}/>
      <View style={styles.demoWrench}>
        <Wrench size={11} color="#FFFFFF" strokeWidth={2.75}/>
      </View>
      {dirty ? <View style={styles.demoDot}/> : null}
    </Pressable>
  );
}

const makeStyles = (c: AppPalette, tablet = false) => StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: c.background,
    position: 'relative',
  },
  homeScroll: {
    paddingHorizontal: 16,
    paddingBottom: 112,
  },
  // Tablet topology: roster takes the wide left pane (it's the work surface);
  // actions stack in a narrow right pane, mode picker inlined instead of
  // floating over the roster.
  tabletColumns: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 24,
    maxWidth: MaxContentWidth,
    width: '100%',
    alignSelf: 'center',
    paddingHorizontal: 24,
    paddingTop: 24,
  },
  tabletRosterPane: {
    flex: 0.62,
    alignSelf: 'stretch',
  },
  tabletActionPane: {
    flex: 0.38,
    alignSelf: 'stretch',
  },
  tabletModeRow: {
    marginTop: 16,
  },
  section: {
    marginTop: 24,
    ...(tablet ? { flex: 1, marginTop: 0 } : null),
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  sectionTitle: {
    color: c.text,
    fontSize: 17,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  sectionHint: {
    color: c.textSecondary,
    fontSize: 13,
    marginTop: 4,
  },
  counter: {
    color: c.textSecondary,
    fontSize: 13,
    marginTop: 4,
  },
  rosterGlass: {
    height: 272,
    borderRadius: 18,
    overflow: 'hidden',
  },
  rosterGlassTablet: {
    flex: 1,
    minHeight: 420,
    borderRadius: 18,
    overflow: 'hidden',
  },
  rosterContent: {
    padding: 8,
    paddingBottom: 10,
  },
  emptyState: {
    paddingVertical: 32,
    alignItems: 'center',
    gap: 12,
  },
  emptyText: {
    color: c.textSecondary,
    fontSize: 14,
    textAlign: 'center',
  },
  rowInner: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    width: '100%',
  },
  studentRow: {
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 4,
    marginVertical: 2,
  },
  // Clay depth IS state: unlogged rows are raised slabs (top-left key light);
  // checked-in rows settle flat onto the roster surface — their ink recedes
  // and only a contact shadow remains. Selection tint rides on either.
  studentRowRaised: {
    backgroundColor: c.surface,
    ...Shadows.card,
  },
  studentRowLogged: {
    backgroundColor: c.background,
    ...Shadows.settled,
  },
  studentSelected: {
    backgroundColor: c.primaryTint,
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
  // Settled ink: checked-in names recede so unlogged names carry the weight.
  studentNameLogged: {
    color: c.textSecondary,
    fontWeight: '500',
  },
  studentId: {
    color: c.textSecondary,
    fontSize: 13,
    marginTop: 4,
  },
  loggedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: c.successTint,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  loggedText: {
    color: c.success,
    fontSize: 11,
    fontWeight: '700',
  },
  actionPress: {
    marginTop: 16,
    borderRadius: 18,
  },
  disabled: {
    opacity: 0.45,
  },
  actionButton: {
    minHeight: 64,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    borderRadius: 18,
  },
  actionIcon: {
    width: 40,
    height: 40,
    borderRadius: 13,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionCopy: {
    flex: 1,
  },
  actionTitle: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '700',
  },
  actionSubtitle: {
    color: 'rgba(255,255,255,0.78)',
    fontSize: 13,
    marginTop: 4,
  },
  // Secondary treatment: surface + hairline, text-ink title, secondary subtitle.
  exportButton: {
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.hairline,
  },
  exportIcon: {
    width: 40,
    height: 40,
    borderRadius: 13,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.hairline,
    alignItems: 'center',
    justifyContent: 'center',
  },
  exportTitle: {
    color: c.text,
    fontSize: 17,
    fontWeight: '700',
  },
  exportSubtitle: {
    color: c.textSecondary,
    fontSize: 13,
    marginTop: 4,
  },
  selectionPrompt: {
    color: c.textSecondary,
    fontSize: 13,
    textAlign: 'center',
    marginTop: 12,
  },
  demoFab: {
    position: 'absolute',
    right: 16,
    bottom: 16,
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Chip.background,
    zIndex: 4,
    elevation: 8,
  },
  demoFabPressed: {
    transform: [{ scale: 0.96 }],
    backgroundColor: Chip.background,
  },
  demoWrench: {
    position: 'absolute',
    right: 6,
    bottom: 6,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: c.late,
    alignItems: 'center',
    justifyContent: 'center',
  },
  demoDot: {
    position: 'absolute',
    top: 6,
    left: 6,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: c.late,
    borderWidth: 1,
    borderColor: Chip.background,
  },
  });

export const HomeScreen = memo(HomeScreenBase);
