const { withAppBuildGradle, withDangerousMod, createRunOncePlugin } = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');

const MEDIAPIPE_DEPENDENCY = 'implementation("com.google.mediapipe:tasks-vision:0.10.21")';
const MEDIAPIPE_MARKER = 'com.google.mediapipe:tasks-vision';

function withMediaPipeDependency(config) {
  return withAppBuildGradle(config, (buildGradleConfig) => {
    if (buildGradleConfig.modResults.contents.includes(MEDIAPIPE_MARKER)) {
      return buildGradleConfig;
    }
    buildGradleConfig.modResults.contents = buildGradleConfig.modResults.contents.replace(
      /dependencies\s*\{/,
      `dependencies {\n    ${MEDIAPIPE_DEPENDENCY}`
    );
    return buildGradleConfig;
  });
}

function patchMainApplication(mainApplicationPath) {
  let contents = fs.readFileSync(mainApplicationPath, 'utf8');

  if (!contents.includes('PalmRecognitionPackage()')) {
    if (contents.includes('// add(MyReactNativePackage())')) {
      contents = contents.replace(
        '// add(MyReactNativePackage())',
        '// add(MyReactNativePackage())\n          add(PalmRecognitionPackage())'
      );
    } else if (contents.includes('.packages.apply {')) {
      contents = contents.replace(
        '.packages.apply {',
        '.packages.apply {\n          add(PalmRecognitionPackage())'
      );
    } else {
      throw new Error('withPalmRecognition: could not find package registration site in MainApplication.kt');
    }
  }

  fs.writeFileSync(mainApplicationPath, contents);
}

function copyFileIfChanged(sourcePath, destinationPath, label) {
  const source = fs.readFileSync(sourcePath);
  let destination = null;
  try {
    destination = fs.readFileSync(destinationPath);
  } catch (e) {}

  if (!destination || Buffer.compare(source, destination) !== 0) {
    fs.mkdirSync(path.dirname(destinationPath), { recursive: true });
    fs.writeFileSync(destinationPath, source);
    console.log(`[withPalmRecognition] ${label} -> ${destinationPath}`);
  }
}

function patchMainApplicationForNitro(mainApplicationPath) {
  let contents = fs.readFileSync(mainApplicationPath, 'utf8');

  // Remove legacy v4 frame processor init calls (dead code after v5 migration).
  contents = contents.replace(/^\s*com\.anonymous\.AURA\.[A-Za-z]*FrameProcessorPlugin\.init\(\)\s*$/gm, '');

  // Load libaura after SoLoader.init() so JNI_OnLoad can register HybridObjects.
  if (!contents.includes('import com.margelo.nitro.aura.auraOnLoad')) {
    contents = contents.replace(
      /^(package\s+.*)$/m,
      '$1\nimport com.margelo.nitro.aura.auraOnLoad'
    );
  }
  if (!contents.includes('auraOnLoad.initializeNative()')) {
    contents = contents.replace(
      /(\s*)loadReactNative\(this\)/,
      '$1loadReactNative(this)\n$1auraOnLoad.initializeNative()'
    );
  }

  fs.writeFileSync(mainApplicationPath, contents);
}

function withPalmRecognitionFiles(config) {
  return withDangerousMod(config, [
    'android',
    (dangerousConfig) => {
      const androidRoot = dangerousConfig.modRequest.platformProjectRoot;
      const appRoot = path.join(androidRoot, 'app');
      const pluginAssets = path.join(__dirname, 'palm-native');

      const androidPackage =
        (dangerousConfig.android && dangerousConfig.android.package) || 'com.anonymous.AURA';
      const javaDir = path.join(appRoot, 'src', 'main', 'java', ...androidPackage.split('.'));
      const nitroJavaDir = path.join(appRoot, 'src', 'main', 'java', 'com', 'margelo', 'nitro', 'aura');
      const assetsDir = path.join(appRoot, 'src', 'main', 'assets');

      copyFileIfChanged(
        path.join(pluginAssets, 'PalmRecognitionModule.kt'),
        path.join(javaDir, 'PalmRecognitionModule.kt'),
        'Copied PalmRecognitionModule.kt'
      );
      copyFileIfChanged(
        path.join(pluginAssets, 'PalmRecognitionPackage.kt'),
        path.join(javaDir, 'PalmRecognitionPackage.kt'),
        'Copied PalmRecognitionPackage.kt'
      );
      copyFileIfChanged(
        path.join(pluginAssets, 'hand_landmarker.task'),
        path.join(assetsDir, 'hand_landmarker.task'),
        'Copied hand_landmarker.task'
      );
      // Nitro hybrid object — fixed package `com.margelo.nitro.aura`; do NOT rewrite.
      copyFileIfChanged(
        path.join(pluginAssets, 'PalmFrameDetector.kt'),
        path.join(nitroJavaDir, 'PalmFrameDetector.kt'),
        'Copied PalmFrameDetector.kt'
      );

      for (const kotlinFile of ['PalmRecognitionModule.kt', 'PalmRecognitionPackage.kt']) {
        const target = path.join(javaDir, kotlinFile);
        let contents = fs.readFileSync(target, 'utf8');
        const patched = contents.replace(/^package\s+.*$/m, `package ${androidPackage}`);
        if (patched !== contents) {
          fs.writeFileSync(target, patched);
          console.log(`[withPalmRecognition] Rewrote package declaration in ${kotlinFile} to ${androidPackage}`);
        }
      }

      patchMainApplication(path.join(javaDir, 'MainApplication.kt'));
      patchMainApplicationForNitro(path.join(javaDir, 'MainApplication.kt'));

      return dangerousConfig;
    },
  ]);
}

const withPalmRecognition = (config) => {
  config = withMediaPipeDependency(config);
  config = withPalmRecognitionFiles(config);
  return config;
};

module.exports = createRunOncePlugin(withPalmRecognition, 'with-palm-recognition', '1.0.0');
