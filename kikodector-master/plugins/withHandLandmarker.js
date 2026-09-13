/**
 * Local Expo Config Plugin wrapper for MediaPipe Hand Landmarker
 * 
 * This plugin wraps the expo-vision-camera-v4-mediapipe functionality
 * to work around the module export issue.
 */

const withHandLandmarkerPlugin = require("expo-vision-camera-v4-mediapipe/plugin");

function withHandLandmarker(config, options = {}) {
  console.log("[Local Plugin] Wrapping expo-vision-camera-v4-mediapipe plugin");
  
  // Default options for palm recognition
  const defaultOptions = {
    numHands: 2,
    minDetectionConfidence: 0.4,
    minPresenceConfidence: 0.4,
    minTrackingConfidence: 0.4,
    enablePose: false,
    enableFace: false
  };
  
  // Call the actual plugin function with merged options
  return withHandLandmarkerPlugin(config, { ...defaultOptions, ...options });
}

module.exports = withHandLandmarker;
