import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Image, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import type { LayoutChangeEvent, ViewStyle } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { AppPalette } from '../constants/theme';
import { useAppColors } from '../theme/ThemeContext';
import { Camera, useCameraDevice, useCameraPermission, usePhotoOutput } from 'react-native-vision-camera';
import { Avatar } from '../components/ui/Avatar';
import { BackButton } from '../components/ui/BackButton';
import { BIOMETRIC_THRESHOLDS } from '../config/biometricThresholds';
import { getLocalStudents, LocalStudent } from '../config/localStudents';
import { findBestFaceMatch, scoreSelectedFace } from '../features/biometrics/face/faceMatcher';
import { getFaceNetService } from '../features/biometrics/face/faceNetService';
import {
  assessPalmCohortGuard,
  findBestPalmMatch,
  fuseRidgeBorderline,
  RidgeFusionMode,
  scoreSelectedPalm,
} from '../features/biometrics/palm/palmMatcher';
import { getPalmRidgeService } from '../features/biometrics/palm/palmRidgeService';
import { enrollmentService } from '../services/enrollmentService';
import { Biometric, RecognitionResult, Student } from '../types/attendance';
import { detectFacesInImage } from '../utils/faceDetectionBridge';
import { evaluateFaceGoldilocks } from '../utils/faceGoldilocks';
import { assessLivenessBurst } from '../features/biometrics/face/blinkLiveness';
import type { LivenessChallenge } from '../features/biometrics/face/blinkLiveness';
import * as Speech from 'expo-speech';
import { analyzePalmImage, deleteRoiFile, resetPalmQualityStreak } from '../utils/palmRecognitionBridge';
import { haptic } from '../utils/haptics';
import { playVoice } from '../utils/voice';
import type { VoiceClip } from '../utils/voice';
import { toFileUri } from '../utils/fileUri';
import { useLiveTracking } from '../hooks/useLiveTracking';
import { TrackingOverlay } from '../components/camera/TrackingOverlay';
import Reanimated, { useSharedValue, useAnimatedStyle } from 'react-native-reanimated';
import type { ReactNode } from 'react';
import type { LiveTracking } from '../hooks/useLiveTracking';

// Kiosk mode (docs/kiosk-mode.md): happy path has no Capture button —
// auto-capture fires on lock and the dead-man switch appears only on stall.
// Set true to restore the always-visible button (rollback).
const KIOSK_MANUAL_ALWAYS = false;

interface CaptureScreenProps {
  student: Student;
  biometric: Biometric;
  late: boolean;
  faceMatch?: number;
  palmMatch?: number;
  /** 1.7-2 ridge fusion mode from the demo menu: 'demo' = accept-only. */
  ridgeMode?: RidgeFusionMode;
  /** 1.7-2 green ridge debug view (demo menu toggle). */
  ridgeView?: boolean;
  onBack: () => void;
  onLog: (imageUri: string, recognitionResult: RecognitionResult) => void;
  onError: () => void;
}

/**
 * Sizes the overlay: TrackingOverlay's box math is in container px but the
 * shared containerW/H defaulted to 1 (overlay rendered unit-scale). Measuring
 * here fixes ring/spotlight geometry with zero worklet changes.
 */
function TrackingOverlayContainer({ live, children }: { live: LiveTracking; children: ReactNode }) {
  const handleLayout = useCallback((e: LayoutChangeEvent) => {
    live.containerW.set(Math.max(e.nativeEvent.layout.width, 1));
    live.containerH.set(Math.max(e.nativeEvent.layout.height, 1));
  }, [live]);
  return (
    <View
      style={StyleSheet.absoluteFill}
      pointerEvents="none"
      onLayout={handleLayout}
    >
      {children}
    </View>
  );
}

function claimedAsStudent(claimed: LocalStudent): Student {
  return {
    id: claimed.lrn,
    name: claimed.name,
    gender: claimed.gender,
    initials: claimed.name.split(' ').map((n) => n[0]).join('').substring(0, 2),
    avatar: '',
    avatarText: claimed.name.split(' ').map((n) => n[0]).join('').substring(0, 2),
    faceEmbedding: claimed.faceEmbedding,
    palmTemplate: claimed.palmTemplate,
  };
}

export function CaptureScreen({
  student,
  biometric,
  late,
  faceMatch = BIOMETRIC_THRESHOLDS.FACE_MATCH,
  palmMatch = BIOMETRIC_THRESHOLDS.PALM_MATCH,
  ridgeMode = 'general',
  ridgeView = false,
  onBack,
  onLog,
  onError,
}: CaptureScreenProps) {
  const colors = useAppColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const button = late ? colors.danger : colors.success;
  const title = biometric === "face" ? "Face attendance" : "Palm attendance";

  const [isCapturing, setIsCapturing] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  // Kiosk mode (docs/kiosk-mode.md): the manual button is a dead-man switch —
  // hidden until auto-capture stalls ~8s idle. KIOSK_MANUAL_ALWAYS restores
  // the old always-visible button (rollback).
  const [showManualCapture, setShowManualCapture] = useState(false);
  useEffect(() => {
    // Kiosk dead-man switch: reset the manual button whenever busy flips.
    if (isCapturing || isProcessing) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setShowManualCapture(false);
      return;
    }
    const t = setTimeout(() => setShowManualCapture(true), 8000);
    return () => clearTimeout(t);
  }, [isCapturing, isProcessing]);
  const [recognitionStatus, setRecognitionStatus] = useState<string>(
    biometric === 'palm' ? 'No palm yet. Show your palm over the guide.' : ''
  );
  const [candidates, setCandidates] = useState<LocalStudent[]>(() => getLocalStudents());

  const { hasPermission, requestPermission } = useCameraPermission();
  const [facing, setFacing] = useState<'front' | 'back'>('front');
  const device = useCameraDevice(facing);
  const photoOutput = usePhotoOutput();
  const isInitializing = hasPermission && device == null;

  // Request camera permission once on mount.
  useEffect(() => {
    // B4 (docs/bugfix-round-2.md): the quality streak is module state — scope
    // it to this capture session so an enrollment reject can't soften this
    // student's first check-in attempt.
    resetPalmQualityStreak();
    if (!hasPermission) {
      // Kiosk behavior: prompt on entry, before any student reaches the camera.
      requestPermission();
    }
  }, [hasPermission, requestPermission]);

  useEffect(() => {
    let cancelled = false;
    enrollmentService
      .getMatcherCandidates()
      .then((merged) => {
        if (!cancelled) setCandidates(merged);
      })
      .catch((error) => console.error('Failed to merge enrollment candidates:', error));
    return () => {
      cancelled = true;
    };
  }, []);

  const busy = useSharedValue(false);
  useEffect(() => {
    busy.value = isCapturing || isProcessing;
  }, [isCapturing, isProcessing, busy]);

  const handleCaptureRef = useRef<() => void>(() => {});
  // Borderline palm retry: one extra attempt when the claimed score is close
  // but below bar. Prevents a single washed frame from burning a check-in.
  // Resets per capture session (back button / biometric change remounts).
  const palmRetryRef = useRef(false);
  // Two-strike ridge reject: a genuine wet palm can miss the ridge bar once
  // (a stranger stays a stranger across frames) — strike 1 retries, only a
  // second consecutive ridge reject hard-rejects. Reset per capture.
  const palmRidgeRejectRef = useRef(false);
  // 1.7-2 green ridge overlay (demo menu toggle) for the last fused frame.
  const [ridgeViewUri, setRidgeViewUri] = useState<string | null>(null);
  // Freeze-frame: the captured still shown over the live camera while the
  // system recognizes, until the success/rejection screen takes over.
  const [frozenUri, setFrozenUri] = useState<string | null>(null);
  // White capture flash: sells the "got the frame" moment when freezing.
  const flashOpacity = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (frozenUri) {
      flashOpacity.setValue(1);
      Animated.timing(flashOpacity, { toValue: 0, duration: 320, useNativeDriver: true }).start();
    }
  }, [frozenUri, flashOpacity]);

  const live = useLiveTracking({
    pluginName: biometric === 'face' ? 'detectFaceFrame' : 'detectHandFrame',
    paused: busy,
    minArea: biometric === 'face' ? 0.05 : 0.04,
    maxArea: biometric === 'face' ? 0.5 : 0.85,
    goodFramesToCapture: biometric === 'face' ? 5 : 3,
    // Palm locks on only 3 frames; require frame-to-frame steadiness so a
    // sweeping hand cannot fire a motion-blurred shutter. Face keeps its
    // existing goldilocks gate (its liveness burst already handles motion).
    requireSteady: biometric !== 'face',
    onStable: () => {
      if (!isCapturing && !isProcessing) handleCaptureRef.current();
    },
    onStatusChange: (s) => {
      console.log(`LIVE status=${s} biometric=${biometric}`);
      const msg =
        s === 2 ? 'Locked. Capturing now.'
        : s === 1
        ? (biometric === 'face' ? 'Hold still.' : 'Hold your hand steady.')
        : (biometric === 'face' ? 'No face yet. Look at the camera.' : 'No palm yet. Show your palm over the guide.');
      setRecognitionStatus(msg);
    },
  });

  // Kiosk lock meter: determinate fill from the tracker's lock progress.
  // GPU-property animation (vercel-react-native-skills → animation-gpu-properties):
  // scaleX on a full-width fill instead of animating `width`, which forced a
  // layout pass on every progress frame while the camera preview was live.
  // transformOrigin keeps the growth anchored to the left edge.
  const lockMeterStyle = useAnimatedStyle<ViewStyle>(() => ({
    transform: [{ scaleX: Math.min(Math.max(live.progress.value, 0), 1) }],
    transformOrigin: 'left',
  }));

  // Memoized: index re-renders every second (clock) and recreates this
  // screen's props — a fresh outputs array each tick would tear down and
  // rebuild the frame pipeline, starving the lock counter (auto-capture
  // would never fire).
  const cameraOutputs = useMemo(() => [live.frameOutput, photoOutput], [live.frameOutput, photoOutput]);

  const toggleFacing = useCallback(() => {
    setFacing((f) => (f === 'front' ? 'back' : 'front'));
  }, []);
  // Stable JSX handler: routes through handleCaptureRef (assigned every
  // render) so Pressable does not get a fresh callback identity each time.
  const handleManualCapture = useCallback(() => {
    handleCaptureRef.current();
  }, []);
  // Memoized JSX props: react-perf flags object/array literals created in the
  // render scope (React Native would pass a fresh identity every render).
  const frozenSource = useMemo(
    () => (frozenUri ? { uri: toFileUri(frozenUri) } : null),
    [frozenUri]
  );
  const flashOverlayStyle = useMemo(
    () => [StyleSheet.absoluteFill, { backgroundColor: '#FFFFFF', opacity: flashOpacity }],
    [flashOpacity]
  );
  const lockMeterFillStyle = useMemo(
    () => [styles.lockMeterFill, lockMeterStyle],
    [styles.lockMeterFill, lockMeterStyle]
  );
  const ridgeSource = useMemo(
    () => (ridgeViewUri ? { uri: ridgeViewUri } : null),
    [ridgeViewUri]
  );
  const manualCaptureStyle = useMemo(
    () => [styles.logButton, { backgroundColor: button }, (isCapturing || isProcessing) ? styles.disabled : null],
    [styles.logButton, styles.disabled, button, isCapturing, isProcessing]
  );

  const handleCapture = async () => {
    if (Platform.OS === 'web') {
      onError(); // Camera disabled for web
      return;
    }
    
    if (!device || isCapturing) return;
    
    setIsCapturing(true);
    try {
      const photoFile = await photoOutput.capturePhotoToFile(
        { enableShutterSound: false },
        {}
      );
      const photoPath = photoFile.filePath;
      
      if (photoPath) {
        console.log('Photo captured:', photoPath);
        const selectedLrn = student.lrn || student.id;
        // Face freezes AFTER the blink burst (below) so the student can see
        // themselves while prompted to blink; palm freezes now (no alignment
        // needed mid-processing).
        if (biometric !== 'face') setFrozenUri(photoPath);

        // The captured photo is only needed while its embedding/ratios are
        // being extracted; remove it afterwards to keep the cache from growing.
        // keepFreeze=true: the flow is navigating to a result screen — keep
        // the frozen frame visible and delay the file delete past its display.
        // Fix-plan.md P2.11: 8s outlives both auto-returns (Success 4s, Error
        // 6s) so no consumer can ever read the path after delete. logAttendance
        // doesn't read the file today, but the frozen frame does.
        const disposePhoto = (keepFreeze = false) => {
          if (keepFreeze) {
            setTimeout(() => {
              FileSystem.deleteAsync(toFileUri(photoPath), { idempotent: true }).catch(() => {});
            }, 8000);
          } else {
            setFrozenUri(null);
            FileSystem.deleteAsync(toFileUri(photoPath), { idempotent: true }).catch(() => {});
          }
        };

        // Perform face recognition for face biometric
        if (biometric === 'face') {
          setIsProcessing(true);
          setRecognitionStatus('Processing face recognition...');

          try {
            const claimed = candidates.find((c) => c.lrn === selectedLrn);
            if (!claimed || !enrollmentService.hasTemplate(claimed, 'face')) {
              console.warn(`No face template for ${student.name}; requesting manual check-in`);
              setRecognitionStatus('No face template. Recording manual attendance.');
              disposePhoto(true);
              onLog(photoPath, { matched: false, confidence: 0, student: null, templateAvailable: false });
              return;
            }

            console.log('Running face detection + goldilocks gate...');

            // Goldilocks gate: only photos with exactly one reasonably
            // framed face reach FaceNet. Failed gates keep the student on
            // this screen with guidance; nothing is logged. The detected
            // box is reused for the crop-embed step below.
            setRecognitionStatus('Checking face position...');
            const detection = await detectFacesInImage(photoPath);
            if (
              !detection.success ||
              !detection.faces ||
              detection.imageWidth == null ||
              detection.imageHeight == null
            ) {
              setRecognitionStatus(detection.error ?? 'Face detection failed. Try again.');
              disposePhoto();
              return;
            }
            const faceImageWidth = detection.imageWidth;
            const faceImageHeight = detection.imageHeight;

            const gate = evaluateFaceGoldilocks(detection.faces);
            if (!gate.ok) {
              console.warn('Face goldilocks gate rejected capture:', gate.message);
              const gateVoices: Record<string, VoiceClip> = {
                TOO_FAR: 'move_closer',
                TOO_CLOSE: 'move_back',
                OFF_CENTER: 'center',
                NO_FACE: 'no_face',
                MULTIPLE_FACES: 'multiple',
              };
              if (gate.status in gateVoices) playVoice(gateVoices[gate.status]);
              setRecognitionStatus(gate.message);
              disposePhoto();
              live.reset();
              return;
            }

            haptic.lockOn();

            // P6 liveness (facenet-rehab.md, aura-v1_5.md): RANDOMIZED dual
            // challenge — attempt 1 is blink or mouth-open at random, attempt 2
            // is the other one. Either pass proceeds; both fail rejects.
            // A miscalibrated bar costs one retry, never a lockout. Fail-OPEN
            // when probes are unavailable; fail-CLOSED when probes ran and saw
            // no motion. Ridge fusion mode (palm-only) must never gate this
            // face check (fix-plan.md P0.2).
            // Two-strike: a blink is ~0.2s, so each burst samples it 6 times
            // at 400ms; a genuine student who misses strike 1 gets strike 2.
            // Runs only when the goldilocks gate passed (no prompts for frames
            // about to be rejected for distance/centering).
            let blinked = false;
            let livenessAvailable = false;
            const firstChallenge: LivenessChallenge = Math.random() < 0.5 ? 'blink' : 'mouth';
            for (let attempt = 0; attempt < 2 && !blinked; attempt++) {
              const challenge: LivenessChallenge = attempt === 0 ? firstChallenge : (firstChallenge === 'blink' ? 'mouth' : 'blink');
              const livenessUris = [photoPath];
              try {
                if (challenge === 'mouth') {
                  setRecognitionStatus(
                    attempt === 0 ? 'Look at the camera and open your mouth wide...' : 'Almost. Open your mouth wide.'
                  );
                  Speech.speak('Open your mouth wide');
                } else if (attempt === 0) {
                  setRecognitionStatus('Look at the camera and blink...');
                  Speech.speak('Please blink');
                } else {
                  setRecognitionStatus('Almost. Blink now.');
                  Speech.speak('Blink now');
                }
                // v1.5: 4 frames/attempt (was 6) — the mouth challenge is a
                // bigger signal than eyelids, so fewer samples suffice; ~1.6s
                // saved per attempt against the awkward silence.
                for (let k = 0; k < 4; k++) {
                  await new Promise((r) => setTimeout(r, 400));
                  const burstFile = await photoOutput.capturePhotoToFile(
                    { enableShutterSound: false },
                    {}
                  );
                  livenessUris.push(burstFile.filePath);
                }
                const burst = await assessLivenessBurst(livenessUris, challenge);
                blinked = burst.blinked;
                livenessAvailable = livenessAvailable || burst.available;
                console.log(
                  `FACE LIVENESS: challenge=${challenge} attempt=${attempt + 1} passed=${burst.blinked} ` +
                    `scores=[${burst.blinkScores.map((v) => v.toFixed(2)).join(',')}]`
                );
              } catch (livenessError) {
                console.warn('FACE LIVENESS: probe error — proceeding', livenessError);
              }
              for (const uri of livenessUris.slice(1)) {
                FileSystem.deleteAsync(toFileUri(uri), { idempotent: true }).catch(() => {});
              }
            }
            if (livenessAvailable && !blinked) {
              setRecognitionStatus('Liveness check failed. Follow the prompt and hold still.');
              console.warn('FACE LIVENESS: FAIL after 2 attempts — suspected print/screen');
              disposePhoto();
              live.reset();
              return;
            }

            // Freeze now that the interactive part (blink prompts) is over.
            setFrozenUri(photoPath);

            console.log('Extracting face embedding using CPU-only FaceNet (cropped face)...');
            const faceNetService = getFaceNetService();
            const embeddingResult = await faceNetService.extractCroppedFaceEmbeddingFromFile(
              photoPath,
              detection.faces[0],
              faceImageWidth,
              faceImageHeight
            );

            if (embeddingResult.success && embeddingResult.embedding.length > 0) {
              console.log('Face embedding extracted successfully');

              const selfScore = scoreSelectedFace(embeddingResult.embedding, claimed);
              const passed = selfScore >= faceMatch;
              const galleryBest = findBestFaceMatch(
                embeddingResult.embedding,
                candidates,
                faceMatch
              );

              console.log(
                `FACE 1:1: selected=${student.name} self=${selfScore.toFixed(4)} threshold=${faceMatch} passed=${passed}` +
                  (galleryBest.student
                    ? ` galleryBest=${galleryBest.student.name} galleryConf=${galleryBest.confidence.toFixed(4)}`
                    : '')
              );

              // P7 margin guard: a near-tie between the claimed student and a
              // different gallery member is a hubness risk — surface it.
              if (
                galleryBest.student &&
                galleryBest.student.id !== claimed.lrn &&
                galleryBest.confidence >= selfScore - 0.03
              ) {
                console.warn(
                  `FACE MARGIN: near-tie galleryBest=${galleryBest.student.name} ` +
                    `${galleryBest.confidence.toFixed(3)} vs self=${selfScore.toFixed(3)}`
                );
              }

              disposePhoto(true);
              onLog(photoPath, {
                matched: passed,
                confidence: selfScore,
                // B3 (docs/bugfix-round-2.md / fix-plan.md P0.1): a REJECT must
                // never carry a name. The palm branch already passes null here;
                // the face branch used to attach galleryBest.student — the same
                // "wrong-person record" shape P0.1 fixed for palm. Who it
                // thought it was stays in the logcat line above.
                student: passed ? claimedAsStudent(claimed) : null,
                templateAvailable: true
              });

              setRecognitionStatus(
                passed
                  ? `Matched. You are checked in.`
                  : `No match. Try again in good light.`
              );
            } else {
              console.error('Face embedding extraction failed:', embeddingResult.error);
              setRecognitionStatus('Face recognition failed');
              disposePhoto(true);
              onError();
            }
          } catch (error) {
            console.error('Face recognition error:', error);
            setRecognitionStatus('Face recognition error');
            disposePhoto(true);
            onError();
          } finally {
            setIsProcessing(false);
          }
        } else if (biometric === 'palm') {
          // Palm biometric - perform palm recognition
          setIsProcessing(true);
          setRecognitionStatus('Processing palm recognition...');

          try {
            const claimed = candidates.find((c) => c.lrn === selectedLrn);
            if (!claimed || !enrollmentService.hasTemplate(claimed, 'palm')) {
              console.warn(`No palm template for ${student.name}; requesting manual check-in`);
              setRecognitionStatus('No palm template. Recording manual attendance.');
              disposePhoto(true);
              onLog(photoPath, { matched: false, confidence: 0, student: null, templateAvailable: false });
              return;
            }

            console.log('Extracting palm embedding using PalmNet (ensemble)...');
            const palmResult = await analyzePalmImage(photoPath);

            if (!palmResult.success) {
              // Quality gate: guidance, not rejection. Stay on camera.
              const msg = palmResult.error?.startsWith('quality:')
                ? palmResult.error.replace(/^quality:\s*/, '')
                : 'No palm yet. Show your palm over the guide.';
              console.warn('Palm capture needs retry:', palmResult.error);
              playVoice('no_palm');
              setRecognitionStatus(msg);
              disposePhoto();
              live.reset();
              return;
            }

            if (palmResult.success && palmResult.embedding && palmResult.embedding.length > 0) {
              console.log('Palm embedding extracted successfully');

              // Claimed-identity 1:1. Ranking the whole gallery (1:N) near a
              // loose PALM_MATCH bar makes the WRONG student win often,
              // then the identity gate rejects a genuine palm.
              const cohortGuard = assessPalmCohortGuard(palmResult.embedding, claimed, candidates);
              const selfScore = cohortGuard
                ? cohortGuard.selfScore
                : scoreSelectedPalm(palmResult.embedding, claimed);
              const passed = selfScore >= palmMatch;
              const galleryBest = findBestPalmMatch(
                palmResult.embedding,
                candidates,
                palmMatch
              );
              const marginGuard = cohortGuard?.nearTie ?? false;

              console.log(
                `PALM 1:1: selected=${student.name} self=${selfScore.toFixed(4)} threshold=${palmMatch} passed=${passed}` +
                  (galleryBest.student
                    ? ` galleryBest=${galleryBest.student.name} galleryConf=${galleryBest.confidence.toFixed(4)}`
                    : '') +
                  (cohortGuard
                    ? ` margin=${cohortGuard.margin.toFixed(4)} cohortZ=${cohortGuard.cohortZ.toFixed(2)}`
                    : '')
              );

              // P0.1 stranger gate (fix-plan.md): below PALM_UNKNOWN the palm
              // belongs to nobody in the roster — log "not enrolled" with NO
              // student attached, skip ridge fusion and retry entirely.
              if (selfScore < BIOMETRIC_THRESHOLDS.PALM_UNKNOWN) {
                console.warn(
                  `PALM NOT-ENROLLED: self=${selfScore.toFixed(4)} < PALM_UNKNOWN=${BIOMETRIC_THRESHOLDS.PALM_UNKNOWN} — skipping fusion/retry`
                );
                palmRetryRef.current = false;
                palmRidgeRejectRef.current = false;
                deleteRoiFile(palmResult.roiUri);
                disposePhoto(true);
                onLog(photoPath, {
                  matched: false,
                  confidence: selfScore,
                  student: null,
                  templateAvailable: true,
                  verdict: 'not_enrolled',
                });
                setRecognitionStatus('Not recognized. This palm is not enrolled.');
                return;
              }

              // P7 margin guard (facenet-rehab.md): near-tie hubness risk.
              // Always log the evidence; inside the borderline band,
              // marginGuard also blocks ridge rescue below.
              if (marginGuard && cohortGuard) {
                console.warn(
                  `PALM MARGIN: near-tie other=${cohortGuard.bestOtherScore.toFixed(3)} ` +
                    `vs self=${selfScore.toFixed(3)} margin=${cohortGuard.margin.toFixed(3)} ` +
                    `cohortZ=${cohortGuard.cohortZ.toFixed(2)}`
                );
              }

              // 1.7-2 ridge fusion — borderline band only (PALM_RETRY_FLOOR
              // <= self < PALM_MATCH). Ridge evidence can rescue (both modes)
              // or reject a stranger (General mode); everything else falls
              // through to the existing best-of-2 retry.
              // P0.4: the fixed PALM_MATCH ceiling mirrors
              // fuseRidgeBorderline's exit — a raised demo bar must not widen
              // the band into instant-skip territory (wasted extraction).
              if (!passed && selfScore >= BIOMETRIC_THRESHOLDS.PALM_RETRY_FLOOR && selfScore < BIOMETRIC_THRESHOLDS.PALM_MATCH) {
                // View off → code-only extraction (skips the mask/blur/PNG
                // overlay work — roughly halves the borderline-band cost).
                const ridge = palmResult.roiUri
                  ? ridgeView
                    ? await getPalmRidgeService().extractRidgeViewFromFile(palmResult.roiUri)
                    : await getPalmRidgeService().extractRidgeCodeFromFile(palmResult.roiUri)
                      .then((code) => (code ? { code, overlayDataUri: null as string | null } : null))
                  : null;
                const fusion = fuseRidgeBorderline(
                  selfScore,
                  ridge?.code ?? null,
                  claimed.ridgeCode,
                  ridgeMode
                );
                console.log(
                  `PALM RIDGE: self=${selfScore.toFixed(4)} hamming=${fusion.hamming?.toFixed(4) ?? 'n/a'} ` +
                    `mode=${ridgeMode} verdict=${fusion.verdict}` +
                    (fusion.verdict === 'reject'
                      ? ' (static texture — suspected print/screen, liveness heuristic)'
                      : '')
                );
                setRidgeViewUri(ridge && ridge.overlayDataUri ? ridge.overlayDataUri : null);

                if (fusion.verdict === 'accept' && !marginGuard) {
                  palmRetryRef.current = false;
                  deleteRoiFile(palmResult.roiUri);
                  disposePhoto(true);
                  onLog(photoPath, {
                    matched: true,
                    confidence: selfScore,
                    student: claimedAsStudent(claimed),
                    templateAvailable: true
                  });
                  setRecognitionStatus(
                    `Matched. You are checked in.`
                  );
                  return;
                }
                if (fusion.verdict === 'accept' && marginGuard) {
                  // Borderline near-tie: ridge agreement is not enough to
                  // disambiguate two enrolled templates, so no rescue. Falls
                  // through to the existing one-retry then no_match path.
                  console.warn(
                    `PALM MARGIN: near-tie blocks ridge rescue ` +
                      `(margin=${cohortGuard?.margin.toFixed(3) ?? 'n/a'}, ` +
                      `cohortZ=${cohortGuard?.cohortZ.toFixed(2) ?? 'n/a'})`
                  );
                }
                if (fusion.verdict === 'reject') {
                  if (!palmRidgeRejectRef.current) {
                    // Strike 1: retry once — wet genuine palms can land here,
                    // a printed palm lands here twice.
                    palmRidgeRejectRef.current = true;
                    palmRetryRef.current = true;
                    console.warn('PALM RIDGE-REJECT strike 1 — retrying once');
                    setRecognitionStatus('Hold still. Verifying again.');
                    deleteRoiFile(palmResult.roiUri);
                    disposePhoto();
                    live.reset();
                    return;
                  }
                  palmRetryRef.current = false;
                  palmRidgeRejectRef.current = false;
                  deleteRoiFile(palmResult.roiUri);
                  disposePhoto();
                  onLog(photoPath, {
                    matched: false,
                    confidence: selfScore,
                    student: null,
                    templateAvailable: true,
                    verdict: 'not_enrolled',
                  });
                  setRecognitionStatus('Not recognized. This palm is not enrolled.');
                  return;
                }
                if (!palmRetryRef.current) {
                  // One borderline retry: a washed frame near the bar gets a
                  // second chance instead of an instant rejection.
                  palmRetryRef.current = true;
                  console.log(`PALM borderline (${selfScore.toFixed(3)}); retrying once...`);
                   setRecognitionStatus(`Close. Hold still, retrying.`);
                  deleteRoiFile(palmResult.roiUri);
                  disposePhoto();
                  live.reset();
                  return;
                }
              } else {
                setRidgeViewUri(null);
              }
              palmRetryRef.current = false;
              palmRidgeRejectRef.current = false;

              deleteRoiFile(palmResult.roiUri);
              disposePhoto(true);
              onLog(photoPath, {
                matched: passed,
                confidence: selfScore,
                student: passed ? claimedAsStudent(claimed) : null,
                templateAvailable: true,
                verdict: passed ? 'match' : 'no_match',
              });

              setRecognitionStatus(
                passed
                  ? `Matched. You are checked in.`
                  : `No match. Try again in good light.`
              );
            } else {
              // Stay on the camera screen — a blank wall is "no palm", not
              // an identity rejection ("we couldn't recognize you").
              console.warn('Palm not detected in capture:', palmResult.error);
              playVoice('no_palm');
              setRecognitionStatus('No palm yet. Show your palm over the guide.');
              disposePhoto();
              live.reset();
            }
          } catch (error) {
            console.error('Palm recognition error:', error);
            playVoice('no_palm');
            setRecognitionStatus('No palm yet. Show your palm over the guide.');
            disposePhoto();
            live.reset();
          } finally {
            setIsProcessing(false);
          }
        } else {
          // Unknown biometric - no recognition, do not log attendance
          setRecognitionStatus('Unknown biometric type');
        }
      } else {
        console.error('Photo capture failed - no URI returned');
        onError();
      }
    } catch (error) {
      console.error('Capture failed:', error);
      onError();
    } finally {
      setIsCapturing(false);
    }
  };

  useEffect(() => {
    handleCaptureRef.current = handleCapture;
  });

  if (Platform.OS !== 'web' && isInitializing) {
    return (
      <SafeAreaView style={styles.plainScreen}>
        <View style={styles.captureHeader}>
          <BackButton onPress={onBack}/>
          <Text style={styles.captureHeaderTitle}>{title}</Text>
          <View style={styles.headerSpacer}/>
        </View>
        <View style={styles.permissionContainer}>
          <Text style={styles.permissionText}>Initializing camera...</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (Platform.OS !== 'web' && !hasPermission) {
    return (
      <SafeAreaView style={styles.plainScreen}>
        <View style={styles.captureHeader}>
          <BackButton onPress={onBack}/>
          <Text style={styles.captureHeaderTitle}>{title}</Text>
          <View style={styles.headerSpacer}/>
        </View>
        <View style={styles.permissionContainer}>
          <Text style={styles.permissionText}>Camera permission required</Text>
          <Pressable onPress={requestPermission} style={styles.permissionButton}>
            <Text style={styles.permissionButtonText}>Grant Permission</Text>
          </Pressable>
          <Text style={styles.permissionText}>If this stays here, allow Camera in system Settings.</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (Platform.OS !== 'web' && !device) {
    return (
      <SafeAreaView style={styles.plainScreen}>
        <View style={styles.captureHeader}>
          <BackButton onPress={onBack}/>
          <Text style={styles.captureHeaderTitle}>{title}</Text>
          <View style={styles.headerSpacer}/>
        </View>
        <View style={styles.permissionContainer}>
          <Text style={styles.permissionText}>Camera not available</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.plainScreen}>
      <View style={styles.captureHeader}>
        <BackButton onPress={onBack} disabled={isCapturing || isProcessing}/>
        <Text style={styles.captureHeaderTitle}>{title}</Text>
        <Pressable
          onPress={toggleFacing}
          style={styles.cameraFlip}
          accessibilityLabel={`Switch to ${facing === 'front' ? 'back' : 'front'} camera`}
          accessibilityRole="button"
        >
          <Text style={styles.cameraFlipText}>{facing === 'front' ? 'Back' : 'Front'}</Text>
        </Pressable>
      </View>
      <View style={styles.captureIntro}>
        <Avatar student={student} small/>
        <Text style={styles.captureTitle}>
          {Platform.OS === 'web' ? 'Camera disabled for web' : 'Ready when you are.'}
        </Text>
        <Text style={styles.captureText}>
          {Platform.OS === 'web'
            ? 'Camera is disabled for web preview. Use Gradle build for full biometric functionality.'
            : biometric === "face"
            ? "Position your face inside the camera area."
            : "Hold your palm inside the camera area."}
        </Text>
      </View>
      
      {Platform.OS !== 'web' && device ? (
        <View style={styles.cameraContainer}>
          <Camera
            style={styles.camera}
            device={device}
            isActive={true}
            outputs={cameraOutputs}
          />
          <TrackingOverlayContainer live={live}>
            <TrackingOverlay live={live} />
          </TrackingOverlayContainer>
          {frozenUri && frozenSource && (
            <>
              <Image
                source={frozenSource}
                style={StyleSheet.absoluteFill}
                resizeMode="cover"
              />
              <Animated.View
                pointerEvents="none"
                style={flashOverlayStyle}
              />
            </>
          )}
        </View>
      ) : null}
      
      {recognitionStatus && (
        <View style={styles.recognitionStatusBox}>
          <Text style={styles.recognitionStatusText}>{recognitionStatus}</Text>
          <View style={styles.lockMeterTrack}>
            <Reanimated.View style={lockMeterFillStyle} />
          </View>
        </View>
      )}

      {ridgeViewUri && ridgeSource && (
        <View style={styles.ridgeViewBox} pointerEvents="none">
          <Image source={ridgeSource} style={styles.ridgeViewImage} />
          <Text style={styles.ridgeViewLabel}>RIDGE VIEW</Text>
        </View>
      )}
      
      {Platform.OS !== 'web' && device ? (
        showManualCapture || KIOSK_MANUAL_ALWAYS ? (
          <>
            <Text style={styles.autoHint}>Auto-capture is taking a while. Try manual, or find better light.</Text>
            <Pressable
              onPress={handleManualCapture}
              style={manualCaptureStyle}
              disabled={isCapturing || isProcessing}
              accessibilityLabel="Capture manually"
              accessibilityRole="button"
            >
              <Text style={styles.logButtonText}>
                {isProcessing ? "Processing..." : (isCapturing ? "Capturing..." : (late ? "Capture (late)" : "Capture"))}
              </Text>
            </Pressable>
          </>
        ) : (
          <Text style={styles.autoHint}>Hold steady. Capture is automatic when the guide locks.</Text>
        )
      ) : (
        <Pressable onPress={onBack} style={styles.logButton}>
          <Text style={styles.logButtonText}>Go Back</Text>
        </Pressable>
      )}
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
  cameraFlip: {
    minWidth: 44,
    height: 36,
    paddingHorizontal: 10,
    borderRadius: 18,
    backgroundColor: c.hairline,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cameraFlipText: {
    fontSize: 12,
    fontWeight: '700',
    color: c.textSecondary,
  },
  captureIntro: {
    alignItems: 'center',
    marginTop: 24,
  },
  captureTitle: {
    color: c.text,
    fontSize: 28,
    fontWeight: '700',
    letterSpacing: -1,
    marginTop: 16,
  },
  captureText: {
    color: c.textSecondary,
    fontSize: 15,
    textAlign: 'center',
    lineHeight: 21,
    marginTop: 8,
    maxWidth: 300,
  },
  cameraContainer: {
    flex: 1,
    minHeight: 336,
    borderRadius: 20,
    marginTop: 24,
    overflow: 'hidden',
  },
  camera: {
    flex: 1,
  },
  cameraGuide: {
    position: 'absolute',
    top: 16,
    bottom: 16,
    left: 16,
    right: 16,
    borderRadius: 16,
    borderColor: 'rgba(255,255,255,0.48)',
    borderWidth: 2,
  },
  recognitionStatusBox: {
    backgroundColor: c.surface,
    padding: 16,
    borderRadius: 12,
    marginTop: 12,
    alignItems: 'center',
  },
  recognitionStatusText: {
    fontSize: 14,
    color: c.text,
    textAlign: 'center',
  },
  lockMeterTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: c.hairline,
    marginTop: 10,
    alignSelf: 'stretch',
    overflow: 'hidden',
  },
  lockMeterFill: {
    height: '100%',
    width: '100%',
    borderRadius: 2,
    backgroundColor: c.primary,
  },
  autoHint: {
    fontSize: 13,
    color: c.textSecondary,
    textAlign: 'center',
    marginTop: 12,
  },
  ridgeViewBox: {
    position: 'absolute',
    right: 16,
    bottom: 110,
    alignItems: 'center',
  },
  ridgeViewImage: {
    width: 96,
    height: 96,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.35)',
    backgroundColor: '#000',
  },
  ridgeViewLabel: {
    marginTop: 4,
    fontSize: 9,
    letterSpacing: 1,
    color: 'rgba(255,255,255,0.75)',
  },
  permissionContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  permissionText: {
    fontSize: 16,
    color: c.textSecondary,
    marginBottom: 16,
  },
  permissionButton: {
    backgroundColor: c.primary,
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 8,
  },
  permissionButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
  },
  logButton: {
    height: 56,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 16,
  },
  disabled: {
    opacity: 0.5,
  },
  logButtonText: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '700',
  },
  });
