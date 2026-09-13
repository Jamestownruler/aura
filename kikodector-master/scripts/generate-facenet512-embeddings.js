const fs = require('fs');
const path = require('path');

const argv = process.argv.slice(2);

const usage = `Usage:
  node ./scripts/generate-facenet512-embeddings.js --roster ./roster.csv --images "./Face-Images" --output ./betelgeuse-embeddings-facenet512.json [--model ./assets/facenet.tflite]

Options:
  --roster        CSV roster path containing lrn,name,gender
  --images        Folder containing image files named by last name
  --output        Output JSON file path for 512-dim embeddings (default ./betelgeuse-embeddings-facenet512.json)
  --model         Path to FaceNet TFLite model (default ./assets/facenet.tflite)
  --help, -h      Show this help message

Note: This script generates 512-dim FaceNet embeddings using the TFLite model.
Current existing embeddings are 128-dim and need to be regenerated after FaceNet512 model implementation.
`;

function parseArgs(args) {
  const options = {};
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--roster') options.roster = args[++i];
    else if (arg === '--images') options.images = args[++i];
    else if (arg === '--output') options.output = args[++i];
    else if (arg === '--model') options.modelPath = args[++i];
    else if (arg === '--help' || arg === '-h') options.help = true;
  }
  return options;
}

function normalizeText(text) {
  return String(text || '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[\u2018\u2019\u201c\u201d]/g, '')
    .toLowerCase();
}

function parseCsv(content) {
  const rows = [];
  const lines = content.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length === 0) return rows;

  const headers = lines[0].split(',').map((header) => normalizeText(header));

  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    const values = [];
    let cur = '';
    let inQuotes = false;
    for (let j = 0; j < line.length; j += 1) {
      const ch = line[j];
      if (ch === '"') {
        inQuotes = !inQuotes;
        continue;
      }
      if (ch === ',' && !inQuotes) {
        values.push(cur.trim());
        cur = '';
        continue;
      }
      cur += ch;
    }
    values.push(cur.trim());
    if (values.length !== headers.length) {
      console.warn(`Skipping malformed CSV line ${i + 1}: expected ${headers.length} columns but got ${values.length}`);
      continue;
    }
    const record = {};
    headers.forEach((header, index) => {
      record[header] = values[index];
    });
    rows.push(record);
  }
  return rows;
}

function fieldName(record, names) {
  for (const name of names) {
    if (Object.prototype.hasOwnProperty.call(record, name)) return name;
  }
  return null;
}

function lastNameCandidates(fullName) {
  const normalized = normalizeText(fullName).replace(/,/g, '');
  const words = normalized.split(' ').filter(Boolean);
  if (words.length === 0) return [];

  if (fullName.includes(',')) {
    return [words[0]];
  }

  const prefixLastNames = ['de', 'del', 'dela', 'san', 'la', 'las', 'los'];
  if (words.length >= 2) {
    const penultimate = words[words.length - 2];
    if (prefixLastNames.includes(penultimate)) {
      return [words.slice(-2).join(' '), words[words.length - 1]];
    }
  }

  return [words[words.length - 1]];
}

function buildImageMap(imageFiles) {
  const map = {};
  for (const fileName of imageFiles) {
    const ext = path.extname(fileName).toLowerCase();
    const base = path.basename(fileName, ext);
    const normalized = normalizeText(base);
    if (normalized) map[normalized] = fileName;
  }
  return map;
}

function matchImage(lastNameCandidates, imageMap) {
  for (const candidate of lastNameCandidates) {
    if (candidate in imageMap) return imageMap[candidate];
  }
  return null;
}

async function requireDependencies() {
  let tf;
  let tflite;
  let sharp;

  try {
    tf = require('@tensorflow/tfjs-node');
    tflite = require('@tensorflow/tfjs-tflite');
    sharp = require('sharp');
  } catch (err) {
    console.error('Missing required dependencies for embedding generation. Install the following packages and try again:');
    console.error('  npm install --save-dev @tensorflow/tfjs-node @tensorflow/tfjs-tflite sharp');
    console.error('If you are using Windows, make sure your environment can install sharp and tfjs-node binaries.');
    console.error('Original error:', err.message || err);
    process.exit(1);
  }

  return { tf, tflite, sharp };
}

async function loadEmbeddingModel(modelPath, tflite) {
  if (!fs.existsSync(modelPath)) {
    throw new Error(`FaceNet model file not found at ${modelPath}`);
  }

  const absoluteModelPath = path.resolve(modelPath);
  console.log(`Loading FaceNet512 model from ${absoluteModelPath} ...`);

  const model = await tflite.loadTFLiteModel(absoluteModelPath);
  if (!model || typeof model.predict !== 'function') {
    throw new Error('Loaded FaceNet model does not expose a predict() function.');
  }
  return model;
}

async function makeInputTensor(imagePath, tf, sharp) {
  const preview = await sharp(imagePath)
    .resize(160, 160, {
      fit: 'cover',
      position: 'center',
    })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const { data, info } = preview;
  if (info.channels < 3) {
    throw new Error(`Image ${imagePath} did not contain at least 3 color channels`);
  }

  const numPixels = info.width * info.height;
  const floatData = new Float32Array(numPixels * 3);
  let outIndex = 0;

  for (let i = 0; i < data.length; i += info.channels) {
    floatData[outIndex++] = (data[i] - 127.5) / 127.5;
    floatData[outIndex++] = (data[i + 1] - 127.5) / 127.5;
    floatData[outIndex++] = (data[i + 2] - 127.5) / 127.5;
  }

  return tf.tensor4d(floatData, [1, info.height, info.width, 3], 'float32');
}

async function extractEmbedding(model, imagePath, tf, sharp) {
  const tensor = await makeInputTensor(imagePath, tf, sharp);

  try {
    const result = model.predict(tensor);
    const outputTensor = Array.isArray(result) ? result[0] : result;
    const outputData = await outputTensor.data();
    const embedding = Array.from(outputData).map((value) => Number(value));

    // FaceNet512 expects 512-dim embeddings
    if (embedding.length !== 512) {
      throw new Error(`Unexpected embedding length ${embedding.length} for ${imagePath}, expected 512 for FaceNet512`);
    }
    return embedding;
  } finally {
    tensor.dispose();
  }
}

async function main() {
  const options = parseArgs(argv);
  if (options.help || !options.roster || !options.images) {
    console.log(usage);
    process.exit(options.help ? 0 : 1);
  }

  const rosterPath = path.resolve(options.roster);
  const imageDir = path.resolve(options.images);
  const outputPath = path.resolve(options.output || path.join(__dirname, '..', 'betelgeuse-embeddings-facenet512.json'));
  const modelPath = path.resolve(options.modelPath || path.join(__dirname, '..', 'assets', 'facenet.tflite'));

  if (!fs.existsSync(rosterPath)) {
    console.error(`Roster file not found: ${rosterPath}`);
    process.exit(1);
  }

  if (!fs.existsSync(imageDir) || !fs.statSync(imageDir).isDirectory()) {
    console.error(`Image folder not found or not a directory: ${imageDir}`);
    process.exit(1);
  }

  let rows = [];
  const unmatched = [];

  const csvText = fs.readFileSync(rosterPath, 'utf8');
  const roster = parseCsv(csvText);
  if (roster.length === 0) {
    console.error('Roster CSV is empty or invalid.');
    process.exit(1);
  }

  const imageFiles = fs.existsSync(imageDir)
    ? fs.readdirSync(imageDir).filter((file) => {
        const ext = path.extname(file).toLowerCase();
        return ['.jpg', '.jpeg', '.png', '.webp'].includes(ext);
      })
    : [];
  const imageMap = buildImageMap(imageFiles);

  const lrnField = fieldName(roster[0], ['lrn', 'student_lrn', 'id']);
  const nameField = fieldName(roster[0], ['name', 'full_name', 'student_name']);
  const genderField = fieldName(roster[0], ['gender', 'sex']);

  if (!lrnField || !nameField || !genderField) {
    console.error('Roster CSV must include headers: lrn,name,gender');
    process.exit(1);
  }

  for (const record of roster) {
    const lrn = record[lrnField]?.trim();
    const name = record[nameField]?.trim();
    const gender = (record[genderField] || '').trim().toUpperCase();

    if (!lrn || !name) {
      unmatched.push({ reason: 'Missing lrn or name', record });
      continue;
    }

    const candidates = lastNameCandidates(name);
    const matchedFile = matchImage(candidates, imageMap);
    if (!matchedFile) {
      unmatched.push({ reason: 'No matching image file found', lrn, name, candidates });
    }

    rows.push({
      lrn,
      name,
      gender: gender || 'UNKNOWN',
      photo_filename: matchedFile || null,
      image_file: matchedFile ? path.join(imageDir, matchedFile) : null,
    });
  }

  console.log(`Found ${rows.length} roster rows, ${unmatched.length} unmatched.`);
  if (unmatched.length > 0) {
    console.warn('Some roster records were not matched to a photo file.');
  }

  const { tf, tflite, sharp } = await requireDependencies();
  const model = await loadEmbeddingModel(modelPath, tflite);

  const embeddings = {};

  for (const row of rows) {
    if (!row.image_file) {
      console.warn(`Skipping ${row.lrn} (${row.name}) - no image file`);
      continue;
    }

    try {
      console.log(`Generating 512-dim embedding for ${row.lrn} (${row.name}) from ${row.image_file}`);
      const embedding = await extractEmbedding(model, row.image_file, tf, sharp);
      embeddings[row.lrn] = embedding;
      console.log(`✅ Generated embedding for ${row.lrn} (${row.name})`);
    } catch (err) {
      console.error(`❌ Embedding generation failed for ${row.lrn} (${row.name}):`, err.message || err);
    }
  }

  console.log(`Generated embeddings for ${Object.keys(embeddings).length} students`);
  fs.writeFileSync(outputPath, JSON.stringify(embeddings, null, 2), 'utf8');
  console.log(`Embeddings saved to ${outputPath}`);

  if (unmatched.length > 0) {
    const unmatchedPath = path.join(__dirname, 'generate-facenet512-unmatched.json');
    fs.writeFileSync(unmatchedPath, JSON.stringify(unmatched, null, 2), 'utf8');
    console.warn(`Saved unmatched roster records to ${unmatchedPath}`);
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error('Unexpected error:', error.message || error);
    process.exit(1);
  });
}

module.exports = {
  parseCsv,
  normalizeText,
  lastNameCandidates,
  buildImageMap,
  matchImage,
  requireDependencies,
  loadEmbeddingModel,
  makeInputTensor,
  extractEmbedding,
};