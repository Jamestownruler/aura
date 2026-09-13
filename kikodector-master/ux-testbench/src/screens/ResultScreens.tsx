import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, CircleCheck, ShieldAlert, ShieldCheck, Sparkles, X } from 'lucide-react';
import { Avatar, Brand, Glass } from '../components/atoms';
import type { Biometric, Student } from '../components/atoms';
import { AUTO_RETURN_SECONDS } from '../theme/tokens';
import { useThemeMode } from '../theme/ThemeContext';

/**
 * Ports of src/screens/SuccessScreen.tsx and ErrorScreen.tsx — 6s auto-return
 * with the depleting bar; Done/Try Again still work instantly.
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
  biometric: Biometric;
  late: boolean;
  onDone: () => void;
}) {
  const { mode } = useThemeMode();
  const color = late ? 'var(--danger)' : 'var(--success)';
  const secondsLeft = useAutoReturn(AUTO_RETURN_SECONDS, onDone);

  return (
    <div className="screen">
      <div className="result-top">
        <Brand scheme={mode === 'dark' ? 'aurora' : 'light'} />
        <ShieldCheck size={21} style={{ color }} />
      </div>
      <div className="result-body">
        <div className={`result-circle ${late ? 'danger' : 'success'} pop-in`}>
          <CircleCheck size={52} />
          <div className="result-sparkle"><Sparkles size={17} /></div>
        </div>
        <div className={`result-eyebrow ${late ? 'danger' : 'success'}`}>
          {late ? 'LATE ATTENDANCE RECORDED' : 'ATTENDANCE RECORDED'}
        </div>
        <div className="result-title">{late ? 'Recorded as late.' : "You're checked in."}</div>
        <div className="result-subtitle">
          {biometric === 'face' ? 'Face attendance confirmed' : 'Palm attendance recorded'}
        </div>
        <Glass className="result-card">
          <Avatar student={student} />
          <div className="student-copy">
            <div className="student-name">{student.name}</div>
            <div className="student-id">LRN {student.id}</div>
          </div>
          <Check size={20} style={{ color }} />
        </Glass>
      </div>
      <button type="button" className={`done-button ${late ? 'danger' : 'success'}`} onClick={onDone} aria-label="Back to home">
        See you! · {secondsLeft}s
      </button>
      <div className={`bar-track ${late ? 'danger' : 'success'}`}>
        <div className={`bar-fill ${late ? 'danger' : 'success'}`} />
      </div>
    </div>
  );
}

export function ErrorScreen({ biometric, onRetry, onAutoReturn }: {
  biometric: Biometric;
  onRetry: () => void;
  onAutoReturn: () => void;
}) {
  const { mode } = useThemeMode();
  const secondsLeft = useAutoReturn(AUTO_RETURN_SECONDS, onAutoReturn);

  return (
    <div className="screen" style={{ padding: '12px 20px 24px' }}>
      <div className="result-top">
        <Brand scheme={mode === 'dark' ? 'aurora' : 'light'} />
        <ShieldAlert size={21} color="var(--danger)" />
      </div>
      <div className="result-body" style={{ marginTop: -34 }}>
        <div className="result-circle danger pop-in">
          <AlertCircle size={52} />
          <div className="result-sparkle"><X size={17} /></div>
        </div>
        <div className="result-eyebrow danger" style={{ marginTop: 28 }}>RECOGNITION FAILED</div>
        <div className="result-title" style={{ marginTop: 6 }}>We couldn't recognize you.</div>
        <div className="result-subtitle">
          {biometric === 'face'
            ? "Face scan didn't match — face the camera in good light and try again"
            : 'Palm scan didn\'t match — hold your palm steady in good light and try again'}
        </div>
        <Glass className="result-card tips">
          <div className="tip-icon"><AlertCircle size={20} /></div>
          <div className="tip-copy">
            <div className="tip-title">Tips for better recognition</div>
            <div className="tip-text">
              {biometric === 'face'
                ? 'Ensure good lighting and face the camera directly'
                : 'Position your palm clearly within the frame'}
            </div>
          </div>
        </Glass>
      </div>
      <button type="button" className="done-button danger" onClick={onRetry} aria-label="Try scanning again">
        Try Again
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
