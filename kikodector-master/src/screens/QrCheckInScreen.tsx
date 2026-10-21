import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  Camera,
  useCameraDevice,
  useCameraPermission,
  useFrameOutput,
} from 'react-native-vision-camera';
import { runOnJS, useSharedValue } from 'react-native-reanimated';
import type { Frame } from 'react-native-vision-camera/lib/specs/instances/Frame.nitro';
import type { AppPalette } from '../constants/theme';
import { useAppColors } from '../theme/ThemeContext';
import { BackButton } from '../components/ui/BackButton';
import { Avatar } from '../components/ui/Avatar';
import { QrCodeView } from '../features/biometrics/qr/QrCode';
import { qrFactorService, type QrChallenge } from '../features/biometrics/qr/qrFactorService';
import { decodePayload, normaliseLrn } from '../features/biometrics/qr/qrPayloads';
import { decodeLuma } from '../features/biometrics/qr/qrDecode';
import { haptic } from '../utils/haptics';
import type { Student } from '../types/attendance';

/**
 * Kiosk side of the QR second factor (AuRA-QR/PWA-PLAN.md steps 6d/6e/6f).
 *
 * The tablet shows a CHALLENGE, the student's phone (the separate AuRA-QR PWA)
 * answers it, and this screen reads that answer with its own camera. Two phases
 * on one screen because the kiosk here is a hand-held phone: flipping between a
 * "show" screen and a "scan" screen would mean handing the device around twice
 * more than necessary.
 *
 * The camera is the SAME physical camera the face/palm capture uses, but this
 * screen owns its own instance and releases it on unmount and whenever the
 * phone is not being read (isActive), so the biometric pipeline can never be
 * left holding a stopped or leaked stream (PWA-PLAN section 5).
 *
 * A REJECT MUST NEVER CARRY A NAME. The `QR 1:1:` logcat line follows the
 * FACE/PALM 1:1 convention: a failed attempt names nobody, because "which
 * student was it" is exactly the wrong thing to write next to a stranger.
 */

/**
 * Decode at most this often; jsQR over a full frame is not free.
 *
 * THE UNIT IS NANOSECONDS, AND GETTING IT WRONG WAS A REAL BUG.
 *   `Frame.timestamp` is the raw CameraX `ImageInfo.timestamp` - NANOSECONDS.
 *   (The photo path in the same library divides the very same field by
 *   1_000_000_000 to get seconds; the frame path does not.) So a nanosecond
 *   delta compared against a MILLISECOND constant is never below it: at 30fps
 *   the delta is ~16,000,000, which is never < 150.
 *
 *   The throttle therefore NEVER FIRED. Every camera frame ran a full
 *   lumaToRgba + downscale + jsQR decode - about thirty scans a second on the
 *   JS thread, which is also the UI thread. The preview would judder and the
 *   app would feel like it was hanging, and the constant's own comment
 *   ("jsQR over a full frame is not free") was the only thing saying so.
 *
 *   So the interval is expressed in the same unit as the value it compares.
 */
const DECODE_INTERVAL_NS = 150 * 1_000_000;

export interface QrCheckInResult {
  matched: boolean;
  reason: string;
}

interface QrCheckInScreenProps {
  student: Student;
  onBack: () => void;
  onResult: (result: QrCheckInResult) => void;
}

type Phase = 'show' | 'scan';

export function QrCheckInScreen({ student, onBack, onResult }: QrCheckInScreenProps) {
  const colors = useAppColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { width } = useWindowDimensions();

  // The LRN is NORMALISED ONCE, HERE.
  //
  // The phone's payload carries a digits-stripped LRN (the payload schema
  // normalises it), and the secret is stored under a normalised key. So the
  // comparison against the roster's LRN has to be between two normalised
  // values - otherwise a roster LRN with a stray space or a hyphen would make
  // every legitimate response read as "for a different student", and the
  // enrolment would be invisible on the screen.
  const lrn = normaliseLrn(student.lrn || student.id);
  const firstName = student.name.split(',')[0].trim();

  const [phase, setPhase] = useState<Phase>('show');
  const [challenge, setChallenge] = useState<QrChallenge | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [status, setStatus] = useState('Point the phone at this code.');
  const [busy, setBusy] = useState(false);

  // Frame worklet -> JS hand-off. busyRef guards against a second decode while
  // one verification is in flight; paused stops decoding during that window.
  const paused = useSharedValue(false);
  const lastScanAt = useSharedValue(0);
  const busyRef = useRef(false);

  // The two must never disagree, so they are set together. busyRef has to be a
  // ref because the frame hand-off reads it synchronously — a second frame can
  // arrive before React has re-rendered, and state would not be current yet.
  // paused is the same flag on the UI thread (a worklet cannot read a ref), and
  // it is written from an effect rather than inline: assigning a shared value
  // inside a hook callback is what the React Compiler rejects, and the JS side
  // has no reason to need the write to be synchronous.
  const [inFlight, setInFlight] = useState(false);
  const setBusyRef = useCallback((next: boolean) => {
    busyRef.current = next;
    setInFlight(next);
    // ONE FLAG, NOT TWO.
    //
    // `busy` (the camera's isActive and the Back button's disabled state) and
    // `busyRef` (the decode pause) were separate, and `setBusy(false)` was
    // NEVER called. So once a verification started, the camera stayed stopped
    // and Back stayed disabled - and "Scan again" only cleared the decode
    // pause, so it did not restart the camera. It was unreachable today
    // (every terminal result navigates away), but it is a dead end waiting
    // for the day the parent keeps the screen mounted.
    setBusy(next);
  }, []);

  useEffect(() => {
    paused.value = inFlight;
  }, [inFlight, paused]);

  const { hasPermission, requestPermission } = useCameraPermission();
  const device = useCameraDevice('back');

  // Issue a fresh single-use challenge once, on entry. The nonce MUST be the
  // one displayed: verification is only meaningful against it.
  useEffect(() => {
    let cancelled = false;
    qrFactorService
      .challenge(lrn)
      .then((issued) => {
        if (!cancelled) setChallenge(issued);
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoadError(error instanceof Error ? error.message : String(error));
      });
    return () => {
      cancelled = true;
    };
  }, [lrn]);

  useEffect(() => {
    if (phase === 'scan' && !hasPermission) requestPermission();
  }, [phase, hasPermission, requestPermission]);

  /**
   * Verify one decoded payload. Runs on the JS thread; a malformed or foreign
   * QR is an ordinary "try again", not a reject of this student.
   */
  const handlePayload = useCallback(
    (text: string) => {
      if (!challenge) return;
      let decoded;
      try {
        decoded = decodePayload(text);
      } catch {
        // Some other code entirely (a poster, another school's kiosk, the
        // challenge itself). Say so and keep scanning; do not reject.
        setStatus('That is not an AuRA response code. Keep the camera on the code.');
        setBusyRef(false);
        return;
      }

      if (decoded.type !== 'r') {
        setStatus('That is not a response code. Point at the code on your phone.');
        setBusyRef(false);
        return;
      }

      const resp = String(decoded.resp);
      const responseLrn = String(decoded.lrn);

      // A response for a DIFFERENT learner must never be accepted, and the
      // logcat line must not name them either.
      if (responseLrn !== lrn) {
        // NO NAME. The LRNs are enough to diagnose this - which learner was
        // expected, and whose phone answered - and a name here would say
        // "a stranger was trying to check in as <this child>" next to a
        // stranger who is standing right there. The rule is in this file's
        // own header; the guard checks it.
        console.warn(
          `QR 1:1: expected_lrn=${lrn} scanned_lrn=${responseLrn} ` +
            `nonce=${challenge.nonce} resp=${resp} match=false reason=wrong-student`
        );
        haptic.error();
        setBusyRef(true);
        onResult({ matched: false, reason: 'That response is for a different student.' });
        return;
      }

      qrFactorService
        .verify(lrn, challenge.nonce, resp)
        .then((matched) => {
          if (matched) {
            console.log(
              `QR 1:1: selected=${student.name} lrn=${lrn} nonce=${challenge.nonce} ` +
                `resp=${resp} match=true`
            );
            haptic.success();
            setBusyRef(true);
            setStatus('Verified.');
            onResult({ matched: true, reason: '' });
            return;
          }
          // FAIL line deliberately carries no name — same rule as FACE/PALM 1:1.
          console.warn(
            `QR 1:1: nonce=${challenge.nonce} resp=${resp} match=false reason=bad-response`
          );
          haptic.error();
          setBusyRef(true);
          onResult({ matched: false, reason: 'That code did not verify. Try again.' });
        })
        .catch((error: unknown) => {
          console.warn('QR verify failed:', error);
          haptic.error();
          setBusyRef(true);
          onResult({ matched: false, reason: 'Could not verify that code.' });
        });
    },
    [challenge, lrn, onResult, setBusyRef, student.name]
  );

  /**
   * Lens -> payload. The Y plane is already luminance, so this is a straight
   * copy with the row stride honoured (padded planes shear if treated as
   * tightly packed and then never decode).
   *
   * Declared BEFORE onFrame on purpose: the worklet closes over it, and a
   * reference taken while it is still in its temporal dead zone would throw
   * the first time a frame arrived.
   */
  const handlePayloadFromFrame = useCallback(
    (buffer: ArrayBuffer, width: number, height: number, bytesPerRow: number) => {
      if (busyRef.current) return;
      const text = decodeLuma(new Uint8Array(buffer), width, height, {
        bytesPerRow,
        decodeWidth: 640,
      });
      if (!text) return;
      // DO NOT PAUSE THE WORKLET BEFORE THE CHALLENGE IS KNOWN.
      //
      // The pause is set here and cleared in the handlers, so pausing for a
      // frame we then decline to handle wedges the screen for good: busyRef
      // stays true and `paused` stays true, so every later frame is dropped
      // and the kiosk never scans again. The challenge is a database and
      // Keystore read issued on mount, and the camera needs a few hundred ms
      // to start - so a frame CAN arrive before it is ready.
      if (!challenge) return;
      setBusyRef(true);
      handlePayload(text);
    },
    [challenge, handlePayload, setBusyRef]
  );
  const onFrame = useCallback(
    (frame: Frame) => {
      'worklet';
      // paused is the ONLY cross-thread busy signal: a JS ref cannot be read
      // from a worklet, and the previous revision referenced one that does not
      // exist.
      if (paused.value) {
        frame.dispose();
        return;
      }
      if (frame.timestamp - lastScanAt.value < DECODE_INTERVAL_NS) {
        frame.dispose();
        return;
      }
      // This runs on the UI thread once per frame. Routing the write through
      // React state would serialise the decode gate behind a render, so the
      // shared value is assigned directly and the compiler rule is waived here
      // alone — it cannot model a worklet.
      // eslint-disable-next-line react-hooks/immutability
      lastScanAt.value = frame.timestamp;

      const planes = frame.getPlanes();
      if (planes.length === 0) {
        frame.dispose();
        return;
      }
      const y = planes[0];
      try {
        // THE BUFFER MUST BE COPIED, HERE, BEFORE THE FRAME IS DISPOSED.
        //
        // `getPixelBuffer()` on Android returns a VIEW over the CameraX
        // ImageProxy plane, not a copy. `runOnJS` only SCHEDULES the JS call,
        // and `frame.dispose()` closes the ImageProxy and hands that memory
        // straight back to CameraX's pool - so the JS thread would decode a
        // buffer that the next camera frame is already overwriting.
        //
        // The copy is made HERE, on the worklet, on the frames that are
        // actually going to be decoded. The throttle above means that is at
        // most seven copies a second, not thirty.
        const source = new Uint8Array(y.getPixelBuffer());
        const copy = new Uint8Array(source.byteLength);
        copy.set(source);
        runOnJS(handlePayloadFromFrame)(copy.buffer, y.width, y.height, y.bytesPerRow);
      } catch {
        // A frame that cannot be read is not fatal — the next one may be. No
        // console.warn here: worklet logging on every frame would flood logcat.
      } finally {
        frame.dispose();
      }
    },
    [paused, lastScanAt, handlePayloadFromFrame]
  );

  const onFrameDropped = useCallback(() => {
    'worklet';
  }, []);

  const frameOutput = useFrameOutput({
    pixelFormat: 'yuv',
    onFrame,
    onFrameDropped,
  });

  // Stable identity: a fresh outputs array each render tears down and rebuilds
  // the frame pipeline (the same trap CaptureScreen documents).
  const cameraOutputs = useMemo(() => [frameOutput], [frameOutput]);

  const resumeScanning = useCallback(() => {
    setBusyRef(false);
    setStatus('Hold the phone steady over the code.');
  }, [setBusyRef]);

  const previewSize = Math.min(width - 48, 340);

  if (loadError) {
    return (
      <SafeAreaView style={styles.plainScreen}>
        <View style={styles.header}>
          <BackButton onPress={onBack} />
          <Text style={styles.headerTitle}>QR check-in</Text>
          <View style={styles.headerSpacer} />
        </View>
        <View style={styles.centered}>
          <Text style={styles.panelTitle}>No QR factor for {firstName}</Text>
          <Text style={styles.panelText}>
            This student has not been enrolled for QR yet. Enrol them first, or use face or palm.
            The PIN factor needs the same enrolment, so it is unavailable too.
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.plainScreen}>
      <View style={styles.header}>
        <BackButton onPress={onBack} disabled={busy} />
        <Text style={styles.headerTitle}>QR check-in</Text>
        <View style={styles.headerSpacer} />
      </View>

      <View style={styles.intro}>
        <Avatar student={student} small />
        <Text style={styles.title}>{student.name}</Text>
        <Text style={styles.subtitle}>
          {phase === 'show' ? 'Step 1 of 2 — show your code' : 'Step 2 of 2 — read your answer'}
        </Text>
      </View>

      {phase === 'show' ? (
        <View style={styles.body}>
          <View style={styles.qrCard}>
            {challenge ? (
              <QrCodeView value={challenge.payload} size={previewSize} />
            ) : (
              <Text style={styles.panelText}>Preparing your code…</Text>
            )}
          </View>
          <Text style={styles.instruction}>
            Point your AuRA-QR phone at this code, then show the answer it gives you.
          </Text>
          <Pressable
            onPress={() => {
              haptic.select();
              setPhase('scan');
              setStatus('Hold the phone steady over the code.');
            }}
            style={styles.primaryButton}
            accessibilityRole="button"
            accessibilityLabel="Read the answer code"
          >
            <Text style={styles.primaryButtonText}>Read my answer</Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.body}>
          <View style={[styles.cameraContainer, { height: previewSize, width: previewSize }]}>
            {hasPermission && device ? (
              <Camera
                style={styles.camera}
                device={device}
                isActive={!busy}
                outputs={cameraOutputs}
              />
            ) : (
              <View style={styles.cameraFallback}>
                <Text style={styles.panelText}>Camera permission required.</Text>
                <Pressable onPress={requestPermission} style={styles.secondaryButton}>
                  <Text style={styles.secondaryButtonText}>Grant permission</Text>
                </Pressable>
              </View>
            )}
          </View>
          <View style={styles.statusBox}>
            <Text style={styles.statusText}>{status}</Text>
          </View>
          {busy ? (
            <Pressable onPress={resumeScanning} style={styles.secondaryButton}>
              <Text style={styles.secondaryButtonText}>Scan again</Text>
            </Pressable>
          ) : (
            <Pressable
              onPress={() => {
                haptic.select();
                setPhase('show');
              }}
              style={styles.secondaryButton}
            >
              <Text style={styles.secondaryButtonText}>Show my code again</Text>
            </Pressable>
          )}
        </View>
      )}
    </SafeAreaView>
  );
}

const makeStyles = (c: AppPalette) =>
  StyleSheet.create({
    plainScreen: {
      flex: 1,
      minHeight: '100%',
      backgroundColor: c.background,
      paddingHorizontal: 16,
      paddingTop: 16,
      paddingBottom: 24,
    },
    header: {
      height: 48,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    headerTitle: {
      fontSize: 15,
      fontWeight: '700',
      color: c.text,
    },
    headerSpacer: {
      width: 40,
    },
    intro: {
      alignItems: 'center',
      marginTop: 16,
    },
    title: {
      color: c.text,
      fontSize: 24,
      fontWeight: '700',
      letterSpacing: -0.5,
      marginTop: 12,
      textAlign: 'center',
    },
    subtitle: {
      color: c.textSecondary,
      fontSize: 14,
      marginTop: 6,
    },
    body: {
      alignItems: 'center',
      marginTop: 20,
      gap: 14,
    },
    qrCard: {
      backgroundColor: '#ffffff',
      borderRadius: 16,
      padding: 12,
      alignItems: 'center',
      justifyContent: 'center',
      minWidth: 200,
      minHeight: 200,
    },
    instruction: {
      color: c.textSecondary,
      fontSize: 14,
      textAlign: 'center',
      lineHeight: 20,
      maxWidth: 320,
    },
    primaryButton: {
      height: 56,
      width: '100%',
      maxWidth: 340,
      borderRadius: 16,
      backgroundColor: c.success,
      alignItems: 'center',
      justifyContent: 'center',
    },
    primaryButtonText: {
      color: '#04170d',
      fontSize: 17,
      fontWeight: '700',
    },
    secondaryButton: {
      height: 48,
      width: '100%',
      maxWidth: 340,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: c.hairline,
      alignItems: 'center',
      justifyContent: 'center',
    },
    secondaryButtonText: {
      color: c.text,
      fontSize: 15,
      fontWeight: '600',
    },
    cameraContainer: {
      borderRadius: 20,
      overflow: 'hidden',
      backgroundColor: '#000',
    },
    camera: {
      flex: 1,
    },
    cameraFallback: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 12,
      padding: 16,
    },
    statusBox: {
      backgroundColor: c.surface,
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderRadius: 12,
      maxWidth: 340,
    },
    statusText: {
      fontSize: 14,
      color: c.text,
      textAlign: 'center',
    },
    centered: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 12,
      paddingHorizontal: 8,
    },
    panelTitle: {
      color: c.text,
      fontSize: 20,
      fontWeight: '700',
      textAlign: 'center',
    },
    panelText: {
      color: c.textSecondary,
      fontSize: 14,
      textAlign: 'center',
      lineHeight: 20,
    },
  });
