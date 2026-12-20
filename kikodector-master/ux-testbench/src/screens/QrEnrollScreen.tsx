import { AlertTriangle, Check, KeyRound, Smartphone } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAlert } from '../components/Alert';
import { Tactile } from '../components/atoms';
import { Button, ListStack, ScreenHeader } from '../components/ui';
import { qrFactor } from '../data/qrFactor';
import type { QrEnrolment } from '../data/qrFactor';
import { normaliseLrn } from '../features/biometrics/qr/qrPayloads';
import type { Section } from '../features/biometrics/qr/qrPayloads';
import { QrCodeView } from '../features/biometrics/qr/QrCode';
import { haptic } from '../data/utils';

/**
 * Kiosk QR enrolment. Browser port of src/screens/QrEnrollScreen.tsx: the
 * teacher-facing one-time setup that gives a student's phone its key.
 *
 * THE CODE ON THIS SCREEN IS A KEY, NOT A LABEL
 *   The enrolment payload is the only payload carrying the student's secret.
 *   Whoever photographs it can answer as that student until the secret is
 *   rotated, so this screen is deliberately a dead end: the code exists only
 *   while it is on screen, and it says out loud not to photograph it.
 *
 * RE-ENROLLING IS THE NORMAL CASE
 *   A lost, replaced or wiped phone is not an error state. Enrolling again
 *   issues a NEW secret and the old phone stops verifying immediately.
 */

export interface QrEnrollStudent {
  lrn: string;
  name: string;
  section: Section;
}

export function QrEnrollScreen({ students, onBack }: { students: QrEnrollStudent[]; onBack: () => void }) {
  const alert = useAlert();

  const [target, setTarget] = useState<QrEnrollStudent | null>(null);
  const [issued, setIssued] = useState<QrEnrolment | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [enrolledLrns, setEnrolledLrns] = useState<Set<string>>(new Set());
  // A ref, not state: the guard has to be true the instant the tap lands, not
  // after a render. Two taps in one frame both read the same state.
  const startingRef = useRef(false);

  // Presence is read once per mount: re-enrolling rotates the secret, so the
  // list must not claim "already set up" for a student whose code is now gone.
  useEffect(() => {
    try {
      setEnrolledLrns(new Set(qrFactor.factorLrns()));
    } catch (cause) {
      console.warn('Could not read QR factor list:', cause);
    }
  }, []);

  const start = useCallback((student: QrEnrollStudent) => {
    if (startingRef.current) return;
    startingRef.current = true;
    haptic.select();
    try {
      const enrolment = qrFactor.enrol({ lrn: student.lrn, name: student.name, section: student.section });
      setTarget(student);
      setIssued(enrolment);
      setError(null);
    } catch (cause) {
      console.error('Failed to enrol phone:', cause);
      setError(cause instanceof Error ? cause.message : 'Could not create a code for this student.');
    } finally {
      startingRef.current = false;
    }
  }, []);

  /**
   * Remove a phone enrolment outright.
   *
   * Not the same as re-enrolling: re-enrolling ROTATES the secret, so the old
   * phone silently stops working while the new one works. Removing says what
   * actually happened - this phone is not enrolled - and the learner can be
   * set up again from scratch.
   */
  const remove = useCallback(
    (student: { lrn: string; name: string }) => {
      const firstName = student.name.split(',')[0].trim();
      alert(
        `Remove ${firstName}'s phone?`,
        'The phone will stop working straight away, and they will need a new code to check in again.',
        [
          { text: 'Keep it', style: 'cancel' },
          {
            text: 'Remove',
            style: 'destructive',
            onPress: () => {
              try {
                qrFactor.revoke(student.lrn);
                setEnrolledLrns((current) => {
                  const next = new Set(current);
                  // The store keys are digits-stripped, so the local set matches.
                  next.delete(normaliseLrn(student.lrn));
                  return next;
                });
                haptic.success();
              } catch (cause) {
                console.error('Could not remove the phone enrolment:', cause);
                alert('Could not remove', 'The phone enrolment was not removed. Try again.');
              }
            },
          },
        ]
      );
    },
    [alert]
  );

  if (issued && target) {
    return (
      <div className="screen">
        <ScreenHeader
          title="Show this once"
          onBack={() => {
            setIssued(null);
            setTarget(null);
          }}
        />

        <div className="qr-show">
          <div className="qr-title qr-title--single">{target.name}</div>
          {/* PURE black on PURE white: a tinted code renders, looks fine, and
              never scans. See QrCodeView. */}
          <div className="qr-card">
            <QrCodeView value={issued.payload} size={288} />
            <div className="qr-card-foot">One-time setup code</div>
          </div>

          <div className="qr-warn">
            <AlertTriangle size={16} strokeWidth={2} />
            <span>
              This code is {target.name.split(',')[0].trim()}&apos;s key. Show it once, in person, and do not
              photograph, print, or share it.
            </span>
          </div>

          <p className="qr-instruction">
            On the student&apos;s phone: open the AuRA check-in app, tap &quot;Scan enrolment code&quot;, and
            point the camera at this code.
          </p>
          <p className="qr-subinstruction">
            Add the app to the home screen first. On iPhone, only an installed app keeps its enrolment.
          </p>

          <Button
            size="lg"
            onClick={() => {
              haptic.success();
              setIssued(null);
              setTarget(null);
            }}
          >
            Done
          </Button>
          <p className="qr-auto-hint">
            Leaving this screen discards the code. To set up another phone, enrol the student again.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="screen">
      <ScreenHeader title="Phone check-in" onBack={onBack} />

      <div className="qr-intro qr-intro--left">
        <div className="qr-headline">Set up a student&apos;s phone.</div>
        <p className="qr-subtitle qr-subtitle--body">
          One scan per phone, done in person. Face and palm keep working. This one enrolment gives the student
          TWO ways in: the QR code the kiosk scans, and the 4-digit number they type when a camera cannot read a
          screen.
        </p>
      </div>

      {error !== null && <div className="qr-error">{error}</div>}

      <div className="qr-list-wrap">
        {students.length === 0 ? (
          <p className="qr-empty">No students on this device yet.</p>
        ) : (
          <ListStack className="qr-list-glass">
            <div className="qr-list-scroll">
              {students.map((student) => {
                const has = enrolledLrns.has(normaliseLrn(student.lrn));
                return (
                  <div key={student.lrn} className="qr-row">
                    <Tactile
                      className="qr-row-main"
                      onClick={() => start(student)}
                      ariaLabel={`Enrol ${student.name}'s phone`}
                    >
                      <div className="qr-row-name">{student.name}</div>
                      <div className="qr-row-id">LRN {student.lrn}</div>
                    </Tactile>
                    {has ? (
                      // The way to UNDO an enrolment: a lost or wrong phone can
                      // be removed outright instead of silently rotated.
                      <Tactile
                        className="qr-chip qr-chip--on"
                        onClick={() => remove(student)}
                        ariaLabel={`Remove ${student.name}'s phone. This student is enrolled.`}
                      >
                        <Check size={13} strokeWidth={3} />
                        <span className="qr-chip-text qr-chip-text--on">Enrolled</span>
                        <span className="qr-chip-remove">remove</span>
                      </Tactile>
                    ) : (
                      // The status chip IS the action: a label that reads as a
                      // button but does nothing is a trap, not a label.
                      <Tactile
                        className="qr-chip qr-chip--off"
                        onClick={() => start(student)}
                        ariaLabel={`Set up ${student.name}'s phone`}
                      >
                        <Smartphone size={13} strokeWidth={2} />
                        <span className="qr-chip-text">Set up</span>
                      </Tactile>
                    )}
                  </div>
                );
              })}
            </div>
          </ListStack>
        )}
      </div>

      <div className="qr-note">
        <div className="qr-note-icon">
          <KeyRound size={21} />
        </div>
        <p className="qr-note-text">
          Each phone&apos;s key stays on this device. Re-enrolling a student issues a new key and the old phone
          stops working. That is how a lost phone is handled.
        </p>
      </div>
    </div>
  );
}
