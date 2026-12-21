// Re-applies the hand-maintained android/ blocks that `expo prebuild --clean`
// wipes (they live only in the generated tree, not in any config plugin):
//   1. nitrogen Kotlin srcDirs  (DetectionBox / Variant_* / Hybrid*Spec)
//   2. externalNativeBuild cmake -> ../CMakeLists.txt  (libaura JNI_OnLoad)
//   3. CameraX pinned dep  (ImageProxy for the Nitro frame detectors;
//      must match vision-camera's own camera version so both resolve to one)
//   4. release debuggable true + legacyPackaging true (matches the v1 tree;
//      TEMPORARY diagnostics: allows run-as file pulls; revert before dist.)
//   5. android/CMakeLists.txt  <- scripts/native/android-CMakeLists.txt
//   6. android/src/main/jni/cpp-adapter.cpp <- scripts/native/cpp-adapter.cpp
//
// 5 and 6 are whole files, not blocks: the CMake project MUST stay named
// `appmodules` so the build produces libappmodules.so (its JNI_OnLoad installs
// DefaultTurboModuleManagerDelegate::javaModuleProvider, the only path that
// resolves core TurboModules such as PlatformConstants). Losing it makes the
// app abort at startup with
//   [runtime not ready]: Invariant Violation:
//   TurboModuleRegistry.getEnforcing(...): 'PlatformConstants' could not be found.
// Losing cpp-adapter.cpp makes libaura.so build without JNI_OnLoad, so the Nitro
// HybridObjects (PalmFrameDetector / FaceFrameDetector) are never registered.
// Both files are copied from their canonical copies under scripts/native/; a
// previous android/ copy that differs is backed up next to it as <file>.bak.
//
// Idempotent: skips blocks whose marker is already present and files that are
// already identical.
// Run: node ./scripts/apply-native-handpatches.js
const fs = require('fs');
const path = require('path');

const GRADLE = path.join(__dirname, '..', 'android', 'app', 'build.gradle');

// Files that exist only inside the generated android/ tree. [template, dest]
const NATIVE_FILES = [
  ['android-CMakeLists.txt', ['android', 'CMakeLists.txt']],
  ['cpp-adapter.cpp', ['android', 'src', 'main', 'jni', 'cpp-adapter.cpp']],
];

const normalize = (text) => text.replace(/\r\n/g, '\n');

for (const [templateName, destSegments] of NATIVE_FILES) {
  const templatePath = path.join(__dirname, 'native', templateName);
  const destPath = path.join(__dirname, '..', ...destSegments);
  const template = fs.readFileSync(templatePath, 'utf8');

  let current = null;
  try {
    current = fs.readFileSync(destPath, 'utf8');
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }

  if (current !== null && normalize(current) === normalize(template)) {
    console.log('native file up to date: ' + destSegments.join('/'));
    continue;
  }

  if (current !== null) {
    fs.writeFileSync(destPath + '.bak', current, 'utf8');
    console.log('native file differed, previous copy saved as ' + destSegments.join('/') + '.bak');
  }

  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.writeFileSync(destPath, template, 'utf8');
  console.log('restored ' + destSegments.join('/') + ' from scripts/native/' + templateName);
}

function ensureOnce(content, marker, anchors, block) {
  if (content.includes(marker)) return { content, changed: false };
  const anchor = (Array.isArray(anchors) ? anchors : [anchors]).find((a) => content.includes(a));
  if (!anchor) {
    throw new Error('anchor not found: ' + anchors);
  }
  return { content: content.replace(anchor, anchor + '\n' + block), changed: true };
}

let content = fs.readFileSync(GRADLE, 'utf8');
let changed = false;
let step;

// The anchor must be the FULL namespace line (not a prefix): replacing a
// prefix splits the string literal and breaks the build file. The value
// differs per variant (AURA vs AURAv2), so derive the line dynamically.
const nsLine = (content.split('\n').find((l) => /^\s*namespace[ ='"]/.test(l)) || '').trimEnd() + '\n';
step = ensureOnce(
  content,
  '// HANDPATCH: nitrogen-srcdirs',
  nsLine,
  [
    '    // HANDPATCH: nitrogen-srcdirs — nitrogen-generated Kotlin',
    '    // (com.margelo.nitro.aura.*) lives at the repo-root `nitrogen/` folder.',
    '    sourceSets {',
    '        main {',
    '            java.srcDirs += ["${rootProject.projectDir}/../nitrogen/generated/android/kotlin"]',
    '        }',
    '    }',
    '',
    '    // HANDPATCH: aura-cmake — root of the `aura` library.',
    '    externalNativeBuild {',
    '        cmake {',
    '            path file("../CMakeLists.txt")',
    '        }',
    '    }',
    '',
  ].join('\n')
);
content = step.content;
changed = changed || step.changed;

step = ensureOnce(
  content,
  '// HANDPATCH: camerax-pin',
  '    implementation("com.google.mediapipe:tasks-vision:0.10.21")',
  [
    '',
    '    // HANDPATCH: camerax-pin — needed for the frame-Bitmap conversion in the Nitro',
    "    // detectors (com.margelo.nitro.camera.extensions.toBitmap). Must match",
    '    // react-native-vision-camera\'s own camera version so both resolve to one.',
    '    def camerax_version = "1.7.0-alpha03"',
    '    implementation("androidx.camera:camera-core:${camerax_version}")',
  ].join('\n')
);
content = step.content;
changed = changed || step.changed;

if (!content.includes('// HANDPATCH: release-debuggable')) {
  // Expo 57 templates: `signingConfig signingConfigs.debug`; older: `signingConfig = signingConfigs.debug`.
  const variants = [
    '            signingConfig = signingConfigs.debug\n            def enableShrinkResources',
    '            signingConfig signingConfigs.debug\n            def enableShrinkResources',
  ];
  const anchor = variants.find((a) => content.includes(a));
  if (!anchor) throw new Error('release block anchor not found');
  const signingLine = anchor.split('\n')[0];
  const next = content.replace(
    anchor,
    signingLine + '\n' +
      '            // HANDPATCH: release-debuggable — TEMPORARY diagnostics: allows run-as\n' +
      '            // file pulls; revert before distribution.\n' +
      '            debuggable true\n' +
      '            def enableShrinkResources'
  );
  content = next;
  changed = true;
}

if (!content.includes('// HANDPATCH: prefab-consume')) {
  const next = content.replace(
    '    packagingOptions {',
    '    // HANDPATCH: prefab-consume — lets :app CMake find_package() prefab\n' +
      '    // packages (VisionCamera headers) published by module dependencies.\n' +
      '    buildFeatures {\n' +
      '        prefab = true\n' +
      '    }\n' +
      '    packagingOptions {'
  );
  if (next === content) throw new Error('packaging anchor not found');
  content = next;
  changed = true;
}

if (!content.includes("// HANDPATCH: legacy-packaging")) {
  const next = content.replace(
    "def enableLegacyPackaging = findProperty('expo.useLegacyPackaging') ?: 'false'",
    "def enableLegacyPackaging = findProperty('expo.useLegacyPackaging') ?: 'true' // HANDPATCH: legacy-packaging — matches the v1 tree"
  );
  if (next === content) throw new Error('packaging anchor not found');
  content = next;
  changed = true;
}

if (changed) {
  fs.writeFileSync(GRADLE, content, 'utf8');
  console.log('handpatches applied to android/app/build.gradle');
} else {
  console.log('handpatches already present, nothing to do');
}
