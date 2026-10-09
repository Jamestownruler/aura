import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CircleDot, FileSpreadsheet, Hand, Lock, ScanFace, Search, UserPlus } from 'lucide-react-native';
import { Alert, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { Camera, useCameraDevice, useCameraPermission, usePhotoOutput } from 'react-native-vision-camera';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Avatar } from '../components/ui/Avatar';
import { BackButton } from '../components/ui/BackButton';
import { Glass } from '../components/ui/Glass';
import { Tactile } from '../components/ui/Tactile';
import type { SectionId } from '../config/sections';
import { dbService, type EnrollmentStateRow } from '../services/db';
import { enrollmentService } from '../services/enrollmentService';
import { BIOMETRIC_THRESHOLDS } from '../config/biometricThresholds';
import { findBestFaceMatch } from '../features/biometrics/face/faceMatcher';
import { findBestPalmMatch } from '../features/biometrics/palm/palmMatcher';
import { getFaceNetService } from '../features/biometrics/face/faceNetService';
import { assessLivenessBurst } from '../features/biometrics/face/blinkLiveness';
import type { LivenessChallenge } from '../features/biometrics/face/blinkLiveness';
import { getPalmRidgeService } from '../features/biometrics/palm/palmRidgeService';
import { bytesToBase64 } from '../features/biometrics/palm/palmRidge';
import { generatePlaceholderLrn, normalizeName, parseEclassRecord } from '../services/rosterImport';
import { detectFacesInImage } from '../utils/faceDetectionBridge';
import { evaluateFaceGoldilocks } from '../utils/faceGoldilocks';
import { toFileUri } from '../utils/fileUri';
import { analyzePalmImage, deleteRoiFile, resetPalmQualityStreak } from '../utils/palmRecognitionBridge';
import { playVoice } from '../utils/voice';
import type { EclassMeta, ParsedStudent } from '../services/rosterImport';
import { getInitials, getAvatarPalette } from '../utils/avatarUtils';
import { BorderRadius, Shadows, Type } from '../constants/theme';
import type { AppPalette } from '../constants/theme';
import { useAppColors } from '../theme/ThemeContext';
import { haptic } from '../utils/haptics';

interface EnrollmentSessionScreenProps {
  section: SectionId;
  /** Re-arms the PIN gate (teacher stepped away). */
  onLock: () => void;
  onExit: () => void;
}

/**
 * B8 (docs/bugfix-round-2.md): enrollment is the PERMANENT side — a template
 * minted from a photo, or by a third party under someone else's name, passes
 * every future check-in's liveness forever, because at check-in a live person
 * genuinely is present. So enrollment runs the SAME randomized dual challenge
 * as check-in (aura-v1_5.md). Bars are the live check-in bars (blinkLiveness.ts)
 * — no new calibration surface. Rollback: flip to false; the capture then
 * behaves exactly as before this change.
 */
const ENROLL_LIVENESS_ENABLED = true;

interface SessionStudent extends EnrollmentStateRow {
  initials: string;
  avatar: string;
  avatarText: string;
}

/**
 * Parsed E-Class Record awaiting teacher confirmation. `existing` maps
 * normalized name → already-enrolled identity so the preview can show what
 * will be adopted instead of duplicated (docs/roster-import.md).
 */
interface ImportPreview {
  fileName: string;
  meta: EclassMeta;
  students: ParsedStudent[];
  warnings: string[];
  existing: Map<string, { lrn: string; section: SectionId | undefined }>;
}

/**
 * Guided per-class enrollment: "5 of 23 enrolled" list where clay depth IS
 * state (raised = not enrolled, chips = partial, settled = done). Every
 * capture commits immediately in the capture screen, so this list can be
 * left and resumed at any time without losing work.
 */
export function EnrollmentSessionScreen({ section, onLock, onExit }: EnrollmentSessionScreenProps) {
  const colors = useAppColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  // Classes are data — the header shows the store-backed display name.
  const [sectionConfig, setSectionConfig] = useState<{ name: string } | null>(null);
  useEffect(() => {
    let cancelled = false;
    dbService.getClass(section).then((record) => {
      if (!cancelled) setSectionConfig(record ?? null);
    }).catch((error) => console.error('Failed to load class:', error));
    return () => {
      cancelled = true;
    };
  }, [section]);
  const [students, setStudents] = useState<SessionStudent[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [query, setQuery] = useState('');
  // LRN of the student the capture screen should open for (suggested next).
  const [captureFor, setCaptureFor] = useState<string | null>(null);
  // E-Class Record import: parsed preview awaiting commit, plus busy flags.
  const [importPreview, setImportPreview] = useState<ImportPreview | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  // Manual stragglers: a learner the ECR never listed.
  const [addOpen, setAddOpen] = useState(false);
  const [addName, setAddName] = useState('');
  const [addGender, setAddGender] = useState<'M' | 'F'>('M');
  const [addLrn, setAddLrn] = useState('');

  const commitAdd = async () => {
    const trimmed = addName.trim();
    if (!trimmed) {
      Alert.alert('Name required', "Enter the learner's name first.");
      return;
    }
    const provided = addLrn.trim();
    if (provided && !/^\d{12}$/.test(provided)) {
      Alert.alert('LRN looks wrong', 'LRNs are 12 digits. Leave the field empty to auto-generate one.');
      return;
    }
    const key = normalizeName(trimmed);
    const lrn = provided || generatePlaceholderLrn(key, addGender, 0, section);
    const existingLearners = await dbService.getSectionEnrollmentStates(section);
    if (existingLearners.some((s) => s.lrn === lrn)) {
      Alert.alert('Already enrolled', `${trimmed} is already in this class.`);
      return;
    }
    await enrollmentService.saveEnrollment(lrn, {
      name: trimmed,
      gender: addGender,
      section,
    });
    haptic.success();
    setAddOpen(false);
    setAddName('');
    setAddLrn('');
    setAddGender('M');
    load();
  };

  const load = useCallback(async () => {
    try {
      const [dbStates, candidates] = await Promise.all([
        dbService.getSectionEnrollmentStates(section),
        enrollmentService.getMatcherCandidates(section),
      ]);
      // Bundled roster students may not be in the DB yet — union by LRN.
      const byLrn = new Map<string, EnrollmentStateRow>();
      for (const student of candidates) {
        const dbRow = dbStates.find((row) => row.lrn === student.lrn);
        byLrn.set(student.lrn, {
          lrn: student.lrn,
          name: dbRow?.name || student.name,
          gender: dbRow?.gender ?? student.gender,
          hasFace:
            dbRow?.hasFace ||
            (student.faceEmbedding.length > 0),
          hasPalm:
            dbRow?.hasPalm ||
            (student.palmTemplate.length > 0),
        });
      }
      // DB-only rows (e.g. Gumamela seeds) that candidates already included
      // are covered above; anything left has no bundled presence.
      for (const row of dbStates) {
        if (!byLrn.has(row.lrn)) byLrn.set(row.lrn, row);
      }

      const list = [...byLrn.values()].map((row, index) => {
        const [avatar, avatarText] = getAvatarPalette(index);
        return {
          ...row,
          initials: getInitials(row.name),
          avatar,
          avatarText,
        };
      });
      // Work first: none → partial → done, then alphabetical.
      const rank = (s: EnrollmentStateRow) => (s.hasFace && s.hasPalm ? 2 : s.hasFace || s.hasPalm ? 1 : 0);
      list.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
      setStudents(list);
    } catch (error) {
      console.error('Failed to load enrollment states:', error);
      setStudents([]);
    } finally {
      setLoaded(true);
    }
  }, [section]);

  useEffect(() => {
    // load() is async — state lands in the promise chain, never synchronously.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  // Refresh states when a capture closes (captureFor → null).
  const captureWasOpen = useRef<boolean>(false);
  useEffect(() => {
    if (captureFor === null) {
      if (captureWasOpen.current) {
        captureWasOpen.current = false;
        load();
      }
    } else {
      captureWasOpen.current = true;
    }
  }, [captureFor, load]);

  const enrolledCount = students.filter((s) => s.hasFace || s.hasPalm).length;
  const doneCount = students.filter((s) => s.hasFace && s.hasPalm).length;
  const nextStudent = students.find((s) => !s.hasFace || !s.hasPalm) ?? null;

  // ---------------------------------------------------------------- import

  const pickAndParse = async () => {
    if (importBusy) return;
    setImportBusy(true);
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
        Alert.alert('Import failed', parsed.error);
        return;
      }
      // Enrolled identities of THIS class: the commit adopts a matched
      // learner's real LRN instead of minting a placeholder. Adoption is
      // class-scoped — a same-named learner from another class is a
      // different person and gets their own section-scoped id.
      const existing = new Map<string, { lrn: string; section: SectionId | undefined }>();
      for (const candidate of await enrollmentService.getMatcherCandidates(section)) {
        const key = normalizeName(candidate.name);
        if (key && !existing.has(key)) {
          existing.set(key, { lrn: candidate.lrn, section: candidate.section });
        }
      }
      setImportPreview({
        fileName: asset.name ?? 'class list',
        meta: parsed.meta,
        students: parsed.students,
        warnings: parsed.warnings,
        existing,
      });
    } catch (error) {
      console.error('Roster import failed:', error);
      Alert.alert('Import failed', 'Could not read that file. Export the E-Class Record from Excel as .xlsx and try again.');
    } finally {
      setImportBusy(false);
    }
  };

  const commitImport = async () => {
    if (!importPreview || importBusy) return;
    setImportBusy(true);
    try {
      const adoptedByName = new Map<string, number>();
      const usedLrns = new Set<string>();
      for (const student of importPreview.students) {
        const key = normalizeName(student.name);
        const occurrence = adoptedByName.get(key) ?? 0;
        adoptedByName.set(key, occurrence + 1);
        // Adopt the matched identity for the first occurrence of a name only —
        // two same-named learners must never merge into one record.
        const existing = occurrence === 0 ? importPreview.existing.get(key) : undefined;
        // Placeholder ids are recomputed with the class id (parser ids carry
        // no section) so cross-class same-name learners never collide.
        const lrn =
          existing && !usedLrns.has(existing.lrn)
            ? existing.lrn
            : generatePlaceholderLrn(key, student.gender, occurrence, section);
        usedLrns.add(lrn);
        await enrollmentService.saveEnrollment(lrn, {
          name: student.name,
          gender: student.gender,
          section,
        });
      }
      haptic.success();
      setImportPreview(null);
      load();
    } catch (error) {
      console.error('Failed to save imported roster:', error);
      haptic.error();
      Alert.alert('Import failed', 'Something went wrong while saving the roster. Try again.');
    } finally {
      setImportBusy(false);
    }
  };

  const filtered = useMemo(() => {
    if (!query.trim()) return students;
    const q = query.trim().toLowerCase();
    return students.filter(
      (s) => s.name.toLowerCase().includes(q) || s.lrn.includes(q)
    );
  }, [students, query]);

  // B9 (docs/bugfix-round-2.md): recapture commits via upsert, so a stray tap on
  // a completed row used to replace both saved templates with no confirmation
  // and no way back. Confirm only when there is something to lose.
  const openCapture = useCallback((student: SessionStudent) => {
    if (!(student.hasFace && student.hasPalm)) {
      setCaptureFor(student.lrn);
      return;
    }
    Alert.alert(
      `Recapture ${student.name}?`,
      'This replaces the saved face and palm templates with new captures. The old ones cannot be recovered.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Recapture', onPress: () => setCaptureFor(student.lrn) },
      ]
    );
  }, []);

  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={styles.screen}>
      <View style={styles.header}>
        <BackButton onPress={onExit} />
        <Text style={styles.headerTitle}>Enroll {sectionConfig?.name ?? ''}</Text>
        <Tactile onPress={() => { haptic.select(); onLock(); }} style={styles.lockButton} accessibilityLabel="Lock enrollment session" accessibilityRole="button">
          <Lock size={17} color={colors.primary} />
        </Tactile>
      </View>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.progressCard}>
          <Text style={styles.progressCount}>
            {enrolledCount} of {students.length} enrolled
          </Text>
          <Text style={styles.progressDetail}>
            {doneCount} with face and palm, {enrolledCount - doneCount} partial.
          </Text>
          {students.length > 0 && (
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { flex: enrolledCount / students.length }]} />
              <View style={{ flex: Math.max(students.length - enrolledCount, 1) }} />
            </View>
          )}
        </View>

        <Tactile
          onPress={() => { haptic.select(); pickAndParse(); }}
          disabled={importBusy}
          style={styles.importCard}
          accessibilityLabel="Import roster from a DepEd E-Class Record file"
          accessibilityRole="button"
        >
          <View style={styles.importIcon}>
            <FileSpreadsheet size={19} color={colors.primary} />
          </View>
          <View style={styles.importCopy}>
            <Text style={styles.importTitle}>{importBusy ? 'Reading file…' : 'Import roster'}</Text>
            <Text style={styles.importSubtitle}>From a DepEd E-Class Record (.xlsx)</Text>
          </View>
        </Tactile>

        <Tactile
          onPress={() => { haptic.select(); setAddOpen(true); }}
          style={styles.importCard}
          accessibilityLabel="Add a learner manually"
          accessibilityRole="button"
        >
          <View style={styles.importIcon}>
            <UserPlus size={19} color={colors.primary} />
          </View>
          <View style={styles.importCopy}>
            <Text style={styles.importTitle}>Add learner</Text>
            <Text style={styles.importSubtitle}>Type a name. For stragglers the ECR missed.</Text>
          </View>
        </Tactile>

        {loaded && nextStudent && (
            <Tactile
              onPress={() => { haptic.select(); setCaptureFor(nextStudent.lrn); }}
              style={styles.nextCard}
              accessibilityLabel={`Enroll next: ${nextStudent.name}`}
              accessibilityRole="button"
            >
              <Avatar student={{ name: nextStudent.name, id: nextStudent.lrn, initials: nextStudent.initials, avatar: nextStudent.avatar, avatarText: nextStudent.avatarText, gender: nextStudent.gender }} small />
              <View style={styles.nextCopy}>
                <Text style={styles.nextLabel}>Next student</Text>
                <Text numberOfLines={1} style={styles.nextName}>{nextStudent.name}</Text>
                <Text style={styles.nextState}>
                  {!nextStudent.hasFace && !nextStudent.hasPalm
                    ? 'Needs face and palm'
                    : nextStudent.hasFace
                      ? 'Needs palm'
                      : 'Needs face'}
                </Text>
              </View>
              <View style={styles.nextArrow}>
                <CircleDot size={20} color={colors.primary} />
              </View>
            </Tactile>
        )}

        {students.length > 20 && (
          <View style={styles.searchWrap}>
            <Search size={16} color={colors.textSecondary} />
            <TextInput
              style={styles.searchInput}
              value={query}
              onChangeText={setQuery}
              placeholder="Find a student"
              placeholderTextColor={colors.textSecondary}
            />
          </View>
        )}

        <Glass style={styles.listGlass}>
          <ScrollView
            showsVerticalScrollIndicator={false}
            nestedScrollEnabled
            contentContainerStyle={styles.listContent}
          >
            {loaded && filtered.length === 0 && (
              <View style={styles.emptyState}>
                <Text style={styles.emptyText}>
                  {students.length === 0
                    ? 'No students in this class yet. Import the roster first.'
                    : 'No student matches that search.'}
                </Text>
              </View>
            )}
            {filtered.map((student) => {
              const done = student.hasFace && student.hasPalm;
              const partial = student.hasFace || student.hasPalm;
              return (
                <Tactile
                  key={student.lrn}
                  onPress={() => { haptic.select(); openCapture(student); }}
                  style={[
                    styles.studentRow,
                    done ? styles.rowDone : styles.rowPending,
                  ]}
                  accessibilityLabel={`Enroll ${student.name}${done ? ', complete' : partial ? ', partial' : ''}`}
                  accessibilityRole="button"
                >
                  <View style={styles.rowInner}>
                    <Avatar student={{ name: student.name, id: student.lrn, initials: student.initials, avatar: student.avatar, avatarText: student.avatarText, gender: student.gender }} small />
                    <View style={styles.studentCopy}>
                      <Text numberOfLines={1} style={[styles.studentName, done && styles.studentNameDone]}>{student.name}</Text>
                      <Text style={styles.studentId}>LRN {student.lrn}</Text>
                    </View>
                    <View style={styles.stateChips}>
                      <StateChip icon="face" on={student.hasFace} label="Face" />
                      <StateChip icon="palm" on={student.hasPalm} label="Palm" />
                    </View>
                  </View>
                </Tactile>
              );
            })}
          </ScrollView>
        </Glass>
      </ScrollView>

      {importPreview !== null && (
        <ImportPreviewOverlay
          preview={importPreview}
          section={section}
          sectionName={sectionConfig?.name ?? 'this class'}
          busy={importBusy}
          onCommit={commitImport}
          onCancel={() => { if (!importBusy) setImportPreview(null); }}
        />
      )}

      {addOpen && (
        <View style={styles.captureOverlay}>
          <View style={styles.captureCard}>
            <Text style={styles.captureTitle}>Add learner</Text>
            <Text style={styles.captureStageLabel}>MANUAL ENTRY</Text>

            <Text style={styles.fieldLabel}>Full name</Text>
            <TextInput
              style={styles.fieldInput}
              value={addName}
              onChangeText={setAddName}
              placeholder="Surname, First Name M."
              placeholderTextColor={colors.textSecondary}
              autoFocus
            />

            <Text style={styles.fieldLabel}>LRN (optional)</Text>
            <TextInput
              style={styles.fieldInput}
              value={addLrn}
              onChangeText={setAddLrn}
              placeholder="12 digits. Leave empty to auto-generate."
              placeholderTextColor={colors.textSecondary}
              keyboardType="number-pad"
              maxLength={12}
            />

            <Text style={styles.fieldLabel}>Gender</Text>
            <View style={styles.genderRow}>
              <Tactile
                onPress={() => { haptic.select(); setAddGender('M'); }}
                style={[styles.genderOption, addGender === 'M' && styles.genderOptionOn]}
                accessibilityRole="button"
                accessibilityState={{ selected: addGender === 'M' }}
              >
                <Text style={[styles.genderOptionText, addGender === 'M' && styles.genderOptionTextOn]}>Male</Text>
              </Tactile>
              <Tactile
                onPress={() => { haptic.select(); setAddGender('F'); }}
                style={[styles.genderOption, addGender === 'F' && styles.genderOptionOn]}
                accessibilityRole="button"
                accessibilityState={{ selected: addGender === 'F' }}
              >
                <Text style={[styles.genderOptionText, addGender === 'F' && styles.genderOptionTextOn]}>Female</Text>
              </Tactile>
            </View>

            <Tactile
              onPress={commitAdd}
              disabled={!addName.trim()}
              style={[styles.captureButton, !addName.trim() && styles.captureButtonOff]}
              accessibilityRole="button"
              accessibilityLabel="Add learner to this class"
            >
              <Text style={styles.captureButtonText}>Add to class</Text>
            </Tactile>
            <Tactile
              onPress={() => { setAddOpen(false); setAddName(''); setAddLrn(''); }}
              style={styles.captureSecondary}
              accessibilityRole="button"
              accessibilityLabel="Cancel adding learner"
            >
              <Text style={styles.captureSecondaryText}>Cancel</Text>
            </Tactile>
          </View>
        </View>
      )}

      {captureFor !== null && (() => {
        const student = students.find((s) => s.lrn === captureFor);
        if (!student) return null;
        return (
          <EnrollmentCaptureScreen
            section={section}
            lrn={student.lrn}
            studentName={student.name}
            hasFace={student.hasFace}
            hasPalm={student.hasPalm}
            onDone={() => setCaptureFor(null)}
          />
        );
      })()}
    </SafeAreaView>
  );
}

function StateChip({ icon, on, label }: { icon: 'face' | 'palm'; on: boolean; label: string }) {
  const colors = useAppColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const Icon = icon === 'face' ? ScanFace : Hand;
  return (
    <View style={[styles.chip, on ? styles.chipOn : styles.chipOff]}>
      <Icon size={13} color={on ? colors.success : colors.textSecondary} strokeWidth={2.4} />
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </View>
  );
}

// ---------------------------------------------------------------- import preview

/**
 * Confirmation step before anything touches the DB: the parsed school/section
 * header, every learner with gender and adoption state, and the placeholder-ID
 * note — the ECR carries no LRN, so unmatched learners get device-generated
 * IDs until a real one is added (docs/roster-import.md).
 */
function ImportPreviewOverlay({
  preview,
  section,
  sectionName,
  busy,
  onCommit,
  onCancel,
}: {
  preview: ImportPreview;
  section: SectionId;
  sectionName: string;
  busy: boolean;
  onCommit: () => void;
  onCancel: () => void;
}) {
  // Section values are class ids — labels resolve from the classes table.
  const [classNameById, setClassNameById] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    let cancelled = false;
    dbService.getClasses().then((rows) => {
      if (!cancelled) setClassNameById(new Map(rows.map((r) => [r.id, r.name])));
    }).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  const colors = useAppColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const maleCount = preview.students.filter((s) => s.gender === 'M').length;
  const femaleCount = preview.students.length - maleCount;
  const adoptedCount = new Set(
    preview.students
      .map((s) => normalizeName(s.name))
      .filter((key) => preview.existing.has(key))
  ).size;
  const metaLines = [
    preview.meta.gradeSection,
    preview.meta.schoolName,
    preview.meta.teacher,
    preview.meta.schoolYear ? `SY ${preview.meta.schoolYear}` : undefined,
  ].filter(Boolean) as string[];

  return (
    <View style={styles.captureOverlay}>
      <View style={[styles.captureCard, styles.previewCard]}>
        <Text style={styles.captureTitle} numberOfLines={1}>{preview.fileName}</Text>
        <Text style={styles.captureStageLabel}>E-CLASS RECORD</Text>

        {metaLines.length > 0 ? (
          metaLines.map((line) => (
            <Text key={line} style={styles.previewMeta} numberOfLines={1}>{line}</Text>
          ))
        ) : (
          <Text style={styles.previewMeta}>The header is blank in this file.</Text>
        )}

        <Text style={styles.previewCount}>
          {preview.students.length > 0
            ? `${preview.students.length} learners, ${maleCount} M / ${femaleCount} F`
            : 'No learner names yet'}
        </Text>

        {preview.students.length > 0 && adoptedCount > 0 && (
          <Text style={styles.previewMeta}>{adoptedCount} already enrolled. Their records will be kept.</Text>
        )}
        {preview.warnings.map((warning) => (
          <Text key={warning} style={styles.previewWarn}>{warning}</Text>
        ))}
        {preview.students.length === 0 && (
          <Text style={styles.previewWarn}>
            This template is empty. Fill the MALE/FEMALE names in the INPUT DATA sheet first.
          </Text>
        )}

        {preview.students.length > 0 && (
          <View style={[styles.previewList, styles.previewScroll]}>
            <ScrollView showsVerticalScrollIndicator={false}>
              {preview.students.map((student) => {
                const existing = preview.existing.get(normalizeName(student.name));
                // Section values are dynamic class ids — compare by id, label
                // by the other class's name.
                const adoptedHere = existing?.section === section;
                const otherClassName = existing?.section
                  ? classNameById.get(existing.section) ?? 'another class'
                  : undefined;
                return (
                  <View key={student.lrn} style={styles.previewRow}>
                    <Text numberOfLines={1} style={styles.previewName}>{student.name}</Text>
                    <View style={styles.previewChip}>
                      <Text style={styles.previewChipText}>{student.gender}</Text>
                    </View>
                    {existing && (
                      <View style={[styles.previewChip, adoptedHere ? styles.previewChipOn : styles.previewChipMove]}>
                        <Text style={[styles.previewChipText, adoptedHere && styles.previewChipTextOn]}>
                          {adoptedHere ? 'Enrolled' : `From ${otherClassName}`}
                        </Text>
                      </View>
                    )}
                  </View>
                );
              })}
            </ScrollView>
          </View>
        )}

        {preview.students.length > 0 && (
          <Text style={styles.previewNote}>
            Learners not already enrolled get a device-generated ID (starts with 9) until a real LRN is added.
          </Text>
        )}

        <Tactile
          onPress={onCommit}
          disabled={preview.students.length === 0 || busy}
          style={[styles.captureButton, (preview.students.length === 0 || busy) && styles.captureButtonOff]}
          accessibilityLabel={`Import ${preview.students.length} students into ${sectionName}`}
          accessibilityRole="button"
        >
          <Text style={styles.captureButtonText}>
            {busy ? 'Importing…' : `Import ${preview.students.length || ''} into ${sectionName}`}
          </Text>
        </Tactile>
        <Tactile onPress={onCancel} disabled={busy} style={styles.captureSecondary} accessibilityLabel="Cancel import" accessibilityRole="button">
          <Text style={styles.captureSecondaryText}>Cancel</Text>
        </Tactile>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- capture

type CaptureStage = 'face' | 'palm' | 'done';

/**
 * Guided per-student capture: face → palm → done. Runs the SAME pipeline as
 * check-in (goldilocks gate, DETECT→CROP→EMBED, collision check) with a
 * stricter story: the enrollment template is the reference for every future
 * 1:1 match, so failures tell the teacher what to do in plain words. Every
 * biometric commits the instant it passes — a stopped session loses nothing.
 */
function EnrollmentCaptureScreen({
  section,
  lrn,
  studentName,
  hasFace,
  hasPalm,
  onDone,
}: {
  section: SectionId;
  lrn: string;
  studentName: string;
  hasFace: boolean;
  hasPalm: boolean;
  onDone: () => void;
}) {
  const colors = useAppColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const device = useCameraDevice('front');
  const { hasPermission, requestPermission } = useCameraPermission();
  const photoOutput = usePhotoOutput();
  // Resume partials (face-only → palm); everything else captures from the
  // top, including done students — recapture overwrites via upsert.
  const [stage, setStage] = useState<CaptureStage>(hasFace && !hasPalm ? 'palm' : 'face');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    // B4 (docs/bugfix-round-2.md): scope the module-level quality streak to
    // this enrollment session, so a check-in reject can't soften this capture
    // (and vice versa).
    resetPalmQualityStreak();
    if (!hasPermission) requestPermission();
  }, [hasPermission, requestPermission]);

  const capture = async () => {
    if (busy || stage === 'done') return;
    if (!photoOutput || !device || !hasPermission) {
      setMessage('Camera is not ready.');
      return;
    }

    setBusy(true);
    setMessage(stage === 'face' ? 'Checking face…' : 'Scanning palm…');
    // B2: declared OUTSIDE the try on purpose — a `let` inside a try block is
    // invisible to that block's own catch/finally clauses (this exact mistake
    // is why the first tsc run failed on line 908).
    let palmRoiUri: string | undefined;
    try {
      const photoFile = await photoOutput.capturePhotoToFile(
        { enableShutterSound: false },
        {}
      );
      const photoPath = photoFile.filePath;
      const disposePhoto = () => {
        FileSystem.deleteAsync(toFileUri(photoPath), { idempotent: true }).catch(() => {});
      };

      const result = await (async () => {
        try {
          if (stage === 'face') {
            const detection = await detectFacesInImage(photoPath);
            if (!detection.success || !detection.faces || detection.faces.length === 0) {
              throw new Error('No face found. Hold the phone at eye level and try again.');
            }
            const gate = evaluateFaceGoldilocks(detection.faces);
            if (!gate.ok) {
              throw new Error(`${gate.message} Then tap capture again.`);
            }

            // B8 (docs/bugfix-round-2.md): enrollment liveness — the same
            // randomized dual challenge as check-in (aura-v1_5.md). Fail-OPEN
            // when probes are unavailable (infrastructure must never lock a
            // student out); fail-CLOSED when probes ran and saw no motion.
            // Burst frames are deleted immediately after each attempt.
            if (ENROLL_LIVENESS_ENABLED) {
              const livenessUris = [photoPath];
              let livenessAvailable = false;
              let livenessPassed = false;
              const firstChallenge: LivenessChallenge = Math.random() < 0.5 ? 'blink' : 'mouth';
              for (let attempt = 0; attempt < 2 && !livenessPassed; attempt++) {
                const challenge: LivenessChallenge =
                  attempt === 0 ? firstChallenge : firstChallenge === 'blink' ? 'mouth' : 'blink';
                try {
                  setMessage(
                    attempt === 1
                      ? 'Almost. Once more.'
                      : challenge === 'mouth'
                        ? 'Open your mouth wide…'
                        : 'Look at the camera and blink…'
                  );
                  for (let k = 0; k < 4; k++) {
                    await new Promise((r) => setTimeout(r, 400));
                    const burstFile = await photoOutput.capturePhotoToFile(
                      { enableShutterSound: false },
                      {}
                    );
                    livenessUris.push(burstFile.filePath);
                  }
                  const burst = await assessLivenessBurst(livenessUris, challenge);
                  livenessPassed = burst.blinked;
                  livenessAvailable = livenessAvailable || burst.available;
                  console.log(
                    `ENROLL LIVENESS: challenge=${challenge} attempt=${attempt + 1} ` +
                      `passed=${burst.blinked} scores=[${burst.blinkScores.map((v) => v.toFixed(2)).join(',')}]`
                  );
                } catch (livenessError) {
                  console.warn('ENROLL LIVENESS: probe error — proceeding', livenessError);
                }
              }
              for (const uri of livenessUris.slice(1)) {
                FileSystem.deleteAsync(toFileUri(uri), { idempotent: true }).catch(() => {});
              }
              if (livenessAvailable && !livenessPassed) {
                throw new Error('Liveness check failed. Follow the prompt, then tap capture again.');
              }
            }

            await getFaceNetService().initializeWithRetry(2);
            const embedded = await getFaceNetService().extractCroppedFaceEmbeddingFromFile(
              photoPath,
              detection.faces[0],
              detection.imageWidth!,
              detection.imageHeight!
            );
            if (!embedded.success || embedded.embedding.length === 0) {
              throw new Error(embedded.error ?? 'Face scan failed. Try again in better light.');
            }

            // Device-wide collision: one face cannot belong to two students,
            // even across AM/PM classes.
            const candidates = await enrollmentService.getMatcherCandidates();
            const collision = findBestFaceMatch(embedded.embedding, candidates, BIOMETRIC_THRESHOLDS.FACE_COLLISION);
            if (collision.matched && collision.student && collision.student.id !== lrn) {
              throw new Error('This face is already enrolled as another student. Check the selected name, then try again.');
            }
            return { kind: 'face' as const, embedding: embedded.embedding };
          }

          const palm = await analyzePalmImage(photoPath);
          if (!palm.success || !palm.embedding || palm.embedding.length === 0) {
            throw new Error(palm.error ?? 'Palm scan failed. Place the hand flat over the guide.');
          }
          palmRoiUri = palm.roiUri;
          const candidates = await enrollmentService.getMatcherCandidates();
          const collision = findBestPalmMatch(palm.embedding, candidates, BIOMETRIC_THRESHOLDS.PALM_COLLISION);
          if (collision.matched && collision.student && collision.student.id !== lrn) {
            throw new Error('This palm is already enrolled as another student. Check the selected name, then try again.');
          }
          // B1 (docs/bugfix-round-2.md): the ridge/CompCode reference comes from
          // the SAME 160x160 ROI the embedding just consumed (one native decode,
          // two consumers). Without this, `claimed.ridgeCode` could only come
          // from the bundled asset JSON, so fusion silently skipped for every
          // learner enrolled on the device. Any failure → undefined = plain 1.7.
          let ridgeCode: string | undefined;
          if (palmRoiUri) {
            const code = await getPalmRidgeService().extractRidgeCodeFromFile(palmRoiUri);
            ridgeCode = code ? bytesToBase64(code) : undefined;
            console.log(
              `ENROLL RIDGE: ${ridgeCode ? 'code captured' : 'unavailable — fusion will skip'}`
            );
          }
          return { kind: 'palm' as const, embedding: palm.embedding, ridgeCode };
        } finally {
          disposePhoto();
        }
      })();

      // Commit immediately — merge semantics keep the other biometric safe.
      // B1: the ridge code rides along with the palm template it was extracted
      // from, so the stored pair always comes from the same capture.
      await enrollmentService.saveEnrollment(lrn, {
        name: studentName,
        section,
        ...(result.kind === 'face'
          ? { faceEmbedding: result.embedding }
          : { palmTemplate: result.embedding, ridgeCode: result.ridgeCode }),
      });
      haptic.success();
      playVoice('export_done');

      if (stage === 'face') {
        setMessage('Face saved. Now the palm.');
        setStage('palm');
      } else {
        setMessage(null);
        setStage('done');
      }
    } catch (err) {
      haptic.error();
      console.error('Enrollment capture failed:', err);
      setMessage(err instanceof Error ? err.message : 'Capture failed. Try again.');
    } finally {
      // B2: the ROI file is ours to clean up on every exit path (the bridge
      // only deletes it itself on its own failure paths).
      deleteRoiFile(palmRoiUri);
      setBusy(false);
    }
  };

  return (
    <View style={styles.captureOverlay}>
      <View style={styles.captureCard}>
        <Text style={styles.captureTitle} numberOfLines={1}>{studentName}</Text>
        <Text style={styles.captureStageLabel}>
          {stage === 'face' ? '1. Face' : '2. Palm'}
        </Text>

        {Platform.OS !== 'web' && hasPermission && device ? (
          <View style={styles.cameraBox}>
            <Camera style={{ flex: 1 }} device={device} isActive outputs={[photoOutput]} />
            {stage === 'palm' && (
              <View style={styles.palmGuide} pointerEvents="none">
                <Text style={styles.palmGuideText}>Hold the hand flat over the box</Text>
              </View>
            )}
          </View>
        ) : (
          <View style={[styles.cameraBox, styles.cameraPlaceholder]}>
            <Text style={styles.cameraPlaceholderText}>Camera unavailable</Text>
          </View>
        )}

        {message && <Text style={styles.captureBody}>{message}</Text>}

        <Tactile
          onPress={capture}
          disabled={busy || stage === 'done'}
          style={[styles.captureButton, (busy || stage === 'done') && styles.captureButtonOff]}
          accessibilityLabel={stage === 'face' ? 'Capture face' : 'Capture palm'}
          accessibilityRole="button"
        >
          <Text style={styles.captureButtonText}>
            {busy ? 'Working…' : stage === 'face' ? 'Capture face' : 'Capture palm'}
          </Text>
        </Tactile>
        <Tactile onPress={onDone} style={styles.captureSecondary} accessibilityLabel="Back to enrollment list" accessibilityRole="button">
          <Text style={styles.captureSecondaryText}>Back to list</Text>
        </Tactile>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- styles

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
    lockButton: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.primaryTint,
    },
    scroll: {
      paddingHorizontal: 16,
      paddingBottom: 24,
    },
    progressCard: {
      backgroundColor: c.surface,
      borderRadius: BorderRadius.xl,
      padding: 20,
      ...Shadows.card,
    },
    progressCount: {
      ...Type.display,
      color: c.text,
    },
    progressDetail: {
      ...Type.caption,
      color: c.textSecondary,
      marginTop: 6,
    },
    progressTrack: {
      flexDirection: 'row',
      height: 8,
      borderRadius: 4,
      backgroundColor: c.hairline,
      overflow: 'hidden',
      marginTop: 14,
    },
    progressFill: {
      backgroundColor: c.primary,
      borderRadius: 4,
    },
    nextCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      backgroundColor: c.primaryTint,
      borderRadius: BorderRadius.lg,
      padding: 16,
      marginTop: 14,
      ...Shadows.raised,
    },
    nextCopy: {
      flex: 1,
      minWidth: 0,
    },
    nextLabel: {
      ...Type.micro,
      color: c.primary,
      letterSpacing: 1,
    },
    nextName: {
      ...Type.headline,
      color: c.text,
      marginTop: 2,
    },
    nextState: {
      ...Type.caption,
      color: c.textSecondary,
      marginTop: 2,
    },
    nextArrow: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.surface,
    },
    searchWrap: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: c.surface,
      borderRadius: BorderRadius.md,
      borderWidth: 1,
      borderColor: c.hairline,
      paddingHorizontal: 12,
      marginTop: 14,
    },
    searchInput: {
      flex: 1,
      minHeight: 44,
      color: c.text,
      fontSize: 15,
    },
    listGlass: {
      borderRadius: BorderRadius.xl,
      overflow: 'hidden',
      marginTop: 14,
    },
    listContent: {
      padding: 8,
      paddingBottom: 10,
    },
    studentRow: {
      borderRadius: BorderRadius.md,
      paddingHorizontal: 12,
      paddingVertical: 4,
      marginVertical: 2,
    },
    // Clay depth IS state: pending students are raised slabs; done students
    // settle flat — the same depth language as the check-in roster.
    rowPending: {
      backgroundColor: c.surface,
      ...Shadows.card,
    },
    rowDone: {
      backgroundColor: c.background,
      ...Shadows.settled,
    },
    rowInner: {
      minHeight: 56,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      width: '100%',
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
    studentNameDone: {
      color: c.textSecondary,
      fontWeight: '500',
    },
    studentId: {
      color: c.textSecondary,
      fontSize: 13,
      marginTop: 4,
    },
    stateChips: {
      flexDirection: 'row',
      gap: 6,
    },
    chip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 999,
    },
    chipOn: {
      backgroundColor: c.successTint,
    },
    chipOff: {
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.hairline,
    },
    chipText: {
      fontSize: 11,
      fontWeight: '700',
      color: c.textSecondary,
    },
    chipTextOn: {
      color: c.success,
    },
    emptyState: {
      paddingVertical: 32,
      alignItems: 'center',
    },
    emptyText: {
      color: c.textSecondary,
      fontSize: 14,
      textAlign: 'center',
    },
    captureOverlay: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: 'rgba(11,11,18,0.72)',
      alignItems: 'center',
      justifyContent: 'center',
      padding: 16,
    },
    captureCard: {
      width: '100%',
      maxWidth: 420,
      backgroundColor: c.surface,
      borderRadius: BorderRadius.xl,
      padding: 20,
      ...Shadows.raised,
    },
    captureTitle: {
      ...Type.headline,
      color: c.text,
    },
    captureStageLabel: {
      ...Type.micro,
      color: c.primary,
      letterSpacing: 1,
      marginTop: 4,
      marginBottom: 12,
    },
    cameraBox: {
      height: 300,
      borderRadius: BorderRadius.lg,
      overflow: 'hidden',
      backgroundColor: c.stage,
      position: 'relative',
    },
    cameraPlaceholder: {
      alignItems: 'center',
      justifyContent: 'center',
    },
    cameraPlaceholderText: {
      color: '#FFFFFF',
      fontSize: 14,
      fontWeight: '600',
    },
    palmGuide: {
      position: 'absolute',
      left: 24,
      right: 24,
      top: 40,
      bottom: 40,
      borderWidth: 2,
      borderColor: 'rgba(255,255,255,0.7)',
      borderStyle: 'dashed',
      borderRadius: BorderRadius.lg,
      alignItems: 'center',
      justifyContent: 'flex-end',
      paddingBottom: 10,
    },
    palmGuideText: {
      color: '#FFFFFF',
      fontSize: 12,
      fontWeight: '700',
      backgroundColor: 'rgba(11,11,18,0.6)',
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 6,
      overflow: 'hidden',
    },
    captureBody: {
      ...Type.body,
      color: c.textSecondary,
      marginTop: 10,
      lineHeight: 19,
    },
    captureButton: {
      minHeight: 52,
      borderRadius: BorderRadius.md,
      backgroundColor: c.primary,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 14,
    },
    captureButtonOff: {
      opacity: 0.45,
    },
    captureButtonText: {
      color: c.textOnBrand,
      fontSize: 15,
      fontWeight: '700',
    },
    captureSecondary: {
      minHeight: 44,
      borderRadius: BorderRadius.md,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 6,
    },
    captureSecondaryText: {
      color: c.primary,
      fontSize: 15,
      fontWeight: '600',
    },
    importCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      backgroundColor: c.surface,
      borderRadius: BorderRadius.lg,
      borderWidth: 1,
      borderColor: c.hairline,
      padding: 14,
      marginTop: 14,
    },
    importIcon: {
      width: 40,
      height: 40,
      borderRadius: 13,
      backgroundColor: c.primaryTint,
      alignItems: 'center',
      justifyContent: 'center',
    },
    importCopy: {
      flex: 1,
      minWidth: 0,
    },
    importTitle: {
      ...Type.headline,
      color: c.text,
    },
    importSubtitle: {
      ...Type.caption,
      color: c.textSecondary,
      marginTop: 2,
    },
    previewCard: {
      maxWidth: 480,
    },
    previewMeta: {
      ...Type.caption,
      color: c.textSecondary,
      marginTop: 2,
    },
    previewCount: {
      ...Type.headline,
      color: c.text,
      marginTop: 10,
    },
    previewWarn: {
      ...Type.caption,
      color: c.late,
      marginTop: 6,
      lineHeight: 17,
    },
    previewNote: {
      ...Type.micro,
      color: c.textSecondary,
      marginTop: 8,
      lineHeight: 15,
    },
    previewList: {
      marginTop: 12,
      borderRadius: BorderRadius.md,
      borderWidth: 1,
      borderColor: c.hairline,
    },
    previewScroll: {
      maxHeight: 240,
    },
    previewRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderBottomWidth: 1,
      borderBottomColor: c.hairline,
    },
    previewName: {
      flex: 1,
      minWidth: 0,
      fontSize: 14,
      fontWeight: '600',
      color: c.text,
    },
    previewChip: {
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.hairline,
    },
    previewChipOn: {
      backgroundColor: c.successTint,
      borderColor: 'transparent',
    },
    previewChipMove: {
      backgroundColor: c.lateTint,
      borderColor: 'transparent',
    },
    previewChipText: {
      fontSize: 11,
      fontWeight: '700',
      color: c.textSecondary,
    },
    previewChipTextOn: {
      color: c.success,
    },
    fieldLabel: {
      ...Type.caption,
      color: c.textSecondary,
      marginTop: 12,
      marginBottom: 6,
    },
    fieldInput: {
      minHeight: 48,
      borderRadius: BorderRadius.md,
      borderWidth: 1,
      borderColor: c.hairline,
      backgroundColor: c.surface,
      paddingHorizontal: 14,
      color: c.text,
      fontSize: 15,
    },
    genderRow: {
      flexDirection: 'row',
      gap: 10,
    },
    genderOption: {
      flex: 1,
      alignItems: 'center',
      paddingVertical: 12,
      borderRadius: BorderRadius.md,
      borderWidth: 1,
      borderColor: c.hairline,
      backgroundColor: c.surface,
    },
    genderOptionOn: {
      backgroundColor: c.primary,
      borderColor: c.primary,
    },
    genderOptionText: {
      color: c.primary,
      fontSize: 14,
      fontWeight: '700',
    },
    genderOptionTextOn: {
      color: c.textOnBrand,
    },
  });
