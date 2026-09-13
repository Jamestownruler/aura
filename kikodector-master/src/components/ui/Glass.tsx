import { BlurView } from 'expo-blur';
import React from 'react';
import { StyleSheet, ViewStyle } from 'react-native';
import { Shadows } from '../../constants/theme';
import type { AppPalette } from '../../constants/theme';
import { useAppColors, useThemeMode } from '../../theme/ThemeContext';

interface GlassProps {
  children: React.ReactNode;
  style?: ViewStyle;
}

export function Glass({ children, style }: GlassProps) {
  const colors = useAppColors();
  const { mode } = useThemeMode();
  return (
    <BlurView
      intensity={28}
      tint={mode === 'dark' ? 'dark' : 'light'}
      style={[styles(colors).glass, style]}
    >
      {children}
    </BlurView>
  );
}

const styles = (c: AppPalette) =>
  StyleSheet.create({
    glass: {
      backgroundColor: c.glass,
      borderWidth: 1,
      borderColor: c.glassBorder,
      ...Shadows.card,
    },
  });
