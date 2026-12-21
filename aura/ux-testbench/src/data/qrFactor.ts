/**
 * Screen-facing alias for the QR factor service, mirroring the native import
 * path used by BiometricChoiceScreen (`../data/qrFactor`). The implementation
 * lives beside its payload/crypto siblings in features/biometrics/qr.
 */
export { qrFactor } from '../features/biometrics/qr/qrFactor';
export type { QrChallenge, QrEnrolment } from '../features/biometrics/qr/qrFactor';
