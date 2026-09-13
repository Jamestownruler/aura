/**
 * Backup script for existing FaceNet embeddings before AdaFace migration
 */

const fs = require('fs');
const path = require('path');

const sourceFile = path.join(__dirname, '..', 'betelgeuse-embeddings.json');
const backupFile = path.join(__dirname, '..', 'betelgeuse-embeddings-facenet-backup.json');

try {
  if (fs.existsSync(sourceFile)) {
    const embeddings = fs.readFileSync(sourceFile, 'utf8');
    fs.writeFileSync(backupFile, embeddings);
    console.log('✅ Backup created successfully');
    console.log(`Source: ${sourceFile}`);
    console.log(`Backup: ${backupFile}`);

    const data = JSON.parse(embeddings);
    const sampleKey = Object.keys(data)[0];
    const sampleEmbedding = data[sampleKey];
    console.log(`\nBackup info:`);
    console.log(`- Total students: ${Object.keys(data).length}`);
    console.log(`- Embedding dimension: ${sampleEmbedding ? sampleEmbedding.length : 'unknown'}`);
    console.log(`- Model: FaceNet (128-dim)`);
  } else {
    console.log('❌ Source embeddings file not found');
    process.exit(1);
  }
} catch (error) {
  console.error('❌ Backup failed:', error.message);
  process.exit(1);
}