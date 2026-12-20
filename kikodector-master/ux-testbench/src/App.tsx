import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertProvider } from './components/Alert';
import { DemoThresholdSheet } from './components/DemoSheet';
import { ClassSelectScreen } from './screens/ClassSelectScreen';
import { HomeScreen } from './screens/HomeScreen';
import { BiometricChoiceScreen } from './screens/BiometricChoiceScreen';
import { CaptureScreen } from './screens/CaptureScreen';
import { QrCheckInScreen } from './screens/QrCheckInScreen';
import type { QrCheckInResult } from './screens/QrCheckInScreen';
import { QrEnrollScreen } from './screens/QrEnrollScreen';
import type { QrEnrollStudent } from './screens/QrEnrollScreen';
import { ErrorScreen, SuccessScreen } from './screens/ResultScreens';
import { ExportScreen } from './screens/ExportScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { WelcomeScreen } from './screens/WelcomeScreen';
import { getSection } from './config/sections';
import {
  clearAllAttendance, deleteAllStudents, getAllStudents, getAttendanceByDate, getClass, getStudentsForSection,
  loadSettings, saveAttendanceRecord, saveSettings,
} from './data/db';
import type { SectionId } from './data/db';
import { ThemeProvider, useThemeMode } from './theme/ThemeContext';
import { KitGalleryScreen } from './screens/KitGalleryScreen';
import { BIOMETRIC_THRESHOLDS, snapCosine } from './theme/tokens';
import type { CheckInMethod, Mode, RidgeFusionMode } from './theme/tokens';
import type { CheckIn, RecognitionResult, Student } from './components/atoms';
import { getInitials, getAvatarPalette, haptic, playVoice, speakPersonal, toLocalDateKey, warmUpVoice, isLate } from './data/utils';

type Screen =
  | 'welcome' | 'select' | 'home' | 'biometric' | 'capture' | 'success' | 'error'
  | 'export' | 'settings'
  // The phone factor: the check-in half, and the teacher's one-time setup.
  | 'qr' | 'qr-enroll';

/** AppShell - 1:1 port of src/app/index.tsx's state machine and effects. */
export default function App() {
  // Bench-only component gallery: ?kit=1. Not part of the kiosk flow.
  const kitMode = new URLSearchParams(window.location.search).has('kit');
  return (
    <ThemeProvider>
      <AlertProvider>
        {kitMode ? <KitGalleryScreen /> : <AppShell />}
      </AlertProvider>
    </ThemeProvider>
  );
}

function AppShell() {
  const { mode: themeMode } = useThemeMode();
  const [now, setNow] = useState(() => new Date());
  const [mode, setMode] = useState<Mode>('regular');
  const [selected, setSelected] = useState<Student | null>(null);
  const [records, setRecords] = useState<CheckIn[]>([]);
  const [screen, setScreen] = useState<Screen>('welcome');
  const [biometric, setBiometric] = useState<'face' | 'palm'>('face');
  // How the LAST attempt was verified — what the result screens report. Kept
  // apart from `biometric` on purpose: that one drives the capture pipeline and
  // only ever means a real biometric, while 'qr' flows straight to a result.
  const [factor, setFactor] = useState<CheckInMethod>('face');
  // Why a QR attempt failed, when there is something useful to say.
  const [reason, setReason] = useState('');
  // Where Settings returns to. It is not always Home: a student whose phone is
  // not set up yet is sent there from their own check-in, and must come back to
  // it (having enrolled) rather than being dumped at the home screen.
  const [settingsReturn, setSettingsReturn] = useState<Screen>('home');
  const [roster, setRoster] = useState<Student[]>([]);
  const [demoOpen, setDemoOpen] = useState(false);
  const [faceMatch, setFaceMatch] = useState<number>(BIOMETRIC_THRESHOLDS.FACE_MATCH);
  const [palmMatch, setPalmMatch] = useState<number>(BIOMETRIC_THRESHOLDS.PALM_MATCH);
  const [ridgeMode, setRidgeMode] = useState<RidgeFusionMode>('general');
  const [ridgeView, setRidgeView] = useState<boolean>(false);
  const [lastScore, setLastScore] = useState<number | null>(null);
  const [section, setSection] = useState<SectionId | null>(null);
  const [lastSection, setLastSection] = useState<SectionId | null>(null);
  const [dataEpoch, setDataEpoch] = useState(0); // bench data reset → reload everything

    // Remembered class (pre-highlight only — the picker is never skipped).
  useEffect(() => {
    const saved = loadSettings();
    if (saved.lastSection) setLastSection(saved.lastSection);
    // Skip the welcome screen if it was already shown.
    if (saved.welcomeShown) {
      setScreen('select');
    }
  }, []);

  // Clock tick (drives Hero/ProgressClock/late status).
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  // Welcome voice on first launch.
  useEffect(() => {
    const t = setTimeout(() => {
      warmUpVoice();
      playVoice('welcome');
    }, 800);
    return () => clearTimeout(t);
  }, []);

  // Auto-clear (retention) — same wipe as the native shell.
  useEffect(() => {
    const saved = loadSettings();
    if (!saved.autoClearDate) return;
    if (toLocalDateKey(new Date()) >= saved.autoClearDate) {
      console.log(`Auto-clear reached (${saved.autoClearDate}); wiping device data`);
      deleteAllStudents();
      clearAllAttendance();
      saveSettings({});
      setRecords([]);
      setSelected(null);
      setScreen('select');
    }
  }, []);

  // Roster for the ACTIVE class; rebuilt when a class is committed or the
  // bench data resets.
  useEffect(() => {
    if (!section) return;
    const rows = getStudentsForSection(section);
    const built = rows.map((row, index) => {
      const [avatar, avatarText] = getAvatarPalette(index);
      return {
        name: row.name,
        id: row.lrn,
        lrn: row.lrn,
        gender: row.gender,
        hasFace: row.hasFace,
        hasPalm: row.hasPalm,
        initials: getInitials(row.name),
        avatar,
        avatarText,
      };
    });
    setRoster(built);
  }, [section, dataEpoch]);

  // Today's check-ins for the ACTIVE class; other days stay in the store
  // for SF2 export and never leak across classes.
  useEffect(() => {
    if (!section) return;
    const savedRecords = getAttendanceByDate(toLocalDateKey(new Date()), section);
    if (savedRecords.length > 0) {
      const checkInRecords: CheckIn[] = savedRecords.map((record) => ({
        name: record.name,
        id: record.lrn,
        lrn: record.lrn,
        initials: record.name.split(' ').map((n) => n[0]).join(''),
        avatar: '#1F9D55',
        avatarText: record.name.split(' ').map((n) => n[0]).join(''),
        gender: record.gender,
        time: record.time,
        biometric: record.method,
        timestamp: record.timestamp,
        confidence: record.confidence,
        verified: record.verified,
      }));
      setRecords(dedupeByStudentLRN(checkInRecords));
    } else {
      setRecords([]);
    }
  }, [section, dataEpoch]);

  const late = isLate(mode, now);

  // Class Select → Home: commit class, scope roster/attendance, link deadline
  // mode, remember the choice for next launch's pre-highlight.
  const commitSection = (next: SectionId) => {
    setSection(next);
    setLastSection(next);
    setSelected(null);
    setRecords([]);
    setMode(getSection(next).mode);
    setScreen('home');
    const saved = loadSettings();
    saveSettings({ ...saved, lastSection: next });
  };

  const acceptRecord = (confidence: number, verified: boolean) => {
    if (!selected) return;
    const currentTime = new Date();
    const timeString = currentTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const status = late ? 'LATE' : 'ON TIME';
    saveAttendanceRecord({
      lrn: selected.lrn || selected.id,
      name: selected.name,
      gender: selected.gender || 'M',
      section: section ?? 'am',
      timestamp: currentTime.toISOString(),
      time: timeString,
      status,
      method: factor,
      confidence,
      verified,
    });
    setRecords((current) => dedupeByStudentLRN([
      { ...selected, time: timeString, biometric: factor, timestamp: currentTime.toISOString(), confidence, verified },
      ...current,
    ]));
    setScreen('success');
  };

  const logAttendance = (_imageUri: string, recognitionResult?: RecognitionResult) => {
    if (!selected) {
      console.error('Cannot log attendance: no student selected');
      return;
    }
    const lateNow = isLate(mode, new Date());

    // Students without a stored template fall back to a manual (unverified)
    // check-in instead of being locked out.
    if (!recognitionResult?.templateAvailable) {
      console.warn(`No ${biometric} template for ${selected.name}; logging manual attendance`);
      setLastScore(null);
      acceptRecord(0, false);
      return;
    }

    const threshold = biometric === 'face' ? faceMatch : palmMatch;
    setLastScore(recognitionResult.confidence);

    if (
      recognitionResult.matched &&
      recognitionResult.confidence >= threshold &&
      recognitionResult.student?.id === selected.id
    ) {
      console.log(`✅ ${biometric} verification passed for ${selected.name} (confidence: ${recognitionResult.confidence.toFixed(3)})`);
      haptic.success();
      const firstName = selected.name.split(',')[0].trim().split(' ')[0];
      speakPersonal(
        lateNow
          ? `Thank you, ${firstName}. You are checked in, but marked late.`
          : `Thank you, ${firstName}. You are checked in.`
      );
      acceptRecord(recognitionResult.confidence, true);
      return;
    }

    if (recognitionResult.student && recognitionResult.student.id !== selected.id && recognitionResult.matched) {
      console.warn(
        `⛔ Identity mismatch: captured ${biometric} matches ${recognitionResult.student.name} (${recognitionResult.student.id}), expected ${selected.name}`
      );
    } else {
      console.warn(
        `⛔ ${biometric} verification failed for ${selected.name}: confidence ${recognitionResult.confidence.toFixed(3)} < threshold ${threshold}`
      );
    }
    haptic.error();
    playVoice('rejected');
    setScreen('error');
  };

  const handleRecognitionFailed = () => {
    setLastScore(null);
    haptic.error();
    playVoice('rejected');
    setScreen('error');
  };

  const handleRetry = () => {
    // A phone rejection retries the phone: sending them back to the biometric
    // menu would make "try again" quietly mean "try something else".
    setScreen(factor === 'qr' ? 'qr' : 'biometric');
  };

  /**
   * The phone answered the challenge. A match is a real check-in (verified, and
   * recorded as method 'qr' rather than being folded into face or palm); a
   * mismatch carries the reason so the student is told what to fix.
   */
  const handleQrResult = (result: QrCheckInResult) => {
    if (!selected) return;
    setFactor('qr');

    if (!result.matched) {
      setLastScore(null);
      setReason(result.reason);
      haptic.error();
      playVoice('rejected');
      setScreen('error');
      return;
    }

    setReason('');
    // Confidence is 1: an HMAC either matches or it does not — there is no
    // "closeness" to report, and inventing a score would be a lie in the log.
    const firstName = selected.name.split(',')[0].trim().split(' ')[0];
    speakPersonal(
      late
        ? `Thank you, ${firstName}. You are checked in, but marked late.`
        : `Thank you, ${firstName}. You are checked in.`
    );
    acceptRecord(1, true);
  };

  /**
   * The phone-setup list: the active class when one is committed (that is the
   * teacher's working set), otherwise every student on the device — setup is
   * often done before a class is ever opened.
   */
  const enrolStudents = useMemo<QrEnrollStudent[]>(() => {
    const rows = section ? getStudentsForSection(section) : getAllStudents();
    return rows
      // The enrolment payload carries am/pm, NOT the class id: a class is a
      // roster (and ids are generated per import), while the batch is what the
      // phone's record needs. Sending the id would fail the payload's own
      // section check — an imported class could never enrol a phone.
      .map((row) => ({ lrn: row.lrn, name: row.name, section: getClass(row.section)?.period ?? 'am' }))
      .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
  }, [section, dataEpoch]);

  const benchDirty = useMemo(() => demoDirty(faceMatch, palmMatch), [faceMatch, palmMatch]);

  return (
    <div className="app">
      {screen === 'welcome' && (
        <WelcomeScreen
          onContinue={() => setScreen('select')}
          onSettings={() => { setSettingsReturn('welcome'); setScreen('settings'); }}
        />
      )}
      {screen === 'select' && (
        <ClassSelectScreen initialSelection={lastSection} now={now} onContinue={commitSection} />
      )}
      {screen === 'home' && (
        <HomeScreen
          mode={mode}
          late={late}
          selected={selected}
          records={records}
          roster={roster}
          onMode={setMode}
          onSelect={setSelected}
          onBiometric={() => selected && setScreen('biometric')}
          onExport={() => setScreen('export')}
          onSettings={() => { setSettingsReturn('home'); setScreen('settings'); }}
          onSwitchClass={() => {
            haptic.select();
            setSelected(null);
            setScreen('select');
          }}
          className={section ? getSection(section).name : undefined}
          onDemo={() => setDemoOpen(true)}
          demoDirty={benchDirty}
        />
      )}
      {screen === 'biometric' && selected && (
        <BiometricChoiceScreen
          student={selected}
          onBack={() => setScreen('home')}
          onChoose={(choice) => {
            setBiometric(choice);
            setFactor(choice);
            setScreen('capture');
          }}
          onChooseQr={() => {
            setFactor('qr');
            setReason('');
            setScreen('qr');
          }}
        />
      )}
      {screen === 'capture' && selected && (
        <CaptureScreen
          student={selected}
          biometric={biometric}
          late={late}
          faceMatch={faceMatch}
          palmMatch={palmMatch}
          ridgeMode={ridgeMode}
          ridgeView={ridgeView}
          onBack={() => setScreen('biometric')}
          onLog={(imageUri, recognitionResult) => logAttendance(imageUri, recognitionResult)}
          onError={handleRecognitionFailed}
        />
      )}
      {screen === 'qr' && selected && (
        <QrCheckInScreen
          student={selected}
          className={section ? getClass(section)?.name ?? 'this class' : 'no class yet'}
          onBack={() => setScreen('biometric')}
          onResult={handleQrResult}
          onEnrol={() => {
            setSettingsReturn('qr');
            setScreen('settings');
          }}
        />
      )}
      {screen === 'success' && selected && (
        <SuccessScreen
          student={selected}
          biometric={factor}
          late={late}
          onDone={() => {
            setSelected(null);
            setScreen('home');
          }}
        />
      )}
      {screen === 'error' && (
        <ErrorScreen
          biometric={factor}
          message={factor === 'qr' ? reason : undefined}
          onRetry={handleRetry}
          onAutoReturn={() => {
            setSelected(null);
            setScreen('home');
          }}
        />
      )}
      {screen === 'export' && section && (
        <ExportScreen onBack={() => setScreen('home')} section={section} />
      )}
      {screen === 'settings' && (
        <SettingsScreen
          onBack={() => setScreen(settingsReturn)}
          onEnrolPhones={() => setScreen('qr-enroll')}
        />
      )}
      {screen === 'qr-enroll' && (
        <QrEnrollScreen students={enrolStudents} onBack={() => setScreen('settings')} />
      )}

      <DemoThresholdSheet
        visible={demoOpen}
        faceMatch={faceMatch}
        palmMatch={palmMatch}
        ridgeMode={ridgeMode}
        ridgeView={ridgeView}
        onChangeRidgeMode={setRidgeMode}
        onChangeRidgeView={setRidgeView}
        onChangeFace={(value) => setFaceMatch(snapCosine(value, 0.5, 0.95))}
        onChangePalm={(value) => setPalmMatch(snapCosine(value, 0.35, 0.8))}
        onReset={() => {
          setFaceMatch(BIOMETRIC_THRESHOLDS.FACE_MATCH);
          setPalmMatch(BIOMETRIC_THRESHOLDS.PALM_MATCH);
          setRidgeMode('general');
          setRidgeView(false);
        }}
        onClose={() => setDemoOpen(false)}
        onDataChange={() => {
          setDataEpoch((e) => e + 1);
        }}
      />
    </div>
  );
}

function demoDirty(faceMatch: number, palmMatch: number): boolean {
  return (
    snapCosine(faceMatch, 0.5, 0.95) !== BIOMETRIC_THRESHOLDS.FACE_MATCH ||
    snapCosine(palmMatch, 0.35, 0.8) !== BIOMETRIC_THRESHOLDS.PALM_MATCH
  );
}

/** Latest record per student wins (fix-plan.md P2.10) — display lists only. */
function dedupeByStudentLRN<T extends { id?: string; timestamp?: string }>(records: T[]): T[] {
  const latest = new Map<string, T>();
  for (const record of records) {
    const key = record.id || '';
    const prev = latest.get(key);
    if (!prev || (record.timestamp ?? '') >= (prev.timestamp ?? '')) {
      latest.set(key, record);
    }
  }
  return [...latest.values()];
}
