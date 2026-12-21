import { BackButton } from '@/components/ui/BackButton';
import { Glass } from '@/components/ui/Glass';
import { ResearchSyncCard } from '@/components/ResearchSyncCard';
import { excelService } from '@/services/excelService';
import { enrollmentService } from '@/services/enrollmentService';
import { storageService } from '@/services/storageService';
import { LocalStudent, LOCAL_STUDENTS } from '@/config/localStudents';
import { AttendanceRecord } from '@/types/storage';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import * as DocumentPicker from 'expo-document-picker';
import * as syncService from '@/services/syncService';
import type { PendingCounts } from '@/services/syncService';
import { Bluetooth, HardDrive } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { toLocalDateKey } from '@/utils/timeUtils';
import type { AppPalette } from '@/constants/theme';
import { useAppColors } from '@/theme/ThemeContext';
import { playVoice } from '@/utils/voice';
import type { ClassRecord, SectionId } from '@/config/sections';
import { dbService } from '@/services/db';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export function ExportScreen({ onBack, section }: { onBack: () => void; section: SectionId }) {
  const colors = useAppColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  // Classes are data — the record carries the display name for messages and
  // the export filename.
  const [activeSection, setActiveSection] = useState<ClassRecord | null>(null);
  const sectionName = activeSection?.name ?? 'class';
  // School-local calendar day (UTC bucketing shifted Philippine mornings).
  const selectedDate = toLocalDateKey(new Date());
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [roster, setRoster] = useState<LocalStudent[]>([]);
  // Which export is running (null = idle) — spinners must not both spin.
  const [exporting, setExporting] = useState<null | 'bluetooth' | 'otg'>(null);
  // Sync outbox: pending rows waiting to leave the device + the active leg.
  const [pending, setPending] = useState<PendingCounts | null>(null);
  const [syncing, setSyncing] = useState<null | 'push' | 'pull'>(null);
  // SF2 layout: 'monthly' is the official form (default); 'daily' is a
  // single-day log kept for demos. Switch lives in Settings.
  const [format, setFormat] = useState<'daily' | 'monthly'>('monthly');
  const monthKey = selectedDate.slice(0, 7); // YYYY-MM

  const refreshPending = () => {
    syncService.getPendingCounts().then(setPending).catch(() => {});
  };

  useEffect(() => {
    let cancelled = false;
    refreshPending();
    dbService.getClass(section).then((record) => {
      if (!cancelled) setActiveSection(record ?? null);
    }).catch((error) => console.error('Failed to load class:', error));
    Promise.all([
      storageService.getAttendanceByDate(selectedDate, section),
      enrollmentService.getMatcherCandidates(section),
      storageService.loadSettings(),
    ])
      .then(([dateRecords, students, settings]) => {
        if (!cancelled) {
          setRecords(dateRecords);
          setRoster(students);
          if (settings.sf2ExportFormat === 'daily' || settings.sf2ExportFormat === 'monthly') {
            setFormat(settings.sf2ExportFormat);
          }
        }
      })
      .catch((error) => console.error('Failed to load export data:', error));
    return () => {
      cancelled = true;
    };
  }, [selectedDate, section]);

  const handleExport = async (method: 'bluetooth' | 'otg') => {
    setExporting(method);
    try {
      const exportRoster: LocalStudent[] = roster.length > 0
        ? roster
        : LOCAL_STUDENTS.filter((student) => (student.section ?? 'am') === section);

      let workbook;
      let filename;
      if (format === 'monthly') {
        // Official monthly SF2 grid for the whole month of the selected date.
        // school_date is stored in DEVICE-LOCAL time (toLocalDateKey
        // convention), so the LIKE query buckets early-morning check-ins
        // onto the correct school day — no JS filtering needed.
        const monthRecords = await storageService.getAttendanceByMonth(monthKey, section);
        if (monthRecords.length === 0) {
          Alert.alert('No Records', `No attendance records found for ${monthKey}, ${sectionName}.`);
          return;
        }
        workbook = excelService.generateSF2Monthly(monthRecords, monthKey, exportRoster, sectionName);
        filename = excelService.generateMonthlyFilename(monthKey, sectionName);
      } else {
        const dateRecords = await storageService.getAttendanceByDate(selectedDate, section);
        if (dateRecords.length === 0) {
          Alert.alert('No Records', 'No attendance records found for this date');
          return;
        }
        workbook = excelService.generateSF2Attendance(dateRecords, selectedDate, exportRoster, sectionName);
        filename = excelService.generateFilename(selectedDate, sectionName);
      }
      const base64Data = excelService.workbookToBase64(workbook);

      if (method === 'bluetooth') {
        // Save first so the share sheet has a real file to hand off.
        // NOTE: the sheet resolving does NOT prove delivery — it also
        // resolves on dismiss. The OTG path below is the verifiable one.
        const cacheUri = `${FileSystem.cacheDirectory}${filename}`;
        await FileSystem.writeAsStringAsync(cacheUri, base64Data, {
          encoding: FileSystem.EncodingType.Base64,
        });

        if (await Sharing.isAvailableAsync()) {
          await Sharing.shareAsync(cacheUri, { mimeType: XLSX_MIME });
        } else {
          Alert.alert('Sharing Not Available', 'Sharing is not available on this device');
        }
        return;
      }

      // USB / OTG: let the teacher pick a visible folder (SAF) so the file
      // can actually be found over MTP; app-sandboxed paths are invisible.
      const permissions = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
      if (!permissions.granted) {
        Alert.alert(
          'Export Cancelled',
          'Folder access was not granted. The file was not saved. Grant folder access and try again.'
        );
        return;
      }

      const safUri = await FileSystem.StorageAccessFramework.createFileAsync(
        permissions.directoryUri,
        filename.replace(/\.xlsx$/, ''),
        XLSX_MIME
      );
      await FileSystem.writeAsStringAsync(safUri, base64Data, {
        encoding: FileSystem.EncodingType.Base64,
      });

      playVoice('export_done');
      Alert.alert('File Saved', `Saved as ${filename} in the folder you selected.`);
    } catch (error) {
      console.error('Export failed:', error);
      Alert.alert('Export Failed', 'Failed to export attendance file');
    } finally {
      setExporting(null);
    }
  };

  // Push: build the outbox bundle and write it where the teacher points.
  // SAF save-to-folder is the only verifiable transport (the share sheet
  // resolves on dismiss), so marks happen only after the file exists on disk.
  const handlePush = async () => {
    if (syncing) return;
    setSyncing('push');
    try {
      const bundle = await syncService.buildBundle();
      if (bundle.rowKeys.attendance.length === 0 && bundle.rowKeys.students.length === 0) {
        Alert.alert('Nothing to back up', 'Every record has already left this device.');
        return;
      }
      const permissions = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
      if (!permissions.granted) return; // cancelled — the outbox keeps everything
      const filename = `AURA_SYNC_${await syncService.getDeviceId()}_${toLocalDateKey(new Date()).replace(/-/g, '')}.json`;
      const safUri = await FileSystem.StorageAccessFramework.createFileAsync(
        permissions.directoryUri,
        filename.replace(/\.json$/, ''),
        'application/json'
      );
      await FileSystem.writeAsStringAsync(safUri, bundle.json, {
        encoding: FileSystem.EncodingType.UTF8,
      });
      // The file exists on disk — only now may the outbox clear.
      await syncService.markPushed(bundle.rowKeys, bundle.generatedAt);
      playVoice('export_done');
      Alert.alert(
        'Backup saved',
        `${filename}\n\n${bundle.rowKeys.attendance.length} check-ins and ${bundle.rowKeys.students.length} learners left this device.`
      );
    } catch (error) {
      console.error('Sync push failed:', error);
      Alert.alert('Backup failed', 'Something went wrong while saving the backup. Try again.');
    } finally {
      setSyncing(null);
      refreshPending();
    }
  };

  // Pull: merge a pushed bundle from another device (or an earlier backup of
  // this one). Older/equal rows are skipped, so re-importing is a no-op.
  const handlePull = async () => {
    if (syncing) return;
    setSyncing('pull');
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        multiple: false,
        copyToCacheDirectory: true,
        type: ['application/json', 'application/octet-stream'],
      });
      if (picked.canceled || picked.assets.length === 0) return;
      const text = await FileSystem.readAsStringAsync(picked.assets[0].uri, {
        encoding: FileSystem.EncodingType.UTF8,
      });
      const result = await syncService.applyBundle(JSON.parse(text));
      Alert.alert(
        'Backup merged',
        `Check-ins: ${result.attendanceApplied} added, ${result.attendanceSkipped} already newer.\n` +
        `Learners: ${result.studentsApplied} added or updated, ${result.studentsSkipped} already newer.`
      );
    } catch (error) {
      console.error('Sync pull failed:', error);
      Alert.alert(
        'Merge failed',
        error instanceof Error && error.message.includes('AuRA')
          ? error.message
          : 'That file could not be read as an AuRA backup.'
      );
    } finally {
      setSyncing(null);
      refreshPending();
    }
  };

  const uniqueRecords = Array.from(
    new Map(records.map((r) => [r.lrn, r])).values()
  );
  const presentCount = uniqueRecords.filter((r) => r.status === 'ON TIME').length;
  const lateCount = uniqueRecords.filter((r) => r.status === 'LATE').length;
  const totalStudents = roster.length > 0 ? roster.length : LOCAL_STUDENTS.length;
  const absentCount = Math.max(totalStudents - uniqueRecords.length, 0);

  return (
    <SafeAreaView style={styles.plainScreen}>
      <View style={styles.captureHeader}>
        <BackButton onPress={onBack}/>
        <Text style={styles.captureHeaderTitle}>Export Attendance</Text>
        <View style={styles.headerSpacer}/>
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Glass style={styles.dateSelector}>
          <Text style={styles.label}>Today</Text>
          <Text style={styles.dateText}>{selectedDate}</Text>
          <Text style={styles.label}>
            Export format: {format === 'monthly' ? `Monthly SF2 (${monthKey})` : 'Daily log'}. Change in Settings.
          </Text>
        </Glass>

        <Glass style={styles.summary}>
          <Text style={styles.summaryTitle}>Attendance Summary</Text>
          <View style={styles.summaryRow}>
            <Text style={styles.summaryLabel}>Present (On Time)</Text>
            <Text style={styles.summaryValue}>{presentCount}</Text>
          </View>
          <View style={styles.summaryRow}>
            <Text style={styles.summaryLabel}>Late</Text>
            <Text style={styles.summaryValue}>{lateCount}</Text>
          </View>
          <View style={styles.summaryRow}>
            <Text style={styles.summaryLabel}>Absent</Text>
            <Text style={styles.summaryValue}>{absentCount}</Text>
          </View>
          <View style={styles.summaryRow}>
            <Text style={styles.summaryLabel}>Total</Text>
            <Text style={styles.summaryValue}>{totalStudents}</Text>
          </View>
        </Glass>

        {uniqueRecords.length === 0 && (
          <Text style={styles.emptyHint}>No check-ins yet today. Records appear here after students check in.</Text>
        )}

        {/* Sync outbox: the backup tray. Records ride out as a JSON file the
            app can merge back in; biometric vaults never leave the device. */}
        <Glass style={styles.syncCard}>
          <Text style={styles.syncTitle}>Backup</Text>
          <Text style={styles.syncCount}>
            {pending
              ? `${pending.attendance + pending.students} record${pending.attendance + pending.students === 1 ? '' : 's'} waiting to leave this device`
              : 'Checking…'}
          </Text>
          <Text style={styles.syncHint}>
            Push saves a backup file you keep. Pull restores one onto this tablet.
            Biometrics never leave the device.
          </Text>
          <View style={styles.syncRow}>
            <Pressable
              onPress={handlePush}
              disabled={syncing !== null}
              style={[styles.syncButton, syncing !== null && styles.disabled]}
              accessibilityRole="button"
              accessibilityLabel="Push backup file to a folder"
              accessibilityState={{ disabled: syncing !== null, busy: syncing === 'push' }}
            >
              {syncing === 'push' ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.syncButtonText}>Push backup</Text>
              )}
            </Pressable>
            <Pressable
              onPress={handlePull}
              disabled={syncing !== null}
              style={[styles.syncButton, styles.syncButtonSecondary, syncing !== null && styles.disabled]}
              accessibilityRole="button"
              accessibilityLabel="Pull backup file into this device"
              accessibilityState={{ disabled: syncing !== null, busy: syncing === 'pull' }}
            >
              {syncing === 'pull' ? (
                <ActivityIndicator color={colors.primary} />
              ) : (
                <Text style={[styles.syncButtonText, styles.syncButtonTextSecondary]}>Pull backup</Text>
              )}
            </Pressable>
          </View>
        </Glass>

        {/* The network transport for the same outbox: records go to the study
            server without a USB cable. The file path above stays as the
            durable, offline-safe fallback. */}
        <ResearchSyncCard onSent={refreshPending} />

        <Pressable
          onPress={() => handleExport('bluetooth')}
          disabled={exporting !== null}
          style={[styles.exportPress, exporting !== null && styles.disabled]}
          accessibilityLabel="Share attendance file"
          accessibilityRole="button"
          accessibilityState={{ disabled: exporting !== null, busy: exporting === 'bluetooth' }}
        >
          <View style={styles.exportButton}>
            <View style={styles.exportIcon}>
              {exporting === 'bluetooth' ? (
                <ActivityIndicator color="#FFFFFF"/>
              ) : (
                <Bluetooth size={23} color="#FFFFFF"/>
              )}
            </View>
            <View style={styles.exportCopy}>
              <Text style={styles.exportTitle}>Share file</Text>
              <Text style={styles.exportSubtitle}>Send via share menu (Bluetooth, Nearby Share, apps)</Text>
            </View>
          </View>
        </Pressable>

        <Pressable
          onPress={() => handleExport('otg')}
          disabled={exporting !== null}
          style={[styles.exportPress, exporting !== null && styles.disabled]}
          accessibilityLabel="Save attendance file to a folder"
          accessibilityRole="button"
          accessibilityState={{ disabled: exporting !== null, busy: exporting === 'otg' }}
        >
          <View style={styles.exportButton}>
            <View style={styles.exportIcon}>
              {exporting === 'otg' ? (
                <ActivityIndicator color="#FFFFFF"/>
              ) : (
                <HardDrive size={23} color="#FFFFFF"/>
              )}
            </View>
            <View style={styles.exportCopy}>
              <Text style={styles.exportTitle}>Save to folder</Text>
              <Text style={styles.exportSubtitle}>Pick a folder. Find it over USB later.</Text>
            </View>
          </View>
        </Pressable>

        <Glass style={styles.instructions}>
          <Text style={styles.instructionsTitle}>How to Export</Text>

          <Text style={styles.sectionHeader}>Share file</Text>
          <View style={styles.stepRow}>
            <Text style={styles.stepNumber}>1.</Text>
            <Text style={styles.instructionsText}>Tap Share file to generate the Excel file</Text>
          </View>
          <View style={styles.stepRow}>
            <Text style={styles.stepNumber}>2.</Text>
            <Text style={styles.instructionsText}>Pick a target (Bluetooth, Nearby Share, or an app) from the share menu</Text>
          </View>
          <View style={styles.stepRow}>
            <Text style={styles.stepNumber}>3.</Text>
            <Text style={styles.instructionsText}>Accept the transfer on the receiving device</Text>
          </View>

          <Text style={styles.sectionHeader}>Save to folder</Text>
          <View style={styles.stepRow}>
            <Text style={styles.stepNumber}>1.</Text>
            <Text style={styles.instructionsText}>Tap Save to folder and choose where the file goes</Text>
          </View>
          <View style={styles.stepRow}>
            <Text style={styles.stepNumber}>2.</Text>
            <Text style={styles.instructionsText}>Connect this device to a computer with a USB cable</Text>
          </View>
          <View style={styles.stepRow}>
            <Text style={styles.stepNumber}>3.</Text>
            <Text style={styles.instructionsText}>Allow file transfer on the device, then open the folder you picked</Text>
          </View>
          <View style={styles.stepRow}>
            <Text style={styles.stepNumber}>4.</Text>
            <Text style={styles.instructionsText}>Copy the {format === 'monthly' ? `SF2_Monthly_${monthKey}.xlsx` : `SF2_Attendance_${selectedDate}.xlsx`} file to the computer</Text>
          </View>

          <Text style={styles.noteText}>Note: the exported file is in SF2 format with all {totalStudents} students, their attendance status, time, and check-in method.</Text>
        </Glass>
      </ScrollView>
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
    // Tablet: cap the export column so cards don't stretch edge-to-edge.
    maxWidth: 560,
    width: '100%',
    alignSelf: 'center',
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
  content: {
    paddingBottom: 24,
  },
  dateSelector: {
    padding: 16,
    borderRadius: 16,
    marginBottom: 16,
  },
  label: {
    color: c.textSecondary,
    fontSize: 13,
    marginBottom: 4,
  },
  dateText: {
    color: c.text,
    fontSize: 17,
    fontWeight: '700',
  },
  summary: {
    padding: 16,
    borderRadius: 16,
    marginBottom: 16,
  },
  summaryTitle: {
    color: c.text,
    fontSize: 17,
    fontWeight: '700',
    marginBottom: 12,
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 6,
  },
  summaryLabel: {
    color: c.textSecondary,
    fontSize: 15,
  },
  summaryValue: {
    color: c.text,
    fontSize: 15,
    fontWeight: '600',
  },
  emptyHint: {
    color: c.textSecondary,
    fontSize: 13,
    textAlign: 'center',
    marginBottom: 16,
  },
  syncCard: {
    padding: 16,
    borderRadius: 16,
    marginBottom: 16,
  },
  syncTitle: {
    color: c.text,
    fontSize: 17,
    fontWeight: '700',
  },
  syncCount: {
    color: c.text,
    fontSize: 15,
    fontWeight: '600',
    marginTop: 8,
  },
  syncHint: {
    color: c.textSecondary,
    fontSize: 13,
    marginTop: 4,
    lineHeight: 18,
  },
  syncRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 12,
  },
  syncButton: {
    flex: 1,
    minHeight: 48,
    borderRadius: 12,
    backgroundColor: c.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  syncButtonSecondary: {
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.hairline,
  },
  syncButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  syncButtonTextSecondary: {
    color: c.primary,
  },
  exportPress: {
    marginBottom: 12,
    borderRadius: 16,
    overflow: 'hidden',
  },
  disabled: {
    opacity: 0.45,
  },
  exportButton: {
    minHeight: 64,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    borderRadius: 16,
    backgroundColor: c.primary,
  },
  exportIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  exportCopy: {
    flex: 1,
  },
  exportTitle: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '700',
  },
  exportSubtitle: {
    color: 'rgba(255,255,255,0.78)',
    fontSize: 13,
    marginTop: 4,
  },
  instructions: {
    padding: 16,
    borderRadius: 16,
  },
  instructionsTitle: {
    color: c.text,
    fontSize: 17,
    fontWeight: '700',
    marginBottom: 16,
  },
  sectionHeader: {
    color: c.text,
    fontSize: 15,
    fontWeight: '600',
    marginTop: 16,
    marginBottom: 8,
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 4,
  },
  stepNumber: {
    color: c.primary,
    fontSize: 13,
    fontWeight: '700',
    marginRight: 8,
    marginTop: 2,
  },
  instructionsText: {
    color: c.textSecondary,
    fontSize: 15,
    flex: 1,
    lineHeight: 20,
  },
  noteText: {
    color: c.textSecondary,
    fontSize: 13,
    marginTop: 16,
    fontStyle: 'italic',
    lineHeight: 18,
  },
  });
