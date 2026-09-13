const fs = require('fs');
const p = 'scripts/import-betelgeuse-biometrics.js';
let t = fs.readFileSync(p, 'utf8');
const sig = 'function matchImageToRoster(variants, imageIndex) {';
const first = t.indexOf(sig);
const second = t.indexOf(sig, first + 1);
if (first === -1 || second === -1) {
  console.error('Could not find duplicate matcher signatures');
  process.exit(1);
}
const walk = t.indexOf('function walkImages(dir) {', first);
if (walk === -1) {
  console.error('Could not find walkImages after first matcher');
  process.exit(1);
}
// Remove first duplicate matcher entirely.
t = t.slice(0, first) + t.slice(walk);
const start = t.indexOf(sig);
if (start === -1) {
  console.error('Matcher not found after removal');
  process.exit(1);
}
const hashStart = t.indexOf('function hashString(value) {', start);
if (hashStart === -1) {
  console.error('Could not find hashString after matcher');
  process.exit(1);
}
const improved = `function matchImageToRoster(variants, imageIndex) {
  for (const variant of variants) {
    if (imageIndex[variant]) return imageIndex[variant];
  }

  for (const variant of variants) {
    if (variant.length < 3) continue;
    const escaped = variant.replace(/[-/\\^$*+?.()|[\\]{}]/g, '\\\$&');
    const regex = new RegExp('\\b' + escaped + '\\b');
    for (const [key, filePath] of Object.entries(imageIndex)) {
      if (regex.test(key)) return filePath;
      const keyWords = key.split(' ').filter(Boolean);
      const variantWords = variant.split(' ').filter(Boolean);
      if (variantWords.length > 0 && variantWords.every((word) => keyWords.includes(word))) {
        return filePath;
      }
    }
  }

  return null;
}

`;

t = t.slice(0, start) + improved + t.slice(hashStart);
fs.writeFileSync(p, t, 'utf8');
console.log('fixed import-betelgeuse-biometrics.js');
