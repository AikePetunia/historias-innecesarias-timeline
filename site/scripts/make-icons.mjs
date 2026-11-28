// Genera los íconos de la app y la imagen para compartir (og.png) a partir de la marca del canal.
// Uso (desde site/): node scripts/make-icons.mjs
import sharp from "sharp";

for (const [name, size] of [["apple-touch-icon.png", 180], ["icon-192.png", 192], ["icon-512.png", 512]]) {
  await sharp("../assets/marca/logo-youtube.avif").resize(size, size).png().toFile(`public/${name}`);
}

const logo = await sharp("public/marca/logo.avif").resize({ width: 760 }).toBuffer();
const og = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
  <rect width="1200" height="630" fill="#010024"/>
  <text x="600" y="458" text-anchor="middle" font-family="Nunito Sans, DejaVu Sans, sans-serif" font-size="40" fill="#EEEEF7">La línea del tiempo de sus historias</text>
  <text x="600" y="565" text-anchor="middle" font-family="Nunito Sans, DejaVu Sans, sans-serif" font-size="26" fill="#A2A2C4">Proyecto hecho por fans · no oficial</text>
</svg>`;
await sharp(Buffer.from(og)).composite([{ input: logo, left: 220, top: 105 }]).png({ compressionLevel: 9 }).toFile("public/og.png");
console.log("ok");
