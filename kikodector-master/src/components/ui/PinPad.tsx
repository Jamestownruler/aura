import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Delete } from 'lucide-react-native';
import { Tactile } from './Tactile';
import { BorderRadius } from '../../constants/theme';
import type { AppPalette } from '../../constants/theme';
import { useAppColors } from '../../theme/ThemeContext';
import { haptic } from '../../utils/haptics';

/**
 * The numeric keypad, shared by the settings PIN gate and the rotating-PIN
 * check-in factor.
 *
 * IT WAS EXTRACTED, NOT COPIED
 *   A second keypad would be a second thing to keep in step, and a keypad is
 *   exactly the kind of thing that drifts: one grows a "clear" key, the other
 *   does not, and the two screens end up feeling like different products.
 *
 * showDigits
 *   The settings PIN gate hides the digits — it is a password, and shoulder
 *   surfing is the point. The check-in factor is the opposite: the student is
 *   reading a 4-digit code off their phone and typing it in, so they need to
 *   SEE what they typed to check it against the phone before pressing on.
 */

export interface PinPadProps {
  value: string;
  onChange: (value: string) => void;
  /** Called when the value reaches `length`. */
  onComplete: (value: string) => void;
  disabled?: boolean;
  /** How many digits. The settings PIN is 4; so is the check-in code. */
  length?: number;
  /** Show the typed digits instead of dots. */
  showDigits?: boolean;
}

export function PinPad({
  value,
  onChange,
  onComplete,
  disabled = false,
  length = 4,
  showDigits = false,
}: PinPadProps) {
  const colors = useAppColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const digits = value.split('');
  const rows = [
    ['1', '2', '3'],
    ['4', '5', '6'],
    ['7', '8', '9'],
    ['', '0', 'back'],
  ];

  const pressDigit = (digit: string) => {
    if (disabled || value.length >= length) return;
    haptic.select();
    const next = value + digit;
    onChange(next);
    if (next.length === length) {
      onComplete(next);
    }
  };

  const pressBack = () => {
    if (disabled || value.length === 0) return;
    haptic.select();
    onChange(value.slice(0, -1));
  };

  return (
    <View style={styles.padWrap}>
      <View style={styles.pinRow}>
        {Array.from({ length }).map((_, index) => {
          const filled = index < digits.length;
          if (showDigits) {
            // Static boxes — order never changes, index key is the identity.
            // eslint-disable-next-line react/no-array-index-key
            return (
              <View key={`pin-box-${index}`} style={[styles.pinBox, filled && styles.pinBoxFilled]}>
                <Text style={styles.pinBoxText}>{filled ? digits[index] : ''}</Text>
              </View>
            );
          }
          // eslint-disable-next-line react/no-array-index-key
          return <View key={`pin-dot-${index}`} style={[styles.pinDot, filled && styles.pinDotFilled]} />;
        })}
      </View>
      <View style={styles.keypad}>
        {rows.map((row) => (
          <View key={row.join('-')} style={styles.keyRow}>
            {row.map((key) => {
              if (key === '') {
                return <View key="spacer" style={styles.keyCell} />;
              }
              if (key === 'back') {
                return (
                  <View key="back" style={styles.keyCell}>
                    <Tactile disabled={disabled} onPress={pressBack} style={styles.keyCap}>
                      <Delete size={22} color={colors.text} />
                    </Tactile>
                  </View>
                );
              }
              return (
                <View key={key} style={styles.keyCell}>
                  <Tactile disabled={disabled} onPress={() => pressDigit(key)} style={styles.keyCap}>
                    <Text style={styles.keyText}>{key}</Text>
                  </Tactile>
                </View>
              );
            })}
          </View>
        ))}
      </View>
    </View>
  );
}

const makeStyles = (c: AppPalette) =>
  StyleSheet.create({
    pinRow: {
      flexDirection: 'row',
      gap: 14,
      justifyContent: 'center',
    },
    pinDot: {
      width: 18,
      height: 18,
      borderRadius: 9,
      borderWidth: 2,
      borderColor: c.hairline,
      alignItems: 'center',
      justifyContent: 'center',
    },
    pinDotFilled: {
      borderColor: c.primary,
      backgroundColor: c.primary,
    },
    pinBox: {
      width: 46,
      height: 56,
      borderRadius: BorderRadius.md,
      borderWidth: 1,
      borderColor: c.hairline,
      backgroundColor: c.surface,
      alignItems: 'center',
      justifyContent: 'center',
    },
    pinBoxFilled: {
      borderColor: c.primary,
    },
    pinBoxText: {
      fontFamily: 'JetBrains Mono Bold',
      fontSize: 26,
      color: c.text,
      includeFontPadding: false,
    },
    padWrap: {
      width: '100%',
      alignItems: 'center',
      gap: 20,
    },
    keypad: {
      width: '100%',
    },
    keyRow: {
      flexDirection: 'row',
      width: '100%',
    },
    keyCell: {
      flex: 1,
      paddingVertical: 6,
      paddingHorizontal: 6,
    },
    keyCap: {
      height: 56,
      width: '100%',
      borderRadius: BorderRadius.md,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.hairline,
    },
    keyText: {
      fontFamily: 'JetBrains Mono Bold',
      fontSize: 22,
      color: c.text,
      includeFontPadding: false,
      textAlign: 'center',
    },
  });
