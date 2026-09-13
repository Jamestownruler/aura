import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import { useEffect, useMemo, useState } from 'react';
import { FileSpreadsheet } from 'lucide-react-native';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { BackButton } from '../components/ui/BackButton';
import { Glass } from '../components/ui/Glass';
import { Tactile } from '../components/ui/Tactile';
import { dbService } from '../services/db';
import { enrollmentService } from '../services/enrollmentService';
import { normalizeName, parseEclassRecord } from '../services/rosterImport';
import type { EclassMeta, ParsedStudent } from '../services/rosterImport';
import { generatePlaceholderLrn } from '../services/rosterImport';
import type { BatchPeriod, ClassRecord, SectionId } from '../config/sections';
import { BorderRadius, Type } from '../constants/theme';
import type { AppPalette } from '../constants/theme';
import { useAppColors } from '../theme/ThemeContext';
import { haptic } from '../utils/haptics';

interface NewClassFlowProps {
  onBack: () => void;
  onStart: (section: SectionId) => void;
}

/**
 * The setup pipeline, import-first (docs/enroll-new-class-plan.md): the DepEd
 * E-Class Record defines the class — its GRADE & SECTION header prefills the
 * editable name. A name that matches an existing class merges into it
 * (learners adopt their enrolled identity); otherwise a new class is created.
 * The batch pick (AM/PM) drives the clock hint and the default deadline.
 */
export function NewClassFlow({ onBack, onStart }: NewClassFlowProps) {
  const colors = useAppColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [step, setStep] = useState<'import' | 'review'>('import');
  const [fileName, setFileName] = useState('');
  const [meta, setMeta] = useState<EclassMeta | null>(null);
  const [students, setStudents] = useState<ParsedStudent[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [period, setPeriod] = useState<BatchPeriod>('am');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFile = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        multiple: false,
        copyToCacheDirectory: true,
        // octet-stream included: ECRs saved from messaging apps lose their
        // MIME type on Android. The parser is the real validator.
        type: [
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'application/vnd.ms-excel',
          'text/csv',
          'application/octet-stream',
        ],
      });
      if (picked.canceled || picked.assets.length === 0) return;
      const asset = picked.assets[0];
      const base64 = await FileSystem.readAsStringAsync(asset.uri, {
        encoding: FileSystem.EncodingType.Base64,
      });
      const parsed = parseEclassRecord(base64);
      if (!parsed.ok) {
        setError(parsed.error);
        return;
      }
      setFileName(asset.name ?? 'class list');
      setMeta(parsed.meta);
      setStudents(parsed.students);
      setWarnings(parsed.warnings);
      setName(parsed.meta.gradeSection ?? '');
      setStep('review');
    } catch (err) {
      console.error('Roster import failed:', err);
      setError('Could not read that file. Export the E-Class Record from Excel as .xlsx and try again.');
    } finally {
      setBusy(false);
    }
  };

  const commit = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const trimmedName = name.trim() || 'New class';
      const existingClass = await dbService.findClassByName(trimmedName);
      const id = existingClass?.id ?? dbService.newClassId();
      await dbService.upsertClass({
        id,
        name: trimmedName,
        period,
        mode: period === 'am' ? 'regular' : 'testing',
        createdAt: existingClass?.createdAt ?? new Date().toISOString(),
      });
      // Adopt enrolled identities by name — scoped to the class being
      // merged. A same-named learner from a DIFFERENT class is a different
      // person: they get their own section-scoped placeholder id instead of
      // stealing the other class's identity (and its biometrics).
      const existing = new Map<string, string>();
      if (existingClass) {
        for (const candidate of await enrollmentService.getMatcherCandidates(id)) {
          const key = normalizeName(candidate.name);
          if (key && !existing.has(key)) existing.set(key, candidate.lrn);
        }
      }
      const adoptedByName = new Map<string, number>();
      const usedLrns = new Set<string>();
      for (const student of students) {
        const key = normalizeName(student.name);
        const occurrence = adoptedByName.get(key) ?? 0;
        adoptedByName.set(key, occurrence + 1);
        const match = occurrence === 0 ? existing.get(key) : undefined;
        // Provisional ids from the parser carry no section — recompute with
        // the class id so same-named learners in different classes can never
        // collide on the attendance (lrn, school_date, section) key.
        const lrn = match && !usedLrns.has(match) ? match : generatePlaceholderLrn(key, student.gender, occurrence, id);
        usedLrns.add(lrn);
        await enrollmentService.saveEnrollment(lrn, {
          name: student.name,
          gender: student.gender,
          section: id,
        });
      }
      haptic.success();
      onStart(id);
    } catch (err) {
      console.error('Failed to create class:', err);
      haptic.error();
      setError('Something went wrong while saving the class. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const [existingClass, setExistingClass] = useState<ClassRecord | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    dbService.findClassByName(name).then((record) => {
      // An empty/unknown name resolves to "no match" — a new class.
      if (!cancelled) setExistingClass(name.trim() ? record : undefined);
    }).catch(() => {
      if (!cancelled) setExistingClass(undefined);
    });
    return () => {
      cancelled = true;
    };
  }, [name]);

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <BackButton onPress={() => {
          if (step === 'review') {
            setStep('import');
          } else {
            onBack();
          }
        }} />
        <Text style={styles.headerTitle}>Enroll new class</Text>
        <View style={styles.headerSpacer} />
      </View>

      {step === 'import' ? (
        <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          <Animated.View entering={FadeInDown.delay(0).duration(240)} style={styles.intro}>
            <Text style={styles.eyebrow}>CLASS SETUP</Text>
            <Text style={styles.headline}>Import the class list.</Text>
            <Text style={styles.subhead}>
              Open your DepEd E-Class Record — it names the class and lists the learners.
            </Text>
          </Animated.View>

          <Tactile
            onPress={handleFile}
            disabled={busy}
            style={styles.importHero}
            accessibilityLabel="Import a class list file"
            accessibilityRole="button"
          >
            <View style={styles.importHeroInner}>
              <View style={styles.importHeroIcon}>
                <FileSpreadsheet size={26} color={colors.primary} />
              </View>
              <Text style={styles.importHeroTitle}>{busy ? 'Reading file…' : 'Choose a class-list file'}</Text>
              <Text style={styles.importHeroSubtitle}>DepEd E-Class Record (.xlsx)</Text>
            </View>
          </Tactile>

          {error && (
            <Animated.View entering={FadeIn} style={styles.errorCard}>
              <Text style={styles.errorText}>{error}</Text>
            </Animated.View>
          )}

          <Tactile
            onPress={() => {
              haptic.select();
              setFileName('');
              setMeta(null);
              setStudents([]);
              setWarnings([]);
              setName('');
              setStep('review');
            }}
            style={styles.emptyLink}
            accessibilityRole="button"
          >
            <Text style={styles.emptyLinkText}>Start with an empty class</Text>
          </Tactile>
        </ScrollView>
      ) : (
        <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          <Animated.View entering={FadeInDown.delay(0).duration(240)} style={styles.intro}>
            <Text style={styles.eyebrow} numberOfLines={1}>{fileName || 'EMPTY CLASS'}</Text>
            <Text style={styles.headline}>Name this class.</Text>
          </Animated.View>

          <Glass style={styles.reviewCard}>
            <Text style={styles.label}>Class name</Text>
            <TextInput
              style={styles.textInput}
              value={name}
              onChangeText={setName}
              placeholder={meta?.gradeSection ?? 'e.g. 10-Rizal'}
              placeholderTextColor={colors.textSecondary}
              autoCapitalize="none"
            />
            {existingClass && (
              <Text style={styles.mergeNote}>
                “{existingClass.name}” already exists — imported learners merge into it.
              </Text>
            )}

            {meta && (
              <View style={styles.metaBlock}>
                {[meta.schoolName, meta.teacher, meta.schoolYear ? `SY ${meta.schoolYear}` : undefined]
                  .filter(Boolean)
                  .map((line) => (
                    <Text key={line} style={styles.metaLine} numberOfLines={1}>{line}</Text>
                  ))}
                <Text style={styles.learnerCount}>
                  {students.length > 0
                    ? `${students.length} learners · ${students.filter((s) => s.gender === 'M').length} M / ${students.filter((s) => s.gender === 'F').length} F`
                    : 'No learner names in this file'}
                </Text>
                {warnings.map((warning) => (
                  <Text key={warning} style={styles.warning}>{warning}</Text>
                ))}
              </View>
            )}

            <Text style={[styles.label, styles.batchLabel]}>Batch</Text>
            <View style={styles.batchRow}>
              <Tactile
                onPress={() => { haptic.select(); setPeriod('am'); }}
                style={[styles.batchOption, period === 'am' && styles.batchOptionOn]}
                accessibilityLabel="AM batch, regular schedule"
                accessibilityRole="button"
                accessibilityState={{ selected: period === 'am' }}
              >
                <Text style={[styles.batchOptionText, period === 'am' && styles.batchOptionTextOn]}>
                  AM — regular schedule
                </Text>
              </Tactile>
              <Tactile
                onPress={() => { haptic.select(); setPeriod('pm'); }}
                style={[styles.batchOption, period === 'pm' && styles.batchOptionOn]}
                accessibilityLabel="PM batch, testing schedule"
                accessibilityRole="button"
                accessibilityState={{ selected: period === 'pm' }}
              >
                <Text style={[styles.batchOptionText, period === 'pm' && styles.batchOptionTextOn]}>
                  PM — testing schedule
                </Text>
              </Tactile>
            </View>
          </Glass>

          <Tactile
            onPress={commit}
            disabled={busy}
            style={styles.commitPress}
            accessibilityLabel="Create class and start enrolling"
            accessibilityRole="button"
          >
            <View style={[styles.commitButton, busy && styles.disabled]}>
              <Text style={styles.commitText}>
                {existingClass ? `Merge & enroll in ${existingClass.name}` : 'Create class & start enrolling'}
              </Text>
            </View>
          </Tactile>
        </ScrollView>
      )}
    </View>
  );
}

const makeStyles = (c: AppPalette) =>
  StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: c.background,
    },
    header: {
      height: 48,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
    },
    headerTitle: {
      fontSize: 15,
      fontWeight: '700',
      color: c.text,
    },
    headerSpacer: {
      width: 40,
    },
    scroll: {
      paddingHorizontal: 20,
      paddingBottom: 24,
      maxWidth: 560,
      width: '100%',
      alignSelf: 'center',
    },
    intro: {
      marginTop: 8,
      marginBottom: 20,
    },
    eyebrow: {
      fontSize: 11,
      fontWeight: '700',
      letterSpacing: 1.2,
      color: c.primary,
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
      maxWidth: 300,
    },
    importHero: {
      marginTop: 12,
      borderRadius: BorderRadius.xl,
      backgroundColor: c.surface,
      borderWidth: 2,
      borderColor: c.hairline,
      borderStyle: 'dashed',
    },
    importHeroInner: {
      alignItems: 'center',
      paddingVertical: 36,
      paddingHorizontal: 20,
    },
    importHeroIcon: {
      width: 64,
      height: 64,
      borderRadius: 20,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primaryTint,
    },
    importHeroTitle: {
      fontSize: 18,
      fontWeight: '700',
      letterSpacing: -0.4,
      color: c.text,
      marginTop: 16,
    },
    importHeroSubtitle: {
      ...Type.caption,
      color: c.textSecondary,
      fontWeight: '500',
      marginTop: 5,
    },
    errorCard: {
      marginTop: 16,
      borderRadius: BorderRadius.md,
      backgroundColor: c.dangerTint,
      padding: 14,
    },
    errorText: {
      color: c.danger,
      fontSize: 14,
      fontWeight: '500',
      lineHeight: 19,
    },
    emptyLink: {
      alignSelf: 'flex-start',
      marginTop: 20,
      paddingHorizontal: 4,
      paddingVertical: 6,
    },
    emptyLinkText: {
      color: c.primary,
      fontSize: 15,
      fontWeight: '600',
    },
    reviewCard: {
      borderRadius: BorderRadius.xl,
      padding: 16,
    },
    label: {
      ...Type.caption,
      color: c.textSecondary,
      marginBottom: 8,
    },
    textInput: {
      minHeight: 52,
      borderRadius: BorderRadius.md,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.hairline,
      paddingHorizontal: 16,
      color: c.text,
      fontSize: 15,
    },
    mergeNote: {
      ...Type.caption,
      color: c.textSecondary,
      marginTop: 8,
    },
    metaBlock: {
      marginTop: 12,
    },
    metaLine: {
      ...Type.caption,
      color: c.textSecondary,
      marginTop: 2,
    },
    learnerCount: {
      ...Type.headline,
      color: c.text,
      marginTop: 10,
    },
    warning: {
      ...Type.caption,
      color: c.late,
      marginTop: 6,
      lineHeight: 17,
    },
    batchLabel: {
      marginTop: 16,
    },
    batchRow: {
      flexDirection: 'row',
      gap: 10,
    },
    batchOption: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 12,
      paddingHorizontal: 8,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: 'rgba(0,0,0,0.08)',
      backgroundColor: c.surface,
    },
    batchOptionOn: {
      backgroundColor: c.primary,
      borderColor: c.primary,
    },
    batchOptionText: {
      color: c.primary,
      fontSize: 13,
      fontWeight: '700',
      textAlign: 'center',
    },
    batchOptionTextOn: {
      color: c.textOnBrand,
    },
    commitPress: {
      marginTop: 16,
      borderRadius: BorderRadius.lg,
    },
    commitButton: {
      minHeight: 56,
      borderRadius: BorderRadius.lg,
      backgroundColor: c.primary,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 16,
    },
    commitText: {
      color: c.textOnBrand,
      fontSize: 16,
      fontWeight: '700',
      textAlign: 'center',
    },
    disabled: {
      opacity: 0.45,
    },
  });
