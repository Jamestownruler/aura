import { Asset } from 'expo-asset';
import * as FileSystem from 'expo-file-system/legacy';
import * as ImageManipulator from 'expo-image-manipulator';
import { loadTensorflowModel } from 'react-native-fast-tflite';
import { loadImage } from 'react-native-nitro-image';
import { toFileUri } from '../../../utils/fileUri';

export interface FaceEmbeddingResult {
  embedding: number[];
  success: boolean;
  error?: string;
}

/** DetectedFace shape from utils/faceDetectionBridge (normalized [0,1]). */
export interface FaceBox {
  xMin: number;
  yMin: number;
  width: number;
  height: number;
}

/** Square crop expansion around the detected face box. MUST mirror scripts/generate-cropped-face-embeddings.py */
const CROP_EXPAND = 1.35;

class FaceNetService {
  private model: any = null;
  private isInitialized = false;
  private readonly MODEL_INPUT_SIZE = 160; // FaceNet standard
  private readonly EMBEDDING_DIM = 128; // FaceNet 128-dim (actual model dimension)

  async initialize(): Promise<void> {
    if (this.isInitialized) return;

    try {
      console.log('Initializing FaceNet service with react-native-fast-tflite...');

      console.log('Loading FaceNet TFLite model...');

      // expo-asset resolves the Metro asset and, on Android release builds,
      // copies embedded (android_asset/android_res) models to a real cache
      // file that java.net.URL can read.
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- require() is required for Metro asset module resolution
      const assetModule = require('../../../../assets/facenet.tflite');
      const asset = Asset.fromModule(assetModule);

      console.log('Asset resolved:', asset.uri);

      if (!asset.downloaded) {
        console.log('Downloading asset...');
        await asset.downloadAsync();
        console.log('Asset downloaded:', asset.localUri);
      }

      const modelUri = asset.localUri || asset.uri;
      console.log('Loading model from URI:', modelUri);

      const modelResult = await loadTensorflowModel({ url: modelUri } as any, []);

      if (!modelResult) {
        throw new Error('Failed to load FaceNet model - returned undefined');
      }
      
      this.model = modelResult;
      console.log('FaceNet model loaded successfully, checking run method...');
      
      // Verify model has run method
      if (typeof this.model.run !== 'function') {
        throw new Error('FaceNet model does not have run method');
      }

      console.log('FaceNet model loaded successfully');
      this.isInitialized = true;
    } catch (error) {
      console.error('FaceNet initialization failed:', error);
      console.error('Error type:', error?.constructor?.name);
      console.error('Error message:', (error as any)?.message);
      throw new Error(`Failed to initialize FaceNet model: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  public async initializeWithRetry(maxRetries: number = 3): Promise<void> {
    for (let i = 0; i < maxRetries; i++) {
      try {
        await this.initialize();
        return;
      } catch (error) {
        console.error(`Initialization attempt ${i + 1} failed:`, error);
        if (i === maxRetries - 1) throw error;
        await new Promise(resolve => setTimeout(resolve, 1000 * (i + 1)));
      }
    }
  }

  private async withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Operation timed out after ${timeoutMs}ms`)), timeoutMs);
    });
    return Promise.race([promise, timeout]).finally(() => {
      if (timer !== undefined) clearTimeout(timer);
    });
  }

  async extractEmbeddingFromFile(fileUri: string): Promise<FaceEmbeddingResult> {
    if (!this.isInitialized) {
      await this.initializeWithRetry(2);
    }

    try {
      const sourceUri = this.getValidUri(fileUri);
      if (!sourceUri) {
        throw new Error('A valid image file URI is required.');
      }

      const embedding = await this.withTimeout(
        this.extractEmbeddingFromUri(sourceUri),
        30000 // 30 second timeout for embedding extraction
      );
      return { embedding, success: true };
    } catch (error) {
      console.error('Failed to extract face embedding from file:', error);
      return {
        embedding: [],
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error during face embedding extraction',
      };
    }
  }

  /**
   * Detect->crop->embed path used for verification. Crops a square region
   * around the detected face box (side = 1.35 * max(boxW, boxH), clamped),
   * stretches it to 160x160, then runs FaceNet. This MUST mirror
   * scripts/generate-cropped-face-embeddings.py — gallery embeddings are
   * produced through the identical geometry.
   */
  async extractCroppedFaceEmbeddingFromFile(
    fileUri: string,
    face: FaceBox,
    imageWidth: number,
    imageHeight: number
  ): Promise<FaceEmbeddingResult> {
    if (!this.isInitialized) {
      await this.initializeWithRetry(2);
    }

    try {
      const sourceUri = this.getValidUri(fileUri);
      if (!sourceUri) {
        throw new Error('A valid image file URI is required.');
      }
      if (!(imageWidth > 0 && imageHeight > 0)) {
        throw new Error('Valid image dimensions are required.');
      }

      const cx = (face.xMin + face.width / 2) * imageWidth;
      const cy = (face.yMin + face.height / 2) * imageHeight;
      const sideFloat = CROP_EXPAND * Math.max(face.width * imageWidth, face.height * imageHeight);

      const maxLeft = Math.max(imageWidth - sideFloat, 0);
      const maxTop = Math.max(imageHeight - sideFloat, 0);
      const left = Math.min(Math.max(cx - sideFloat / 2, 0), maxLeft);
      const top = Math.min(Math.max(cy - sideFloat / 2, 0), maxTop);
      let originX = Math.round(left);
      let originY = Math.round(top);
      let side = Math.round(sideFloat);
      side = Math.max(8, Math.min(side, imageWidth - originX, imageHeight - originY));

      const manipulated = await ImageManipulator.manipulateAsync(
        toFileUri(sourceUri),
        [
          { crop: { originX, originY, width: side, height: side } },
          { resize: { width: this.MODEL_INPUT_SIZE, height: this.MODEL_INPUT_SIZE } },
        ],
        { compress: 0, format: ImageManipulator.SaveFormat.PNG }
      );

      const processedUri = this.getValidUri(manipulated?.uri, (manipulated as any)?.localUri);
      if (!processedUri) {
        throw new Error('Image manipulation did not return a valid file URI.');
      }

      try {
        // P3 ensemble (facenet-rehab.md): 3 luma-shifted views averaged in
        // embedding space — smooths venue lighting like the palm ensemble.
        // NOTE (fix-plan.md P1.8): gallery templates in
        // betelgeuse-face-embeddings.json are SINGLE-view (see
        // scripts/generate-cropped-face-embeddings.py embed_roi); only live
        // queries are ensembled. Both sides share geometry + (px-127.5)/127.5
        // + L2 norm, so cosine stays well-defined; the shipped 0.75 bar is
        // relaxed below the single-view-calibrated 0.78, absorbing the shift.
        // Confirm on live logcat before narrowing.
        const embedding = await this.withTimeout(
          this.processImageThroughModelEnsemble(processedUri),
          30000
        );
        const magnitude = Math.sqrt(embedding.reduce((sum, val) => sum + val * val, 0));
        const normalizedEmbedding = magnitude > 0 ? embedding.map((val) => val / magnitude) : embedding;
        return { embedding: normalizedEmbedding, success: true };
      } finally {
        await this.cleanupFiles([processedUri]);
      }
    } catch (error) {
      console.error('Failed to extract cropped-face embedding:', error);
      return {
        embedding: [],
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error during face embedding extraction',
      };
    }
  }

  private async extractEmbeddingFromUri(sourceUri: string): Promise<number[]> {
    const normalizedUri = sourceUri.startsWith('file://') ? sourceUri : sourceUri;

    // Resize to FaceNet input size (160x160)
    const manipulatedImage = await ImageManipulator.manipulateAsync(
        toFileUri(normalizedUri),
      [{ resize: { width: this.MODEL_INPUT_SIZE, height: this.MODEL_INPUT_SIZE } }],
      { compress: 0, format: ImageManipulator.SaveFormat.PNG }
    );

    const processedUri = this.getValidUri(
      manipulatedImage?.uri,
      (manipulatedImage as any)?.localUri,
      normalizedUri
    );

    if (!processedUri) {
      throw new Error('Image manipulation did not return a valid file URI.');
    }

    const embedding = await this.processImageThroughModel(processedUri);

    if (!Array.isArray(embedding) || embedding.length !== this.EMBEDDING_DIM) {
      throw new Error(`Model returned invalid embedding length: ${embedding.length}, expected ${this.EMBEDDING_DIM}`);
    }

    // L2 normalize the embedding to match stored embeddings
    const magnitude = Math.sqrt(embedding.reduce((sum, val) => sum + val * val, 0));
    const normalizedEmbedding = magnitude > 0 ? embedding.map(val => val / magnitude) : embedding;

    // Clean up temporary files
    await this.cleanupFiles([processedUri]);

    return normalizedEmbedding;
  }

  private async processImageThroughModel(imageUri: string): Promise<number[]> {
    try {
      if (!this.model) {
        throw new Error('FaceNet model not initialized. Call initialize() first.');
      }

      // Load image using react-native-nitro-image ({ filePath } source; bare
      // strings are not a valid AsyncImageSource)
      console.log('Loading image with nitro-image...');
      const image = await loadImage({ filePath: imageUri });

      if (!image || !image.width || !image.height) {
        throw new Error('Failed to load image with nitro-image - image is null or missing dimensions');
      }

      console.log(`Image loaded: ${image.width}x${image.height}`);

      // Get pixel data via the HybridObject API
      const raw = await image.toRawPixelDataAsync();
      const pixels = new Uint8Array(raw.buffer);
      const width = raw.width;
      const height = raw.height;
      const pixelFormat: string | undefined = raw.pixelFormat;

      if (!pixels || pixels.length === 0) {
        throw new Error('Failed to get pixel data from image');
      }

      if (width !== this.MODEL_INPUT_SIZE || height !== this.MODEL_INPUT_SIZE) {
        throw new Error(`Unexpected model input image size: ${width}x${height}, expected ${this.MODEL_INPUT_SIZE}x${this.MODEL_INPUT_SIZE}`);
      }

      const bytesPerPixel = this.getBytesPerPixel(pixelFormat);
      const expectedSize = width * height * bytesPerPixel;

      if (pixels.length !== expectedSize) {
        console.warn(`Pixel size mismatch: expected ${expectedSize}, got ${pixels.length}`);
      }

      // Prepare input buffer for FaceNet (160x160x3, RGB, normalized to [0,1])
      const inputSize = this.MODEL_INPUT_SIZE * this.MODEL_INPUT_SIZE * 3;
      const inputData = new Float32Array(inputSize);

      // Convert pixels to normalized RGB
      // MUST match scripts/generate-facenet512-embeddings.py preprocess_image():
      // FaceNet standard [-1, 1] via (pixel - 127.5) / 127.5
      for (let i = 0; i < this.MODEL_INPUT_SIZE * this.MODEL_INPUT_SIZE; i++) {
        const srcIdx = i * bytesPerPixel;
        const dstIdx = i * 3;

        if (srcIdx + 2 < pixels.length) {
          const [r, g, b] = this.getRgbFromPixel(pixels, srcIdx, pixelFormat);

          inputData[dstIdx] = (r - 127.5) / 127.5;
          inputData[dstIdx + 1] = (g - 127.5) / 127.5;
          inputData[dstIdx + 2] = (b - 127.5) / 127.5;
        }
      }

      console.log('Running model inference...');
      // fast-tflite expects ArrayBuffer[] inputs (not TypedArrays)
      const output = await this.model.run([inputData.buffer]);

      if (!output || !Array.isArray(output) || output.length === 0) {
        throw new Error('Model inference returned invalid output');
      }

      // run() resolves ArrayBuffer[]; wrap the first output buffer
      const embeddingData = new Float32Array(output[0]);

      if (!embeddingData || embeddingData.length !== this.EMBEDDING_DIM) {
        throw new Error(`Model output dimension mismatch: ${embeddingData?.length || 0} vs ${this.EMBEDDING_DIM}`);
      }

      // Convert to array
      const embedding = Array.from(embeddingData) as number[];
      console.log('Embedding extracted successfully');
      return embedding;
    } catch (error) {
      console.error('Error processing image through model:', error);
      throw new Error(`Model inference failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  /**
   * P3 (facenet-rehab.md): 3-view luma ensemble. Loads the cropped PNG once
   * and runs FaceNet over base/+luma/-luma inputs, averaging in embedding
   * space before L2. Mirrors palmNetService.extractEnsembleEmbedding.
   */
  private async processImageThroughModelEnsemble(imageUri: string): Promise<number[]> {
    if (!this.model) {
      throw new Error('FaceNet model not initialized. Call initialize() first.');
    }
    const image = await loadImage({ filePath: imageUri });
    if (!image || !image.width || !image.height) {
      throw new Error('Failed to load face crop image');
    }
    const raw = await image.toRawPixelDataAsync();
    const pixels = new Uint8Array(raw.buffer);
    if (raw.width !== this.MODEL_INPUT_SIZE || raw.height !== this.MODEL_INPUT_SIZE) {
      throw new Error(`Unexpected face crop size: ${raw.width}x${raw.height}`);
    }
    const variants = [0, 12, -12];
    const embs: number[][] = [];
    for (const delta of variants) {
      const input = this.buildModelInput(pixels, raw.pixelFormat, delta);
      const output = await this.model.run([input.buffer]);
      if (!output || !Array.isArray(output) || output.length === 0) {
        throw new Error('FaceNet inference returned invalid output');
      }
      const emb = new Float32Array(output[0]);
      if (emb.length !== this.EMBEDDING_DIM) {
        throw new Error(`FaceNet output dimension mismatch: ${emb.length}`);
      }
      embs.push(Array.from(emb));
    }
    const avg = new Array<number>(this.EMBEDDING_DIM).fill(0);
    for (const e of embs) {
      for (let i = 0; i < this.EMBEDDING_DIM; i++) avg[i] += e[i] / embs.length;
    }
    const mag = Math.sqrt(avg.reduce((s2, v) => s2 + v * v, 0));
    return mag > 0 ? avg.map((v) => v / mag) : avg;
  }

  /** FaceNet input builder with optional luma shift (P3 ensemble views). */
  private buildModelInput(pixels: Uint8Array, pixelFormat: string | undefined, lumaDelta = 0): Float32Array {
    const bytesPerPixel = this.getBytesPerPixel(pixelFormat);
    const inputData = new Float32Array(this.MODEL_INPUT_SIZE * this.MODEL_INPUT_SIZE * 3);
    for (let i = 0; i < this.MODEL_INPUT_SIZE * this.MODEL_INPUT_SIZE; i++) {
      const srcIdx = i * bytesPerPixel;
      if (srcIdx + 2 >= pixels.length) break;
      const [r, g, b] = this.getRgbFromPixel(pixels, srcIdx, pixelFormat);
      inputData[i * 3] = (Math.min(255, Math.max(0, r + lumaDelta)) - 127.5) / 127.5;
      inputData[i * 3 + 1] = (Math.min(255, Math.max(0, g + lumaDelta)) - 127.5) / 127.5;
      inputData[i * 3 + 2] = (Math.min(255, Math.max(0, b + lumaDelta)) - 127.5) / 127.5;
    }
    return inputData;
  }

  private getBytesPerPixel(pixelFormat: string | undefined): number {
    switch (pixelFormat) {
      case 'RGB':
      case 'BGR':
        return 3;
      case 'RGBA':
      case 'RGBX':
      case 'BGRA':
      case 'BGRX':
      case 'ARGB':
      case 'ABGR':
      case 'XRGB':
      case 'XBGR':
        return 4;
      default:
        return 4;
    }
  }

  private getRgbFromPixel(pixels: Uint8Array, idx: number, pixelFormat: string | undefined): [number, number, number] {
    // FaceNet expects RGB input (not BGR like AdaFace)
    switch (pixelFormat) {
      case 'RGB':
      case 'RGBX':
      case 'RGBA':
        return [pixels[idx], pixels[idx + 1], pixels[idx + 2]];
      case 'BGR':
      case 'BGRX':
      case 'BGRA':
        return [pixels[idx + 2], pixels[idx + 1], pixels[idx]]; // BGR to RGB
      case 'ARGB':
      case 'XRGB':
        return [pixels[idx + 1], pixels[idx + 2], pixels[idx + 3]]; // ARGB to RGB
      case 'ABGR':
      case 'XBGR':
        return [pixels[idx + 3], pixels[idx + 2], pixels[idx + 1]]; // ABGR to RGB
      default:
        return [pixels[idx], pixels[idx + 1], pixels[idx + 2]]; // Default to RGB
    }
  }

  private getValidUri(...candidates: (string | undefined | null)[]): string | null {
    for (const candidate of candidates) {
      if (typeof candidate === 'string' && candidate.trim().length > 0) {
        return candidate.trim();
      }
    }
    return null;
  }

  private async cleanupFiles(filePaths: string[]) {
    for (const filePath of filePaths) {
      try {
        if (!filePath) continue;
        if (filePath.startsWith('content://') || filePath.includes('VisionCamera_')) {
          continue;
        }
        await FileSystem.deleteAsync(toFileUri(filePath), { idempotent: true });
      } catch (err) {
        console.warn('Could not delete temporary file (ignored):', filePath, err);
      }
    }
  }

  async cleanup(): Promise<void> {
    // React Native Fast TFLite doesn't require explicit model disposal
    // The native library handles memory management
    this.model = null;
    this.isInitialized = false;
  }
}

// Singleton instance
let faceNetServiceInstance: FaceNetService | null = null;

export const getFaceNetService = (): FaceNetService => {
  if (!faceNetServiceInstance) {
    faceNetServiceInstance = new FaceNetService();
  }
  return faceNetServiceInstance;
};

export const cleanupFaceNetService = async (): Promise<void> => {
  if (faceNetServiceInstance) {
    await faceNetServiceInstance.cleanup();
    faceNetServiceInstance = null;
  }
};

export const initializeFaceNetServiceWithRetry = async (maxRetries: number = 3): Promise<void> => {
  const service = getFaceNetService();
  await service.initializeWithRetry(maxRetries);
};
