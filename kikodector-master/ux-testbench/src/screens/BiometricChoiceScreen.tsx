import { useState } from 'react';
import { Hand, ScanFace, Smartphone } from 'lucide-react';
import { Avatar, BackButton, Glass, Tactile } from '../components/atoms';
import type { Biometric, Student } from '../components/atoms';
import { qrFactor } from '../data/qrFactor';
import { haptic } from '../data/utils';

/** Port of src/screens/BiometricChoiceScreen.tsx (FaceNet init delay is simulated). */
export function BiometricChoiceScreen({ student, onBack, onChoose, onChooseQr }: {
  student: Student;
  onBack: () => void;
  onChoose: (choice: Biometric) => void;
  /** The phone factor: it has its own screen, so it is its own callback. */
  onChooseQr: () => void;
}) {
  const [loadingFace, setLoadingFace] = useState(false);

  const handleFaceChoice = async () => {
    if (loadingFace) return;
    setLoadingFace(true);
    // FaceNet init takes seconds on device — the bench keeps the same pause
    // so the busy state is testable.
    await new Promise((r) => setTimeout(r, 1200));
    setLoadingFace(false);
    onChoose('face');
  };

  const faceAvail = student.hasFace ? 'Face template saved.' : 'No face template, manual check-in.';
  const palmAvail = student.hasPalm ? 'Palm template saved.' : 'No palm template, manual check-in.';
  // Read once, not per render: enrolling a phone is a teacher task, not
  // something that happens while a student is standing here.
  const [phoneEnrolled] = useState(() => qrFactor.hasFactor(student.lrn || student.id));

  return (
    <div className="screen">
      <div className="capture-header">
        <BackButton onClick={onBack} />
        <span className="capture-header-title">Check in as {student.name.split(',')[0].trim()}</span>
        <div className="header-spacer" />
      </div>
      <div className="centered-intro">
        <Avatar student={student} />
        <div className="choice-title">{student.name}</div>
        <div className="choice-subtitle">Pick how to check in.</div>
      </div>
      <div className="choice-stack">
        <Tactile
          variant="card"
          className={loadingFace ? 'busy' : ''}
          disabled={loadingFace}
          ariaLabel="Check in with face"
          onClick={handleFaceChoice}
        >
          <Glass className="choice-card" aria-busy={loadingFace}>
            <div className="choice-icon"><ScanFace size={27} strokeWidth={1.75} /></div>
            <div className="choice-copy">
              <div className="choice-label">Face check-in</div>
              <div className="choice-detail">{loadingFace ? 'Loading face model. One moment.' : 'Look at the camera to verify.'}</div>
              <div className={`choice-avail ${student.hasFace ? '' : 'missing'}`}>{faceAvail}</div>
            </div>
            {loadingFace && <div className="spinner" aria-hidden style={{ borderTopColor: 'var(--primary)' }} />}
          </Glass>
        </Tactile>
        <Tactile variant="card" ariaLabel="Check in with palm" onClick={() => { haptic.select(); onChoose('palm'); }}>
          <Glass className="choice-card">
            <div className="choice-icon"><Hand size={27} strokeWidth={1.75} /></div>
            <div className="choice-copy">
              <div className="choice-label">Palm check-in</div>
              <div className="choice-detail">Hold your palm over the guide.</div>
              <div className={`choice-avail ${student.hasPalm ? '' : 'missing'}`}>{palmAvail}</div>
            </div>
          </Glass>
        </Tactile>
        <Tactile variant="card" ariaLabel="Check in with the phone app" onClick={() => { haptic.select(); onChooseQr(); }}>
          <Glass className="choice-card">
            <div className="choice-icon"><Smartphone size={27} strokeWidth={1.75} /></div>
            <div className="choice-copy">
              <div className="choice-label">Phone check-in</div>
              <div className="choice-detail">Scan the code on this screen with your phone.</div>
              <div className={`choice-avail ${phoneEnrolled ? '' : 'missing'}`}>
                {phoneEnrolled ? 'Phone already set up.' : 'No phone set up yet, ask your teacher.'}
              </div>
            </div>
          </Glass>
        </Tactile>
      </div>
    </div>
  );
}
