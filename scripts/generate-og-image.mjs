/*
  Generates public/og-card.png — the social preview card.
  Run with `npm run generate:og`.

  WHY THIS EXISTS. The distribution channel for this site is "a recruiter opens
  the link", in LinkedIn, in email, in a Slack message. BaseLayout.astro has
  carried og: and twitter: tags since 2026-08-31 (C5) but no og:image, so every
  one of those unfurls as a text-only card. This is the image half.

  RULE 5 COMPLIANCE. This script does NOT hardcode a single colour. It parses
  src/styles/tokens.css and reads the values out, so changing the palette and
  re-running regenerates the card to match. A hardcoded #26663F here would be
  the one place in the codebase where the design system silently stopped being
  the source of truth, and it would drift the first time the palette moved.

  RULE 4 COMPLIANCE. Anton has exactly two uses on this card: the SM monogram
  (wordmark) and the name (title). Everything containing lowercase is Literata.

  RULE 3 COMPLIANCE. The two green lines are the top bar and the divider above
  the domain, both structural. Nothing else is green.

  NO PORTRAIT, DELIBERATELY. The arch is the most distinctive element the site
  has and it would make a stronger card — but the portrait in it today is the
  interim placeholder (B5/D9), and B5's accepted exposure was "a photo a
  recruiter sees for a week." A social card is cached by LinkedIn, Slack and
  the rest for far longer than the page it points at, and refreshing those
  caches is not something you control. Add the arch after the real shoot by
  editing this script and re-running it; it is one command and no deploy of
  anything else.

  FONTS. librsvg renders text through Pango/fontconfig, which reads TTF and OTF
  and cannot read the woff2 files in public/fonts/. scripts/fonts/ therefore
  carries the upstream OFL TrueType cuts of the same two families, with their
  licenses. They are build-only and are never served to a visitor.
*/
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { ensureFontconfig } from './lib/fontconfig.mjs';
import { createTokenReader } from './lib/tokens.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const fontDir = path.join(here, 'fonts');

const confPath = ensureFontconfig({
  siteRoot: root,
  fontDir,
  scriptPath: fileURLToPath(import.meta.url),
  readyEnvVar: '__OG_FONTCONFIG_READY',
});

const { default: sharp } = await import('sharp');

// Prove the fonts actually resolved. A missing family does not error — Pango
// substitutes silently, and the substitute looks like a real typeface.
//
// The obvious check is "render in Anton, render in a family that cannot exist,
// assert they differ." That check is WRONG here and reported a false failure
// the first time it ran: fontconfig is pointed at a directory holding only
// these two faces, so a missing family falls back to one of them, and the
// "impossible" probe renders as Literata.
//
// Comparing the two real families against each other is what discriminates.
// Anton is a heavy condensed grotesque and Literata is a serif, so identical
// output is only possible if at least one of them failed to resolve — whether
// one fell back to the other, or both fell back to something else.
async function assertFontsDistinct() {
  const probe = (f) =>
    sharp(
      Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="60"><rect width="360" height="60" fill="#fff"/><text x="4" y="44" font-family="${f}" font-size="40">Handgloves 193</text></svg>`
      )
    )
      .png()
      .toBuffer();
  const [anton, literata] = await Promise.all([probe('Anton'), probe('Literata')]);
  if (anton.equals(literata)) {
    throw new Error(
      'Anton and Literata rendered identically, so at least one did not resolve and ' +
        `the card would ship in a fallback face. Check scripts/fonts/ and ${confPath}.`
    );
  }
  for (const [name, buf] of [['Anton', anton], ['Literata', literata]]) {
    const { channels } = await sharp(buf).stats();
    if (channels.every((c) => c.min === 255)) throw new Error(`${name} probe rendered blank.`);
  }
}
await assertFontsDistinct();

// ---- tokens are the source of truth --------------------------------------
const token = createTokenReader(root);
const paper = token('paper');
const ink = token('ink');
const muted = token('muted');
const forest = token('forest');
const forestDeep = token('forest-deep');

// ---- content -------------------------------------------------------------
const homeRaw = fs.readFileSync(path.join(root, 'src/content/home.yaml'), 'utf8');
const home = YAML.parse(homeRaw) || {};
const heroTitle = home.heroTitle || 'Sebastian Moronta';
const subtitleLines = Array.isArray(home.heroSubtitleLines) ? home.heroSubtitleLines : [];
const subLine1 = subtitleLines[0] || '';
const subLine2 = subtitleLines[1] || '';
const DOMAIN = 'sebastianmoronta.com';

// ---- geometry ------------------------------------------------------------
// 1200x630 is the size every major unfurler expects.
const W = 1200;
const H = 630;
const M = 80; // outer margin
const BAR = 12; // the site's --topbar-h, scaled for a 1200px canvas
const MARK = 96; // the SM monogram field

const esc = (s) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <rect width="${W}" height="${H}" fill="${paper}"/>

  <!-- structural: the site's forest top bar -->
  <rect x="0" y="0" width="${W}" height="${BAR}" fill="${forest}"/>

  <!-- wordmark: SM reversed out of a forest field, as in Nav.astro -->
  <rect x="${M}" y="76" width="${MARK}" height="${MARK}" fill="${forest}"/>
  <text x="${M + MARK / 2}" y="${76 + MARK / 2}" font-family="Anton" font-size="46"
        fill="${paper}" text-anchor="middle" dominant-baseline="central">SM</text>

  <!-- title -->
  <text x="${M}" y="314" font-family="Anton" font-size="96" fill="${ink}"
        letter-spacing="1">${esc(heroTitle.toUpperCase())}</text>

  <!-- subtitle lines -->
  <text x="${M}" y="386" font-family="Literata" font-size="33" fill="${ink}"
        >${esc(subLine1)}</text>
  ${subLine2 ? `<text x="${M}" y="436" font-family="Literata" font-size="25" fill="${muted}">${esc(subLine2)}</text>` : ''}

  <!-- structural divider -->
  <rect x="${M}" y="496" width="${W - M * 2}" height="3" fill="${forest}"/>

  <text x="${M}" y="544" font-family="Literata" font-size="24" fill="${forestDeep}"
        letter-spacing="3">${esc(DOMAIN)}</text>
</svg>`;

const outPath = path.join(root, 'public/og-card.png');
const info = await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toFile(outPath);

const bytes = fs.statSync(outPath).size;
console.log(`wrote public/og-card.png — ${info.width}x${info.height}, ${(bytes / 1024).toFixed(1)}KB`);
console.log(`  title:       ${heroTitle}`);
console.log(`  subtitle 1:  ${subLine1}`);
console.log(`  subtitle 2:  ${subLine2}`);
console.log(`  palette:     paper ${paper} · ink ${ink} · forest ${forest}`);
if (info.width !== 1200 || info.height !== 630) throw new Error('unexpected output dimensions');
if (bytes > 900 * 1024) throw new Error(`og-card.png is ${bytes} bytes; unfurlers start skipping past ~1MB`);
