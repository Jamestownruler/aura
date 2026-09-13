import { useEffect, useState } from 'react';
import { Platform, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { Camera, useCameraDevice, useCameraPermission, usePhotoOutput } from 'react-native-vision-camera';
import { BIOMETRIC_THRESHOLDS } from '../config/biometricThresholds';
import { findBestFaceMatch } from '../features/biometrics/face/faceMatcher';
import { findBestPalmMatch } from '../features/biometrics/palm/palmMatcher';
import { getFaceNetService } from '../features/biometrics/face/faceNetService';
import { enrollmentService } from '../services/enrollmentService';
import { detectFacesInImage } from '../utils/faceDetectionBridge';
import { evaluateFaceGoldilocks } from '../utils/faceGoldilocks';
import { toFileUri } from '../utils/fileUri';
import { analyzePalmImage } from '../utils/palmRecognitionBridge';
import { haptic } from '../utils/haptics';

type EnrollBiometric = 'face' | 'palm';

export default function EnrollScreen() {
  const device = useCameraDevice('front');
  const { hasPermission, requestPermission } = useCameraPermission();
  const photoOutput = usePhotoOutput();
  const [name, setName] = useState('');
  const [lrn, setLrn] = useState('');
  const [biometric, setBiometric] = useState<EnrollBiometric>('face');
  const [status, setStatus] = useState<'IDLE' | 'PROCESSING' | 'DONE'>('IDLE');
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!hasPermission) {
      requestPermission();
    }
  }, [hasPermission, requestPermission]);

  const handleEnroll = async () => {
    if (!name.trim() || !lrn.trim()) {
      setMessage('Enter both name and LRN.');
      return;
    }
    if (!photoOutput || !device || !hasPermission) {
      setMessage('Camera is not ready.');
      return;
    }

    setStatus('PROCESSING');
    setMessage(null);
    try {
      const photoFile = await photoOutput.capturePhotoToFile(
        { enableShutterSound: false },
        {}
      );
      const photoPath = photoFile.filePath;
      // The capture is only needed for embedding extraction; clean it up
      // afterwards regardless of success so the cache does not grow.
      const disposePhoto = () => {
        FileSystem.deleteAsync(toFileUri(photoPath), { idempotent: true }).catch(() => {});
      };

      const embedding = await (async () => {
        try {
          if (biometric === 'face') {
            setStatus('PROCESSING');
            setMessage('Checking face position...');
            const detection = await detectFacesInImage(photoPath);
            if (!detection.success || !detection.faces) {
              throw new Error(detection.error ?? 'Face detection failed — try again.');
            }
            const gate = evaluateFaceGoldilocks(detection.faces);
            if (!gate.ok) {
              throw new Error(gate.message);
            }

            await getFaceNetService().initializeWithRetry(2);
            const result = await getFaceNetService().extractCroppedFaceEmbeddingFromFile(
              photoPath,
              detection.faces[0],
              detection.imageWidth!,
              detection.imageHeight!
            );
            if (!result.success || result.embedding.length === 0) {
              throw new Error(result.error ?? 'Face embedding extraction failed');
            }

            // Collision check: this face must not already belong to someone else
            const candidates = await enrollmentService.getMatcherCandidates();
            const collision = findBestFaceMatch(
              result.embedding,
              candidates,
              BIOMETRIC_THRESHOLDS.FACE_COLLISION
            );
            if (collision.matched && collision.student && collision.student.id !== lrn.trim()) {
              throw new Error(
                `Face closely matches ${collision.student.name} (${collision.student.id}). Not saved.`
              );
            }
            return { kind: 'face' as const, embedding: result.embedding };
          }

          // Palm enrollment — captured through the SAME pipeline as check-in,
          // so the template lives in the live camera's domain.
          setStatus('PROCESSING');
          setMessage('Scanning palm...');
          const palm = await analyzePalmImage(photoPath);
          if (!palm.success || !palm.embedding || palm.embedding.length === 0) {
            throw new Error(palm.error ?? 'Palm scan failed — place your hand flat over the guide.');
          }

          const candidates = await enrollmentService.getMatcherCandidates();
          const collision = findBestPalmMatch(
            palm.embedding,
            candidates,
            BIOMETRIC_THRESHOLDS.PALM_COLLISION
          );
          if (collision.matched && collision.student && collision.student.id !== lrn.trim()) {
            throw new Error(
              `Palm closely matches ${collision.student.name} (${collision.student.id}). Not saved.`
            );
          }
          return { kind: 'palm' as const, embedding: palm.embedding };
        } finally {
          disposePhoto();
        }
      })();

      await enrollmentService.saveEnrollment(lrn.trim(), {
        name: name.trim(),
        ...(embedding.kind === 'face'
          ? { faceEmbedding: embedding.embedding }
          : { palmTemplate: embedding.embedding }),
      });

      haptic.success();
      setMessage(`Enrolled ${name.trim()}'s ${biometric} (LRN ${lrn.trim()}).`);
      setStatus('DONE');
      setName('');
      setLrn('');
    } catch (err) {
      haptic.error();
      console.error('Enrollment failed:', err);
      setMessage(err instanceof Error ? err.message : 'Enrollment failed');
      setStatus('IDLE');
    }
  };

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Enroll Student</Text>

      <TextInput style={styles.input} placeholder="Full name" placeholderTextColor="#64748B" value={name} onChangeText={setName} />
      <TextInput style={styles.input} placeholder="LRN" placeholderTextColor="#64748B" value={lrn} onChangeText={setLrn} keyboardType="number-pad" />

      <View style={styles.toggleRow}>
        <TouchableOpacity
          style={[styles.toggle, biometric === 'face' && styles.toggleActive]}
          onPress={() => { haptic.select(); setBiometric('face'); }}
        >
          <Text style={[styles.toggleText, biometric === 'face' && styles.toggleTextActive]}>Face</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.toggle, biometric === 'palm' && styles.toggleActive]}
          onPress={() => { haptic.select(); setBiometric('palm'); }}
        >
          <Text style={[styles.toggleText, biometric === 'palm' && styles.toggleTextActive]}>Palm</Text>
        </TouchableOpacity>
      </View>

      {Platform.OS !== 'web' && hasPermission && device ? (
        <View style={styles.cameraBox}>
          <Camera style={StyleSheet.absoluteFill} device={device} isActive outputs={[photoOutput]} />
        </View>
      ) : (
        <View style={[styles.cameraBox, styles.cameraPlaceholder]}>
          <Text>Camera unavailable</Text>
        </View>
      )}

      {message && <Text style={styles.message}>{message}</Text>}

      <TouchableOpacity style={styles.button} onPress={handleEnroll} disabled={status === 'PROCESSING'}>
        <Text style={styles.buttonText}>
          {status === 'PROCESSING' ? 'Processing...' : `Capture & Enroll ${biometric === 'face' ? 'Face' : 'Palm'}`}
        </Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0B0B12', padding: 20, justifyContent: 'center', gap: 12, maxWidth: 560, width: '100%', alignSelf: 'center' },
  title: { fontSize: 28, fontWeight: '800', color: '#F8FAFC', textAlign: 'center', marginBottom: 10 },
  input: { backgroundColor: '#1E293B', color: '#F8FAFC', borderRadius: 12, paddingHorizontal: 16, paddingVertical: 12 },
  toggleRow: { flexDirection: 'row', gap: 10 },
  toggle: {
    flex: 1, paddingVertical: 12, borderRadius: 12, alignItems: 'center',
    backgroundColor: '#1E293B', borderWidth: 1, borderColor: '#334155',
  },
  toggleActive: { backgroundColor: '#5B5BD6', borderColor: '#5B5BD6' },
  toggleText: { color: '#94A3B8', fontWeight: '700' },
  toggleTextActive: { color: '#FFFFFF' },
  cameraBox: { height: 320, borderRadius: 20, overflow: 'hidden', backgroundColor: '#1E293B' },
  cameraPlaceholder: { alignItems: 'center', justifyContent: 'center' },
  message: { color: '#94A3B8', textAlign: 'center' },
  button: { backgroundColor: '#5B5BD6', borderRadius: 12, paddingVertical: 16, alignItems: 'center' },
  buttonText: { color: '#FFFFFF', fontWeight: '700' },
});
