import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import { useEffect, useMemo, useState } from 'react';
import { Delete, Fingerprint, ShieldAlert } from 'lucide-react-native';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Glass } from './Glass';
import { Tactile } from './Tactile';
import { BackButton } from './BackButton';
import { BorderRadius, Type } from '../../constants/theme';
import type { AppPalette } from '../../constants/theme';
import { useAppColors } from '../../theme/ThemeContext';
import { haptic } from '../../utils/haptics';
import { hashSecret, normalizeRecoveryAnswer, verifySecret } from '../../utils/pinHash';
import { hasPin, hasRecovery, storageService, type AppSettings } from '../../services/storageService';

/**
 * Universal PIN gate — one credential guards every teacher surface
 * (Settings AND student enrollment). Owns its state and persistence;
 * callers render it and wait for onUnlocked().
 *
 * PIN change/reset flows are also here (Settings menu items render this same
 * component in change/reset modes), so the entire PIN state machine lives
 * in exactly one file.
 */

const PIN_LENGTH = 4;
const MAX_RECOVERY_ATTEMPTS = 5;
const MAX_PIN_ATTEMPTS = 5;

const KEYPAD_MODES = [
  'unlock',
  'create-pin',
  'create-confirm',
  'reset-pin',
  'reset-confirm',
  'change-verify',
  'change-pin',
  'change-confirm',
] as const;

type KeypadMode = (typeof KEYPAD_MODES)[number];
export type PinMode = KeypadMode | 'create-question' | 'forgot';

export type PinContext = 'settings' | 'enroll';

interface PinGateScreenProps {
  /** Voice: swaps two subtitle strings, everything else identical. */
  context?: PinContext;
  /** Extra mode override — used by Settings' change/reset menu items. */
  initialMode?: PinMode;
  /** Fired on successful unlock or fresh PIN creation. */
  onUnlocked: () => void;
  /** Fired when an admin PIN change/reset completes (Settings menu path). */
  onAdminDone?: () => void;
  /** Back arrow — return to wherever the caller came from. */
  onExit: () => void;
  /** Header title. */
  title?: string;
}

export function PinGateScreen({
  context = 'settings',
  initialMode,
  onUnlocked,
  onAdminDone,
  onExit,
  title = 'Enter your PIN',
}: PinGateScreenProps) {
  const colors = useAppColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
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
    let cancelled = false;
    storageService
      .loadSettings()
      .then((saved) => {
        if (cancelled) return;
        setSettings(saved);
        setPinMode(initialMode ?? (hasPin(saved) ? 'unlock' : 'create-pin'));
        if ((saved.pinAttempts ?? 0) >= MAX_PIN_ATTEMPTS) {
          setPinError('Too many attempts. PIN entry is locked — use recovery or see your adviser.');
        }
        setLoaded(true);
      })
      .catch((error) => {
        console.error('Failed to load settings for PIN gate:', error);
        if (!cancelled) {
          setPinMode(initialMode ?? 'create-pin');
          setLoaded(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [initialMode]);

  const persistSettings = async (next: AppSettings) => {
    await storageService.saveSettings(next);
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
        // Admin flows (change/reset from Settings menu) return to the menu;
        // unlock/create flows hand control to the caller.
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
        const ok = await verifySecret(entered, {
          hash: settings.pinHash,
          salt: settings.pinSalt,
          iterations: settings.pinIterations,
        });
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
        const ok = await verifySecret(entered, {
          hash: settings.pinHash,
          salt: settings.pinSalt,
          iterations: settings.pinIterations,
        });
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
        iterations: settings.recoveryAnswerIterations,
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

  if (!loaded) {
    return (
      <SafeAreaView style={styles.plainScreen}>
        <View style={styles.captureHeader}>
          <BackButton onPress={onExit} />
          <Text style={styles.captureHeaderTitle}>{title}</Text>
          <View style={styles.headerSpacer} />
        </View>
        <View style={styles.loadingWrap} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.plainScreen}>
      <View style={styles.captureHeader}>
        <BackButton onPress={handleHeaderBack} />
        <Text style={styles.captureHeaderTitle}>{title}</Text>
        <View style={styles.headerSpacer} />
      </View>
      <PinGateBody
        mode={pinMode}
        context={context}
        pin={pin}
        setPin={setPin}
        busy={busy}
        error={pinError}
        recoveryQuestion={settings.recoveryQuestion}
        hasRecoveryAnswer={hasRecovery(settings)}
        recoveryLocked={recoveryLocked}
        pinLocked={pinLocked}
        forgotAnswer={forgotAnswer}
        setForgotAnswer={setForgotAnswer}
        createQuestion={createQuestion}
        setCreateQuestion={setCreateQuestion}
        createAnswer={createAnswer}
        setCreateAnswer={setCreateAnswer}
        createMissing={createMissing}
        onCompletePin={submitPin}
        onSaveCreated={saveCreatedPin}
        onRecover={handleForgot}
        onForgot={() => {
          setPin('');
          setPinError(null);
          setForgotAnswer('');
          setPinMode('forgot');
        }}
        onBackToPin={returnToUnlock}
        onBackToAdmin={() => onAdminDone?.()}
      />
    </SafeAreaView>
  );
}

// ---------------------------------------------------------------- gate body

interface PinGateBodyProps {
  mode: PinMode;
  context: PinContext;
  pin: string;
  setPin: (value: string) => void;
  busy: boolean;
  error: string | null;
  recoveryQuestion?: string;
  hasRecoveryAnswer: boolean;
  recoveryLocked: boolean;
  pinLocked: boolean;
  forgotAnswer: string;
  setForgotAnswer: (value: string) => void;
  createQuestion: string;
  setCreateQuestion: (value: string) => void;
  createAnswer: string;
  setCreateAnswer: (value: string) => void;
  createMissing: boolean;
  onCompletePin: (value: string) => void;
  onSaveCreated: () => void;
  onRecover: () => void;
  onForgot: () => void;
  onBackToPin: () => void;
  onBackToAdmin?: () => void;
}

function PinGateBody({
  mode,
  context,
  pin,
  setPin,
  busy,
  error,
  recoveryQuestion,
  hasRecoveryAnswer,
  recoveryLocked,
  pinLocked,
  forgotAnswer,
  setForgotAnswer,
  createQuestion,
  setCreateQuestion,
  createAnswer,
  setCreateAnswer,
  createMissing,
  onCompletePin,
  onSaveCreated,
  onRecover,
  onForgot,
  onBackToPin,
  onBackToAdmin,
}: PinGateBodyProps) {
  const colors = useAppColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const copy =
    mode === 'create-pin'
      ? {
          title: 'Set a 4-digit PIN',
          subtitle:
            context === 'enroll'
              ? 'Enrollment changes student records, so it stays protected.'
              : 'Settings controls personal data, so it stays protected.',
        }
      : mode === 'create-confirm' || mode === 'reset-confirm' || mode === 'change-confirm'
        ? { title: 'Confirm your PIN', subtitle: 'Enter the same 4 digits once more.' }
        : mode === 'create-question'
          ? { title: 'Recovery question', subtitle: 'If you forget the PIN, this is how you reset it.' }
          : mode === 'forgot'
            ? { title: 'Recover Settings', subtitle: 'Answer your recovery question to reset the PIN.' }
            : mode === 'reset-pin' || mode === 'change-pin'
              ? {
                  title: 'Choose a new PIN',
                  subtitle: mode === 'change-pin' ? 'Enter the 4 digits you want to use next.' : 'Your recovery question stays the same.',
                }
              : mode === 'change-verify'
                ? { title: 'Enter current PIN', subtitle: 'Confirm it is you before choosing a new PIN.' }
                : {
                    title: 'Enter your PIN',
                    subtitle: context === 'enroll' ? 'Unlock to enroll students.' : 'Unlock to manage device data.',
                  };

  const showKeypad = (KEYPAD_MODES as readonly string[]).includes(mode);
  const keypadLocked = busy || (mode === 'unlock' && pinLocked);

  return (
    <ScrollView contentContainerStyle={styles.gateScroll} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
      <Animated.View entering={FadeInDown.delay(0).duration(260)} style={styles.gateBody}>
        <View style={styles.gateIcon}>
          <Fingerprint size={26} color={colors.textOnBrand} />
        </View>
        <Text style={styles.gateTitle}>{copy.title}</Text>
        <Text style={styles.gateSubtitle}>{copy.subtitle}</Text>

        <Glass style={styles.gateCard}>
          {showKeypad && <PinPad value={pin} onChange={setPin} disabled={keypadLocked} onComplete={onCompletePin} />}

          {mode === 'create-question' && (
            <View style={styles.createWrap}>
              <TextInput
                style={[styles.textInput, createMissing && !createQuestion.trim() && styles.inputInvalid]}
                value={createQuestion}
                onChangeText={setCreateQuestion}
                placeholder="Recovery question (e.g. childhood nickname?)"
                placeholderTextColor={colors.textSecondary}
              />
              <TextInput
                style={[styles.textInput, createMissing && !createAnswer.trim() && styles.inputInvalid]}
                value={createAnswer}
                onChangeText={setCreateAnswer}
                placeholder="Answer"
                placeholderTextColor={colors.textSecondary}
                autoCapitalize="none"
              />
              <Text style={styles.answerHint}>Answers are not case-sensitive.</Text>
              {createMissing && (!createQuestion.trim() || !createAnswer.trim()) && (
                <Text style={styles.hint}>Add a recovery question and answer — this is how you reset a forgotten PIN.</Text>
              )}
              <Tactile disabled={busy} onPress={onSaveCreated} style={[styles.primaryButton, busy && styles.disabled]}>
                <Text style={styles.primaryButtonText}>{busy ? 'Saving…' : 'Save PIN'}</Text>
              </Tactile>
            </View>
          )}

          {mode === 'forgot' && (
            <View style={styles.forgotWrap}>
              {!hasRecoveryAnswer ? (
                <Text style={styles.forgotNote}>
                  No recovery question was saved. Contact your adviser to reset this device.
                </Text>
              ) : (
                <>
                  <Text style={styles.forgotPrompt}>{recoveryQuestion}</Text>
                  <TextInput
                    style={styles.textInput}
                    value={forgotAnswer}
                    onChangeText={setForgotAnswer}
                    placeholder="Your answer"
                    placeholderTextColor={colors.textSecondary}
                    autoCapitalize="none"
                    editable={!recoveryLocked && !busy}
                  />
                  <Tactile
                    disabled={recoveryLocked || busy}
                    onPress={onRecover}
                    style={[styles.primaryButton, (recoveryLocked || busy) && styles.disabled]}
                  >
                    <Text style={styles.primaryButtonText}>{busy ? 'Checking…' : 'Continue'}</Text>
                  </Tactile>
                </>
              )}
            </View>
          )}
        </Glass>

        {busy && showKeypad && (
          <Text style={styles.busyText}>Checking…</Text>
        )}

        {error && (
          <Animated.View entering={FadeIn} style={styles.errorRow}>
            <ShieldAlert size={16} color={colors.danger} />
            <Text style={styles.errorText}>{error}</Text>
          </Animated.View>
        )}

        {mode === 'unlock' && (
          <Tactile onPress={onForgot} style={styles.linkPress}>
            <Text style={styles.linkText}>Forgot PIN?</Text>
          </Tactile>
        )}
        {(mode === 'forgot' || mode === 'reset-pin' || mode === 'reset-confirm') && (
          <Tactile onPress={onBackToPin} style={styles.linkPress}>
            <Text style={styles.linkText}>Back to PIN entry</Text>
          </Tactile>
        )}
        {(mode === 'change-verify' || mode === 'change-pin' || mode === 'change-confirm') && (
          <Tactile onPress={onBackToAdmin} style={styles.linkPress}>
            <Text style={styles.linkText}>Back to menu</Text>
          </Tactile>
        )}
      </Animated.View>
    </ScrollView>
  );
}

// ------------------------------------------------------------------- pad

function PinPad({ value, onChange, disabled, onComplete }: {
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  onComplete: (value: string) => void;
}) {
  const colors = useAppColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const digits = value.split('');
  const rows = [
    ['1', '2', '3'],
    ['4', '5', '6'],
    ['7', '8', '9'],
    ['', '0', 'back'],
  ];

  const pressDigit = (digit: string) => {
    if (disabled || value.length >= PIN_LENGTH) return;
    haptic.select();
    const next = value + digit;
    onChange(next);
    if (next.length === PIN_LENGTH) {
      onComplete(next);
    }
  };

  const pressBack = () => {
    if (disabled || value.length === 0) return;
    haptic.select();
    onChange(value.slice(0, -1));
  };

  return (
    <View style={styles.padWrap}>
      <View style={styles.pinRow}>
        {Array.from({ length: PIN_LENGTH }).map((_, index) => (
          // Static dots — order never changes, index key is the identity.
          // eslint-disable-next-line react/no-array-index-key
          <View key={`pin-dot-${index}`} style={[styles.pinDot, index < digits.length && styles.pinDotFilled]} />
        ))}
      </View>
      <View style={styles.keypad}>
        {rows.map((row) => (
          <View key={row.join('-')} style={styles.keyRow}>
            {row.map((key) => {
              if (key === '') {
                return <View key="spacer" style={styles.keyCell} />;
              }
              if (key === 'back') {
                return (
                  <View key="back" style={styles.keyCell}>
                    <Tactile disabled={disabled} onPress={pressBack} style={styles.keyCap}>
                      <Delete size={22} color={colors.text} />
                    </Tactile>
                  </View>
                );
              }
              return (
                <View key={key} style={styles.keyCell}>
                  <Tactile disabled={disabled} onPress={() => pressDigit(key)} style={styles.keyCap}>
                    <Text style={styles.keyText}>{key}</Text>
                  </Tactile>
                </View>
              );
            })}
          </View>
        ))}
      </View>
    </View>
  );
}

// ------------------------------------------------------------------- styles

const makeStyles = (c: AppPalette) =>
  StyleSheet.create({
    plainScreen: {
      flex: 1,
      backgroundColor: c.background,
    },
    captureHeader: {
      height: 48,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
    },
    captureHeaderTitle: {
      fontSize: 15,
      fontWeight: '700',
      color: c.text,
    },
    headerSpacer: {
      width: 40,
    },
    loadingWrap: {
      flex: 1,
    },
    gateScroll: {
      flexGrow: 1,
      justifyContent: 'center',
    },
    gateBody: {
      alignItems: 'center',
      paddingVertical: 12,
      paddingHorizontal: 20,
    },
    gateIcon: {
      width: 56,
      height: 56,
      borderRadius: 18,
      backgroundColor: c.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    gateTitle: {
      ...Type.title,
      color: c.text,
      marginTop: 16,
      textAlign: 'center',
    },
    gateSubtitle: {
      ...Type.body,
      color: c.textSecondary,
      marginTop: 6,
      textAlign: 'center',
      maxWidth: 260,
    },
    gateCard: {
      width: '100%',
      maxWidth: 340,
      borderRadius: BorderRadius.lg,
      padding: 24,
      alignItems: 'center',
      marginTop: 24,
    },
    pinRow: {
      flexDirection: 'row',
      gap: 14,
      justifyContent: 'center',
    },
    pinDot: {
      width: 18,
      height: 18,
      borderRadius: 9,
      borderWidth: 2,
      borderColor: c.hairline,
      alignItems: 'center',
      justifyContent: 'center',
    },
    pinDotFilled: {
      borderColor: c.primary,
      backgroundColor: c.primary,
    },
    padWrap: {
      width: '100%',
      alignItems: 'center',
      gap: 20,
    },
    keypad: {
      width: '100%',
    },
    keyRow: {
      flexDirection: 'row',
      width: '100%',
    },
    keyCell: {
      flex: 1,
      paddingVertical: 6,
      paddingHorizontal: 6,
    },
    keyCap: {
      height: 56,
      width: '100%',
      borderRadius: BorderRadius.md,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.hairline,
    },
    keyText: {
      fontFamily: 'JetBrains Mono Bold',
      fontSize: 22,
      color: c.text,
      includeFontPadding: false,
      textAlign: 'center',
    },
    busyText: {
      marginTop: 12,
      color: c.textSecondary,
      fontSize: 13,
      fontWeight: '600',
    },
    errorRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginTop: 14,
    },
    errorText: {
      color: c.danger,
      fontSize: 13,
      fontWeight: '600',
    },
    linkPress: {
      marginTop: 20,
      paddingHorizontal: 12,
      paddingVertical: 6,
    },
    linkText: {
      color: c.primary,
      fontSize: 15,
      fontWeight: '600',
    },
    forgotWrap: {
      width: '100%',
      gap: 14,
    },
    createWrap: {
      width: '100%',
      gap: 12,
    },
    forgotPrompt: {
      ...Type.headline,
      color: c.text,
      textAlign: 'center',
    },
    forgotNote: {
      ...Type.body,
      color: c.textSecondary,
      textAlign: 'center',
    },
    answerHint: {
      ...Type.micro,
      color: c.textSecondary,
      textAlign: 'center',
    },
    hint: {
      color: c.danger,
      fontSize: 13,
      fontWeight: '500',
      textAlign: 'center',
    },
    textInput: {
      width: '100%',
      minHeight: 48,
      borderRadius: BorderRadius.md,
      borderWidth: 1,
      borderColor: c.hairline,
      backgroundColor: c.surface,
      paddingHorizontal: 14,
      paddingVertical: 10,
      color: c.text,
      fontSize: 15,
    },
    inputInvalid: {
      borderColor: c.danger,
    },
    primaryButton: {
      width: '100%',
      minHeight: 50,
      borderRadius: BorderRadius.md,
      backgroundColor: c.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    primaryButtonText: {
      color: c.textOnBrand,
      fontSize: 15,
      fontWeight: '700',
    },
    disabled: {
      opacity: 0.45,
    },
  });
