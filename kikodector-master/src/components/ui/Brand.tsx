import { Fingerprint } from 'lucide-react-native';
import { StyleSheet, Text, View } from 'react-native';
import { AppColors, Aurora, Neutral } from '../../constants/theme';

/**
 * AuRA wordmark. Defaults to the on-brand (white-on-aurora) scheme used on
 * the Home hero gradient. Pass `scheme="light"` on pale surfaces so the mark
 * stays legible and uses only palette colors.
 */
interface BrandProps {
  scheme?: 'aurora' | 'light';
}

export function Brand({ scheme = 'aurora' }: BrandProps) {
  const light = scheme === 'light';
  return (
    <View style={styles.content}>
      <View
        style={[
          styles.iconContainer,
          light ? styles.iconContainerLight : styles.iconContainerBrand,
        ]}
      >
        <Fingerprint size={20} color={light ? AppColors.primary : '#FFFFFF'} />
      </View>
      <Text style={[styles.text, light && styles.textLight]}>AuRA</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  iconContainer: {
    width: 40,
    height: 40,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },
  iconContainerBrand: {
    backgroundColor: 'rgba(255,255,255,0.17)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.24)',
  },
  iconContainerLight: {
    backgroundColor: Aurora[100],
    borderWidth: 1,
    borderColor: Aurora[100],
  },
  text: {
    fontSize: 17,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  textLight: {
    color: Neutral.n900,
  },
});