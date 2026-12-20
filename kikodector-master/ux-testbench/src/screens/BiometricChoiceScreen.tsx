import { useState } from 'react';
import { Hand, ScanFace, Smartphone } from 'lucide-react';
import { Avatar } from '../components/atoms';
import type { Biometric, Student } from '../components/atoms';
import { qrFactor } from '../data/qrFactor';
import { ListRow, ListStack, ScreenHeader, StatusPill } from '../components/ui';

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
    // FaceNet init takes seconds on device - the bench keeps the same pause
    // so the busy state is testable.
    await new Promise((r) => setTimeout(r, 1200));
    setLoadingFace(false);
    onChoose('face');
  };

  // Read once, not per render: enrolling a phone is a teacher task, not
  // something that happens while a student is standing here.
  const [phoneEnrolled] = useState(() => qrFactor.hasFactor(student.lrn || student.id));

  return (
    <div className="screen">
      <ScreenHeader title={`Check in as ${student.name.split(',')[0].trim()}`} onBack={onBack} />
      <div className="centered-intro">
        <Avatar student={student} />
        <div className="choice-title">{student.name}</div>
        <div className="choice-subtitle">Pick how to check in.</div>
      </div>
      <ListStack className="choice-stack">
        <ListRow
          leading={<span className="choice-icon"><ScanFace size={25} strokeWidth={1.75} /></span>}
          title="Face check-in"
          subtitle={loadingFace ? 'Loading face model. One moment.' : 'Look at the camera to verify.'}
          trailing={student.hasFace ? <StatusPill tone="success">Template saved</StatusPill> : <StatusPill tone="neutral">Manual</StatusPill>}
          disabled={loadingFace}
          ariaLabel="Check in with face"
          onClick={() => { void handleFaceChoice(); }}
        />
        <ListRow
          leading={<span className="choice-icon"><Hand size={25} strokeWidth={1.75} /></span>}
          title="Palm check-in"
          subtitle="Hold your palm over the guide."
          trailing={student.hasPalm ? <StatusPill tone="success">Template saved</StatusPill> : <StatusPill tone="neutral">Manual</StatusPill>}
          ariaLabel="Check in with palm"
          onClick={() => onChoose('palm')}
        />
        <ListRow
          leading={<span className="choice-icon"><Smartphone size={25} strokeWidth={1.75} /></span>}
          title="Phone check-in"
          subtitle="Scan the code on this screen with your phone."
          trailing={phoneEnrolled ? <StatusPill tone="primary">Set up</StatusPill> : <StatusPill tone="neutral">Not set up</StatusPill>}
          ariaLabel="Check in with the phone app"
          onClick={onChooseQr}
        />
      </ListStack>
    </div>
  );
}
