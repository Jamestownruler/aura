const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// Add support for ML model files (FaceNet H5, TFLite)
config.resolver.assetExts.push('h5', 'tflite', 'bin');

module.exports = config;
