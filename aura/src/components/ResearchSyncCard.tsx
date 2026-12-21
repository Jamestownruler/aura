import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Glass } from '@/components/ui/Glass';
import { SYNC_PUSH_ENDPOINT } from '@/config/syncServer';
import { dbService } from '@/services/db';
import * as syncService from '@/services/syncService';
import { pushBundle } from '@/services/syncTransport';
import type { AppPalette } from '@/constants/theme';
import { useAppColors } from '@/theme/ThemeContext';

/**
 * "Send to the research server" — the network transport for the sync outbox.
 *
 * WHY IT IS A SEPARATE CARD FROM "Backup"
 *   Backup is the durable, verifiable, offline-safe path: a file the teacher
 *   moves by hand, which always works. This is the fast path, for when the
 *   records are wanted somewhere else without a USB cable. Both write the same
 *   bundle through the same functions, so neither can lose a record: this one
 *   clears the pending set only after the server answers 2xx.
 *
 * WHAT THE SERVER LEARNS
 *   That a student checked in, when, by which factor (face / palm / qr), and
 *   the score the factor gave. NOT their face, NOT their palm, NOT their QR
 *   key — those never leave the device, and the server has nowhere to put
 *   them.
 *
 * WHY THE TOKEN IS TYPED IN RATHER THAN SHIPPED
 *   It is a credential. A credential in the repository is a credential in
 *   every clone of it, forever. It is typed once on the device and stored
 *   sealed in the device vault.
 */

interface ResearchSyncCardProps {
  /** Called after a successful send so the parent can refresh its counters. */
  onSent?: () => void;
}

export function ResearchSyncCard({ onSent }: ResearchSyncCardProps) {
  const colors = useAppColors();
  const styles = makeStyles(colors);

  const [configured, setConfigured] = useState<boolean | null>(null);
  const [sending, setSending] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [tokenDraft, setTokenDraft] = useState('');
  const [endpointDraft, setEndpointDraft] = useState(SYNC_PUSH_ENDPOINT);

  useEffect(() => {
    let cancelled = false;
    dbService
      .getSyncToken()
      .then((token) => {
        if (!cancelled) setConfigured(Boolean(token));
      })
      .catch(() => {
        if (!cancelled) setConfigured(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const openSetup = useCallback(() => {
    setTokenDraft('');
    setEndpointDraft(SYNC_PUSH_ENDPOINT);
    setSetupOpen(true);
  }, []);

  const saveToken = useCallback(async () => {
    const token = tokenDraft.trim();
    if (!token) {
      Alert.alert('No token', 'Paste the access token from the research server setup.');
      return;
    }
    try {
      await dbService.setSyncToken(token);
      setConfigured(true);
      setSetupOpen(false);
      Alert.alert('Saved', 'This device can now send records to the research server.');
    } catch (error) {
      console.error('Could not save the sync token:', error);
      Alert.alert('Not saved', 'The token could not be stored on this device.');
    }
  }, [tokenDraft]);

  const forgetToken = useCallback(async () => {
    try {
      await dbService.clearSyncToken();
      setConfigured(false);
      Alert.alert('Token removed', 'This device can no longer send records.');
    } catch (error) {
      console.error('Could not clear the sync token:', error);
    }
  }, []);

  const send = useCallback(async () => {
    if (sending) return;
    setSending(true);
    try {
      const token = await dbService.getSyncToken();
      if (!token) {
        setConfigured(false);
        Alert.alert('Not set up', 'Add the access token first.');
        return;
      }

      const bundle = await syncService.buildBundle();
      if (bundle.rowKeys.attendance.length === 0 && bundle.rowKeys.students.length === 0) {
        Alert.alert('Nothing to send', 'Every record has already left this device.');
        return;
      }

      const result = await pushBundle(SYNC_PUSH_ENDPOINT, token, bundle.json);

      if (!result.ok) {
        // The records stay pending. Nothing is lost by a failed send.
        Alert.alert('Not sent', result.error ?? 'The records are still on this device.');
        return;
      }

      // Only now may the outbox clear. The server answered 2xx, so it has the
      // rows — either because it just wrote them, or because it already held a
      // newer version of them.
      await syncService.markPushed(bundle.rowKeys, bundle.generatedAt);

      const applied = result.applied;
      const skipped = result.skipped;
      const skippedTotal = skipped ? skipped.attendance + skipped.students + skipped.classes : 0;

      Alert.alert(
        'Sent',
        `${applied?.attendance ?? 0} check-in${(applied?.attendance ?? 0) === 1 ? '' : 's'} and ` +
          `${applied?.students ?? 0} learner record${(applied?.students ?? 0) === 1 ? '' : 's'} are on the server.` +
          (skippedTotal > 0 ? `\n\n${skippedTotal} row(s) were malformed and were NOT sent — they are still on this device.` : '')
      );
      onSent?.();
    } catch (error) {
      console.error('Research sync failed:', error);
      Alert.alert('Not sent', 'Something went wrong. The records are still on this device.');
    } finally {
      setSending(false);
    }
  }, [onSent, sending]);

  return (
    <>
      <Glass style={styles.card}>
        <Text style={styles.title}>Research server</Text>
        <Text style={styles.hint}>
          Sends attendance records — who checked in, when, and by which factor — to the study server.
          Face, palm and QR keys never leave this device.
        </Text>

        {configured === false ? (
          <Pressable
            onPress={openSetup}
            style={[styles.button, styles.buttonSecondary]}
            accessibilityRole="button"
            accessibilityLabel="Set up the research server"
          >
            <Text style={[styles.buttonText, styles.buttonTextSecondary]}>Set up</Text>
          </Pressable>
        ) : (
          <>
            <Text style={styles.status}>
              {configured ? 'Connected' : 'Checking…'}
              {configured ? ` — ${SYNC_PUSH_ENDPOINT.replace('https://', '')}` : ''}
            </Text>
            <View style={styles.row}>
              <Pressable
                onPress={send}
                disabled={sending || configured !== true}
                style={[styles.button, sending && styles.disabled]}
                accessibilityRole="button"
                accessibilityLabel="Send records to the research server"
                accessibilityState={{ disabled: sending || configured !== true, busy: sending }}
              >
                {sending ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.buttonText}>Send now</Text>
                )}
              </Pressable>
              <Pressable
                onPress={openSetup}
                disabled={sending}
                style={[styles.button, styles.buttonSecondary, sending && styles.disabled]}
                accessibilityRole="button"
                accessibilityLabel="Change the access token"
              >
                <Text style={[styles.buttonText, styles.buttonTextSecondary]}>Token</Text>
              </Pressable>
              <Pressable
                onPress={forgetToken}
                disabled={sending}
                style={[styles.button, styles.buttonSecondary, sending && styles.disabled]}
                accessibilityRole="button"
                accessibilityLabel="Remove the access token from this device"
              >
                <Text style={[styles.buttonText, styles.buttonTextSecondary]}>Forget</Text>
              </Pressable>
            </View>
          </>
        )}
      </Glass>

      <Modal visible={setupOpen} transparent animationType="fade" onRequestClose={() => setSetupOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Research server</Text>
            <Text style={styles.modalHint}>
              Paste the write token for the study server. It is stored encrypted on this device and never
              leaves it except as an Authorization header.
            </Text>

            <Text style={styles.fieldLabel}>Endpoint</Text>
            <TextInput
              value={endpointDraft}
              onChangeText={setEndpointDraft}
              autoCapitalize="none"
              autoCorrect={false}
              style={styles.input}
              placeholder="https://…"
              placeholderTextColor={colors.textSecondary}
            />

            <Text style={styles.fieldLabel}>Access token</Text>
            <TextInput
              value={tokenDraft}
              onChangeText={setTokenDraft}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
              style={styles.input}
              placeholder="Paste the token"
              placeholderTextColor={colors.textSecondary}
            />

            <View style={styles.row}>
              <Pressable
                onPress={() => setSetupOpen(false)}
                style={[styles.button, styles.buttonSecondary]}
                accessibilityRole="button"
                accessibilityLabel="Cancel"
              >
                <Text style={[styles.buttonText, styles.buttonTextSecondary]}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={saveToken}
                style={styles.button}
                accessibilityRole="button"
                accessibilityLabel="Save the access token"
              >
                <Text style={styles.buttonText}>Save</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </>
  );
}

const makeStyles = (c: AppPalette) =>
  StyleSheet.create({
    card: {
      padding: 16,
      borderRadius: 16,
      marginBottom: 16,
    },
    title: {
      color: c.text,
      fontSize: 17,
      fontWeight: '700',
    },
    hint: {
      color: c.textSecondary,
      fontSize: 13,
      marginTop: 4,
      lineHeight: 18,
    },
    status: {
      color: c.text,
      fontSize: 15,
      fontWeight: '600',
      marginTop: 8,
    },
    row: {
      flexDirection: 'row',
      gap: 10,
      marginTop: 12,
    },
    button: {
      flex: 1,
      minHeight: 48,
      borderRadius: 12,
      backgroundColor: c.primary,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 8,
    },
    buttonSecondary: {
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.hairline,
    },
    buttonText: {
      color: '#FFFFFF',
      fontSize: 14,
      fontWeight: '700',
    },
    buttonTextSecondary: {
      color: c.primary,
    },
    disabled: {
      opacity: 0.5,
    },
    modalBackdrop: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.55)',
      justifyContent: 'center',
      padding: 24,
    },
    modalCard: {
      backgroundColor: c.surface,
      borderRadius: 20,
      padding: 20,
      gap: 4,
    },
    modalTitle: {
      color: c.text,
      fontSize: 19,
      fontWeight: '700',
    },
    modalHint: {
      color: c.textSecondary,
      fontSize: 13,
      lineHeight: 18,
      marginBottom: 8,
    },
    fieldLabel: {
      color: c.textSecondary,
      fontSize: 12,
      fontWeight: '600',
      marginTop: 8,
      marginBottom: 4,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
    },
    input: {
      backgroundColor: c.background,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: c.hairline,
      paddingHorizontal: 14,
      paddingVertical: 12,
      color: c.text,
      fontSize: 15,
    },
  });
