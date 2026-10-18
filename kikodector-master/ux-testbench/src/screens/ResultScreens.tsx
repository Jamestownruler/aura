import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, CircleCheck, ShieldAlert, ShieldCheck, Sparkles, X } from 'lucide-react';
import { Avatar, Brand } from '../components/atoms';
import type { Student } from '../components/atoms';
import { AUTO_RETURN_SECONDS } from '../theme/tokens';
import type { CheckInMethod } from '../theme/tokens';
import { useThemeMode } from '../theme/ThemeContext';

/**
 * Ports of src/screens/SuccessScreen.tsx and ErrorScreen.tsx — 6s auto-return
 * with the depleting bar; Done/Try Again still work instantly.
 * The result circle keeps its pop-in (completion feedback, the one
 * motivated animation on these screens). Receipts use plain surface
 * plus hairline, never stacked glass.
 */

function useAutoReturn(seconds: number, onReturn: () => void) {
  const [secondsLeft, setSecondsLeft] = useState(seconds);
  const onReturnRef = useRef(onReturn);
  onReturnRef.current = onReturn;
  useEffect(() => {
    if (secondsLeft <= 0) {
      onReturnRef.current();
      return;
    }
    const t = setTimeout(() => setSecondsLeft((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [secondsLeft]);
  return secondsLeft;
}

export function SuccessScreen({ student, biometric, late, onDone }: {
  student: Student;
  /** How they were verified — 'qr' is the phone, not a biometric match. */
  biometric: CheckInMethod;
  late: boolean;
  onDone: () => void;
}) {
  const { mode } = useThemeMode();
  const color = late ? 'var(--danger)' : 'var(--success)';
  const secondsLeft = useAutoReturn(AUTO_RETURN_SECONDS, onDone);

  return (
    <div className="screen results--polish" style={{ padding: '12px 20px 24px' }}>
      <div className="result-top">
        <Brand scheme={mode === 'dark' ? 'aurora' : 'light'} />
        <ShieldCheck size={21} style={{ color }} />
      </div>
      <div className="result-body">
        <div className={`result-circle ${late ? 'danger' : 'success'} pop-in`}>
          <CircleCheck size={52} strokeWidth={1.75} />
          <div className="result-sparkle"><Sparkles size={17} strokeWidth={1.75} /></div>
        </div>
        <div className={`result-eyebrow ${late ? 'danger' : 'success'}`}>
          {late ? 'Checked in late' : 'Checked in on time'}
        </div>
        <div className="result-title">{late ? 'Recorded as late.' : "You're checked in."}</div>
        <div className="result-subtitle">
          {biometric === 'face'
            ? 'Face check confirmed'
            : biometric === 'palm'
              ? 'Palm check confirmed'
              : 'Phone code confirmed'}
        </div>
        <div className="result-receipt">
          <Avatar student={student} />
          <div className="student-copy">
            <div className="student-name">{student.name}</div>
            <div className="student-id">LRN {student.id}</div>
          </div>
          <Check size={20} style={{ color }} />
        </div>
      </div>
      <button type="button" className={`done-button ${late ? 'danger' : 'success'}`} onClick={onDone} aria-label="Back to home">
        Done ({secondsLeft}s)
      </button>
      <div className={`bar-track ${late ? 'danger' : 'success'}`}>
        <div className={`bar-fill ${late ? 'danger' : 'success'}`} />
      </div>
    </div>
  );
}

export function ErrorScreen({ biometric, message, onRetry, onAutoReturn }: {
  biometric: CheckInMethod;
  /**
   * Why this attempt failed, when the reason is worth telling the student.
   * Face/palm rejections have no useful reason to give (the answer is "try
   * again, better"); a QR rejection does — "that code is for another student"
   * is actionable, and leaving it out sends them round the loop again.
   */
  message?: string;
  onRetry: () => void;
  onAutoReturn: () => void;
}) {
  const { mode } = useThemeMode();
  const secondsLeft = useAutoReturn(AUTO_RETURN_SECONDS, onAutoReturn);

  return (
    <div className="screen results--polish" style={{ padding: '12px 20px 24px' }}>
      <div className="result-top">
        <Brand scheme={mode === 'dark' ? 'aurora' : 'light'} />
        <ShieldAlert size={21} color="var(--danger)" />
      </div>
      <div className="result-body">
        <div className="result-circle danger pop-in">
          <AlertCircle size={52} strokeWidth={1.75} />
          <div className="result-sparkle"><X size={17} strokeWidth={1.75} /></div>
        </div>
        <div className="result-eyebrow danger">
          {biometric === 'qr' ? 'Not verified' : 'Not recognized'}
        </div>
        <div className="result-title">
          {biometric === 'qr' ? 'That code did not verify.' : 'We could not match that scan.'}
        </div>
        <div className="result-subtitle">
          {message
            ? message
            : biometric === 'face'
              ? 'Face the camera in good light and try again.'
              : biometric === 'palm'
                ? 'Hold your palm steady in good light and try again.'
                : 'Ask your phone for a fresh code and scan it again.'}
        </div>
        <div className="result-tips">
          <div className="tip-icon"><AlertCircle size={20} strokeWidth={1.75} /></div>
          <div className="tip-copy">
            <div className="tip-title">Tips for a better scan</div>
            <div className="tip-text">
              {biometric === 'face'
                ? 'Good lighting, face the camera directly.'
                : biometric === 'palm'
                  ? 'Hold your palm flat inside the frame.'
                  : 'Bright screen, held steady and close to the camera.'}
            </div>
          </div>
        </div>
      </div>
      <button type="button" className="done-button danger" onClick={onRetry} aria-label="Try scanning again">
        Try again
      </button>
      <button type="button" className="secondary-home" onClick={onAutoReturn} aria-label="Back to home">
        Back to home
      </button>
      <div className="auto-return-text">Returning to home in {secondsLeft}s</div>
      <div className="bar-track danger">
        <div className="bar-fill danger" />
      </div>
    </div>
  );
}
