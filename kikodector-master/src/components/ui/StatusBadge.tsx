import { StyleSheet, Text, View, ViewStyle } from 'react-native';

interface StatusBadgeProps {
  label: string;
  style?: ViewStyle;
}

export function StatusBadge({ label, style }: StatusBadgeProps) {
  return (
    <View style={[styles.badge, style]}>
      <Text style={styles.label}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    backgroundColor: 'rgba(86, 206, 184, 0.18)',
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 999,
    alignSelf: 'flex-start',
  },
  label: {
    color: '#E2F8F4',
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
});
