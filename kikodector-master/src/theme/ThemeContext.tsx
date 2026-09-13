import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Dimensions } from 'react-native';
import { AppColors, DarkAppColors } from '../constants/theme';
import type { AppPalette, ThemeMode } from '../constants/theme';
import { storageService } from '../services/storageService';

export type LayoutMode = 'phone' | 'tablet';

interface ThemeContextValue {
  mode: ThemeMode;
  colors: AppPalette;
  setMode: (mode: ThemeMode) => void;
  toggle: () => void;
  /** GUI adaptation: 'tablet' reflows screens for large/wide displays. */
  layout: LayoutMode;
  setLayout: (mode: LayoutMode) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  mode: 'light',
  colors: AppColors,
  setMode: () => {},
  toggle: () => {},
  layout: 'phone',
  setLayout: () => {},
});

/**
 * Owns the light/dark theme and phone/tablet layout: persisted in AppSettings
 * (themeMode, layoutMode), applied via useAppColors() in every themed
 * component. Light + phone are the defaults; a wipe (auto-clear) resets both.
 * Reads settings once — screens that also persist settings merge (never
 * overwrite) so concurrent edits don't clobber.
 *
 * layoutMode defaults to the device's own aspect: >=600dp on the short edge
 * (or a wide landscape window) reads as a tablet and starts in 'tablet' until
 * the user overrides in Settings.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>('light');
  const [layout, setLayoutState] = useState<LayoutMode>(() => {
    const { width, height } = Dimensions.get('window');
    return isTabletWindow(width, height) ? 'tablet' : 'phone';
  });

  // Rotation shouldn't yank someone's explicit choice: only auto-adopt the
  // device's layout on first run, before a stored preference exists.
  useEffect(() => {
    let cancelled = false;
    storageService
      .loadSettings()
      .then((saved) => {
        if (!cancelled) {
          if (saved.themeMode === 'light' || saved.themeMode === 'dark') {
            setModeState(saved.themeMode);
          }
          if (saved.layoutMode === 'phone' || saved.layoutMode === 'tablet') {
            setLayoutState(saved.layoutMode);
          }
        }
      })
      .catch((error) => console.error('Failed to load theme:', error));
    return () => {
      cancelled = true;
    };
  }, []);

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next);
    storageService
      .loadSettings()
      .then((saved) => storageService.saveSettings({ ...saved, themeMode: next }))
      .catch((error) => console.error('Failed to save theme:', error));
  }, []);

  const toggle = useCallback(() => {
    setModeState((current) => {
      const next: ThemeMode = current === 'light' ? 'dark' : 'light';
      storageService
        .loadSettings()
        .then((saved) => storageService.saveSettings({ ...saved, themeMode: next }))
        .catch((error) => console.error('Failed to save theme:', error));
      return next;
    });
  }, []);

  const setLayout = useCallback((next: LayoutMode) => {
    setLayoutState(next);
    storageService
      .loadSettings()
      .then((saved) => storageService.saveSettings({ ...saved, layoutMode: next }))
      .catch((error) => console.error('Failed to save layout mode:', error));
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      mode,
      colors: mode === 'dark' ? DarkAppColors : AppColors,
      setMode,
      toggle,
      layout,
      setLayout,
    }),
    [mode, setMode, toggle, layout, setLayout]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

/** True when the window reads as tablet-scale — used for auto-detection only. */
export function isTabletWindow(width: number, height: number): boolean {
  const shortEdge = Math.min(width, height);
  return shortEdge >= 600;
}

/** Role colors for the active theme — use INSTEAD of AppColors. */
export function useAppColors(): AppPalette {
  return useContext(ThemeContext).colors;
}

/** Theme mode + switching (Hero toggle, Settings row). */
export function useThemeMode(): Pick<ThemeContextValue, 'mode' | 'setMode' | 'toggle'> {
  const { mode, setMode, toggle } = useContext(ThemeContext);
  return useMemo(() => ({ mode, setMode, toggle }), [mode, setMode, toggle]);
}

/** GUI layout adaptation (phone/tablet). */
export function useAppLayout(): Pick<ThemeContextValue, 'layout' | 'setLayout'> {
  const { layout, setLayout } = useContext(ThemeContext);
  return useMemo(() => ({ layout, setLayout }), [layout, setLayout]);
}
