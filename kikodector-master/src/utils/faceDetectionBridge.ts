import * as FileSystem from 'expo-file-system/legacy';
import { NativeModules } from 'react-native';
import { toFileUri } from './fileUri';

const { FaceDetectionModule } = NativeModules;

export interface DetectedFace {
  /** Normalized [0,1] bounding box, relative to the captured image. */
  xMin: number;
  yMin: number;
  width: number;
  height: number;
  score: number;
}

export interface FaceDetectionBridgeResult {
  success: boolean;
  faces?: DetectedFace[];
  imageWidth?: number;
  imageHeight?: number;
  error?: string;
}

/**
 * Detect faces in an image via the native MediaPipe FaceDetector module.
 * Resolves successfully even with zero faces — the caller (goldilocks
 * policy) decides what "not good enough" means.
 */
export const detectFacesInImage = async (imageUri: string): Promise<FaceDetectionBridgeResult> => {
  try {
    if (!FaceDetectionModule?.detect) {
      console.error('FaceDetectionModule not available - module not loaded');
      return { success: false, error: 'Face detection native module unavailable' };
    }

    const base64 = await FileSystem.readAsStringAsync(toFileUri(imageUri), {
      encoding: FileSystem.EncodingType.Base64,
    });

    const result = await FaceDetectionModule.detect(base64);
    console.log('FaceDetectionModule result:', result);

    if (!result || !Array.isArray(result.faces)) {
      return { success: false, error: 'Invalid face detection result' };
    }

    return {
      success: true,
      faces: result.faces,
      imageWidth: result.imageWidth,
      imageHeight: result.imageHeight,
    };
  } catch (error) {
    console.error('Face detection bridge failed:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Face detection bridge failed',
    };
  }
};
