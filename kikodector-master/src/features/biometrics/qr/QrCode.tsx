import QRCode from 'react-native-qrcode-svg';

export interface QrCodeViewProps {
  /** A validated `aura://…` payload. Never pass raw user input. */
  value: string;
  /** Whole-component size in px. Too small and the phone's decoder drops it. */
  size?: number;
  ecl?: 'L' | 'M' | 'Q' | 'H';
  onError?: (error: unknown) => void;
}

/**
 * Render a QR payload for the phone to scan (AuRA-QR/PWA-PLAN.md step 6c).
 *
 * DENSITY IS THE WHOLE GAME — same rule as the phone's qr-render.js. The phone
 * binarises the camera frame, so what matters is contrast and quiet zone, not
 * prettiness:
 *   - PURE black on PURE white. Never tint or theme this: a coloured or
 *     low-contrast code renders, looks fine on the tablet, and fails to scan.
 *   - A full quiet zone on every side (the library's `quietZone`). The phone
 *     needs the margin to locate the finder patterns.
 *   - ECC M by default — ample for a clean screen-to-camera read and it keeps
 *     the module count (and thus the per-module size) reasonable for the
 *     payload lengths here.
 *
 * The payload is trusted by construction: callers pass the output of
 * qrFactorService.enrol()/challenge(), both of which build it through
 * qrPayloads.ts. `onError` is surfaced rather than swallowed so a payload that
 * somehow fails to encode shows a message instead of a blank square.
 */
export function QrCodeView({ value, size = 260, ecl = 'M', onError }: QrCodeViewProps) {
  return (
    <QRCode
      value={value}
      size={size}
      ecl={ecl}
      color="#000000"
      backgroundColor="#ffffff"
      quietZone={16}
      onError={onError}
    />
  );
}
