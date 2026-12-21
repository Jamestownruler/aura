import { useEffect, useMemo } from 'react';
import QRCode from 'qrcode';

export interface QrCodeViewProps {
  /** A validated `aura://…` payload. Never pass raw user input. */
  value: string;
  /** Whole-component size in px. Too small and the phone's decoder drops it. */
  size?: number;
  ecl?: 'L' | 'M' | 'Q' | 'H';
  onError?: (error: unknown) => void;
}

/** Standard 4-module quiet zone: the phone needs the margin to find the code. */
const QUIET_MODULES = 4;

/**
 * Render a QR payload for the phone to scan.
 *
 * Browser port of src/features/biometrics/qr/QrCode.tsx (react-native-qrcode-svg
 * becomes the `qrcode` matrix + an inline SVG).
 *
 * DENSITY IS THE WHOLE GAME: the phone binarises the camera frame, so what
 * matters is contrast and quiet zone, not prettiness.
 *   - PURE black on PURE white. Never tint or theme this.
 *   - A full quiet zone on every side.
 *   - ECC M by default: ample for a clean screen-to-camera read and keeps the
 *     module count reasonable for the payload lengths here.
 *
 * The payload is trusted by construction: callers pass the output of
 * qrFactor.enrol()/challenge(), both of which build it through qrPayloads.ts.
 * `onError` is surfaced rather than swallowed so a payload that fails to
 * encode shows a message instead of a blank square.
 */
export function QrCodeView({ value, size = 260, ecl = 'M', onError }: QrCodeViewProps) {
  const result = useMemo(() => {
    try {
      return { code: QRCode.create(value, { errorCorrectionLevel: ecl }) };
    } catch (error) {
      return { error };
    }
  }, [value, ecl]);

  useEffect(() => {
    if ('error' in result) onError?.(result.error);
  }, [result, onError]);

  if ('error' in result) return null;

  const { size: count, data } = result.code.modules;
  const total = count + QUIET_MODULES * 2;
  const cells: number[] = [];
  for (let index = 0; index < data.length; index++) {
    if (data[index]) cells.push(index);
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${total} ${total}`}
      role="img"
      aria-label="QR code"
      shapeRendering="crispEdges"
      style={{ display: 'block', background: '#ffffff' }}
    >
      <rect width={total} height={total} fill="#ffffff" />
      <g fill="#000000">
        {cells.map((index) => {
          const x = (index % count) + QUIET_MODULES;
          const y = Math.floor(index / count) + QUIET_MODULES;
          return <rect key={index} x={x} y={y} width="1" height="1" />;
        })}
      </g>
    </svg>
  );
}
