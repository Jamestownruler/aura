import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { loadSettings, saveSettings } from '../data/db';
import type { LayoutMode, ThemeMode } from '../data/db';

/**
 * Port of src/theme/ThemeContext.tsx: light/dark + phone/tablet, persisted in
 * settings, applied via data-theme/data-layout attributes on <html> (CSS
 * variables). Light + phone are the defaults; layout auto-adopts the window
 * (short edge >= 600) on first run only, exactly like the native context.
 */
interface ThemeContextValue {
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
  toggle: () => void;
  layout: LayoutMode;
  setLayout: (mode: LayoutMode) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  mode: 'light',
  setMode: () => {},
  toggle: () => {},
  layout: 'phone',
  setLayout: () => {},
});

function isTabletWindow(): boolean {
  return Math.min(window.innerWidth, window.innerHeight) >= 600;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>('light');
  const [layout, setLayoutState] = useState<LayoutMode>(() => (isTabletWindow() ? 'tablet' : 'phone'));

  useEffect(() => {
    const saved = loadSettings();
    if (saved.themeMode === 'light' || saved.themeMode === 'dark') setModeState(saved.themeMode);
    if (saved.layoutMode === 'phone' || saved.layoutMode === 'tablet') setLayoutState(saved.layoutMode);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = mode;
    document.documentElement.dataset.layout = layout;
  }, [mode, layout]);

  const persist = (patch: Partial<ReturnType<typeof loadSettings>>) => {
    saveSettings({ ...loadSettings(), ...patch });
  };

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next);
    persist({ themeMode: next });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggle = useCallback(() => {
    setModeState((current) => {
      const next: ThemeMode = current === 'light' ? 'dark' : 'light';
      persist({ themeMode: next });
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setLayout = useCallback((next: LayoutMode) => {
    setLayoutState(next);
    persist({ layoutMode: next });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const value = useMemo(
    () => ({ mode, setMode, toggle, layout, setLayout }),
    [mode, setMode, toggle, layout, setLayout]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useThemeMode() {
  const { mode, setMode, toggle } = useContext(ThemeContext);
  return useMemo(() => ({ mode, setMode, toggle }), [mode, setMode, toggle]);
}

export function useAppLayout() {
  const { layout, setLayout } = useContext(ThemeContext);
  return useMemo(() => ({ layout, setLayout }), [layout, setLayout]);
}
