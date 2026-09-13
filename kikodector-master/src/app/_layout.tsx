import { JetBrainsMono_400Regular, JetBrainsMono_700Bold, JetBrainsMono_800ExtraBold, useFonts } from '@expo-google-fonts/jetbrains-mono';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

const APP_COLORS = {
  background: '#f2f2f7',
  accent: '#007aff',
  text: '#000000',
  muted: '#6c6c70',
  error: '#EF4444',
};

// Keep the splash screen visible while we fetch resources
SplashScreen.preventAutoHideAsync().catch(() => {
  /* reloading the app might cause some errors here */
});

export default function RootLayout() {
  const [appIsReady, setAppIsReady] = useState(false);

  const [fontsLoaded] = useFonts({
    'JetBrains Mono': JetBrainsMono_400Regular,
    'JetBrains Mono Bold': JetBrainsMono_700Bold,
    'JetBrains Mono ExtraBold': JetBrainsMono_800ExtraBold,
  });

  useEffect(() => {
    async function prepare() {
      try {
        // New AuRA design - no biometric initialization needed for GUI
        // Biometric features will be added incrementally
      } catch (e) {
        console.warn('Initialization error:', e);
      } finally {
        setAppIsReady(true);
      }
    }

    prepare();
  }, []);

  useEffect(() => {
    async function hideSplash() {
      if (appIsReady && fontsLoaded) {
        await SplashScreen.hideAsync();
      }
    }

    hideSplash();
  }, [appIsReady, fontsLoaded]);

  if (!appIsReady || !fontsLoaded) {
    return (
      <View style={styles.splashContainer}>
        <Text style={styles.splashTitle}>KIKODECTOR</Text>
        <Text style={styles.splashSubtitle}>Attendance intelligence that recognizes in real time</Text>
      </View>
    );
  }

  return (
    <Stack screenOptions={{ headerShown: false }} />
  );
}

const styles = StyleSheet.create({
  splashContainer: {
    flex: 1,
    backgroundColor: APP_COLORS.background,
    justifyContent: 'center',
    alignItems: 'center',
  },
  splashTitle: {
    fontFamily: 'JetBrains Mono ExtraBold',
    fontSize: 48,
    color: APP_COLORS.accent,
    marginTop: 20,
    letterSpacing: 4,
  },
  splashSubtitle: {
    fontFamily: 'JetBrains Mono',
    fontSize: 14,
    color: APP_COLORS.muted,
    marginTop: 10,
    textAlign: 'center',
    paddingHorizontal: 40,
  },
});