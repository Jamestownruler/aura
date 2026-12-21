import { LinearGradient } from 'expo-linear-gradient';
import { ArrowLeftRight, Moon, Settings, Sun } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Mode } from '../../types/attendance';
import { formatDate } from '../../utils/timeUtils';
import { useThemeMode } from '../../theme/ThemeContext';
import { Brand } from './Brand';
import { ProgressClock } from './ProgressClock';

interface HeroProps {
  mode: Mode;
  late: boolean;
  onSettingsPress?: () => void;
  onSwitchClass?: () => void;
  className?: string;
}

export function Hero({ mode, late, onSettingsPress, onSwitchClass, className }: HeroProps) {
  const deadline = mode === "regular" ? "9:00 AM" : "12:40 PM";
  const now = new Date();
  const formattedDate = formatDate(now);
  const { mode: themeMode, toggle: toggleTheme } = useThemeMode();

  return (
    <LinearGradient
      colors={late ? ['#B4322E', '#DC2626'] : ['#4A4AC2', '#6E6EE8']}
      start={{ x: 0, y: 0 }}
      end={{ x: 0.6, y: 1 }}
      style={styles.hero}
    >
      <View style={[styles.heroOrb, styles.heroOrbA]}/>
      <View style={[styles.heroOrb, styles.heroOrbB]}/>
      <View style={styles.topBar}>
        <View style={styles.brand}>
          <Brand />
          {onSwitchClass && (
            <Pressable
              accessibilityLabel={`Switch class${className ? ` (current: ${className})` : ''}`}
              accessibilityRole="button"
              onPress={onSwitchClass}
              style={({ pressed }) => [styles.classChip, pressed && styles.classChipPressed]}
            >
              {className ? <Text style={styles.classChipText} numberOfLines={1}>{className}</Text> : null}
              <ArrowLeftRight size={13} color="#FFFFFF" strokeWidth={2.0}/>
            </Pressable>
          )}
        </View>
        <View style={styles.topActions}>
          <Pressable
            accessibilityLabel={themeMode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            accessibilityRole="button"
            onPress={toggleTheme}
            style={({ pressed }) => [styles.roundButton, pressed && styles.roundButtonPressed]}
          >
            {themeMode === 'dark'
              ? <Sun size={19} color="#FFFFFF" strokeWidth={1.75}/>
              : <Moon size={19} color="#FFFFFF" strokeWidth={1.75}/>}
          </Pressable>
          <Pressable accessibilityLabel="Settings" onPress={onSettingsPress} style={({ pressed }) => [styles.roundButton, pressed && styles.roundButtonPressed]}>
            <Settings size={19} color="#FFFFFF" strokeWidth={1.75}/>
          </Pressable>
        </View>
      </View>
      <View style={styles.heroBottom}>
        <View style={styles.heroCopy}>
          <Text style={styles.heroDate}>{formattedDate}</Text>
          <Text style={styles.heroTitle}>{late ? "You are late." : "Take attendance."}</Text>
          <Text style={styles.heroSubtitle}>{late ? "Attendance is now marked late." : `Attendance closes at ${deadline}.`}</Text>
        </View>
        <ProgressClock mode={mode} late={late}/>
      </View>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  hero: {
    borderBottomLeftRadius: 34,
    borderBottomRightRadius: 34,
    overflow: 'hidden',
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 34,
    // Tablet: cap the hero so it doesn't stretch edge-to-edge.
    maxWidth: 840,
    width: '100%',
    alignSelf: 'center',
  },
  heroOrb: {
    position: 'absolute',
    borderRadius: 100,
    backgroundColor: 'rgba(255,255,255,0.10)',
  },
  heroOrbA: {
    right: -40,
    top: -50,
    width: 180,
    height: 180,
  },
  heroOrbB: {
    left: 70,
    top: 80,
    width: 100,
    height: 100,
    backgroundColor: 'rgba(255,255,255,0.07)',
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  topActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  brand: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  classChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingLeft: 10,
    paddingRight: 8,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.16)',
    maxWidth: 150,
  },
  classChipPressed: {
    backgroundColor: 'rgba(255,255,255,0.28)',
  },
  classChipText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  roundButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.24)',
  },
  roundButtonPressed: {
    backgroundColor: 'rgba(255,255,255,0.24)',
    transform: [{ scale: 0.96 }],
  },
  heroBottom: {
    marginTop: 32,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  heroCopy: {
    flex: 1,
  },
  heroDate: {
    color: 'rgba(255,255,255,0.72)',
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
  },
  heroTitle: {
    color: '#FFFFFF',
    fontSize: 32,
    fontWeight: '800',
    letterSpacing: -1.1,
    marginTop: 5,
  },
  heroSubtitle: {
    color: 'rgba(255,255,255,0.80)',
    fontSize: 14,
    marginTop: 7,
  },
});
