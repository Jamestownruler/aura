// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require("eslint-config-expo/flat");
const reactPerf = require('eslint-plugin-react-perf');

module.exports = defineConfig([
  expoConfig,
  {
    // Vendored third-party code is copied in byte-identical to what was
    // reviewed (and to what the phone ships), so it is not held to this
    // project's style rules. Same reasoning as AuRA-QR/pwa/vendor.
    ignores: ["dist/*", "src/features/biometrics/qr/vendor/*"],
  },
  {
    // RN performance ruleset (argent-react-native-optimization Phase 1).
    // Function-as-prop is off on purpose: handlers are passed everywhere by
    // design — the fix strategy is React.memo on list leaves, so skipped
    // re-renders make prop identity irrelevant.
    plugins: { 'react-perf': reactPerf },
    rules: {
      'react-perf/jsx-no-new-object-as-prop': 'warn',
      'react-perf/jsx-no-new-array-as-prop': 'warn',
      'react-perf/jsx-no-jsx-as-prop': 'warn',
      'react/no-array-index-key': 'warn',
      'react/jsx-no-bind': 'warn',
      'react/no-unstable-nested-components': 'warn',
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-non-null-assertion': 'warn',
      'no-empty': ['warn', { allowEmptyCatch: false }],
    },
  },
  {
    // These screens use the latest-ref pattern and read refs inside deferred
    // callbacks (Reanimated shared values, vision-camera frame callbacks,
    // PanResponder gestures) — never during render. react-hooks/refs cannot
    // see the deferral and flags every site.
    files: [
      'src/screens/CaptureScreen.tsx',
      'src/screens/SuccessScreen.tsx',
      'src/screens/ErrorScreen.tsx',
      'src/components/demo/DemoThresholdSheet.tsx',
    ],
    rules: { 'react-hooks/refs': 'off' },
  }
]);
