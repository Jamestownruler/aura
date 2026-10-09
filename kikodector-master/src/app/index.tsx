import { BIOMETRIC_THRESHOLDS } from '@/config/biometricThresholds';
import { buildRoster } from '@/config/rosterData';
import type { RidgeFusionMode } from '@/features/biometrics/palm/palmMatcher';
import {
  DemoThresholdSheet,
  DEMO_FACE_RANGE,
  DEMO_PALM_RANGE,
  demoThresholdsDirty,
  snapCosine,
} from '@/components/demo/DemoThresholdSheet';
import { BiometricChoiceScreen } from '@/screens/BiometricChoiceScreen';
import { CaptureScreen } from '@/screens/CaptureScreen';
import { ClassSelectScreen } from '@/screens/ClassSelectScreen';
import { WelcomeScreen } from '@/screens/WelcomeScreen';
import { ErrorScreen } from '@/screens/ErrorScreen';
import { ExportScreen } from '@/screens/ExportScreen';
import { HomeScreen } from '@/screens/HomeScreen';
import { SettingsScreen } from '@/screens/SettingsScreen';
import { SuccessScreen } from '@/screens/SuccessScreen';
import type { ClassRecord, SectionId } from '@/config/sections';
import { enrollmentService } from '@/services/enrollmentService';
import { dbService } from '@/services/db';
import { dedupeByStudentLRN, storageService } from '@/services/storageService';
import { ThemeProvider, useAppColors, useThemeMode } from '@/theme/ThemeContext';
import { Biometric, CheckIn, Mode, RecognitionResult, Screen, Student } from '@/types/attendance';
import { isLate, toLocalDateKey } from '@/utils/timeUtils';
import { haptic } from '@/utils/haptics';
import { playVoice, speakPersonal, warmUpVoice } from '@/utils/voice';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { StatusBar, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

export default function MainScreen() {
  return (
    <ThemeProvider>
      <AppShell />
    </ThemeProvider>
  );
}

function AppShell() {
  const colors = useAppColors();
  const { mode: themeMode } = useThemeMode();
  const [now, setNow] = useState(() => new Date());
  const [mode, setMode] = useState<Mode>("regular");
  const [selected, setSelected] = useState<Student | null>(null);
  const [records, setRecords] = useState<CheckIn[]>([]);
  const [screen, setScreen] = useState<Screen>("welcome");
  // Where Settings returns to — Welcome has its own door, everything else home.
  const [settingsReturn, setSettingsReturn] = useState<Screen>("select");
  const [biometric, setBiometric] = useState<Biometric>("face");
  const [roster, setRoster] = useState<Student[]>([]);
  const [demoOpen, setDemoOpen] = useState(false);
  const [faceMatch, setFaceMatch] = useState<number>(BIOMETRIC_THRESHOLDS.FACE_MATCH);
  const [palmMatch, setPalmMatch] = useState<number>(BIOMETRIC_THRESHOLDS.PALM_MATCH);
  // 1.7-2 ridge fusion: mode + debug view, both driven from the demo menu.
  const [ridgeMode, setRidgeMode] = useState<RidgeFusionMode>('general');
  const [ridgeView, setRidgeView] = useState<boolean>(false);
  const [lastScore, setLastScore] = useState<number | null>(null);
  // Active class (am/pm) — chosen on Class Select, scopes everything. Classes
  // are data: the record carries the display name and the default deadline.
  const [section, setSection] = useState<SectionId | null>(null);
  const [classRecord, setClassRecord] = useState<ClassRecord | null>(null);
  const [lastSection, setLastSection] = useState<SectionId | null>(null);

  // Load remembered class (pre-highlight only — the picker is never skipped)
  // and skip first-touch onboarding once it has been shown.
  useEffect(() => {
    let cancelled = false;
    storageService
      .loadSettings()
      .then((saved) => {
        if (cancelled) return;
        if (saved.lastSection) {
          setLastSection(saved.lastSection);
        }
        if (saved.welcomeShown) {
          setScreen("select");
        }
      })
      .catch((error) => console.error('Failed to load last class:', error));
    return () => {
      cancelled = true;
    };
  }, []);

  // Update time every second
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  // Welcome voice on first launch
  useEffect(() => {
    const t = setTimeout(() => {
      warmUpVoice();
      playVoice('welcome');
    }, 800);
    return () => clearTimeout(t);
  }, []);

  // Auto-clear (retention) — when today is on/after the configured date,
  // wipe all enrollments + attendance and lock Settings behind a fresh PIN.
  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      try {
        const saved = await storageService.loadSettings();
        if (cancelled || !saved.autoClearDate) return;
        if (toLocalDateKey(new Date()) >= saved.autoClearDate) {
          console.log(`Auto-clear reached (${saved.autoClearDate}); wiping device data`);
          await Promise.all([
            enrollmentService.deleteAllEnrollments(),
            storageService.clearAttendance(),
            storageService.clearSettings(),
          ]);
          if (!cancelled) {
            setRecords([]);
            setSelected(null);
            setScreen("home");
          }
        }
      } catch (error) {
        console.error('Auto-clear check failed:', error);
      }
    };
    run();
    return () => {
      cancelled = true;
    };
  }, []);

  // Roster for the ACTIVE class only (class-select scoping). Rebuilt when a
  // class is committed on Class Select.
  useEffect(() => {
    if (!section) return;
    let cancelled = false;
    enrollmentService
      .getMatcherCandidates(section)
      .then((candidates) => {
        if (!cancelled) setRoster(buildRoster(candidates));
      })
      .catch((error) => console.error('Failed to load roster:', error));
    return () => {
      cancelled = true;
    };
  }, [section]);

  // Load today's check-ins for the ACTIVE class from SQLite — history for
  // other days stays in the DB for SF2 export; the roster view only
  // reflects today, and the other class's check-ins never leak in.
  useEffect(() => {
    if (!section) return;
    const loadSavedAttendance = async () => {
      try {
        const savedRecords = await storageService.getAttendanceByDate(
          toLocalDateKey(new Date()),
          section
        );

        if (savedRecords.length > 0) {
          const checkInRecords: CheckIn[] = savedRecords.map(record => ({
            ...{
              name: record.name,
              id: record.lrn,
              lrn: record.lrn,
              initials: record.name.split(' ').map(n => n[0]).join(''),
              avatar: '#1F9D55',
              avatarText: record.name.split(' ').map(n => n[0]).join(''),
              gender: record.gender,
            },
            time: record.time,
            biometric: record.method,
            timestamp: record.timestamp,
            confidence: record.confidence,
            verified: record.verified,
          }));

          setRecords(dedupeByStudentLRN(checkInRecords));
          console.log('Loaded', checkInRecords.length, 'saved attendance records');
        }
      } catch (error) {
        console.error('Failed to load saved attendance:', error);
      }
    };

    loadSavedAttendance();
  }, [section]);



  const late = isLate(mode, now);

  // Class Select's clock hint only needs hour precision — quantize so the
  // picker doesn't re-render on every second tick.
  const year = now.getFullYear();
  const month = now.getMonth();
  const day = now.getDate();
  const hour = now.getHours();
  const hintClock = useMemo(() => new Date(year, month, day, hour), [year, month, day, hour]);

  // Stable handlers: HomeScreen and ClassSelectScreen are memo'd, so the
  // 1-second clock tick in `now` must not re-render them.
  const onBiometric = useCallback(() => {
    if (selected) setScreen('biometric');
  }, [selected]);
  const onExport = useCallback(() => setScreen('export'), []);
  const onSettings = useCallback(() => {
    setSettingsReturn('home');
    setScreen('settings');
  }, []);
  const onWelcomeSettings = useCallback(() => {
    setSettingsReturn('welcome');
    setScreen('settings');
  }, []);
  const onSwitchClass = useCallback(() => {
    haptic.select();
    setSelected(null);
    setScreen('select');
  }, []);
  const onDemo = useCallback(() => setDemoOpen(true), []);

  // Class Select → Home: commit the class, scope roster/attendance, link the
  // deadline mode from the class record, remember the choice for next
  // launch's pre-highlight.
  const commitSection = useCallback((next: SectionId) => {
    setSection(next);
    setLastSection(next);
    setSelected(null);
    setRecords([]);
    setScreen('home');
    dbService
      .getClass(next)
      .then((record) => {
        setClassRecord(record ?? null);
        if (record) setMode(record.mode);
      })
      .catch((error) => console.error('Failed to load class:', error));
    storageService
      .loadSettings()
      .then((saved) => storageService.saveSettings({ ...saved, lastSection: next }))
      .catch((error) => console.error('Failed to remember class:', error));
  }, []);

  const logAttendance = async (imageUri: string, recognitionResult?: RecognitionResult) => {
    if (!selected) {
      console.error('Cannot log attendance: no student selected');
      return;
    }

    const currentTime = new Date();
    const timeString = currentTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const status = late ? 'LATE' : 'ON TIME';

    const acceptRecord = (confidence: number, verified: boolean) => {
      storageService
        .saveAttendance({
          lrn: selected.lrn || selected.id,
          name: selected.name,
          gender: selected.gender || 'M',
          section: section ?? undefined,
          timestamp: currentTime.toISOString(),
          time: timeString,
          status,
          method: biometric,
          confidence,
          verified,
        })
        .catch((error) => {
          console.error('Failed to save attendance to storage:', error);
        });

      setRecords((current) => dedupeByStudentLRN([
        { ...selected, time: timeString, biometric, timestamp: currentTime.toISOString(), confidence, verified },
        ...current,
      ]));
      setScreen("success");
    };

    // Students without a stored template for the chosen biometric fall back
    // to a manual (unverified) check-in instead of being locked out.
    if (!recognitionResult?.templateAvailable) {
      console.warn(`No ${biometric} template for ${selected.name}; logging manual attendance`);
      setLastScore(null);
      acceptRecord(0, false);
      return;
    }

    // Claimed-identity 1:1 for both biometrics: CaptureScreen scored the
    // live embedding against the selected student's template. Session
    // demo sliders supply the accept bar; enrollment still uses frozen
    // BIOMETRIC_THRESHOLDS collision constants.
    const threshold = biometric === "face" ? faceMatch : palmMatch;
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
        late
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
    setScreen("error");
  };

  const handleRecognitionFailed = () => {
    setLastScore(null);
    haptic.error();
    playVoice('rejected');
    setScreen("error");
  };

  const handleRetry = () => {
    setScreen("biometric");
  };

  return (
    <SafeAreaView style={[styles.app, { backgroundColor: colors.background }]}>
      <StatusBar barStyle={themeMode === 'dark' ? 'light-content' : 'dark-content'}/>
      {screen === "welcome" && (
        <WelcomeScreen
          onContinue={() => setScreen("select")}
          onSettings={onWelcomeSettings}
        />
      )}
      {screen === "select" && (
        <ClassSelectScreen
          initialSelection={lastSection}
          now={hintClock}
          onContinue={commitSection}
        />
      )}
      {screen === "home" && (
        <HomeScreen
          mode={mode}
          late={late}
          selected={selected}
          records={records}
          roster={roster}
          onMode={setMode}
          onSelect={setSelected}
          onBiometric={onBiometric}
          onExport={onExport}
          onSettings={onSettings}
          onSwitchClass={onSwitchClass}
          className={classRecord?.name}
          onDemo={onDemo}
          demoDirty={demoThresholdsDirty(faceMatch, palmMatch)}
        />
      )}
      {screen === "biometric" && selected && (
        <BiometricChoiceScreen 
          student={selected} 
          onBack={() => setScreen("home")} 
          onChoose={(choice) => { 
            setBiometric(choice); 
            setScreen("capture"); 
          }}
        />
      )}
      {screen === "capture" && selected && (
        <CaptureScreen
          student={selected}
          biometric={biometric}
          late={late}
          faceMatch={faceMatch}
          palmMatch={palmMatch}
          ridgeMode={ridgeMode}
          ridgeView={ridgeView}
          onBack={() => setScreen("biometric")}
          onLog={(imageUri, recognitionResult) => logAttendance(imageUri, recognitionResult)}
          onError={handleRecognitionFailed}
        />
      )}
      {screen === "success" && selected && (
        <SuccessScreen
          student={selected}
          biometric={biometric}
          late={late}
          matchScore={lastScore ?? undefined}
          matchBar={biometric === "face" ? faceMatch : palmMatch}
          onDone={() => {
            setSelected(null);
            setScreen("home");
          }}
        />
      )}
      {screen === "error" && (
        <ErrorScreen
          biometric={biometric}
          matchScore={lastScore ?? undefined}
          matchBar={biometric === "face" ? faceMatch : palmMatch}
          onRetry={handleRetry}
          onAutoReturn={() => {
            setSelected(null);
            setScreen("home");
          }}
        />
      )}
      {screen === "export" && section && (
        <ExportScreen
          onBack={() => setScreen("home")}
          section={section}
        />
      )}
      {screen === "settings" && (
        <SettingsScreen
          onBack={() => setScreen(settingsReturn)}
        />
      )}
      <DemoThresholdSheet
        visible={demoOpen}
        faceMatch={faceMatch}
        palmMatch={palmMatch}
        ridgeMode={ridgeMode}
        onChangeRidgeMode={setRidgeMode}
        ridgeView={ridgeView}
        onChangeRidgeView={setRidgeView}
        onChangeFace={(value) => setFaceMatch(snapCosine(value, DEMO_FACE_RANGE.min, DEMO_FACE_RANGE.max))}
        onChangePalm={(value) => setPalmMatch(snapCosine(value, DEMO_PALM_RANGE.min, DEMO_PALM_RANGE.max))}
        onReset={() => {
          setFaceMatch(BIOMETRIC_THRESHOLDS.FACE_MATCH);
          setPalmMatch(BIOMETRIC_THRESHOLDS.PALM_MATCH);
          setRidgeMode('general');
          setRidgeView(false);
        }}
        onClose={() => setDemoOpen(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  app: {
    flex: 1,
    minHeight: '100%',
  },
});