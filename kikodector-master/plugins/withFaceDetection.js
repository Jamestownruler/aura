const { withDangerousMod, createRunOncePlugin } = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');

function patchMainApplication(mainApplicationPath) {
  let contents = fs.readFileSync(mainApplicationPath, 'utf8');

  if (!contents.includes('FaceDetectionPackage()')) {
    if (contents.includes('// add(MyReactNativePackage())')) {
      contents = contents.replace(
        '// add(MyReactNativePackage())',
        '// add(MyReactNativePackage())\n          add(FaceDetectionPackage())'
      );
    } else if (contents.includes('.packages.apply {')) {
      contents = contents.replace(
        '.packages.apply {',
        '.packages.apply {\n          add(FaceDetectionPackage())'
      );
    } else {
      throw new Error('withFaceDetection: could not find package registration site in MainApplication.kt');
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
    console.log(`[withFaceDetection] ${label} -> ${destinationPath}`);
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

function withFaceDetectionFiles(config) {
  return withDangerousMod(config, [
    'android',
    (dangerousConfig) => {
      const androidRoot = dangerousConfig.modRequest.platformProjectRoot;
      const appRoot = path.join(androidRoot, 'app');
      const pluginAssets = path.join(__dirname, 'face-native');

      const androidPackage =
        (dangerousConfig.android && dangerousConfig.android.package) || 'com.anonymous.AURA';
      const javaDir = path.join(appRoot, 'src', 'main', 'java', ...androidPackage.split('.'));
      const nitroJavaDir = path.join(appRoot, 'src', 'main', 'java', 'com', 'margelo', 'nitro', 'aura');
      const assetsDir = path.join(appRoot, 'src', 'main', 'assets');

      copyFileIfChanged(
        path.join(pluginAssets, 'FaceDetectionModule.kt'),
        path.join(javaDir, 'FaceDetectionModule.kt'),
        'Copied FaceDetectionModule.kt'
      );
      copyFileIfChanged(
        path.join(pluginAssets, 'FaceDetectionPackage.kt'),
        path.join(javaDir, 'FaceDetectionPackage.kt'),
        'Copied FaceDetectionPackage.kt'
      );
      copyFileIfChanged(
        path.join(pluginAssets, 'blaze_face_short_range.tflite'),
        path.join(assetsDir, 'blaze_face_short_range.tflite'),
        'Copied blaze_face_short_range.tflite'
      );
      copyFileIfChanged(
        path.join(pluginAssets, 'face_landmarker.task'),
        path.join(assetsDir, 'face_landmarker.task'),
        'Copied face_landmarker.task'
      );
      // Nitro hybrid object — fixed package `com.margelo.nitro.aura`; do NOT rewrite.
      copyFileIfChanged(
        path.join(pluginAssets, 'FaceFrameDetector.kt'),
        path.join(nitroJavaDir, 'FaceFrameDetector.kt'),
        'Copied FaceFrameDetector.kt'
      );

      for (const kotlinFile of ['FaceDetectionModule.kt', 'FaceDetectionPackage.kt']) {
        const target = path.join(javaDir, kotlinFile);
        let contents = fs.readFileSync(target, 'utf8');
        const patched = contents.replace(/^package\s+.*$/m, `package ${androidPackage}`);
        if (patched !== contents) {
          fs.writeFileSync(target, patched);
          console.log(`[withFaceDetection] Rewrote package declaration in ${kotlinFile} to ${androidPackage}`);
        }
      }

      patchMainApplication(path.join(javaDir, 'MainApplication.kt'));
      patchMainApplicationForNitro(path.join(javaDir, 'MainApplication.kt'));

      return dangerousConfig;
    },
  ]);
}

const withFaceDetection = (config) => withFaceDetectionFiles(config);

module.exports = createRunOncePlugin(withFaceDetection, 'with-face-detection', '1.0.0');
