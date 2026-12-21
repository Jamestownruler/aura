import { useCallback, useEffect, useRef, useState } from 'react';
import { Avatar } from '../components/atoms';
import type { Student } from '../components/atoms';
import { Button, ScreenHeader } from '../components/ui';
import { qrFactor } from '../data/qrFactor';
import type { QrChallenge } from '../data/qrFactor';
import { haptic } from '../data/utils';
import { QrCodeView } from '../features/biometrics/qr/QrCode';
import { decodeRgba } from '../features/biometrics/qr/qrDecode';
import { decodePayload, normaliseLrn } from '../features/biometrics/qr/qrPayloads';

/**
 * Kiosk side of the QR second factor. Browser port of
 * src/screens/QrCheckInScreen.tsx: the tablet shows a CHALLENGE, the
 * student's phone (the separate AuRA-QR PWA) answers it, and this screen reads
 * that answer with the web camera.
 *
 * Two phases on one screen (show / scan): flipping between them would mean
 * handing the device around twice more than necessary.
 *
 * A REJECT MUST NEVER CARRY A NAME. The `QR 1:1:` console line follows the
 * FACE/PALM convention: a failed attempt names nobody.
 */

export interface QrCheckInResult {
  matched: boolean;
  reason: string;
}

const DECODE_INTERVAL_MS = 150;

export function QrCheckInScreen({ student, className, onBack, onResult, onEnrol }: {
  student: Student;
  /** Active class label, shown in the intro. */
  className?: string;
  onBack: () => void;
  onResult: (result: QrCheckInResult) => void;
  /** Teacher setup: leave this screen to enrol the student's phone. */
  onEnrol: () => void;
}) {
  // The LRN is normalised once, here: the phone's payload carries a
  // digits-stripped LRN and the secret is stored under a normalised key, so
  // both sides of the comparison have to be normalised values.
  const lrn = normaliseLrn(student.lrn || student.id);
  const firstName = student.name.split(',')[0].trim();

  const [phase, setPhase] = useState<'show' | 'scan'>('show');
  const [challenge, setChallenge] = useState<QrChallenge | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [status, setStatus] = useState('Point the phone at this code.');
  const [busy, setBusy] = useState(false);
  const [cameraState, setCameraState] = useState<'idle' | 'starting' | 'ready' | 'denied' | 'unavailable'>('idle');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const busyRef = useRef(false);

  const setBusyBoth = useCallback((next: boolean) => {
    busyRef.current = next;
    setBusy(next);
  }, []);

  // Issue a fresh single-use challenge once, on entry. The nonce MUST be the
  // one displayed: verification is only meaningful against it.
  useEffect(() => {
    try {
      setChallenge(qrFactor.challenge(lrn));
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : String(error));
    }
  }, [lrn]);

  // Camera: owned by this screen, started only for the scan phase and
  // released on unmount, exactly like the native isActive lifecycle.
  useEffect(() => {
    if (phase !== 'scan') return;
    let cancelled = false;

    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraState('unavailable');
      return;
    }
    setCameraState('starting');
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then(async (stream) => {
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setCameraState('ready');
      })
      .catch(() => {
        if (!cancelled) setCameraState('denied');
      });

    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    };
  }, [phase]);

  /**
   * Verify one decoded payload. A malformed or foreign QR is an ordinary
   * "try again", not a reject of this student.
   */
  const handlePayload = useCallback(
    (text: string) => {
      if (!challenge) return;
      let decoded;
      try {
        decoded = decodePayload(text);
      } catch {
        // Some other code entirely (poster, another school's kiosk, the
        // challenge itself). Say so and keep scanning; do not reject.
        setStatus('That is not an AuRA response code. Keep the camera on the code.');
        setBusyBoth(false);
        return;
      }

      if (decoded.type !== 'r') {
        setStatus('That is not a response code. Point at the code on your phone.');
        setBusyBoth(false);
        return;
      }

      const resp = String(decoded.resp);
      const responseLrn = String(decoded.lrn);

      // A response for a DIFFERENT learner must never be accepted, and the
      // log line must not name them either.
      if (responseLrn !== lrn) {
        console.warn(
          `QR 1:1: expected_lrn=${lrn} scanned_lrn=${responseLrn} ` +
            `nonce=${challenge.nonce} resp=${resp} match=false reason=wrong-student`
        );
        haptic.error();
        onResult({ matched: false, reason: 'That response is for a different student.' });
        return;
      }

      if (qrFactor.verify(lrn, challenge.nonce, resp)) {
        console.log(
          `QR 1:1: selected=${student.name} lrn=${lrn} nonce=${challenge.nonce} ` +
            `resp=${resp} match=true`
        );
        haptic.success();
        setStatus('Verified.');
        onResult({ matched: true, reason: '' });
        return;
      }

      // FAIL line deliberately carries no name — same rule as FACE/PALM 1:1.
      console.warn(`QR 1:1: nonce=${challenge.nonce} resp=${resp} match=false reason=bad-response`);
      haptic.error();
      onResult({ matched: false, reason: 'That code did not verify. Try again.' });
    },
    [challenge, lrn, onResult, setBusyBoth, student.name]
  );

  // Frame loop: draw the video to a small canvas, decode at most every
  // DECODE_INTERVAL_MS, and pause while a verification is in flight.
  useEffect(() => {
    if (phase !== 'scan' || cameraState !== 'ready') return;
    const id = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || video.videoWidth === 0) return;
      if (busyRef.current || !challenge) return;

      if (!canvasRef.current) canvasRef.current = document.createElement('canvas');
      const canvas = canvasRef.current;
      const width = Math.min(640, video.videoWidth);
      const height = Math.round((video.videoHeight / video.videoWidth) * width);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, width, height);
      const pixels = ctx.getImageData(0, 0, width, height);
      const text = decodeRgba(pixels.data, width, height);
      if (!text) return;

      busyRef.current = true;
      setBusy(true);
      handlePayload(text);
    }, DECODE_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [phase, cameraState, challenge, handlePayload]);

  const resumeScanning = useCallback(() => {
    setBusyBoth(false);
    setStatus('Hold the phone steady over the code.');
  }, [setBusyBoth]);

  if (loadError) {
    return (
      <div className="screen">
        <ScreenHeader title="QR check-in" onBack={onBack} />
        <div className="qr-centered">
          <div className="qr-panel-title">No QR factor for {firstName}</div>
          <p className="qr-panel-text">
            This student has not been enrolled for QR yet. Enrol them first, or use face or palm.
            The PIN factor needs the same enrolment, so it is unavailable too.
          </p>
          <Button onClick={onEnrol}>Set up this student&apos;s phone</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="screen">
      <ScreenHeader title="QR check-in" onBack={onBack} backDisabled={busy} />

      <div className="qr-intro">
        <Avatar student={student} small />
        <div className="qr-title">{student.name}</div>
        <div className="qr-subtitle">
          {className ? `${className} · ` : ''}
          {phase === 'show' ? 'Step 1 of 2 — show your code' : 'Step 2 of 2 — read your answer'}
        </div>
      </div>

      {phase === 'show' ? (
        <div className="qr-body">
          <div className="qr-card">
            {challenge ? (
              <QrCodeView value={challenge.payload} size={Math.min(window.innerWidth - 96, 320)} />
            ) : (
              <p className="qr-panel-text">Preparing your code…</p>
            )}
          </div>
          <p className="qr-instruction">
            Point your AuRA-QR phone at this code, then show the answer it gives you.
          </p>
          <Button
            size="lg"
            onClick={() => {
              haptic.select();
              setPhase('scan');
              setStatus('Hold the phone steady over the code.');
            }}
          >
            Read my answer
          </Button>
        </div>
      ) : (
        <div className="qr-body">
          <div className="qr-camera">
            <video ref={videoRef} className="qr-camera-video" muted playsInline aria-label="Camera preview" />
            {cameraState !== 'ready' && (
              <div className="qr-camera-fallback">
                <p className="qr-panel-text">
                  {cameraState === 'unavailable'
                    ? 'This browser has no camera.'
                    : cameraState === 'denied'
                      ? 'Camera permission required.'
                      : 'Starting the camera…'}
                </p>
              </div>
            )}
          </div>
          <div className="qr-status">
            <span className="qr-status-text">{status}</span>
          </div>
          {busy ? (
            <Button variant="secondary" onClick={resumeScanning}>
              Scan again
            </Button>
          ) : (
            <Button
              variant="secondary"
              onClick={() => {
                haptic.select();
                setPhase('show');
              }}
            >
              Show my code again
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
