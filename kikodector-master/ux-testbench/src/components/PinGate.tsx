import { useEffect, useMemo, useState } from 'react';
import { Delete, Fingerprint, ShieldAlert } from 'lucide-react';
import { hashSecret, loadSettings, saveSettings, verifySecret } from '../data/db';
import type { AppSettings } from '../data/db';
import { normalizeRecoveryAnswer } from '../data/pinHash';
import { haptic } from '../data/utils';
import { BackButton, CaptureHeader, Glass } from './atoms';
/**
 * Universal PIN gate — 1:1 port of components/ui/PinGate.tsx. One credential
 * guards every teacher surface (Settings AND enrollment); all ten keypad
 * modes live here; lockout counters persist in settings (wrong PIN on one
 * door locks both).
 */

const PIN_LENGTH = 4;
const MAX_RECOVERY_ATTEMPTS = 5;
const MAX_PIN_ATTEMPTS = 5;

export type KeypadMode =
  | 'unlock' | 'create-pin' | 'create-confirm' | 'reset-pin' | 'reset-confirm'
  | 'change-verify' | 'change-pin' | 'change-confirm';
export type PinMode = KeypadMode | 'create-question' | 'forgot';

export function hasPin(s: AppSettings): boolean {
  return Boolean(s.pinHash && s.pinSalt);
}
export function hasRecovery(s: AppSettings): boolean {
  return Boolean(s.recoveryQuestion && s.recoveryAnswerHash && s.recoveryAnswerSalt);
}

export function PinGateScreen({
  context = 'settings',
  initialMode,
  onUnlocked,
  onAdminDone,
  onExit,
  title = 'Enter your PIN',
}: {
  context?: 'settings' | 'enroll';
  initialMode?: PinMode;
  onUnlocked: () => void;
  onAdminDone?: () => void;
  onExit: () => void;
  title?: string;
}) {
  const [loaded, setLoaded] = useState(false);
  const [settings, setSettings] = useState<AppSettings>({});
  const [pinMode, setPinMode] = useState<PinMode>('unlock');
  const [pin, setPin] = useState('');
  const [pendingPin, setPendingPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);
  const [createQuestion, setCreateQuestion] = useState('');
  const [createAnswer, setCreateAnswer] = useState('');
  const [forgotAnswer, setForgotAnswer] = useState('');
  const [createMissing, setCreateMissing] = useState(false);

  const recoveryAttempts = settings.recoveryAttempts ?? 0;
  const recoveryLocked = recoveryAttempts >= MAX_RECOVERY_ATTEMPTS;
  const pinAttempts = settings.pinAttempts ?? 0;
  const pinLocked = pinAttempts >= MAX_PIN_ATTEMPTS;

  useEffect(() => {
    try {
      const saved = loadSettings();
      setSettings(saved);
      setPinMode(initialMode ?? (hasPin(saved) ? 'unlock' : 'create-pin'));
      if ((saved.pinAttempts ?? 0) >= MAX_PIN_ATTEMPTS) {
        setPinError('Too many attempts. PIN entry is locked — use recovery or see your adviser.');
      }
      setLoaded(true);
    } catch (error) {
      console.error('Failed to load settings for PIN gate:', error);
      setPinMode(initialMode ?? 'create-pin');
      setLoaded(true);
    }
  }, [initialMode]);

  const persistSettings = async (next: AppSettings) => {
    saveSettings(next);
    setSettings(next);
  };

  const submitPin = async (entered = pin) => {
    if (busy || entered.length !== PIN_LENGTH) return;

    if (pinMode === 'create-pin' || pinMode === 'reset-pin' || pinMode === 'change-pin') {
      haptic.select();
      setPendingPin(entered);
      setPin('');
      setPinError(null);
      setPinMode(
        pinMode === 'create-pin' ? 'create-confirm' : pinMode === 'reset-pin' ? 'reset-confirm' : 'change-confirm',
      );
      return;
    }

    if (pinMode === 'create-confirm') {
      if (entered !== pendingPin) {
        haptic.error();
        setPin('');
        setPendingPin('');
        setPinError('PINs do not match. Enter a new PIN.');
        setPinMode('create-pin');
        return;
      }
      haptic.success();
      setPin('');
      setPinError(null);
      setCreateQuestion('');
      setCreateAnswer('');
      setCreateMissing(false);
      setPinMode('create-question');
      return;
    }

    if (pinMode === 'reset-confirm' || pinMode === 'change-confirm') {
      if (entered !== pendingPin) {
        haptic.error();
        setPin('');
        setPendingPin('');
        setPinError('PINs do not match. Enter a new PIN.');
        setPinMode(pinMode === 'reset-confirm' ? 'reset-pin' : 'change-pin');
        return;
      }
      setBusy(true);
      try {
        const hashed = await hashSecret(pendingPin);
        const next: AppSettings = {
          ...settings,
          pinHash: hashed.hash,
          pinSalt: hashed.salt,
          pinIterations: hashed.iterations,
          recoveryAttempts: 0,
          pinAttempts: 0,
        };
        await persistSettings(next);
        haptic.success();
        if (initialMode === 'change-verify' || initialMode === 'forgot') {
          onAdminDone?.();
        } else {
          onUnlocked();
        }
      } catch (error) {
        console.error('Failed to save PIN:', error);
        haptic.error();
        setPinError('Could not save the new PIN. Try again.');
        setPin('');
      } finally {
        setBusy(false);
      }
      return;
    }

    if (pinMode === 'change-verify') {
      setBusy(true);
      try {
        const ok = await verifySecret(entered, { hash: settings.pinHash, salt: settings.pinSalt });
        if (ok) {
          haptic.success();
          setPin('');
          setPinError(null);
          setPinMode('change-pin');
          return;
        }
        haptic.error();
        setPin('');
        setPinError('Incorrect PIN. Try again.');
      } finally {
        setBusy(false);
      }
      return;
    }

    if (pinMode === 'unlock') {
      if (pinLocked) return;
      setBusy(true);
      try {
        const ok = await verifySecret(entered, { hash: settings.pinHash, salt: settings.pinSalt });
        if (ok) {
          await persistSettings({ ...settings, pinAttempts: 0 });
          haptic.success();
          onUnlocked();
          return;
        }
        haptic.error();
        const nextAttempts = pinAttempts + 1;
        await persistSettings({ ...settings, pinAttempts: nextAttempts });
        setPin('');
        if (nextAttempts >= MAX_PIN_ATTEMPTS) {
          setPinError('Too many attempts. PIN entry is locked — use recovery or see your adviser.');
        } else {
          setPinError(`Incorrect PIN. ${MAX_PIN_ATTEMPTS - nextAttempts} attempts left.`);
        }
      } finally {
        setBusy(false);
      }
    }
  };

  const saveCreatedPin = async () => {
    const question = createQuestion.trim();
    const answer = createAnswer.trim();
    if (!pendingPin || pendingPin.length !== PIN_LENGTH) {
      haptic.error();
      setPinMode('create-pin');
      return;
    }
    if (!question || !answer) {
      haptic.error();
      setCreateMissing(true);
      return;
    }
    setBusy(true);
    try {
      const pinHashed = await hashSecret(pendingPin);
      const answerHashed = await hashSecret(normalizeRecoveryAnswer(answer));
      const next: AppSettings = {
        ...settings,
        pinHash: pinHashed.hash,
        pinSalt: pinHashed.salt,
        pinIterations: pinHashed.iterations,
        recoveryQuestion: question,
        recoveryAnswerHash: answerHashed.hash,
        recoveryAnswerSalt: answerHashed.salt,
        recoveryAnswerIterations: answerHashed.iterations,
        recoveryAttempts: 0,
        pinAttempts: 0,
      };
      await persistSettings(next);
      haptic.success();
      onUnlocked();
    } catch (error) {
      console.error('Failed to save PIN:', error);
      haptic.error();
      setPinError('Could not save the PIN. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleForgot = async () => {
    if (recoveryLocked || busy) return;
    setBusy(true);
    try {
      const ok = await verifySecret(normalizeRecoveryAnswer(forgotAnswer), {
        hash: settings.recoveryAnswerHash,
        salt: settings.recoveryAnswerSalt,
      });
      if (!ok) {
        haptic.error();
        const nextAttempts = recoveryAttempts + 1;
        await persistSettings({ ...settings, recoveryAttempts: nextAttempts });
        if (nextAttempts >= MAX_RECOVERY_ATTEMPTS) {
          setPinError('Too many attempts. Recovery is locked — see your adviser.');
        } else {
          setPinError(`Answer is incorrect. ${MAX_RECOVERY_ATTEMPTS - nextAttempts} attempts left.`);
        }
        return;
      }
      haptic.success();
      setPinError(null);
      setForgotAnswer('');
      setPin('');
      setPendingPin('');
      await persistSettings({ ...settings, recoveryAttempts: 0 });
      setPinMode('reset-pin');
    } catch (error) {
      console.error('Failed to verify recovery answer:', error);
      haptic.error();
      setPinError('Could not check that answer. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const returnToUnlock = () => {
    setPinMode('unlock');
    setPin('');
    setPendingPin('');
    setPinError(pinLocked ? 'Too many attempts. PIN entry is locked — use recovery or see your adviser.' : null);
    setForgotAnswer('');
  };

  const handleHeaderBack = () => {
    if (pinMode === 'forgot' || pinMode === 'reset-pin' || pinMode === 'reset-confirm') {
      if (initialMode === 'forgot' || initialMode === 'change-verify') {
        onAdminDone?.();
        return;
      }
      returnToUnlock();
      return;
    }
    if (pinMode === 'change-verify' || pinMode === 'change-pin' || pinMode === 'change-confirm') {
      onAdminDone?.();
      return;
    }
    onExit();
  };

  const copy = useMemo(() => {
    switch (pinMode) {
      case 'create-pin':
        return {
          title: 'Set a 4-digit PIN',
          subtitle: context === 'enroll'
            ? 'Enrollment changes student records, so it stays protected.'
            : 'Settings controls personal data, so it stays protected.',
        };
      case 'create-confirm':
      case 'reset-confirm':
      case 'change-confirm':
        return { title: 'Confirm your PIN', subtitle: 'Enter the same 4 digits once more.' };
      case 'create-question':
        return { title: 'Recovery question', subtitle: 'If you forget the PIN, this is how you reset it.' };
      case 'forgot':
        return { title: 'Recover Settings', subtitle: 'Answer your recovery question to reset the PIN.' };
      case 'reset-pin':
        return { title: 'Choose a new PIN', subtitle: 'Your recovery question stays the same.' };
      case 'change-pin':
        return { title: 'Choose a new PIN', subtitle: 'Enter the 4 digits you want to use next.' };
      case 'change-verify':
        return { title: 'Enter current PIN', subtitle: 'Confirm it is you before choosing a new PIN.' };
      default:
        return {
          title: 'Enter your PIN',
          subtitle: context === 'enroll' ? 'Unlock to enroll students.' : 'Unlock to manage device data.',
        };
    }
  }, [pinMode, context]);

  const showKeypad = !['create-question', 'forgot'].includes(pinMode);
  const keypadLocked = busy || (pinMode === 'unlock' && pinLocked);

  if (!loaded) {
    return (
      <div className="screen">
        <CaptureHeader title={title} onBack={onExit} />
        <div style={{ flex: 1 }} />
      </div>
    );
  }

  return (
    <div className="screen">
      <CaptureHeader title={title} onBack={handleHeaderBack} />
      <div className="gate-scroll">
        <div className="gate-body fade-down">
          <div className="gate-icon"><Fingerprint size={26} /></div>
          <div className="gate-title">{copy.title}</div>
          <div className="gate-subtitle">{copy.subtitle}</div>

          <Glass className="gate-card">
            {showKeypad && (
              <PinPad value={pin} onChange={setPin} disabled={keypadLocked} onComplete={submitPin} />
            )}

            {pinMode === 'create-question' && (
              <div className="create-wrap">
                <input
                  className={`text-input ${createMissing && !createQuestion.trim() ? 'invalid' : ''}`}
                  value={createQuestion}
                  onChange={(e) => setCreateQuestion(e.target.value)}
                  placeholder="Recovery question (e.g. childhood nickname?)"
                />
                <input
                  className={`text-input ${createMissing && !createAnswer.trim() ? 'invalid' : ''}`}
                  value={createAnswer}
                  onChange={(e) => setCreateAnswer(e.target.value)}
                  placeholder="Answer"
                  autoCapitalize="none"
                />
                <div className="answer-hint">Answers are not case-sensitive.</div>
                {createMissing && (!createQuestion.trim() || !createAnswer.trim()) && (
                  <div className="gate-hint">Add a recovery question and answer — this is how you reset a forgotten PIN.</div>
                )}
                <button type="button" className="primary-button" disabled={busy} onClick={saveCreatedPin}>
                  {busy ? 'Saving…' : 'Save PIN'}
                </button>
              </div>
            )}

            {pinMode === 'forgot' && (
              <div className="forgot-wrap">
                {!hasRecovery(settings) ? (
                  <div className="forgot-note">No recovery question was saved. Contact your adviser to reset this device.</div>
                ) : (
                  <>
                    <div className="forgot-prompt">{settings.recoveryQuestion}</div>
                    <input
                      className="text-input"
                      value={forgotAnswer}
                      onChange={(e) => setForgotAnswer(e.target.value)}
                      placeholder="Your answer"
                      autoCapitalize="none"
                      disabled={recoveryLocked || busy}
                    />
                    <button
                      type="button"
                      className="primary-button"
                      disabled={recoveryLocked || busy}
                      onClick={handleForgot}
                      style={{ opacity: recoveryLocked || busy ? 0.45 : 1 }}
                    >
                      {busy ? 'Checking…' : 'Continue'}
                    </button>
                  </>
                )}
              </div>
            )}
          </Glass>

          {busy && showKeypad && <div className="busy-text">Checking…</div>}

          {pinError && (
            <div className="error-row fade-in">
              <ShieldAlert size={16} color="var(--danger)" />
              <span className="error-text">{pinError}</span>
            </div>
          )}

          {pinMode === 'unlock' && (
            <button
              type="button"
              className="link-press"
              onClick={() => { setPin(''); setPinError(null); setForgotAnswer(''); setPinMode('forgot'); }}
            >
              Forgot PIN?
            </button>
          )}
          {(pinMode === 'forgot' || pinMode === 'reset-pin' || pinMode === 'reset-confirm') && (
            <button type="button" className="link-press" onClick={returnToUnlock}>Back to PIN entry</button>
          )}
          {(pinMode === 'change-verify' || pinMode === 'change-pin' || pinMode === 'change-confirm') && (
            <button type="button" className="link-press" onClick={() => onAdminDone?.()}>Back to menu</button>
          )}
        </div>
      </div>
    </div>
  );
}

function PinPad({ value, onChange, disabled, onComplete }: {
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  onComplete: (value: string) => void;
}) {
  const digits = value.split('');
  const rows = [['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9'], ['', '0', 'back']];

  const pressDigit = (digit: string) => {
    if (disabled || value.length >= PIN_LENGTH) return;
    haptic.select();
    const next = value + digit;
    onChange(next);
    if (next.length === PIN_LENGTH) onComplete(next);
  };

  const pressBack = () => {
    if (disabled || value.length === 0) return;
    haptic.select();
    onChange(value.slice(0, -1));
  };

  return (
    <div className="pad-wrap">
      <div className="pin-row">
        {Array.from({ length: PIN_LENGTH }).map((_, index) => (
          <div key={index} className={`pin-dot ${index < digits.length ? 'filled' : ''}`} />
        ))}
      </div>
      <div className="keypad">
        {rows.map((row, rowIndex) => (
          <div key={rowIndex} className="key-row">
            {row.map((key) => {
              if (key === '') return <div key="spacer" className="key-cell" />;
              if (key === 'back') {
                return (
                  <div key="back" className="key-cell">
                    <button type="button" className="key-cap" disabled={disabled} onClick={pressBack} aria-label="Delete">
                      <Delete size={22} />
                    </button>
                  </div>
                );
              }
              return (
                <div key={key} className="key-cell">
                  <button type="button" className="key-cap" disabled={disabled} onClick={() => pressDigit(key)}>
                    <span className="key-text">{key}</span>
                  </button>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
