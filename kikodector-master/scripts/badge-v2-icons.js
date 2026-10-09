// One-shot: badge v2 icons. Run: node ./scripts/badge-v2-icons.js
const sharp = require('sharp');

async function badge(src, dest, size) {
  const badgeH = Math.round(size * 0.28);
  const fontSize = Math.round(badgeH * 0.62);
  const svg =
    "<svg width='" + size + "' height='" + badgeH + "'>" +
    "<rect x='0' y='0' width='" + size + "' height='" + badgeH + "' fill='#5B5BD6'/>" +
    "<text x='50%' y='68%' font-family='sans-serif' font-size='" + fontSize + "' font-weight='bold' fill='white' text-anchor='middle'>V2</text>" +
    "</svg>";
  await sharp(src)
    .resize(size, size)
    .composite([{ input: Buffer.from(svg), top: size - badgeH, left: 0 }])
    .png()
    .toFile(dest);
  console.log('wrote', dest);
}

(async () => {
  await badge('assets/images/icon.png', 'assets/images/icon.v2.png', 1024);
  await badge(
    'assets/images/android-icon-foreground.png',
    'assets/images/android-icon-foreground.v2.png',
    1024
  );
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
