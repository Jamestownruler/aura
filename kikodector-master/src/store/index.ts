import { configureStore } from '@reduxjs/toolkit';
import attendanceReducer from './slices/attendanceSlice';
import biometricReducer from './slices/biometricSlice';
import uiReducer from './slices/uiSlice';

export const store = configureStore({
  reducer: {
    attendance: attendanceReducer,
    biometric: biometricReducer,
    ui: uiReducer,
  },
  middleware: (getDefaultMiddleware) =>
    getDefaultMiddleware({
      serializableCheck: {
        ignoredActions: ['biometric/setModelSession', 'biometric/setCameraRef'],
        ignoredPaths: ['biometric.modelSession', 'biometric.cameraRef'],
      },
    }),
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;