/**
 * Minimal typings for the `qrcode` package's matrix API. The bench only calls
 * QRCode.create(); everything else the package offers (canvas, terminal
 * renderers) pulls in node-only modules we do not want in the web bundle.
 */
declare module 'qrcode' {
  export interface QrModuleMatrix {
    size: number;
    data: Uint8Array;
  }

  export interface QrCode {
    modules: QrModuleMatrix;
    version: number;
    maskPattern: number;
  }

  export interface QrCreateOptions {
    version?: number;
    errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H';
    maskPattern?: number;
  }

  export function create(text: string, options?: QrCreateOptions): QrCode;

  const QRCode: { create: typeof create };
  export default QRCode;
}
