const fs = require('fs');
const path = require('path');
const normalizeText = (text) => String(text || '').trim().replace(/\s+/g, ' ').replace(/[\u2018\u2019\u201c\u201d]/g, '').toLowerCase();
const imageFolder = path.resolve('Face-Images', 'Face-Images');
const imageFiles = [];
const walk = (dir) => {
  for (const item of fs.readdirSync(dir)) {
    const itemPath = path.join(dir, item);
    if (fs.statSync(itemPath).isDirectory()) {
      walk(itemPath);
    } else {
      const ext = path.extname(itemPath).toLowerCase();
      if (['.jpg', '.jpeg', '.png', '.webp'].includes(ext)) {
        imageFiles.push(itemPath);
      }
    }
  }
};
walk(imageFolder);
console.log('imageFiles count', imageFiles.length);
console.log('imageFiles', imageFiles.map((p) => path.basename(p)).sort());
const imageMap = Object.fromEntries(imageFiles.map((filePath) => {
  const key = normalizeText(path.basename(filePath, path.extname(filePath)));
  return [key, path.basename(filePath)];
}));
console.log('imageMap keys', Object.keys(imageMap).sort());
const csv = fs.readFileSync('roster.csv', 'utf8');
const roster = csv.split(/\r?\n/).filter((l) => l.trim()).slice(1).map((line) => {
  const values = [];
  let cur = '';
  let inQuotes = false;
  for (const ch of line) {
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
  return {name: values[0], lrn: values[1]};
});
const prefixLastNames = ['de','del','dela','san','la','las','los','delos'];
const lastNameCandidates = (fullName) => {
  const name = String(fullName || '').trim();
  const normalizedName = normalizeText(name.replace(/,/g, ''));
  const words = normalizedName.split(' ').filter(Boolean);
  const candidates = new Set();
  if (name.includes(',')) {
    const lastNamePart = normalizeText(name.split(',')[0] || '');
    const lastNameWords = lastNamePart.split(' ').filter(Boolean);
    if (lastNameWords.length > 0) {
      candidates.add(lastNameWords.join(' '));
      candidates.add(lastNameWords[lastNameWords.length - 1]);
      if (lastNameWords.length > 1) {
        const penult = lastNameWords[lastNameWords.length - 2];
        if (prefixLastNames.includes(penult)) {
          candidates.add(lastNameWords.slice(-2).join(' '));
        }
      }
    }
  } else {
    if (words.length > 0) {
      candidates.add(words[words.length - 1]);
      if (words.length > 1) {
        candidates.add(words.slice(-2).join(' '));
        const penult = words[words.length - 2];
        if (prefixLastNames.includes(penult) && words.length > 2) {
          candidates.add(words.slice(-3).join(' '));
        }
      }
    }
  }
  return Array.from(candidates);
};
for (const row of roster) {
  if (['Pakingan, Klein G.', 'Ignaco, Solenn Angela P.'].includes(row.name)) {
    const candidates = lastNameCandidates(row.name);
    console.log('ROW', row.name);
    console.log('  candidates =', candidates);
    for (const c of candidates) {
      console.log('  match', c, '=>', Object.prototype.hasOwnProperty.call(imageMap, c), imageMap[c] || 'none');
    }
  }
}
