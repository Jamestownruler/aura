/** Web mirror of utils/pinHash.ts's answer normalization (used before hashing). */
export function normalizeRecoveryAnswer(answer: string): string {
  return answer.trim().toLowerCase().replace(/\s+/g, ' ');
}
