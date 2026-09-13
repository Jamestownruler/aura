import { ChevronLeft } from 'lucide-react-native';
import { useMemo } from 'react';
import { StyleSheet, Pressable } from 'react-native';
import type { AppPalette } from '../../constants/theme';
import { useAppColors } from '../../theme/ThemeContext';

interface BackButtonProps {
  onPress: () => void;
  disabled?: boolean;
}

export function BackButton({ onPress, disabled }: BackButtonProps) {
  const colors = useAppColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityLabel="Go back"
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled) }}
      style={[styles.backButton, disabled && styles.backButtonDisabled]}
    >
      <ChevronLeft size={23} color={colors.text}/>
    </Pressable>
  );
}

const makeStyles = (c: AppPalette) =>
  StyleSheet.create({
  backButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255,255,255,0.65)',
    alignItems: 'center',
    justifyContent: 'center',
    borderColor: 'rgba(255,255,255,0.8)',
    borderWidth: 1,
  },
  backButtonDisabled: {
    opacity: 0.35,
  },
  });
