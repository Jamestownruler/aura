import { Asset } from 'expo-asset';
import { loadTensorflowModel } from 'react-native-fast-tflite';
import { loadImage } from 'react-native-nitro-image';

export interface PalmEmbeddingResult {
  embedding: number[];
  success: boolean;
  error?: string;
  /** Measured quality (present on the lenient path even when the gate fires). */
  quality?: PalmQuality;
  /** What the standard gate would have said (null = would pass). */
  gateWouldReject?: string | null;
}

const EMBEDDING_DIM = 128;
const INPUT_SIZE = 160;

/**
 * V2 swap point (Phase 2/3 of docs/palm-v2-plan.md): PASSED by V1.5 —
 * `assets/palmnet-v1_7.tflite` (smallcnn + ArcFace, fixed-ROI eval TAR 99.8% /
 * FAR 0.1% / top-1 99.4%). V1.5 file kept for one-line rollback.
 */
const MODEL_ASSET = require('../../../../assets/palmnet-v1_7.tflite');

/** Set true ONLY after a retrain that included this norm (else train-serve skew). */
const USE_CONTRAST_NORM = false;

export interface PalmQuality {
  sharp: number;
  luma: number;
  clipHiPct: number;
  contrast: number;
}

export const PALM_QUALITY_FLOOR = {
  sharp: 10.0,
  lumaMax: 235.0,
  clipHiMax: 15.0,
  // Relaxed 8.0 -> 5.0 on 2026-09-07: live front-camera genuine scored
  // 0.6302 (MATCH) at contrast 9 — relaxed floor stops bouncing real students.
  // Still blocks truly flat frames; re-tighten only with live-score evidence.
  contrastMin: 5.0,
} as const;

export function assessPalmQualityFromGray(
  gray: Float32Array | number[],
  width: number,
  height: number,
): PalmQuality {
  const n = width * height;
  let sum = 0;
  let sumSq = 0;
  let clipHi = 0;
  for (let i = 0; i < n; i++) {
    const v = (gray as ArrayLike<number>)[i];
    sum += v;
    sumSq += v * v;
    if (v > 245) clipHi++;
  }
  const mean = n > 0 ? sum / n : 0;
  const variance = n > 0 ? Math.max(0, sumSq / n - mean * mean) : 0;
  // Laplacian variance on a 40x40 downsample as blur proxy (cheap, no native dep).
  const DW = 40;
  const DH = 40;
  const small = new Float32Array(DW * DH);
  for (let y = 0; y < DH; y++) {
    for (let x = 0; x < DW; x++) {
      const sx = Math.min(width - 1, Math.floor(((x + 0.5) / DW) * width));
      const sy = Math.min(height - 1, Math.floor(((y + 0.5) / DH) * height));
      small[y * DW + x] = (gray as ArrayLike<number>)[sy * width + sx];
    }
  }
  let lapSum = 0;
  let lapSumSq = 0;
  let lapN = 0;
  for (let y = 1; y < DH - 1; y++) {
    for (let x = 1; x < DW - 1; x++) {
      const c = small[y * DW + x];
      const lap = small[(y - 1) * DW + x] + small[(y + 1) * DW + x]
        + small[y * DW + x - 1] + small[y * DW + x + 1] - 4 * c;
      lapSum += lap;
      lapSumSq += lap * lap;
      lapN++;
    }
  }
  const lapMean = lapN > 0 ? lapSum / lapN : 0;
  const sharp = lapN > 0 ? Math.max(0, lapSumSq / lapN - lapMean * lapMean) : 0;
  return {
    sharp,
    luma: mean,
    clipHiPct: n > 0 ? (clipHi / n) * 100 : 0,
    contrast: Math.sqrt(variance),
  };
}

export function qualityRejectReason(q: PalmQuality): string | null {
  if (q.sharp < PALM_QUALITY_FLOOR.sharp) return 'blurry — hold steady';
  if (q.luma > PALM_QUALITY_FLOOR.lumaMax || q.clipHiPct > PALM_QUALITY_FLOOR.clipHiMax) {
    return 'glare — reduce flash / angle';
  }
  if (q.contrast < PALM_QUALITY_FLOOR.contrastMin) return 'flat light — add light, avoid wash';
  return null;
}

/**
 * PalmNet inference service. The trained model expects the same input
 * contract as FaceNet (160x160 RGB, (px-127.5)/127.5) but produces
 * embeddings that discriminate PALM texture — trained specifically for
 * this class via scripts/train-palmnet.py.
 */
class PalmNetService {
  private model: any = null;
  private isInitialized = false;

  async initialize(): Promise<void> {
    if (this.isInitialized) return;

    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- require() is required for Metro asset module resolution
      const assetModule = MODEL_ASSET;
      const asset = Asset.fromModule(assetModule);

      if (!asset.downloaded) {
        await asset.downloadAsync();
      }

      const modelUri = asset.localUri || asset.uri;
      const modelResult = await loadTensorflowModel({ url: modelUri } as any, []);

      if (!modelResult || typeof modelResult.run !== 'function') {
        throw new Error('Failed to load PalmNet model');
      }

      this.model = modelResult;
      this.isInitialized = true;
    } catch (error) {
      throw new Error(
        `Failed to initialize PalmNet model: ${error instanceof Error ? error.message : 'Unknown error'}`
      );
    }
  }

  async initializeWithRetry(maxRetries: number = 3): Promise<void> {
    for (let i = 0; i < maxRetries; i++) {
      try {
        await this.initialize();
        return;
      } catch (error) {
        console.error(`PalmNet initialization attempt ${i + 1} failed:`, error);
        if (i === maxRetries - 1) throw error;
        await new Promise((resolve) => setTimeout(resolve, 1000 * (i + 1)));
      }
    }
  }

  /**
   * Extract a PalmNet embedding from an aligned palm ROI image file.
   * The ROI must already be 160x160 (produced natively by
   * PalmRecognitionModule.extractPalmRoi).
   *
   * Squeeze (no retrain): quality gate runs BEFORE inference so blur/glare
   * returns a guidance error instead of a low score that burns a check-in.
   * Contract unchanged: per-channel mean-sub /127.5 mirrors
   * scripts/train-palmnet.py:177-183. USE_CONTRAST_NORM stays false until v2.
   */
  async extractEmbeddingFromFile(fileUri: string): Promise<PalmEmbeddingResult> {
    if (!this.isInitialized) {
      await this.initializeWithRetry(2);
    }

    try {
      const rgb = await this.loadRoiRgb(fileUri);
      const quality = assessPalmQualityFromGray(rgb.gray, INPUT_SIZE, INPUT_SIZE);
      const reject = qualityRejectReason(quality);
      if (reject) {
        return { embedding: [], success: false, error: `quality: ${reject}` };
      }
      const inputData = this.toModelInput(rgb.rgb);
      const normalized = await this.runEmbedding(inputData);
      return { embedding: normalized, success: true };
    } catch (error) {
      return {
        embedding: [],
        success: false,
        error: error instanceof Error ? error.message : 'Unknown PalmNet error',
      };
    }
  }

  /**
   * Test-time ensemble: 3 views (base, +10 luma, -10 luma) averaged in
   * embedding space, then re-normalized. Smooths sensor noise/wash jitter
   * with no template change and no native dependency. ~3x inference cost.
   */
  async extractEnsembleEmbedding(fileUri: string): Promise<PalmEmbeddingResult> {
    if (!this.isInitialized) {
      await this.initializeWithRetry(2);
    }

    try {
      const rgb = await this.loadRoiRgb(fileUri);
      const quality = assessPalmQualityFromGray(rgb.gray, INPUT_SIZE, INPUT_SIZE);
      const reject = qualityRejectReason(quality);
      if (reject) {
        return { embedding: [], success: false, error: `quality: ${reject}` };
      }
      const variants = [0, 10, -10];
      const embs: number[][] = [];
      for (const delta of variants) {
        const shifted = delta === 0 ? rgb.rgb : this.shiftLuma(rgb.rgb, delta);
        embs.push(await this.runEmbedding(this.toModelInput(shifted)));
      }
      const avg = new Array<number>(EMBEDDING_DIM).fill(0);
      for (const e of embs) {
        for (let i = 0; i < EMBEDDING_DIM; i++) avg[i] += e[i] / embs.length;
      }
      const mag = Math.sqrt(avg.reduce((s, v) => s + v * v, 0));
      const normalized = mag > 0 ? avg.map((v) => v / mag) : avg;
      return { embedding: normalized, success: true };
    } catch (error) {
      return {
        embedding: [],
        success: false,
        error: error instanceof Error ? error.message : 'Unknown PalmNet error',
      };
    }
  }

  /**
   * Two-strike companion to extractEnsembleEmbedding: identical 3-view
   * ensemble, but the quality gate is measured, never blocking. The bridge
   * calls this after consecutive guided rejects so a kiosk queue can't stall
   * forever on a dim sensor — the matcher + ridge decide instead. Scores are
   * logged with their quality numbers so floors keep their evidence trail.
   */
  async extractEnsembleEmbeddingLenient(fileUri: string): Promise<PalmEmbeddingResult> {
    if (!this.isInitialized) {
      await this.initializeWithRetry(2);
    }

    try {
      const rgb = await this.loadRoiRgb(fileUri);
      const quality = assessPalmQualityFromGray(rgb.gray, INPUT_SIZE, INPUT_SIZE);
      const gateWouldReject = qualityRejectReason(quality);
      const variants = [0, 10, -10];
      const embs: number[][] = [];
      for (const delta of variants) {
        const shifted = delta === 0 ? rgb.rgb : this.shiftLuma(rgb.rgb, delta);
        embs.push(await this.runEmbedding(this.toModelInput(shifted)));
      }
      const avg = new Array<number>(EMBEDDING_DIM).fill(0);
      for (const e of embs) {
        for (let i = 0; i < EMBEDDING_DIM; i++) avg[i] += e[i] / embs.length;
      }
      const mag = Math.sqrt(avg.reduce((s, v) => s + v * v, 0));
      const normalized = mag > 0 ? avg.map((v) => v / mag) : avg;
      return { embedding: normalized, success: true, quality, gateWouldReject };
    } catch (error) {
      return {
        embedding: [],
        success: false,
        error: error instanceof Error ? error.message : 'Unknown PalmNet error',
      };
    }
  }

  /**
   * Load a 160x160 palm ROI file as {rgb, gray} float arrays. Public since
   * 1.7-2: palmRidgeService reads the SAME ROI pixels for CompCode fusion
   * (one native decode, two consumers).
   */
  async loadRoiRgb(fileUri: string): Promise<{ rgb: Float32Array; gray: Float32Array }> {
    const image = await loadImage({ filePath: fileUri });
    if (!image || !image.width || !image.height) {
      throw new Error('Failed to load palm ROI image');
    }

    const raw = await image.toRawPixelDataAsync();
    const pixels = new Uint8Array(raw.buffer);
    if (raw.width !== INPUT_SIZE || raw.height !== INPUT_SIZE) {
      throw new Error(`Unexpected palm ROI size: ${raw.width}x${raw.height}, expected ${INPUT_SIZE}x${INPUT_SIZE}`);
    }

    const bytesPerPixel = raw.pixelFormat === 'RGB' || raw.pixelFormat === 'BGR' ? 3 : 4;
    const n = INPUT_SIZE * INPUT_SIZE;
    const rgb = new Float32Array(n * 3);
    const gray = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const srcIdx = i * bytesPerPixel;
      const dstIdx = i * 3;
      let r = pixels[srcIdx];
      let g = pixels[srcIdx + 1];
      let b = pixels[srcIdx + 2];
      if (bytesPerPixel === 4 && raw.pixelFormat && raw.pixelFormat.startsWith('B')) {
        r = pixels[srcIdx + 2];
        g = pixels[srcIdx + 1];
        b = pixels[srcIdx];
      } else if (bytesPerPixel === 4 && raw.pixelFormat === 'ARGB') {
        r = pixels[srcIdx + 1];
        g = pixels[srcIdx + 2];
        b = pixels[srcIdx + 3];
      } else if (bytesPerPixel === 4 && raw.pixelFormat && raw.pixelFormat === 'ABGR') {
        // ABGR: byte0=α, byte1=B, byte2=G, byte3=R → r=R, g=G, b=B
        // (fix-plan.md P1.7: G/B were swapped here).
        r = pixels[srcIdx + 3];
        g = pixels[srcIdx + 2];
        b = pixels[srcIdx + 1];
      } else if (bytesPerPixel === 3 && raw.pixelFormat === 'BGR') {
        // Latent-format guard (grill finding A4): BGR 3-byte buffers would
        // silently swap R/B — handle them explicitly.
        r = pixels[srcIdx + 2];
        g = pixels[srcIdx + 1];
        b = pixels[srcIdx];
      } else if (bytesPerPixel === 4 && raw.pixelFormat && raw.pixelFormat === 'XRGB') {
        // XRGB: byte0=X, byte1=R, byte2=G, byte3=B → r=R, g=G, b=B
        r = pixels[srcIdx + 1];
        g = pixels[srcIdx + 2];
        b = pixels[srcIdx + 3];
      } else if (bytesPerPixel === 4 && raw.pixelFormat && raw.pixelFormat === 'XBGR') {
        // XBGR: byte0=X, byte1=B, byte2=G, byte3=R → r=R, g=G, b=B
        r = pixels[srcIdx + 3];
        g = pixels[srcIdx + 2];
        b = pixels[srcIdx + 1];
      }
      rgb[dstIdx] = r;
      rgb[dstIdx + 1] = g;
      rgb[dstIdx + 2] = b;
      gray[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    }
    return { rgb, gray };
  }

  private toModelInput(rgb: Float32Array): Float32Array {
    const n = INPUT_SIZE * INPUT_SIZE;
    const inputData = new Float32Array(rgb);
    if (USE_CONTRAST_NORM) {
      // Reserved for v2 retrain only. Do NOT enable on v1 weights.
      for (let i = 0; i < n; i++) {
        const r = inputData[i * 3];
        const g = inputData[i * 3 + 1];
        const b = inputData[i * 3 + 2];
        const luma = 0.299 * r + 0.587 * g + 0.114 * b;
        const stretch = luma > 0 ? Math.min(1.25, Math.max(0.8, 128 / luma)) : 1;
        inputData[i * 3] = Math.min(255, Math.max(0, r * stretch));
        inputData[i * 3 + 1] = Math.min(255, Math.max(0, g * stretch));
        inputData[i * 3 + 2] = Math.min(255, Math.max(0, b * stretch));
      }
    }
    // Color-constancy preprocessing (identical invariant to training —
    // scripts/train-palmnet.py): raw channel values first, per-channel
    // mean subtraction applied below kills camera white-balance casts.
    let sumR = 0, sumG = 0, sumB = 0;
    for (let i = 0; i < n; i++) {
      sumR += inputData[i * 3];
      sumG += inputData[i * 3 + 1];
      sumB += inputData[i * 3 + 2];
    }
    const mR = sumR / n, mG = sumG / n, mB = sumB / n;
    for (let i = 0; i < n; i++) {
      inputData[i * 3] = (inputData[i * 3] - mR) / 127.5;
      inputData[i * 3 + 1] = (inputData[i * 3 + 1] - mG) / 127.5;
      inputData[i * 3 + 2] = (inputData[i * 3 + 2] - mB) / 127.5;
    }
    return inputData;
  }

  private shiftLuma(rgb: Float32Array, delta: number): Float32Array {
    const out = new Float32Array(rgb.length);
    for (let i = 0; i < rgb.length; i++) {
      out[i] = Math.min(255, Math.max(0, rgb[i] + delta));
    }
    return out;
  }

  private async runEmbedding(inputData: Float32Array): Promise<number[]> {
    const output = await this.model.run([inputData.buffer]);
    if (!output || !Array.isArray(output) || output.length === 0) {
      throw new Error('PalmNet inference returned invalid output');
    }

    const embeddingData = new Float32Array(output[0]);
    if (embeddingData.length !== EMBEDDING_DIM) {
      throw new Error(`PalmNet output dimension mismatch: ${embeddingData.length} vs ${EMBEDDING_DIM}`);
    }

    // L2 normalize to match stored templates
    const magnitude = Math.sqrt(embeddingData.reduce((sum, val) => sum + val * val, 0));
    return magnitude > 0
      ? Array.from(embeddingData).map((val) => val / magnitude)
      : Array.from(embeddingData);
  }
}

let instance: PalmNetService | null = null;

export const getPalmNetService = (): PalmNetService => {
  if (!instance) {
    instance = new PalmNetService();
  }
  return instance;
};
