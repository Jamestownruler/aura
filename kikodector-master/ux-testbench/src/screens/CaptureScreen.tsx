import { useEffect, useRef, useState } from 'react';
import { Avatar, BackButton } from '../components/atoms';
import type { Biometric, RecognitionResult, Student } from '../components/atoms';
import { useTrackingSim, useWebCamera } from '../hooks/useWebCamera';
import { loadScanOutcome, produceFaceScan, producePalmScan, saveScanOutcome } from '../sim/recognition';
import { haptic, playVoice } from '../data/utils';
import { BIOMETRIC_THRESHOLDS } from '../theme/tokens';
import type { RidgeFusionMode } from '../theme/tokens';

/**
 * Port of src/screens/CaptureScreen.tsx — real camera (getUserMedia), the
 * nitro frame detector replaced by the motion-presence sim (same lock meter,
 * status copy, and kiosk auto-capture), recognition simulated by
 * sim/recognition.ts walking the same decision tree.
 */

interface CaptureScreenProps {
  student: Student;
  biometric: Biometric;
  late: boolean;
  faceMatch?: number;
  palmMatch?: number;
  ridgeMode?: RidgeFusionMode;
  ridgeView?: boolean;
  onBack: () => void;
  onLog: (imageUri: string, recognitionResult: RecognitionResult) => void;
  onError: () => void;
}

export function CaptureScreen({
  student, biometric, late,
  faceMatch = BIOMETRIC_THRESHOLDS.FACE_MATCH,
  palmMatch = BIOMETRIC_THRESHOLDS.PALM_MATCH,
  ridgeView = false,
  onBack, onLog, onError,
}: CaptureScreenProps) {
  const button = late ? 'var(--danger)' : 'var(--success)';
  const title = biometric === 'face' ? 'Face attendance' : 'Palm attendance';

  const [isCapturing, setIsCapturing] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [showManualCapture, setShowManualCapture] = useState(false);
  const [recognitionStatus, setRecognitionStatus] = useState<string>(
    biometric === 'palm' ? 'No palm detected — show your palm over the guide' : ''
  );
  const [frozenUri, setFrozenUri] = useState<string | null>(null);
  const [flashKey, setFlashKey] = useState(0);
  const [ridgeEvent, setRidgeEvent] = useState(false);
  const busyRef = useRef(false);
  busyRef.current = isCapturing || isProcessing;

  const [facing, setFacing] = useState<'front' | 'back'>('front');
  const { videoRef, permission } = useWebCamera(facing);
  const busy = isCapturing || isProcessing;
  const live = useTrackingSim(videoRef, permission === 'granted' && !busy, biometric);

  const handleCaptureRef = useRef<() => void>(() => {});
  const palmRetryRef = useRef(false);
  const outcomeRef = useRef(loadScanOutcome());

  // Kiosk dead-man switch: manual button appears after ~8s idle.
  useEffect(() => {
    if (isCapturing || isProcessing) {
      setShowManualCapture(false);
      return;
    }
    const t = setTimeout(() => setShowManualCapture(true), 8000);
    return () => clearTimeout(t);
  }, [isCapturing, isProcessing]);

  // Status messages — same strings as useLiveTracking's onStatusChange.
  useEffect(() => {
    if (isCapturing || isProcessing) return;
    const msg =
      live.status === 2 ? 'Locked — capturing...'
      : live.status === 1
      ? (biometric === 'face' ? 'Hold still...' : 'Hold your hand steady...')
      : (biometric === 'face' ? 'No face detected — look at the camera' : 'No palm detected — show your palm over the guide');
    setRecognitionStatus(msg);
  }, [live.status, isCapturing, isProcessing, biometric]);

  // Kiosk auto-capture on lock.
  useEffect(() => {
    if (live.status === 2 && !busyRef.current) {
      handleCaptureRef.current();
    }
  }, [live.status]);

  const freeze = () => {
    const frame = grabFrameSafe(videoRef);
    if (frame) {
      setFrozenUri(frame);
      setFlashKey((k) => k + 1);
    }
    return frame;
  };

  const handleCapture = async () => {
    if (!videoRef.current || busyRef.current) return;
    const outcome = outcomeRef.current;
    setIsCapturing(true);

    const claimed: Student = student;
    const hasTemplate = biometric === 'face' ? Boolean(claimed.hasFace) : Boolean(claimed.hasPalm);

    if (biometric === 'face') {
      setIsProcessing(true);
      setRecognitionStatus('Checking face position...');
      await sleep(550);
      const scan = produceFaceScan(hasTemplate, faceMatch, outcome);
      if (scan.kind === 'gate_rejected') {
        // Goldilocks gate: guidance, nothing logged, stay on camera.
        setRecognitionStatus(scan.message);
        setIsCapturing(false);
        setIsProcessing(false);
        live.reset();
        return;
      }
      if (!scan.templateAvailable) {
        setRecognitionStatus('No face template — recording manual attendance');
        freeze();
        await sleep(400);
        onLog('bench://freeze', { matched: false, confidence: 0, student: null, templateAvailable: false });
        return;
      }
      // Liveness (P6): prompts shown, fail-open like the device when probes
      // are unavailable — the bench never rejects on liveness.
      setRecognitionStatus('Look at the camera and blink...');
      await sleep(1600);
      setFrozenUri(grabFrameSafe(videoRef));
      setFlashKey((k) => k + 1);
      setRecognitionStatus('Processing face recognition...');
      await sleep(750);
      setIsCapturing(false);
      setIsProcessing(false);
      onLog('bench://freeze', {
        matched: scan.matched,
        confidence: scan.confidence,
        student: scan.matched ? claimed : null,
        templateAvailable: true,
      });
      return;
    }

    // Palm path
    setIsProcessing(true);
    setRecognitionStatus('Processing palm recognition...');
    await sleep(850);
    const scan = producePalmScan(hasTemplate, outcome, palmMatch);
    if (scan.kind === 'no_palm') {
      playVoice('no_palm');
      setRecognitionStatus('No palm detected — show your palm over the guide');
      setIsCapturing(false);
      setIsProcessing(false);
      live.reset();
      return;
    }
    if (!scan.templateAvailable) {
      setRecognitionStatus('No palm template — recording manual attendance');
      freeze();
      await sleep(400);
      onLog('bench://freeze', { matched: false, confidence: 0, student: null, templateAvailable: false });
      return;
    }
    freeze();

    // Stranger gate (P0.1): below PALM_UNKNOWN — nobody's palm, no retry.
    if (scan.verdict === 'not_enrolled') {
      setRecognitionStatus('Not recognized — this palm is not enrolled');
      setIsCapturing(false);
      setIsProcessing(false);
      onLog('bench://freeze', {
        matched: false, confidence: scan.confidence, student: null,
        templateAvailable: true, verdict: 'not_enrolled',
      });
      return;
    }
    // Borderline band: one retry (same copy as the device), then resolve.
    if (!scan.matched && palmRetryRef.current === false) {
      palmRetryRef.current = true;
      setRidgeEvent(ridgeView);
      setRecognitionStatus('Close — hold still, retrying...');
      setIsCapturing(false);
      setIsProcessing(false);
      live.reset();
      return;
    }
    palmRetryRef.current = false;
    setIsCapturing(false);
    setIsProcessing(false);
    setRidgeEvent(false);
    onLog('bench://freeze', {
      matched: scan.matched,
      confidence: scan.confidence,
      student: scan.matched ? claimed : null,
      templateAvailable: true,
      verdict: scan.verdict,
    });
  };
  handleCaptureRef.current = handleCapture;

  if (permission === 'denied' || permission === 'unavailable') {
    return (
      <div className="screen">
        <div className="capture-header">
          <BackButton onClick={onBack} />
          <span className="capture-header-title">{title}</span>
          <div className="header-spacer" />
        </div>
        <div className="permission-container">
          <div className="permission-text">
            {permission === 'denied' ? 'Camera permission required' : 'Camera not available'}
          </div>
          {permission === 'denied' && (
            <button type="button" className="permission-button" onClick={() => window.location.reload()}>
              Grant Permission
            </button>
          )}
          <div className="permission-text">If this stays here, allow Camera in the browser's site settings.</div>
        </div>
      </div>
    );
  }

  return (
    <div className="screen">
      <div className="capture-header">
        <BackButton onClick={onBack} disabled={isCapturing || isProcessing} />
        <span className="capture-header-title">{title}</span>
        <div className="header-spacer">
          <button
            type="button"
            className="camera-flip"
            onClick={() => { setFacing((f) => (f === 'front' ? 'back' : 'front')); saveScanOutcome(outcomeRef.current); }}
            aria-label={`Switch to ${facing === 'front' ? 'back' : 'front'} camera`}
          >
            {facing === 'front' ? 'Back' : 'Front'}
          </button>
        </div>
      </div>

      <div className="capture-intro">
        <div style={{ display: 'flex', justifyContent: 'center' }}>
          <Avatar student={student} small />
        </div>
        <div className="capture-title">Ready when you are.</div>
        <div className="capture-text">
          {biometric === 'face'
            ? 'Position your face inside the camera area.'
            : 'Hold your palm inside the camera area.'}
        </div>
      </div>

      <div className="camera-container">
        <video ref={videoRef} className={`camera-video ${facing === 'front' ? 'front' : ''}`} playsInline muted />
        {permission !== 'granted' && (
          <div className="camera-placeholder-fallback">
            {permission === 'requesting' ? 'Initializing camera...' : 'Camera unavailable'}
          </div>
        )}
        <TrackingOverlay status={live.status} box={live.box} />
        {frozenUri && (
          <>
            <img className="frozen-image" src={frozenUri} alt="Frozen capture" />
            <div key={flashKey} className="flash" />
          </>
        )}
      </div>

      {recognitionStatus && (
        <div className="recognition-status-box">
          <div className="recognition-status-text">{recognitionStatus}</div>
          <div className="lock-meter-track">
            <div className="lock-meter-fill" style={{ width: `${Math.round(live.progress * 100)}%` }} />
          </div>
        </div>
      )}

      {ridgeEvent && (
        <div className="ridge-view-box">
          <div className="ridge-view-image" />
          <div className="ridge-view-label">RIDGE VIEW</div>
        </div>
      )}

      {showManualCapture || busy ? (
        <>
          <div className="auto-hint">Auto-capture is taking a while — try manual, or find better light.</div>
          <button
            type="button"
            className="capture-cta"
            style={{ background: button, opacity: busy ? 0.5 : 1 }}
            disabled={busy}
            onClick={handleCapture}
            aria-label="Capture manually"
          >
            {isProcessing ? 'Processing...' : isCapturing ? 'Capturing...' : late ? 'Capture (late)' : 'Capture'}
          </button>
        </>
      ) : (
        <div className="auto-hint">Hold steady — capture is automatic when the guide locks.</div>
      )}
    </div>
  );
}

function grabFrameSafe(videoRef: React.RefObject<HTMLVideoElement>): string | null {
  const video = videoRef.current;
  if (!video || video.videoWidth === 0) return null;
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = Math.round((video.videoHeight / video.videoWidth) * 480);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.translate(canvas.width, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.85);
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** Web port of components/camera/TrackingOverlay.tsx (dim bands + ring). */
function TrackingOverlay({ status, box }: {
  status: 0 | 1 | 2;
  box: { x: number; y: number; w: number; h: number };
}) {
  const pad = box.w * 0.18;
  const left = Math.max((box.x - pad) * 100, 1);
  const top = Math.max((box.y - pad) * 100, 1);
  const width = Math.min((box.w + pad * 2) * 100, 100 - left);
  const height = Math.min((box.h + pad * 2) * 100, 100 - top);
  const visible = status > 0;
  const locked = status === 2;
  return (
    <div className="tracking-layer">
      {visible && (
        <>
          {/* spotlight: white crop on lock, dark stage dim while tracking */}
          <div className="tracking-band" style={{ left: 0, top: 0, width: '100%', height: `${top}%`, background: locked ? 'rgba(255,255,255,0.9)' : 'rgba(11,11,18,0.32)' }} />
          <div className="tracking-band" style={{ left: 0, top: `${top + height}%`, width: '100%', bottom: 0, background: locked ? 'rgba(255,255,255,0.9)' : 'rgba(11,11,18,0.32)' }} />
          <div className="tracking-band" style={{ left: 0, top: `${top}%`, width: `${left}%`, height: `${height}%`, background: locked ? 'rgba(255,255,255,0.9)' : 'rgba(11,11,18,0.32)' }} />
          <div className="tracking-band" style={{ left: `${left + width}%`, top: `${top}%`, right: 0, height: `${height}%`, background: locked ? 'rgba(255,255,255,0.9)' : 'rgba(11,11,18,0.32)' }} />
          <div className={`tracking-ring ${locked ? 'locked' : status === 1 ? 'tracking' : 'searching'}`}
            style={{ left: `${left}%`, top: `${top}%`, width: `${width}%`, height: `${height}%` }} />
        </>
      )}
    </div>
  );
}
