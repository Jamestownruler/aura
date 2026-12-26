import * as FileSystem from 'expo-file-system/legacy';
import { NativeModules } from 'react-native';
import { getPalmNetService } from '../features/biometrics/palm/palmNetService';
import { toFileUri } from './fileUri';

const { PalmRecognitionModule } = NativeModules;

// Two-strike quality rule: the gate guides twice (caller shows the reason),
// then the third consecutive quality reject scores anyway so a queue can't
// stall on a dim sensor. Counter resets on any success or non-quality
// outcome. Matcher + ridge still decide; scores carry their quality numbers
// in logcat for the evidence trail.
let consecutiveQualityRejects = 0;

export interface PalmBridgeResult {
  success: boolean;
  embedding?: number[];
  error?: string;
  /**
   * 1.7-2: the 160x160 ROI file the embedding was computed from. Returned
   * UNDELETED on success so ridge fusion can read the same pixels; the
   * caller owns cleanup (deleteRoiFile). Absent on failure paths.
   */
  roiUri?: string;
}

/**
 * Caller-owned cleanup for the ROI file returned by analyzePalmImage.
 */
export const deleteRoiFile = (roiUri?: string): void => {
  if (roiUri) {
    FileSystem.deleteAsync(roiUri, { idempotent: true }).catch(() => {});
  }
};

/**
 * Reset the two-strike quality streak (docs/bugfix-round-2.md B4).
 *
 * The counter is MODULE state, so without this a quality reject in one flow
 * (a teacher's enrollment attempt) would soften the NEXT capture in an
 * unrelated flow (a student's check-in), which is a silent threshold change
 * nobody asked for. Capture screens call this when a session opens so the
 * streak belongs to one session, not to the app lifetime.
 */
export const resetPalmQualityStreak = (): void => {
  consecutiveQualityRejects = 0;
};

/**
 * Full palm pipeline for one capture:
 *   photo -> native hand detection + aligned 160x160 ROI crop
 *         -> quality gate (blur/glare/flat — guidance, not a score)
 *         -> PalmNet TFLite ensemble (3 luma views averaged)
 *         -> L2-normalized 128-d embedding.
 *
 * The embedding is compared against templates produced by the SAME model
 * via scripts/train-palmnet-v2.py --backbone smallcnn
 * (assets/betelgeuse-palm-embeddings-v1_7.json).
 * Overlay/viz (Gemini green ridge mask) stays debug-only: the ROI file in
 * cache is the inspection artifact, never an inference input.
 */
export const analyzePalmImage = async (imageUri: string): Promise<PalmBridgeResult> => {
  try {
    if (!PalmRecognitionModule?.extractPalmRoi) {
      console.error('PalmRecognitionModule not available - module not loaded');
      return { success: false, error: 'Palm native module unavailable' };
    }

    const base64 = await FileSystem.readAsStringAsync(toFileUri(imageUri), {
      encoding: FileSystem.EncodingType.Base64,
    });

    const roiResult = await PalmRecognitionModule.extractPalmRoi(base64);
    if (!roiResult?.roiBase64) {
      return { success: false, error: 'No palm ROI returned' };
    }

    // Debug: persist last captured ROI for offline analysis. DEV-ONLY — a
    // release build must not leave a palm image on the device (the vault
    // stance is "nothing leaves until you export"; an always-on cache artifact
    // contradicts it). See docs/bugfix-round-2.md B2.
    if (__DEV__) {
      try {
        await FileSystem.writeAsStringAsync(
          `${FileSystem.cacheDirectory}palm_debug_last.png`,
          roiResult.roiBase64,
          { encoding: FileSystem.EncodingType.Base64 }
        );
      } catch (debugErr) {
        console.warn('Debug ROI save failed:', debugErr);
      }
    }

    // Persist the ROI so the TFLite service can read it as a file, then clean up.
    const roiUri = `${FileSystem.cacheDirectory}palmnet_roi_${Date.now()}.png`;
    await FileSystem.writeAsStringAsync(roiUri, roiResult.roiBase64, {
      encoding: FileSystem.EncodingType.Base64,
    });

    const embeddingResult = consecutiveQualityRejects >= 1
      ? await getPalmNetService().extractEnsembleEmbeddingLenient(roiUri)
      : await getPalmNetService().extractEnsembleEmbedding(roiUri);
    if (!embeddingResult.success || embeddingResult.embedding.length === 0) {
      if ((embeddingResult.error ?? '').startsWith('quality:')) {
        consecutiveQualityRejects += 1;
      } else {
        consecutiveQualityRejects = 0;
      }
      FileSystem.deleteAsync(roiUri, { idempotent: true }).catch(() => {});
      return {
        success: false,
        error: embeddingResult.error ?? 'PalmNet embedding failed',
      };
    }
    if (consecutiveQualityRejects >= 1 && embeddingResult.quality) {
      const q = embeddingResult.quality;
      console.log(
        `PALM two-strike: scored through gate (would reject: ${embeddingResult.gateWouldReject ?? 'n/a'}) ` +
          `q(sharp=${q.sharp.toFixed(0)},luma=${q.luma.toFixed(0)},clip=${q.clipHiPct.toFixed(1)},con=${q.contrast.toFixed(0)})`
      );
    }
    consecutiveQualityRejects = 0;
    // Caller owns the ROI file now (ridge fusion reads the same pixels).
    return { success: true, embedding: embeddingResult.embedding, roiUri };
  } catch (error) {
    console.error('Palm bridge failed:', error);
    if (error instanceof Error) {
      console.error('Error message:', error.message);
    }
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Palm bridge failed',
    };
  }
};

