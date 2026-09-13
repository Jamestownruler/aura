import { createSlice, PayloadAction } from '@reduxjs/toolkit';

interface UIState {
  photoMode: boolean;
  captureMethod: 'face' | 'palm' | null;
  successOverlay: {
    visible: boolean;
    studentName: string;
    status: string;
    method: 'face' | 'palm';
    confidence: number;
  } | null;
  studentDropdown: boolean;
  selectedSection: string;
  goldilocksStatus: 'OPTIMAL' | 'TOO_CLOSE' | 'TOO_FAR' | 'NO_FACE';
}

const initialState: UIState = {
  photoMode: false,
  captureMethod: null,
  successOverlay: null,
  studentDropdown: false,
  selectedSection: '10 Betelgeuse',
  goldilocksStatus: 'NO_FACE',
};

const uiSlice = createSlice({
  name: 'ui',
  initialState,
  reducers: {
    setPhotoMode: (state, action: PayloadAction<boolean>) => {
      state.photoMode = action.payload;
    },
    setCaptureMethod: (state, action: PayloadAction<'face' | 'palm' | null>) => {
      state.captureMethod = action.payload;
    },
    showSuccessOverlay: (state, action: PayloadAction<{
      studentName: string;
      status: string;
      method: 'face' | 'palm';
      confidence: number;
    }>) => {
      state.successOverlay = {
        visible: true,
        ...action.payload,
      };
    },
    hideSuccessOverlay: (state) => {
      state.successOverlay = null;
    },
    toggleStudentDropdown: (state) => {
      state.studentDropdown = !state.studentDropdown;
    },
    setSelectedSection: (state, action: PayloadAction<string>) => {
      state.selectedSection = action.payload;
    },
    setGoldilocksStatus: (state, action: PayloadAction<'OPTIMAL' | 'TOO_CLOSE' | 'TOO_FAR' | 'NO_FACE'>) => {
      state.goldilocksStatus = action.payload;
    },
    resetUI: (state) => {
      state.photoMode = false;
      state.captureMethod = null;
      state.successOverlay = null;
      state.studentDropdown = false;
      state.goldilocksStatus = 'NO_FACE';
    },
  },
});

export const {
  setPhotoMode,
  setCaptureMethod,
  showSuccessOverlay,
  hideSuccessOverlay,
  toggleStudentDropdown,
  setSelectedSection,
  setGoldilocksStatus,
  resetUI,
} = uiSlice.actions;

export default uiSlice.reducer;