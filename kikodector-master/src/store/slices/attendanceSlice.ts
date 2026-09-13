import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import { AttendanceRecord } from '../../types';

interface AttendanceState {
  records: AttendanceRecord[];
  currentSession: string | null;
  status: 'idle' | 'recording' | 'processing';
  error: string | null;
}

const initialState: AttendanceState = {
  records: [],
  currentSession: null,
  status: 'idle',
  error: null,
};

const attendanceSlice = createSlice({
  name: 'attendance',
  initialState,
  reducers: {
    startSession: (state, action: PayloadAction<string>) => {
      state.currentSession = action.payload;
      state.status = 'recording';
      state.error = null;
    },
    addRecord: (state, action: PayloadAction<AttendanceRecord>) => {
      state.records.unshift(action.payload);
      state.status = 'idle';
    },
    setProcessing: (state) => {
      state.status = 'processing';
    },
    setError: (state, action: PayloadAction<string>) => {
      state.error = action.payload;
      state.status = 'idle';
    },
    clearError: (state) => {
      state.error = null;
    },
    endSession: (state) => {
      state.currentSession = null;
      state.status = 'idle';
    },
  },
});

export const {
  startSession,
  addRecord,
  setProcessing,
  setError,
  clearError,
  endSession,
} = attendanceSlice.actions;

export default attendanceSlice.reducer;