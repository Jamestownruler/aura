const fs = require('fs');
const path = require('path');

const argv = require('process').argv.slice(2);

const usage = `Usage:
  node ./scripts/import-roster-from-images.js --roster ./roster.csv --images "./Face-Images" [--output ./scripts/roster-with-images.json]

Options:
  --roster   Path to a CSV export of your student roster containing lrn,name,gender
  --images   Path to the folder containing image files named by last name
  --output   Optional output JSON path (defaults to ./scripts/roster-with-images.json)
`;

function parseArgs(args) {
  const result = {};
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--roster' && typeof args[i + 1] === 'string') {
      result.roster = args[++i];
    } else if (arg === '--images' && typeof args[i + 1] === 'string') {
      result.images = args[++i];
    } else if (arg === '--output' && typeof args[i + 1] === 'string') {
      result.output = args[++i];
    } else if (arg === '--help' || arg === '-h') {
      result.help = true;
    }
  }
  return result;
}

function normalizeText(text) {
  return String(text || '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[\u2018\u2019\u201c\u201d]/g, '')
    .toLowerCase();
}

function parseCsv(content) {
  const lines = content.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length === 0) return [];

  const headers = lines[0]
    .split(',')
    .map((header) => normalizeText(header));

  const rows = [];
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    const values = [];
    let current = '';
    let insideQuotes = false;
    for (let j = 0; j < line.length; j += 1) {
      const char = line[j];
      if (char === '"') {
        insideQuotes = !insideQuotes;
        continue;
      }
      if (char === ',' && !insideQuotes) {
        values.push(current.trim());
        current = '';
        continue;
      }
      current += char;
    }
    values.push(current.trim());

    if (values.length !== headers.length) {
      console.warn(`Skipping malformed CSV line ${i + 1}: expected ${headers.length} columns but found ${values.length}`);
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

function lastNameCandidates(fullName) {
  const normalized = normalizeText(fullName).replace(/,/g, '');
  const words = normalized.split(' ').filter(Boolean);
  if (words.length === 0) return [];

  if (fullName.includes(',')) {
    return [words[0]];
  }

  // common prefixes for multi-word last names
  const suffixes = ['de', 'del', 'dela', 'san', 'la', 'las', 'los'];
  if (words.length >= 2) {
    const tail = words.slice(-2).join(' ');
    const firstOfTail = words[words.length - 2];
    if (suffixes.includes(firstOfTail)) {
      return [tail, words[words.length - 1]];
    }
  }

  return [words[words.length - 1]];
}

function fieldName(record, names) {
  for (const candidate of names) {
    if (Object.prototype.hasOwnProperty.call(record, candidate)) return candidate;
  }
  return null;
}

function matchImageFile(lastName, imageMap) {
  const normalizedLastName = normalizeText(lastName);
  if (!normalizedLastName) return null;

  if (Object.prototype.hasOwnProperty.call(imageMap, normalizedLastName)) {
    return imageMap[normalizedLastName];
  }

  const candidate = Object.keys(imageMap).find((fileLastName) => fileLastName === normalizedLastName);
  return candidate ? imageMap[candidate] : null;
}

function buildImageLastNameMap(imageFiles) {
  const imageMap = {};
  for (const fileName of imageFiles) {
    const lastName = normalizeText(path.basename(fileName, path.extname(fileName)));
    if (!lastName) continue;
    imageMap[lastName] = fileName;
  }
  return imageMap;
}

async function main() {
  const options = parseArgs(argv);
  if (options.help || !options.roster || !options.images) {
    console.log(usage);
    process.exit(options.help ? 0 : 1);
  }

  const rosterPath = path.resolve(options.roster);
  const imageFolder = path.resolve(options.images);
  const outputPath = path.resolve(options.output || path.join(__dirname, 'roster-with-images.json'));

  if (!fs.existsSync(rosterPath)) {
    console.error(`Roster file not found: ${rosterPath}`);
    process.exit(1);
  }

  if (!fs.existsSync(imageFolder) || !fs.statSync(imageFolder).isDirectory()) {
    console.error(`Image folder not found or not a directory: ${imageFolder}`);
    process.exit(1);
  }

  const csvContent = fs.readFileSync(rosterPath, 'utf8');
  const roster = parseCsv(csvContent);
  if (roster.length === 0) {
    console.error('Roster CSV is empty or invalid. Make sure it has a header row and values.');
    process.exit(1);
  }

  const imageFiles = fs.readdirSync(imageFolder).filter((file) => {
    const ext = path.extname(file).toLowerCase();
    return ['.jpg', '.jpeg', '.png', '.webp'].includes(ext);
  });

  const imageMap = buildImageLastNameMap(imageFiles);
  const lrnField = fieldName(roster[0], ['lrn', 'student_lrn', 'id']);
  const nameField = fieldName(roster[0], ['name', 'full_name', 'student_name']);
  const genderField = fieldName(roster[0], ['gender', 'sex']);

  if (!lrnField || !nameField || !genderField) {
    console.error('Roster CSV must include headers: lrn, name, gender');
    process.exit(1);
  }

  const outputRows = [];
  const unmatched = [];

  for (const record of roster) {
    const lrn = record[lrnField]?.trim();
    const name = record[nameField]?.trim();
    const gender = record[genderField]?.trim().toUpperCase();

    if (!lrn || !name) {
      unmatched.push({ reason: 'Missing lrn or name', record });
      continue;
    }

    const candidates = lastNameCandidates(name);
    let imageFile = null;
    for (const candidate of candidates) {
      imageFile = matchImageFile(candidate, imageMap);
      if (imageFile) break;
    }

    if (!imageFile) {
      unmatched.push({ reason: 'No matching image file found', lrn, name, candidates });
    }

    outputRows.push({
      lrn,
      name,
      gender,
      imageFile,
      lastNameCandidates: candidates,
    });
  }

  fs.writeFileSync(outputPath, JSON.stringify(outputRows, null, 2), 'utf8');
  console.log(`✅ Saved roster mapping to ${outputPath}`);

  if (unmatched.length > 0) {
    const unmatchedPath = path.join(path.dirname(outputPath), 'roster-unmatched.json');
    fs.writeFileSync(unmatchedPath, JSON.stringify(unmatched, null, 2), 'utf8');
    console.warn(`⚠️  ${unmatched.length} unmatched roster records were found. See ${unmatchedPath}`);
  } else {
    console.log('✅ All roster rows were matched to image files successfully.');
  }
}

main().catch((error) => {
  console.error('Unexpected error:', error);
  process.exit(1);
});
