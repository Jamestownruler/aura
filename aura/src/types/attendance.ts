export type Mode = "regular" | "testing";
export type Biometric = "face" | "palm";
/**
 * How a learner was verified. Wider than `Biometric` because the QR factor is
 * not a biometric template: it has no embedding and no match bar, so widening
 * `Biometric` would drag `Student.faceEmbedding / palmTemplate` lookups and
 * every `biometric === 'face'` threshold branch along with it. Keep the two
 * apart — `Biometric` means "a template that could be matched", this means
 * "a check-in record".
 *
 * "pin" is the rotating code read off the phone: the same secret as "qr",
 * proven by typing it instead of scanning it.
 */
export type CheckInMethod = Biometric | "qr" | "pin";
export type Screen = "welcome" | "select" | "home" | "biometric" | "capture" | "success" | "error" | "export" | "settings" | "qr" | "qr-enroll" | "pin";

export interface RecognitionResult {
  matched: boolean;
  confidence: number;
  student: Student | null;
  templateAvailable?: boolean;
  /**
   * PalmNet 1.7 three-state verdict (optional, additive): 'match' = accepted;
   * 'not_enrolled' = best score below PALM_UNKNOWN — belongs to nobody in the
   * roster, retrying is pointless; 'no_match' = in between — could be a washed
   * genuine palm, retry is reasonable. Mirrors PalmMatchResult.verdict.
   */
  verdict?: 'match' | 'not_enrolled' | 'no_match';
}

export interface Student {
  name: string;
  id: string;
  lrn?: string;
  initials: string;
  avatar: string;
  avatarText: string;
  gender?: 'M' | 'F';
  /**
   * Template presence travels with the row (see buildRoster). Tri-state:
   * non-empty array = present, empty array = known missing, undefined = unknown.
   * UI code may only claim "no template" for the empty-array case — the
   * matcher's source of truth is enrollmentService.getMatcherCandidates
   * (bundled asset templates ∪ device vaults), because bundled roster rows
   * keep face_vault / palm_vault NULL in SQLite.
   */
  faceEmbedding?: number[];
  palmTemplate?: number[] | { ratios: number[] };
}

export interface CheckIn extends Student {
  time: string;
  biometric: CheckInMethod;
  timestamp?: string; // ISO format for storage
  confidence?: number;
  verified?: boolean;
}