import { StyleSheet, Text, Pressable } from 'react-native';
import { useMemo } from 'react';
import { Glass } from './Glass';
import { Mode } from '../../types/attendance';
import type { AppPalette } from '../../constants/theme';
import { useAppColors } from '../../theme/ThemeContext';

interface ModePickerProps {
  mode: Mode;
  late: boolean;
  onChange: (mode: Mode) => void;
  /** Tablet layout: inlined in the action pane instead of floating bottom-left. */
  inline?: boolean;
}

export function ModePicker({ mode, late, onChange, inline }: ModePickerProps) {
  const colors = useAppColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const active = late ? colors.danger : colors.success;

  return (
    <Glass style={inline ? styles.modePickerInline : styles.modePicker}>
      <Pressable
        onPress={() => onChange("regular")}
        style={[styles.modeButton, mode === "regular" && { backgroundColor: active }]}
      >
        <Text style={[styles.modeText, mode === "regular" && styles.modeTextActive]}>
          Regular · 9 AM
        </Text>
      </Pressable>
      <Pressable
        onPress={() => onChange("testing")}
        style={[styles.modeButton, mode === "testing" && { backgroundColor: active }]}
      >
        <Text style={[styles.modeText, mode === "testing" && styles.modeTextActive]}>
          Testing · 12:40
        </Text>
      </Pressable>
    </Glass>
  );
}

const makeStyles = (c: AppPalette) =>
  StyleSheet.create({
  modePicker: {
    position: 'absolute',
    left: 16,
    bottom: 16,
    flexDirection: 'row',
    borderRadius: 26,
    padding: 4,
    borderColor: 'rgba(52,199,89,0.35)',
    borderWidth: 1,
  },
  modePickerInline: {
    flexDirection: 'row',
    borderRadius: 26,
    padding: 4,
    alignSelf: 'flex-start',
  },
  modeButton: {
    height: 36,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 18,
  },
  modeText: {
    color: c.textSecondary,
    fontSize: 12,
    fontWeight: '700',
  },
  modeTextActive: {
    color: '#FFFFFF',
  },
  });
