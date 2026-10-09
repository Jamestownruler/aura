/**
 * Dynamic Expo config — v2 variant for side-by-side installs.
 *
 * Default (no env): returns app.json unchanged (v1: AURA, com.anonymous.AURA).
 * With APP_VARIANT=v2: AURA v2 identity — new name, slug, scheme,
 * android.package, ios.bundleIdentifier, and badged icons — so v2 installs
 * next to v1 on the same phone with separate app data.
 *
 * Usage (Windows PowerShell):
 *   $env:APP_VARIANT='v2'; npx expo prebuild --platform android --clean
 *   npm run build:release   # arm64 assembleRelease (see package.json)
 * Back to v1:
 *   Remove-Item Env:APP_VARIANT; npx expo prebuild --platform android --clean
 */
module.exports = ({ config }) => {
  if (process.env.APP_VARIANT !== 'v2') {
    return config;
  }
  return {
    ...config,
    name: 'AURA v2',
    slug: 'aurav2',
    scheme: 'aurav2',
    description:
      'AURA v2 test build — renovated attendance UX, installs side-by-side with AURA.',
    icon: './assets/images/icon.v2.png',
    ios: {
      ...config.ios,
      bundleIdentifier: 'com.anonymous.AURAv2',
    },
    android: {
      ...config.android,
      package: 'com.anonymous.AURAv2',
      adaptiveIcon: {
        ...config.android.adaptiveIcon,
        foregroundImage: './assets/images/android-icon-foreground.v2.png',
      },
    },
  };
};
