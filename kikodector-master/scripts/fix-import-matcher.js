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
const hashStart = t.indexOf('function hashString(value) {', second);
if (hashStart === -1) {
  console.error('Could not find hashString start after duplicate matcher');
  process.exit(1);
}
const newFn = `function matchImageToRoster(variants, imageIndex) {
  for (const variant of variants) {
    if (imageIndex[variant]) return imageIndex[variant];
  }

  for (const variant of variants) {
    if (variant.length < 3) continue;
    const escaped = variant.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&");
    const regex = new RegExp("\\b" + escaped + "\\b");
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

const before = t.slice(0, second);
const after = t.slice(hashStart);
fs.writeFileSync(p, before + newFn + after, 'utf8');
console.log('patched duplicate matcher');
