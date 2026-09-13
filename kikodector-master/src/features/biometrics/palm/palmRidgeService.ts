import { getPalmNetService } from './palmNetService';
import { extractRidgeCode, extractRidgeView, rgbaToPngDataUri, RIDGE_CODE_LEN } from './palmRidge';

/**
 * PalmNet 1.7-2 ridge service. Extracts the CompCode from the SAME 160x160
 * ROI file the PalmNet embedding consumed (one native decode, two consumers),
 * so the live code is directly comparable to the Python-generated templates in
 * assets/betelgeuse-palm-ridge-codes-v1.json (parity-gated — see
 * scripts/palm-ridge-parity.mjs and docs/palm-v2-eval/ridge-fusion-report.txt).
 *
 * Every failure path returns null: a ridge problem must degrade to plain 1.7
 * behavior, never break a check-in.
 */
class PalmRidgeService {
  /** 6400-byte CompCode from an ROI file, or null on any failure. */
  async extractRidgeCodeFromFile(fileUri: string): Promise<Uint8Array | null> {
    try {
      const { rgb } = await getPalmNetService().loadRoiRgb(fileUri);
      const code = extractRidgeCode(rgb);
      return code.length === RIDGE_CODE_LEN ? code : null;
    } catch (error) {
      console.warn('Ridge code extraction failed:', error);
      return null;
    }
  }

  /** Code + green overlay (data-URI PNG) for the on-screen debug view. */
  async extractRidgeViewFromFile(
    fileUri: string
  ): Promise<{ code: Uint8Array; overlayDataUri: string } | null> {
    try {
      const { rgb } = await getPalmNetService().loadRoiRgb(fileUri);
      const view = extractRidgeView(rgb);
      if (view.code.length !== RIDGE_CODE_LEN) return null;
      return {
        code: view.code,
        overlayDataUri: rgbaToPngDataUri(view.rgba, 80, 80),
      };
    } catch (error) {
      console.warn('Ridge view extraction failed:', error);
      return null;
    }
  }
}

let instance: PalmRidgeService | null = null;

export const getPalmRidgeService = (): PalmRidgeService => {
  if (!instance) {
    instance = new PalmRidgeService();
  }
  return instance;
};
