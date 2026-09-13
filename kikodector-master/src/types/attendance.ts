export type Mode = "regular" | "testing";
export type Biometric = "face" | "palm";
export type Screen = "select" | "home" | "biometric" | "capture" | "success" | "error" | "export" | "settings";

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
  faceEmbedding?: number[];
  palmTemplate?: number[] | { ratios: number[] };
}

export interface CheckIn extends Student {
  time: string;
  biometric: Biometric;
  timestamp?: string; // ISO format for storage
  confidence?: number;
  verified?: boolean;
}