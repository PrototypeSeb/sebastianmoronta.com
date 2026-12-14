/*
  Generates the favicon set from the design system. Run with `npm run generate:favicon`.

  WHY THIS EXISTS. The site shipped with Astro's stock logo as its favicon —
  the one piece of someone else's branding left in a site whose whole argument
  is that the details were decided. This renders the site's own mark instead:
  the SM wordmark, white out of forest, the same object the header carries.

  RULE 5. Colours come from src/styles/tokens.css, never hardcoded here. Same
  contract as generate-og-image.mjs.

  RULE 4. Anton, which is one of its four permitted uses — the wordmark. The
  28px display floor governs type set on a page and does not apply to a 16px
  browser-chrome icon, which is why the glyphs are rendered to bitmaps here
  rather than set as live text.

  WHY PNG AND ICO, AND NO SVG. An SVG favicon carrying <text> renders in the
  VIEWER's fonts, and nobody has Anton installed — so an SVG would silently
  fall back to whatever condensed sans the machine has and the mark would be
  wrong on every visitor's tab. Rendering here, where fontconfig can see
  scripts/fonts/Anton-Regular.ttf, is the only way to guarantee the real
  letterforms. PNG favicons are supported everywhere that matters; the .ico
  carries the same PNGs for older Windows surfaces.
*/
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureFontconfig } from './lib/fontconfig.mjs';
import { createTokenReader } from './lib/tokens.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const fontDir = path.join(here, 'fonts');
const outDir = path.join(root, 'public');

ensureFontconfig({
  siteRoot: root,
  fontDir,
  scriptPath: fileURLToPath(import.meta.url),
  readyEnvVar: '__FAVICON_FONTCONFIG_READY',
});

const { default: sharp } = await import('sharp');

// ---- tokens --------------------------------------------------------------
const token = createTokenReader(root);
const forest = token('forest');
const paper = token('paper');

// ---- geometry ------------------------------------------------------------
// Rendered at 512 and downsampled, so the small sizes stay clean.
//
// The header mark sets SM at --d-mark (28px) inside --mark-field (48px), which
// leaves a lot of air. That is right at 48px on a page and wrong at 16px in a
// browser tab, where the letters have to survive being four pixels tall. The
// type is therefore proportionally larger here and the corner radius is scaled
// from --r-1 rather than left at 2px, which at 512 would be invisible.
const S = 512;
const FONT = Math.round(S * 0.52);   // vs 0.58 on the header mark
const RADIUS = Math.round(S * 0.055);

// Anton's cap height is 0.859em (tokens.css). librsvg's dominant-baseline
// support is unreliable, so the baseline is computed rather than declared:
// centring the CAP box, not the em box, is what makes the letters look
// optically centred instead of sitting low.
const baseline = Math.round(S / 2 + (0.859 * FONT) / 2);

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}">
  <rect width="${S}" height="${S}" rx="${RADIUS}" ry="${RADIUS}" fill="${forest}"/>
  <text x="${S / 2}" y="${baseline}"
        font-family="Anton" font-size="${FONT}"
        fill="${paper}" text-anchor="middle"
        letter-spacing="${(S * 0.005).toFixed(1)}">SM</text>
</svg>`;

const master = await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toBuffer();

// ---- PNG set -------------------------------------------------------------
const sizes = [
  ['favicon-32.png', 32],
  ['favicon-192.png', 192],
  ['apple-touch-icon.png', 180],
];
for (const [name, px] of sizes) {
  await sharp(master).resize(px, px, { fit: 'cover' }).png({ compressionLevel: 9 }).toFile(path.join(outDir, name));
  console.log('wrote public/' + name);
}

// ---- .ico ----------------------------------------------------------------
// ICO has embedded PNG entries since Vista, so this is a container around the
// same bitmaps rather than a separate BMP encoding path.
//   ICONDIR    6 bytes: reserved(2)=0, type(2)=1, count(2)
//   ICONDIRENTRY 16 bytes each, then the image payloads
const icoSizes = [16, 32, 48];
const pngs = [];
for (const px of icoSizes) {
  pngs.push(await sharp(master).resize(px, px, { fit: 'cover' }).png({ compressionLevel: 9 }).toBuffer());
}
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(icoSizes.length, 4);

let offset = 6 + 16 * icoSizes.length;
const entries = [];
for (let i = 0; i < icoSizes.length; i++) {
  const e = Buffer.alloc(16);
  // 0 means 256 in this field; none of our sizes hit that, but be explicit.
  e.writeUInt8(icoSizes[i] >= 256 ? 0 : icoSizes[i], 0);
  e.writeUInt8(icoSizes[i] >= 256 ? 0 : icoSizes[i], 1);
  e.writeUInt8(0, 2);          // palette count
  e.writeUInt8(0, 3);          // reserved
  e.writeUInt16LE(1, 4);       // colour planes
  e.writeUInt16LE(32, 6);      // bits per pixel
  e.writeUInt32LE(pngs[i].length, 8);
  e.writeUInt32LE(offset, 12);
  offset += pngs[i].length;
  entries.push(e);
}
fs.writeFileSync(path.join(outDir, 'favicon.ico'), Buffer.concat([header, ...entries, ...pngs]));
console.log('wrote public/favicon.ico (' + icoSizes.join('/') + ')');

// The stock Astro SVG is removed rather than left orphaned: an unreferenced
// file in public/ is served forever and invites someone to point at it again.
const stale = path.join(outDir, 'favicon.svg');
if (fs.existsSync(stale)) {
  fs.rmSync(stale);
  console.log("removed public/favicon.svg (Astro's stock mark)");
}
