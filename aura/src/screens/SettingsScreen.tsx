import { Alert, Linking, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { AlarmClock, CalendarDays, Check, ExternalLink, FileSpreadsheet, KeyRound, Moon, Smartphone, Sun, Tablet, Trash2, UserMinus } from 'lucide-react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { BackButton } from '@/components/ui/BackButton';
import { Glass } from '@/components/ui/Glass';
import { PinGateScreen } from '@/components/ui/PinGate';
import { Tactile } from '@/components/ui/Tactile';
import { BorderRadius, Type } from '@/constants/theme';
import type { AppPalette } from '@/constants/theme';
import { AURA_QR_APP_URL, isAuraQrHosted } from '@/features/biometrics/qr/hosting';
import { enrollmentService } from '@/services/enrollmentService';
import { storageService, AppSettings } from '@/services/storageService';
import { haptic } from '@/utils/haptics';
import { canEncryptNow } from '@/utils/templateVault';
import { useThemeMode, useAppLayout, useAppColors } from '@/theme/ThemeContext';

type Stage = 'gate' | 'menu' | 'change-pin' | 'delete' | 'date';

export function SettingsScreen({ onBack, onEnrolPhones }: { onBack: () => void; onEnrolPhones: () => void }) {
  const colors = useAppColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [settings, setSettings] = useState<AppSettings>({});
  const [stage, setStage] = useState<Stage>('gate');

  // Settings data the menu reads; the PIN credential itself is owned by the
  // shared PinGateScreen (universal across Settings + enrollment).
  useEffect(() => {
    let cancelled = false;
    storageService
      .loadSettings()
      .then((saved) => {
        if (!cancelled) setSettings(saved);
      })
      .catch((error) => {
        console.error('Failed to load settings:', error);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const persistSettings = async (next: AppSettings) => {
    await storageService.saveSettings(next);
    setSettings(next);
  };

  const confirmDeleteAll = () => {
    Alert.alert(
      'Delete ALL data?',
      'This permanently deletes every enrollment and all attendance records on this device, then signs you back out of Settings.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Erase everything',
          style: 'destructive',
          onPress: async () => {
            haptic.error();
            try {
              await Promise.all([
                enrollmentService.deleteAllEnrollments(),
                storageService.clearAttendance(),
                storageService.clearSettings(),
              ]);
              setSettings({});
              // A wipe clears the PIN too Ã¢â‚¬â€ the gate offers a fresh create.
              setStage('gate');
            } catch (error) {
              console.error('Failed to wipe all data:', error);
              Alert.alert('Wipe Failed', 'Something went wrong while erasing data. Try again.');
            }
          },
        },
      ]
    );
  };

  const handleHeaderBack = () => {
    if (stage === 'delete' || stage === 'date') {
      setStage('menu');
      return;
    }
    onBack();
  };

  return (
    <SafeAreaView style={styles.plainScreen}>
      {stage === 'gate' && (
        <PinGateScreen
          context="settings"
          title="Settings"
          onUnlocked={() => setStage('menu')}
          onExit={onBack}
        />
      )}

      {stage === 'change-pin' && (
        <PinGateScreen
          context="settings"
          title="Change PIN"
          initialMode="change-verify"
          onUnlocked={() => setStage('menu')}
          onAdminDone={() => setStage('menu')}
          onExit={() => setStage('menu')}
        />
      )}

      {stage !== 'gate' && stage !== 'change-pin' && (
        <View style={styles.captureHeader}>
          <BackButton onPress={handleHeaderBack} />
          <Text style={styles.captureHeaderTitle}>Settings</Text>
          <View style={styles.headerSpacer} />
        </View>
      )}

      {stage === 'menu' && (
        <MenuStage
          settings={settings}
          onChangePin={() => setStage('change-pin')}
          onEnrolPhones={onEnrolPhones}
          onDeleteStudent={() => setStage('delete')}
          onDeleteAll={confirmDeleteAll}
          onSetDate={() => setStage('date')}
          onSetExportFormat={(format) => {
            persistSettings({ ...settings, sf2ExportFormat: format }).catch((error) =>
              console.error('Failed to save export format:', error)
            );
          }}
        />
      )}

      {stage === 'delete' && <DeleteStage onBack={() => setStage('menu')} />}

      {stage === 'date' && (
        <DateStage
          settings={settings}
          setSettings={setSettings}
          onBack={() => setStage('menu')}
        />
      )}
    </SafeAreaView>
  );
}

// ------------------------------------------------------------------- menu

interface MenuStageProps {
  settings: AppSettings;
  onChangePin: () => void;
  onEnrolPhones: () => void;
  onDeleteStudent: () => void;
  onDeleteAll: () => void;
  onSetDate: () => void;
  onSetExportFormat: (format: 'daily' | 'monthly') => void;
}

function MenuStage({ settings, onChangePin, onEnrolPhones, onDeleteStudent, onDeleteAll, onSetDate, onSetExportFormat }: MenuStageProps) {
  const colors = useAppColors();
  const { mode: themeMode, setMode: setThemeMode } = useThemeMode();
  const { layout: layoutMode, setLayout } = useAppLayout();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const qrHosted = useMemo(() => isAuraQrHosted(), []);

  /**
   * Can this device encrypt right now?
   *
   * null = not asked yet. The answer is a PROBE - it actually encrypts and
   * decrypts a test string - so it describes the Keystore and the CSPRNG as
   * they are at this moment, not as they were at some point in the past.
   */
  const [vaultOk, setVaultOk] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    void canEncryptNow().then((ok) => {
      if (!cancelled) setVaultOk(ok);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  /**
   * Open the PWA in the system browser rather than an in-app webview.
   *
   * A webview is the wrong tool here for a reason that is easy to miss: the
   * student must INSTALL this to the home screen for the offline storage to
   * survive iOS's 7-day eviction (COMPATIBILITY.md §1). A webview cannot be
   * added to the home screen, so opening it in-app would quietly produce an
   * install that loses its enrolment after a week. The system browser gives the
   * teacher the Add-to-Home-Screen flow and nothing else does.
   */
  const openAuraQr = useCallback(async () => {
    haptic.select();
    try {
      await Linking.openURL(AURA_QR_APP_URL);
    } catch (cause: unknown) {
      console.warn('Could not open the AuRA QR link:', cause);
      Alert.alert('Could not open', `Open this on a phone instead:\n\n${AURA_QR_APP_URL}`);
    }
  }, []);

  return (
    <ScrollView contentContainerStyle={styles.menuScroll} showsVerticalScrollIndicator={false}>
      <View style={styles.menuIntro}>
        <Text style={styles.menuHeadline}>Manage what AuRA stores on this device.</Text>
      </View>

      {/*
        THE VAULT STATUS. This line exists because the vault failed silently
        for a while: the device had no CSPRNG, so the Keystore key could not
        be created, so every enrolment landed on disk in the CLEAR while the
        app reported nothing. A teacher has to be able to see whether this
        device is encrypting, and it has to be at the top of the list where
        it is read rather than buried.
      */}
      <View style={[styles.vaultRow, vaultOk ? styles.vaultRowOk : styles.vaultRowBad]}>
        <View style={styles.vaultCopy}>
          <Text style={styles.vaultTitle}>
            {vaultOk === null ? 'Checking encryption…' : vaultOk ? 'Encryption on' : 'Encryption OFF'}
          </Text>
          <Text style={styles.vaultText}>
            {vaultOk === null
              ? 'Asking the device whether it can encrypt.'
              : vaultOk
                ? 'Enrolled templates and check-in keys are encrypted at rest.'
                : 'This device cannot encrypt. New check-in keys are refused rather than stored in the clear.'}
          </Text>
        </View>
      </View>

      <View>
        <Tactile onPress={onChangePin} style={styles.menuPress}>
          <View style={styles.menuRow}>
            <View style={[styles.menuIcon, { backgroundColor: colors.primaryTint }]}>
              <KeyRound size={21} color={colors.primary} />
            </View>
            <View style={styles.menuCopy}>
              <Text style={styles.menuTitle}>Change PIN</Text>
              <Text style={styles.menuSubtitle}>Enter the current PIN, then choose a new 4-digit PIN</Text>
            </View>
          </View>
        </Tactile>

        <Tactile onPress={onEnrolPhones} style={styles.menuPress}>
          <View style={styles.menuRow}>
            <View style={[styles.menuIcon, { backgroundColor: colors.primaryTint }]}>
              <Smartphone size={21} color={colors.primary} />
            </View>
            <View style={styles.menuCopy}>
              <Text style={styles.menuTitle}>Phone check-in</Text>
              <Text style={styles.menuSubtitle}>Set up a student&apos;s phone — gives them the QR code and the typed number</Text>
            </View>
          </View>
        </Tactile>

        {/* The PWA link, not the enrolment flow. Enrolling needs a student, but
            downloading the PWA does not, and it is the thing that goes wrong
            first (misspelled URL, phone offline on first open). Shown only when
            a real deployment is configured: a dead link mid-class is worse than
            an honest absence. */}
        {qrHosted && (
          <Tactile onPress={openAuraQr} style={styles.menuPress} accessibilityLabel="Open the AuRA QR phone app">
            <View style={styles.menuRow}>
              <View style={[styles.menuIcon, { backgroundColor: colors.successTint }]}>
                <ExternalLink size={21} color={colors.success} />
              </View>
              <View style={styles.menuCopy}>
                <Text style={styles.menuTitle}>Open AuRA QR on a phone</Text>
                <Text style={styles.menuSubtitle}>Install it once on the student&apos;s phone, then add it to the home screen</Text>
              </View>
            </View>
          </Tactile>
        )}

        <Tactile onPress={onDeleteStudent} style={styles.menuPress}>
          <View style={styles.menuRow}>
            <View style={[styles.menuIcon, { backgroundColor: colors.primaryTint }]}>
              <UserMinus size={21} color={colors.primary} />
            </View>
            <View style={styles.menuCopy}>
              <Text style={styles.menuTitle}>Delete student data</Text>
              <Text style={styles.menuSubtitle}>Remove one student&apos;s records (e.g. transfer out)</Text>
            </View>
          </View>
        </Tactile>

        <Tactile onPress={onDeleteAll} style={styles.menuPress}>
          <View style={styles.menuRow}>
            <View style={[styles.menuIcon, { backgroundColor: colors.dangerTint }]}>
              <Trash2 size={21} color={colors.danger} />
            </View>
            <View style={styles.menuCopy}>
              <Text style={styles.menuTitle}>Delete ALL data</Text>
              <Text style={styles.menuSubtitle}>Erase every enrollment and attendance record</Text>
            </View>
          </View>
        </Tactile>

        <Tactile onPress={onSetDate} style={styles.menuPress}>
          <View style={styles.menuRow}>
            <View style={[styles.menuIcon, { backgroundColor: colors.lateTint }]}>
              <AlarmClock size={21} color={colors.late} />
            </View>
            <View style={styles.menuCopy}>
              <Text style={styles.menuTitle}>Auto-clear date</Text>
              <Text style={styles.menuSubtitle}>
                {settings.autoClearDate
                  ? `Set: ${settings.autoClearDate}`
                  : 'No date set. Device data is kept until cleared.'}
              </Text>
            </View>
          </View>
        </Tactile>

        <View style={[styles.menuPress, styles.formatCard]}>
          <View style={styles.menuRow}>
            <View style={[styles.menuIcon, { backgroundColor: colors.primaryTint }]}>
              <FileSpreadsheet size={21} color={colors.primary} />
            </View>
            <View style={styles.menuCopy}>
              <Text style={styles.menuTitle}>SF2 export format</Text>
              <Text style={styles.menuSubtitle}>
                Monthly is the official form. Daily is a single-day log for demos.
              </Text>
            </View>
          </View>
          <View style={styles.formatRow}>
            <Tactile
              onPress={() => { haptic.select(); onSetExportFormat('monthly'); }}
              style={[styles.formatOption, settings.sf2ExportFormat !== 'daily' && styles.formatOptionOn]}
              accessibilityLabel="Monthly export"
              accessibilityRole="button"
              accessibilityState={{ selected: settings.sf2ExportFormat !== 'daily' }}
            >
              <CalendarDays size={17} color={settings.sf2ExportFormat !== 'daily' ? colors.textOnBrand : colors.primary} />
              <Text style={[styles.formatOptionText, settings.sf2ExportFormat !== 'daily' && styles.formatOptionTextOn]}>
                Monthly (official)
              </Text>
            </Tactile>
            <Tactile
              onPress={() => { haptic.select(); onSetExportFormat('daily'); }}
              style={[styles.formatOption, settings.sf2ExportFormat === 'daily' && styles.formatOptionOn]}
              accessibilityLabel="Daily export"
              accessibilityRole="button"
              accessibilityState={{ selected: settings.sf2ExportFormat === 'daily' }}
            >
              <Check size={17} color={settings.sf2ExportFormat === 'daily' ? colors.textOnBrand : colors.primary} />
              <Text style={[styles.formatOptionText, settings.sf2ExportFormat === 'daily' && styles.formatOptionTextOn]}>
                Daily (demo)
              </Text>
            </Tactile>
          </View>
        </View>

        <View style={[styles.menuPress, styles.formatCard]}>
          <View style={styles.menuRow}>
            <View style={[styles.menuIcon, { backgroundColor: colors.primaryTint }]}>
              {themeMode === 'dark'
                ? <Moon size={21} color={colors.primary} />
                : <Sun size={21} color={colors.primary} />}
            </View>
            <View style={styles.menuCopy}>
              <Text style={styles.menuTitle}>Appearance</Text>
              <Text style={styles.menuSubtitle}>
                Light for bright rooms, dark for dim halls.
              </Text>
            </View>
          </View>
          <View style={styles.formatRow}>
            <Tactile
              onPress={() => { haptic.select(); setThemeMode('light'); }}
              style={[styles.formatOption, themeMode === 'light' && styles.formatOptionOn]}
              accessibilityLabel="Light mode"
              accessibilityRole="button"
              accessibilityState={{ selected: themeMode === 'light' }}
            >
              <Sun size={17} color={themeMode === 'light' ? colors.textOnBrand : colors.primary} />
              <Text style={[styles.formatOptionText, themeMode === 'light' && styles.formatOptionTextOn]}>
                Light
              </Text>
            </Tactile>
            <Tactile
              onPress={() => { haptic.select(); setThemeMode('dark'); }}
              style={[styles.formatOption, themeMode === 'dark' && styles.formatOptionOn]}
              accessibilityLabel="Dark mode"
              accessibilityRole="button"
              accessibilityState={{ selected: themeMode === 'dark' }}
            >
              <Moon size={17} color={themeMode === 'dark' ? colors.textOnBrand : colors.primary} />
              <Text style={[styles.formatOptionText, themeMode === 'dark' && styles.formatOptionTextOn]}>
                Dark
              </Text>
            </Tactile>
          </View>
        </View>

        <View style={[styles.menuPress, styles.formatCard]}>
          <View style={styles.menuRow}>
            <View style={[styles.menuIcon, { backgroundColor: colors.primaryTint }]}>
              <Tablet size={21} color={colors.primary} />
            </View>
            <View style={styles.menuCopy}>
              <Text style={styles.menuTitle}>Device</Text>
              <Text style={styles.menuSubtitle}>
                Reflow the interface for tablets or keep the phone layout.
              </Text>
            </View>
          </View>
          <View style={styles.formatRow}>
            <Tactile
              onPress={() => { haptic.select(); setLayout('phone'); }}
              style={[styles.formatOption, layoutMode === 'phone' && styles.formatOptionOn]}
              accessibilityLabel="Phone layout"
              accessibilityRole="button"
              accessibilityState={{ selected: layoutMode === 'phone' }}
            >
              <Smartphone size={17} color={layoutMode === 'phone' ? colors.textOnBrand : colors.primary} />
              <Text style={[styles.formatOptionText, layoutMode === 'phone' && styles.formatOptionTextOn]}>
                Phone
              </Text>
            </Tactile>
            <Tactile
              onPress={() => { haptic.select(); setLayout('tablet'); }}
              style={[styles.formatOption, layoutMode === 'tablet' && styles.formatOptionOn]}
              accessibilityLabel="Tablet layout"
              accessibilityRole="button"
              accessibilityState={{ selected: layoutMode === 'tablet' }}
            >
              <Tablet size={17} color={layoutMode === 'tablet' ? colors.textOnBrand : colors.primary} />
              <Text style={[styles.formatOptionText, layoutMode === 'tablet' && styles.formatOptionTextOn]}>
                Tablet
              </Text>
            </Tactile>
          </View>
        </View>
      </View>

      <View>
        <Glass style={styles.privacyCard}>
          <Text style={styles.privacyTitle}>Privacy note</Text>
          <Text style={styles.privacyText}>
            AuRA stores a biometric template and attendance history on this device only. Nothing leaves the device
            until you export the SF2 file. Deleting a student removes their local template and history; deleting all
            data wipes every enrollment, attendance record, and this PIN.
          </Text>
        </Glass>
      </View>
    </ScrollView>
  );
}

// ------------------------------------------------------- delete a student

function DeleteStage({ onBack }: { onBack: () => void }) {
  const colors = useAppColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [candidates, setCandidates] = useState<{ name: string; lrn: string }[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    enrollmentService
      .getMatcherCandidates()
      .then((list) => {
        if (cancelled) return;
        setCandidates(
          list
            .map((student) => ({ name: student.name, lrn: student.lrn }))
            .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }))
        );
      })
      .catch((error) => {
        console.error('Failed to load students for deletion:', error);
        if (!cancelled) setCandidates([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const toggle = (lrn: string) => {
    haptic.select();
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(lrn)) {
        next.delete(lrn);
      } else {
        next.add(lrn);
      }
      return next;
    });
  };

  const removeSelected = async () => {
    if (selected.size === 0 || busy) return;
    setBusy(true);
    try {
      await Promise.all(
        [...selected].map((lrn) =>
          Promise.all([
            enrollmentService.deleteEnrollment(lrn),
            storageService.deleteRecordsByLRN(lrn),
          ])
        )
      );
      haptic.success();
      setCandidates((current) => current.filter((student) => !selected.has(student.lrn)));
      setSelected(new Set());
    } catch (error) {
      console.error('Failed to delete students:', error);
      haptic.error();
      Alert.alert('Delete Failed', 'Something went wrong while deleting. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.deleteWrap}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.deleteScroll}>
        <View style={styles.deleteIntro}>
          <Text style={styles.menuHeadline}>Select a student to remove their records.</Text>
        </View>

        <Glass style={styles.rosterGlass}>
          <ScrollView showsVerticalScrollIndicator={false} nestedScrollEnabled={true} contentContainerStyle={styles.rosterContent}>
            {candidates.length === 0 ? (
              <View style={styles.emptyState}>
                <Text style={styles.emptyText}>No enrolled students on this device.</Text>
              </View>
            ) : (
              candidates.map((student) => {
                const isSelected = selected.has(student.lrn);
                return (
                  <Tactile
                    key={student.lrn}
                    onPress={() => toggle(student.lrn)}
                    style={[styles.studentRow, isSelected && styles.studentSelected]}
                    accessibilityLabel={`Select ${student.name}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected }}
                  >
                    <View style={styles.rowInner}>
                      <View style={styles.studentCopy}>
                        <Text numberOfLines={1} style={styles.studentName}>{student.name}</Text>
                        <Text style={styles.studentId}>LRN {student.lrn}</Text>
                      </View>
                      <View style={[styles.checkBox, isSelected && styles.checkBoxOn]}>
                        {isSelected && <Check size={14} color={colors.textOnBrand} strokeWidth={3} />}
                      </View>
                    </View>
                  </Tactile>
                );
              })
            )}
          </ScrollView>
        </Glass>

        <Tactile
          onPress={removeSelected}
          disabled={selected.size === 0 || busy}
          style={[styles.primaryButton, (selected.size === 0 || busy) && styles.disabled]}
          accessibilityLabel="Delete selected student data"
          accessibilityRole="button"
        >
          <Text style={styles.primaryButtonText}>
            {busy ? 'Deleting…' : `Delete ${selected.size > 0 ? `(${selected.size})` : ''}`}
          </Text>
        </Tactile>
        <Tactile onPress={onBack} style={styles.secondaryButton} accessibilityLabel="Back to settings" accessibilityRole="button">
          <Text style={styles.secondaryButtonText}>Back</Text>
        </Tactile>
      </ScrollView>
    </View>
  );
}

// ------------------------------------------------------------ auto-clear

interface DateStageProps {
  settings: AppSettings;
  setSettings: (settings: AppSettings) => void;
  onBack: () => void;
}

function DateStage({ settings, setSettings, onBack }: DateStageProps) {
  const colors = useAppColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [value, setValue] = useState(settings.autoClearDate ?? '');
  const [saved, setSaved] = useState<boolean>(false);

  // Fix-plan.md P2.12: regex alone accepted 2026-13-99 â€” require a real
  // calendar date (UTC round-trip, so local TZ can't shift the day).
  const valid = useMemo(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [y, m, d] = value.split('-').map(Number);
    if (m < 1 || m > 12 || d < 1 || d > 31) return false;
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }, [value]);

  const save = async () => {
    if (!valid) return;
    haptic.success();
    const updated = { ...settings, autoClearDate: value };
    await storageService.saveSettings(updated);
    setSettings(updated);
    setSaved(true);
  };

  const clear = async () => {
    haptic.select();
    const updated: AppSettings = { ...settings, autoClearDate: undefined };
    await storageService.saveSettings(updated);
    setSettings(updated);
    setValue('');
    setSaved(false);
  };

  return (
    <ScrollView contentContainerStyle={styles.menuScroll} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
      <View style={styles.menuIntro}>
        <Text style={styles.menuHeadline}>Auto-clear this device at the end of the school year.</Text>
      </View>

      <Glass style={styles.dateCard}>
        <Text style={styles.label}>Date (YYYY-MM-DD)</Text>
        <TextInput
          style={styles.textInput}
          value={value}
          onChangeText={setValue}
          placeholder="e.g. 2027-03-31"
          placeholderTextColor={colors.textSecondary}
          autoCapitalize="none"
          keyboardType="number-pad"
        />
        {value.length > 0 && !valid && (
          <Text style={styles.hint}>Enter a real calendar date in YYYY-MM-DD form.</Text>
        )}
        {value.length > 0 && valid && (
          <Text style={styles.answerHint}>On this date, all enrollments and attendance are wiped the next time the app opens.</Text>
        )}
        {saved && valid && (
          <Text style={[styles.answerHint, { color: colors.success }]}>Saved.</Text>
        )}
        <Tactile
          onPress={save}
          disabled={!valid}
          style={[styles.primaryButton, !valid && styles.disabled]}
          accessibilityLabel="Save auto-clear date"
          accessibilityRole="button"
        >
          <Text style={styles.primaryButtonText}>Save date</Text>
        </Tactile>
        {settings.autoClearDate && (
          <Tactile onPress={clear} style={styles.secondaryButton} accessibilityLabel="Remove auto-clear date" accessibilityRole="button">
            <Text style={styles.secondaryButtonText}>Remove date</Text>
          </Tactile>
        )}
        <Tactile onPress={onBack} style={styles.secondaryButton} accessibilityLabel="Back to settings" accessibilityRole="button">
          <Text style={styles.secondaryButtonText}>Back</Text>
        </Tactile>
      </Glass>
    </ScrollView>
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
  loadingWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gateScroll: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  gateBody: {
    alignItems: 'center',
    paddingVertical: 12,
  },
  gateIcon: {
    width: 56,
    height: 56,
    borderRadius: 18,
    backgroundColor: c.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gateTitle: {
    ...Type.title,
    color: c.text,
    marginTop: 16,
    textAlign: 'center',
  },
  gateSubtitle: {
    ...Type.body,
    color: c.textSecondary,
    marginTop: 6,
    textAlign: 'center',
    maxWidth: 260,
  },
  gateCard: {
    width: '100%',
    maxWidth: 340,
    borderRadius: BorderRadius.lg,
    padding: 24,
    alignItems: 'center',
    marginTop: 24,
  },
  pinRow: {
    flexDirection: 'row',
    gap: 14,
    justifyContent: 'center',
  },
  pinDot: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: c.hairline,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pinDotFilled: {
    borderColor: c.primary,
    backgroundColor: c.primary,
  },
  padWrap: {
    width: '100%',
    alignItems: 'center',
    gap: 20,
  },
  keypad: {
    width: '100%',
  },
  keyRow: {
    flexDirection: 'row',
    width: '100%',
  },
  keyCell: {
    flex: 1,
    paddingVertical: 6,
    paddingHorizontal: 6,
  },
  keyCap: {
    height: 56,
    width: '100%',
    borderRadius: BorderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.hairline,
  },
  keyText: {
    fontFamily: 'JetBrains Mono Bold',
    fontSize: 22,
    color: c.text,
    includeFontPadding: false,
    textAlign: 'center',
  },
  busyText: {
    marginTop: 12,
    color: c.textSecondary,
    fontSize: 13,
    fontWeight: '600',
  },
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 14,
  },
  errorText: {
    color: c.danger,
    fontSize: 13,
    fontWeight: '600',
  },
  linkPress: {
    marginTop: 20,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  linkText: {
    color: c.primary,
    fontSize: 15,
    fontWeight: '600',
  },
  forgotWrap: {
    width: '100%',
    gap: 14,
  },
  createWrap: {
    width: '100%',
    gap: 12,
  },
  forgotPrompt: {
    ...Type.headline,
    color: c.text,
    textAlign: 'center',
  },
  forgotNote: {
    ...Type.body,
    color: c.textSecondary,
    textAlign: 'center',
    lineHeight: 20,
  },
  textInput: {
    height: 52,
    borderRadius: BorderRadius.md,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.hairline,
    paddingHorizontal: 16,
    color: c.text,
    fontSize: 15,
  },
  inputInvalid: {
    borderColor: c.danger,
  },
  menuScroll: {
    paddingBottom: 24,
    // Tablet: cap the settings column so rows don't stretch edge-to-edge.
    maxWidth: 560,
    width: '100%',
    alignSelf: 'center',
    paddingHorizontal: 4,
  },
  menuIntro: {
    marginTop: 18,
    marginBottom: 18,
  },
  menuEyebrow: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.1,
    color: c.primary,
    textTransform: 'uppercase' as const,
  },
  menuHeadline: {
    ...Type.headline,
    color: c.text,
    marginTop: 6,
  },
  // The vault status strip. A left rule rather than a tinted tile, so it
  // reads as a line of information and not as a button.
  vaultRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    marginBottom: 16,
    paddingLeft: 12,
    borderLeftWidth: 3,
  },
  vaultRowOk: {
    borderLeftColor: c.success,
  },
  vaultRowBad: {
    borderLeftColor: c.danger,
  },
  vaultCopy: {
    flex: 1,
  },
  vaultTitle: {
    ...Type.caption,
    color: c.text,
  },
  vaultText: {
    ...Type.micro,
    color: c.textSecondary,
    marginTop: 3,
    lineHeight: 16,
  },
  menuPress: {
    marginBottom: 12,
    borderRadius: BorderRadius.lg,
  },
  menuRow: {
    minHeight: 76,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderRadius: BorderRadius.lg,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.glassBorder,
  },
  menuIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuCopy: {
    flex: 1,
    minWidth: 0,
  },
  menuTitle: {
    ...Type.headline,
    color: c.text,
  },
  menuSubtitle: {
    ...Type.caption,
    color: c.textSecondary,
    marginTop: 4,
  },
  formatCard: {
    padding: 16,
    borderRadius: 16,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.hairline,
    gap: 10,
  },
  formatRow: {
    flexDirection: 'row',
    gap: 10,
  },
  formatOption: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.08)',
    backgroundColor: c.surface,
  },
  formatOptionOn: {
    backgroundColor: c.primary,
    borderColor: c.primary,
  },
  formatOptionText: {
    color: c.primary,
    fontSize: 13,
    fontWeight: '700',
  },
  formatOptionTextOn: {
    color: c.textOnBrand,
  },
  privacyCard: {
    borderRadius: BorderRadius.lg,
    padding: 16,
    marginTop: 8,
  },
  privacyTitle: {
    ...Type.headline,
    color: c.text,
    marginBottom: 8,
  },
  privacyText: {
    ...Type.body,
    color: c.textSecondary,
    lineHeight: 20,
  },
  deleteWrap: {
    flex: 1,
  },
  deleteScroll: {
    paddingBottom: 16,
    // Tablet: cap the delete column like the settings column.
    maxWidth: 560,
    width: '100%',
    alignSelf: 'center',
    paddingHorizontal: 4,
  },
  deleteIntro: {
    marginTop: 18,
    marginBottom: 18,
  },
  rosterGlass: {
    maxHeight: 380,
    borderRadius: BorderRadius.lg,
    overflow: 'hidden',
  },
  rosterContent: {
    padding: 8,
  },
  rowInner: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    width: '100%',
  },
  studentRow: {
    borderRadius: BorderRadius.md,
    paddingHorizontal: 12,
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
  studentId: {
    color: c.textSecondary,
    fontSize: 13,
    marginTop: 4,
  },
  checkBox: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: c.hairline,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkBoxOn: {
    borderColor: c.primary,
    backgroundColor: c.primary,
  },
  emptyState: {
    paddingVertical: 32,
    alignItems: 'center',
  },
  emptyText: {
    color: c.textSecondary,
    fontSize: 14,
  },
  primaryButton: {
    height: 56,
    borderRadius: BorderRadius.lg,
    backgroundColor: c.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 16,
    width: '100%',
  },
  primaryButtonText: {
    color: c.textOnBrand,
    fontSize: 17,
    fontWeight: '700',
  },
  secondaryButton: {
    height: 52,
    borderRadius: BorderRadius.lg,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 10,
    width: '100%',
    borderWidth: 1,
    borderColor: c.hairline,
    backgroundColor: c.surface,
  },
  secondaryButtonText: {
    color: c.text,
    fontSize: 15,
    fontWeight: '600',
  },
  disabled: {
    opacity: 0.45,
  },
  dateCard: {
    borderRadius: BorderRadius.lg,
    padding: 16,
  },
  label: {
    ...Type.caption,
    color: c.textSecondary,
    marginBottom: 8,
  },
  hint: {
    color: c.danger,
    fontSize: 12,
    marginTop: 8,
  },
  answerHint: {
    color: c.textSecondary,
    fontSize: 12,
    marginTop: 2,
  },
  });
