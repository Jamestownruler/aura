// Global type definitions for AURA attendance system

export interface Student {
  id?: string; // Optional for compatibility with LocalStudent
  lrn: string;
  name: string;
  gender: 'M' | 'F';
  faceEmbedding: number[];
  palmTemplate?: number[] | { ratios: number[] };
}

export interface AttendanceRecord {
  id: string;
  studentId: string;
  studentName: string;
  timestamp: string;
  status: 'ON TIME' | 'LATE';
  method: 'face' | 'palm' | 'dual';
  confidence: number;
}

export type BiometricStatus = 'idle' | 'detecting' | 'processing' | 'matched' | 'failed';

export interface FaceRecognitionState {
  status: BiometricStatus;
  confidence: number;
  matchedStudent: Student | null;
  error: string | null;
}

export interface PalmRecognitionState {
  status: BiometricStatus;
  confidence: number;
  matchedStudent: Student | null;
  error: string | null;
}

export interface BiometricDecision {
  status: 'VERIFIED' | 'PENDING' | 'REJECTED';
  confidence: number;
  reason: string;
  faceConfidence: number;
  palmConfidence: number;
}