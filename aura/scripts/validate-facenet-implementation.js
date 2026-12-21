#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

console.log('🔍 Validating FaceNet Implementation...\n');

const projectRoot = path.join(__dirname, '..');
const issues = [];
const passes = [];

// Check 1: Model file exists
const modelPath = path.join(projectRoot, 'assets', 'facenet.tflite');
if (fs.existsSync(modelPath)) {
  const stats = fs.statSync(modelPath);
  const sizeMB = (stats.size / (1024 * 1024)).toFixed(2);
  passes.push(`✅ Model file exists: facenet.tflite (${sizeMB} MB)`);
} else {
  issues.push('❌ Model file missing: assets/facenet.tflite');
}

// Check 2: Service file structure
const servicePath = path.join(projectRoot, 'src', 'features', 'biometrics', 'face', 'faceNetService.ts');
if (fs.existsSync(servicePath)) {
  const serviceContent = fs.readFileSync(servicePath, 'utf8');
  
  // Check for react-native-fast-tflite import
  if (serviceContent.includes('react-native-fast-tflite')) {
    passes.push('✅ Service imports react-native-fast-tflite');
  } else {
    issues.push('❌ Service does not import react-native-fast-tflite');
  }
  
  // Check for loadTensorflowModel
  if (serviceContent.includes('loadTensorflowModel')) {
    passes.push('✅ Service uses loadTensorflowModel API');
  } else {
    issues.push('❌ Service does not use loadTensorflowModel');
  }
  
  // Check for TensorFlow.js (should NOT be present)
  if (serviceContent.includes('@tensorflow/tfjs')) {
    issues.push('❌ Service still imports TensorFlow.js (should be removed)');
  } else {
    passes.push('✅ Service does not import TensorFlow.js');
  }
  
  // Check for model.run() (the correct API)
  if (serviceContent.includes('model.run')) {
    passes.push('✅ Service uses model.run() for inference');
  } else {
    issues.push('❌ Service does not use model.run()');
  }
  
  // Check for 512-dim embedding
  if (serviceContent.includes('EMBEDDING_DIM = 512')) {
    passes.push('✅ Service configured for 512-dim embeddings');
  } else {
    issues.push('❌ Service not configured for 512-dim embeddings');
  }
} else {
  issues.push('❌ Service file missing: src/features/biometrics/face/faceNetService.ts');
}

// Check 3: package.json dependencies
const packagePath = path.join(projectRoot, 'package.json');
if (fs.existsSync(packagePath)) {
  const packageContent = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
  const deps = { ...packageContent.dependencies, ...packageContent.devDependencies };
  
  if (deps['react-native-fast-tflite']) {
    passes.push(`✅ react-native-fast-tflite installed: ${deps['react-native-fast-tflite']}`);
  } else {
    issues.push('❌ react-native-fast-tflite not installed');
  }
  
  if (deps['@tensorflow/tfjs'] || deps['@tensorflow/tfjs-react-native']) {
    issues.push('❌ TensorFlow.js packages still in dependencies (should be removed)');
  } else {
    passes.push('✅ TensorFlow.js packages removed from dependencies');
  }
} else {
  issues.push('❌ package.json not found');
}

// Check 4: app.json plugin configuration
const appJsonPath = path.join(projectRoot, 'app.json');
if (fs.existsSync(appJsonPath)) {
  const appJsonContent = JSON.parse(fs.readFileSync(appJsonPath, 'utf8'));
  const plugins = appJsonContent.expo?.plugins || [];
  
  const fastTflitePlugin = plugins.find(p => {
    if (typeof p === 'string') return p === 'react-native-fast-tflite';
    if (Array.isArray(p)) return p[0] === 'react-native-fast-tflite';
    return false;
  });
  
  if (fastTflitePlugin) {
    passes.push('✅ react-native-fast-tflite plugin configured in app.json');
    if (Array.isArray(fastTflitePlugin) && fastTflitePlugin[1]) {
      const config = fastTflitePlugin[1];
      if (config.enableCoreMLDelegate || config.enableAndroidGpuLibraries) {
        passes.push('✅ Hardware acceleration delegates configured');
      } else {
        issues.push('⚠️  Plugin configured but no acceleration delegates');
      }
    }
  } else {
    issues.push('❌ react-native-fast-tflite plugin not configured in app.json');
  }
} else {
  issues.push('❌ app.json not found');
}

// Check 5: Metro bundler configuration
const metroConfigPath = path.join(projectRoot, 'metro.config.js');
if (fs.existsSync(metroConfigPath)) {
  const metroContent = fs.readFileSync(metroConfigPath, 'utf8');
  if (metroContent.includes('tflite')) {
    passes.push('✅ Metro bundler configured for .tflite assets');
  } else {
    issues.push('❌ Metro bundler not configured for .tflite assets');
  }
} else {
  issues.push('❌ metro.config.js not found');
}

// Print results
console.log('📊 Validation Results:\n');
passes.forEach(p => console.log(p));
if (issues.length > 0) {
  console.log('\n⚠️  Issues Found:\n');
  issues.forEach(i => console.log(i));
}

console.log(`\n${passes.length} checks passed, ${issues.length} issues found`);

if (issues.length === 0) {
  console.log('\n✨ All checks passed! Implementation looks correct.');
  console.log('⚠️  Note: Runtime testing requires building and running the app on a device/emulator.');
  process.exit(0);
} else {
  console.log('\n❌ Issues found. Please fix the above problems.');
  process.exit(1);
}
