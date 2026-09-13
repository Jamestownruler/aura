import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import { BiometricDecision, FaceRecognitionState, PalmRecognitionState, Student } from '../../types';

interface BiometricState {
  faceRecognition: FaceRecognitionState;
  palmRecognition: PalmRecognitionState;
  modelSession: any; // TensorFlow.js model
  cameraRef: any; // Camera reference
  currentDecision: BiometricDecision | null;
}

const initialState: BiometricState = {
  faceRecognition: {
    status: 'idle',
    confidence: 0,
    matchedStudent: null,
    error: null,
  },
  palmRecognition: {
    status: 'idle',
    confidence: 0,
    matchedStudent: null,
    error: null,
  },
  modelSession: null,
  cameraRef: null,
  currentDecision: null,
};

const biometricSlice = createSlice({
  name: 'biometric',
  initialState,
  reducers: {
    setFaceStatus: (state, action: PayloadAction<FaceRecognitionState['status']>) => {
      state.faceRecognition.status = action.payload;
    },
    setFaceMatch: (state, action: PayloadAction<{ student: Student; confidence: number }>) => {
      state.faceRecognition.matchedStudent = action.payload.student;
      state.faceRecognition.confidence = action.payload.confidence;
      state.faceRecognition.status = 'matched';
      state.faceRecognition.error = null;
    },
    setFaceError: (state, action: PayloadAction<string>) => {
      state.faceRecognition.error = action.payload;
      state.faceRecognition.status = 'failed';
    },
    resetFace: (state) => {
      state.faceRecognition = {
        status: 'idle',
        confidence: 0,
        matchedStudent: null,
        error: null,
      };
    },
    setPalmStatus: (state, action: PayloadAction<PalmRecognitionState['status']>) => {
      state.palmRecognition.status = action.payload;
    },
    setPalmMatch: (state, action: PayloadAction<{ student: Student; confidence: number }>) => {
      state.palmRecognition.matchedStudent = action.payload.student;
      state.palmRecognition.confidence = action.payload.confidence;
      state.palmRecognition.status = 'matched';
      state.palmRecognition.error = null;
    },
    setPalmError: (state, action: PayloadAction<string>) => {
      state.palmRecognition.error = action.payload;
      state.palmRecognition.status = 'failed';
    },
    resetPalm: (state) => {
      state.palmRecognition = {
        status: 'idle',
        confidence: 0,
        matchedStudent: null,
        error: null,
      };
    },
    setModelSession: (state, action: PayloadAction<any>) => {
      state.modelSession = action.payload;
    },
    setCameraRef: (state, action: PayloadAction<any>) => {
      state.cameraRef = action.payload;
    },
    setBiometricDecision: (state, action: PayloadAction<BiometricDecision>) => {
      state.currentDecision = action.payload;
    },
    resetBiometrics: (state) => {
      state.faceRecognition = {
        status: 'idle',
        confidence: 0,
        matchedStudent: null,
        error: null,
      };
      state.palmRecognition = {
        status: 'idle',
        confidence: 0,
        matchedStudent: null,
        error: null,
      };
      state.currentDecision = null;
    },
  },
});

export const {
  setFaceStatus,
  setFaceMatch,
  setFaceError,
  resetFace,
  setPalmStatus,
  setPalmMatch,
  setPalmError,
  resetPalm,
  setModelSession,
  setCameraRef,
  setBiometricDecision,
  resetBiometrics,
} = biometricSlice.actions;

export default biometricSlice.reducer;