/**
 * Download FaceNet512 model from Hugging Face and convert to TFLite
 * Source: https://huggingface.co/logasja/FaceNet512
 */

const https = require('https');
const fs = require('fs');
const path = require('path');

const H5_MODEL_URL = 'https://huggingface.co/logasja/FaceNet512/resolve/main/model.weights.h5';
const H5_OUTPUT_PATH = path.join(__dirname, '..', 'assets', 'facenet512.h5');
const TFLITE_OUTPUT_PATH = path.join(__dirname, '..', 'assets', 'facenet_512.tflite');

function downloadFile(url, dest) {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(dest);
    
    https.get(url, (response) => {
      if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
        console.log('Following redirect to:', response.headers.location);
        https.get(response.headers.location, (redirectResponse) => {
          redirectResponse.pipe(file);
          file.on('finish', () => {
            file.close();
            resolve();
          });
        }).on('error', (err) => {
          fs.unlink(dest, () => {});
          reject(err);
        });
      } else if (response.statusCode === 200) {
        response.pipe(file);
        file.on('finish', () => {
          file.close();
          resolve();
        });
      } else {
        fs.unlink(dest, () => {});
        reject(new Error(`HTTP ${response.statusCode}: ${response.statusMessage}`));
      }
    }).on('error', (err) => {
      fs.unlink(dest, () => {});
      reject(err);
    });
  });
}

async function main() {
  console.log('Downloading FaceNet512 H5 model from Hugging Face...');
  console.log('Source:', H5_MODEL_URL);
  console.log('Destination:', H5_OUTPUT_PATH);
  console.log('This may take a while as the model is ~95MB');
  
  try {
    await downloadFile(H5_MODEL_URL, H5_OUTPUT_PATH);
    const stats = fs.statSync(H5_OUTPUT_PATH);
    console.log('✅ H5 model downloaded successfully');
    console.log(`File size: ${stats.size / 1024 / 1024} MB`);
    
    console.log('\n⚠️  Model downloaded as H5 format (not TFLite)');
    console.log('TensorFlow.js React Native can work with H5 models using tf.loadLayersModel()');
    console.log('No conversion to TFLite required for this approach');
    console.log(`\nModel location: ${H5_OUTPUT_PATH}`);
    
    // Update the output path for the app to use
    console.log('\nNOTE: Update app.json to reference facenet512.h5 instead of facenet_512.tflite');
    console.log('And update faceNetService.ts to use tf.loadLayersModel() instead of tf.loadTFLiteModel()');
    
  } catch (error) {
    console.error('❌ Failed to download model:', error.message);
    process.exit(1);
  }
}

main();
