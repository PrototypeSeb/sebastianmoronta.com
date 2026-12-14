/*
  Generates public/resume.pdf. Run with `npm run generate:resume`.

  Reads the palette from src/styles/tokens.css, contact details from
  src/content/site.yaml, and modular content from src/content/resume.yaml and
  src/content/resume-bullets.yaml so the published PDF never drifts from the site.

  RULE 5 COMPLIANCE. The palette is read out of src/styles/tokens.css rather
  than hardcoded, the same way generate-og-image.mjs does it. The scratchpad
  original carried #101D18, #55645D and #26663F as literals — which happened to
  match, and would have silently stopped matching the first time the palette
  moved.

  THE PUBLISHED ADDRESS COMES FROM src/content/site.yaml, for the same reason.
  contact@ became me@ on the site on 2026-09-03 and this document did not
  follow, so a reader holding both had two addresses and no way to tell which
  one was live. It is now one edit in one place.

  GATE CHECK 9 IS ENFORCED ON THE OUTPUT rather than trusted from the input.
  This is a published-asset builder, and the C1 failure it exists downstream of
  was a personal mobile number and a home city on line three of this exact
  document. `npm run gate` decodes the built PDF and re-checks it.

  FONTS. Base-14 Helvetica, embedded by nothing and rendered by everything.
  Anton and Literata are the site's faces and are deliberately not used here: a
  résumé is read in an ATS and in a browser's built-in PDF viewer, and the
  house display face buys nothing in either.
*/
import { finished } from 'node:stream/promises';
import { parseArgs } from 'node:util';
import PDFDocument from 'pdfkit';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { createTokenReader } from './lib/tokens.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const DEFAULT_OUT = path.join(root, 'public/resume.pdf');

const token = createTokenReader(root);
const INK = token('ink');
const MUTED = token('muted');
const FOREST = token('forest');
const RULE = token('rule');

const { values: CLI } = parseArgs({
  options: {
    summary: { type: 'string' },
    stock: { type: 'boolean', default: false },
    'strict-voice': { type: 'boolean', default: false },
    bullets: { type: 'string' },
    'skills-order': { type: 'string' },
    highlights: { type: 'string' },
    tools: { type: 'string' },
    'variants-file': { type: 'string' },
    'no-public': { type: 'boolean', default: false },
    out: { type: 'string' },
    id: { type: 'string' },
  },
  strict: true,
});

/*
  THE SUMMARY IS TAILORED PER POSTING, so it lives in src/content/resume.yaml
  rather than in this file. Build a variant with:

      npm run generate:resume -- --summary=<key>

  An unknown key throws. It would be easy to fall back to the default instead,
  and that is exactly the bug worth avoiding: a typo in a flag would send a
  generic summary to a posting Sebastian had tailored for, and nothing in the
  output would say so.

  The three-sentence cap (updated 2026-10-07 from five for the 6-second
  recruiter visual scan) is enforced here and declared in the yaml. It is a
  content rule with a mechanical check because the summary is the section most
  likely to grow back - it is the one a posting tempts you to add "just one
  more" qualification to.

  TOOLS LINE HYBRID ARCHITECTURE.
  Baseline anchor tools (default 5):
    Salesforce · Looker Studio · Google Sheets · Microsoft Excel · Claude

  Each variant in src/content/resume.yaml may optionally declare a `tools:` key
  drawing from the approved flexible pool. If omitted, or when building default
  or --stock, the generator falls back cleanly to the baseline anchor tools.

  MODULAR BULLETS & DYNAMIC ORDERING ARCHITECTURE.
  Approved experience bullets live in src/content/resume-bullets.yaml.
  Variants (or top-level `defaultBullets` in resume.yaml) specify:
    bullets:
      director: [17A, 21A, ...]
      channel: [7D, 8C, ...]
      coordinator: [6C]
      earlier: [3A, 4A]
  Array order IS the rendered order. Pass `--bullets=director:25A,17A;channel:7D`
  on the CLI to test overrides.

  SKILLS & DYNAMIC CATEGORY ORDERING.
  Non-tool skill categories live in `skillsCatalog` in src/content/resume.yaml,
  ordered by `defaultSkillsOrder` or per-variant `skillsOrder` (or
  `--skills-order=revops-analytics,sales-channel,...` on the CLI).

  DYNAMIC BOLDING (`highlights:`).
  Per-variant `highlights:` (or `--highlights=phrase1||phrase2` on the CLI)
  bolds exact substrings inside experience bullets, capped at 2 per role and
  4 total per document.
*/
const ANCHOR_TOOLS = 'Salesforce \u00b7 Looker Studio \u00b7 Google Sheets \u00b7 Microsoft Excel \u00b7 Claude';
const DEFAULT_SUBTITLE = 'Revenue Operations \u00b7 Sales Strategy & Analytics \u00b7 Enablement \u00b7 Digital Marketing';
const ROLE_KEYS = ['director', 'channel', 'coordinator', 'earlier'];
const REQUIRED_ROLE_KEYS = ['director', 'channel', 'coordinator'];
const MAX_HIGHLIGHTS_PER_ROLE = 2;
const MAX_HIGHLIGHTS_TOTAL = 4;

const VOICE_ING_NON_PARTICIPLES = new Set([
  'advertising',
  'billing',
  'calling',
  'coaching',
  'copywriting',
  'during',
  'editing',
  'following',
  'forecasting',
  'including',
  'lighting',
  'marketing',
  'mixing',
  'modeling',
  'onboarding',
  'packaging',
  'planning',
  'positioning',
  'pricing',
  'regarding',
  'reporting',
  'sampling',
  'training',
  'writing',
]);

function parseCliBullets() {
  const spec = CLI.bullets?.trim();
  if (!spec) return null;
  const out = {};
  for (const segment of spec.split(';')) {
    const trimmed = segment.trim();
    if (!trimmed) continue;
    const colon = trimmed.indexOf(':');
    if (colon < 0) {
      throw new Error(`Invalid --bullets segment "${trimmed}". Expected roleKey:id1,id2`);
    }
    const roleKey = trimmed.slice(0, colon).trim();
    if (!ROLE_KEYS.includes(roleKey)) {
      throw new Error(`Invalid role key "${roleKey}" in --bullets. Allowed: ${ROLE_KEYS.join(', ')}`);
    }
    const ids = trimmed
      .slice(colon + 1)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    out[roleKey] = ids;
  }
  return out;
}

function parseCliSkillsOrder() {
  const spec = CLI['skills-order']?.trim();
  if (!spec) return null;
  return spec.split(',').map((s) => s.trim()).filter(Boolean);
}

function parseCliHighlights() {
  if (CLI.highlights === undefined) return null;
  const spec = CLI.highlights.trim();
  if (!spec) return [];
  return spec.split('||').map((s) => s.trim()).filter(Boolean);
}

function parseCliTools() {
  const spec = CLI.tools?.trim();
  if (!spec) return null;
  return spec
    .split(/\s*(?:\u00b7|,)\s*/)
    .map((s) => s.trim())
    .filter(Boolean)
    .join(' \u00b7 ');
}

function resolveSkills(skillsCatalog, orderKeys, toolsString) {
  if (!skillsCatalog || typeof skillsCatalog !== 'object' || Object.keys(skillsCatalog).length === 0) {
    throw new Error('Missing `skillsCatalog` in src/content/resume.yaml.');
  }
  const catalogKeys = Object.keys(skillsCatalog);
  const requested = Array.isArray(orderKeys) && orderKeys.length > 0
    ? orderKeys.map((k) => String(k).trim()).filter(Boolean)
    : [...catalogKeys, 'tools'];

  const seen = new Set();
  const normalizedOrder = [];
  for (const key of requested) {
    if (seen.has(key)) {
      throw new Error(`Duplicate skillsOrder key "${key}".`);
    }
    if (key !== 'tools' && !skillsCatalog[key]) {
      throw new Error(
        `Unknown skillsOrder key "${key}". Allowed: ${[...catalogKeys, 'tools'].join(', ')}.`,
      );
    }
    seen.add(key);
    normalizedOrder.push(key);
  }
  if (!seen.has('tools')) {
    normalizedOrder.push('tools');
    seen.add('tools');
  }
  const missing = catalogKeys.filter((k) => !seen.has(k));
  if (missing.length > 0) {
    throw new Error(
      `skillsOrder is missing catalog category key(s): ${missing.join(', ')}. Include all categories from skillsCatalog.`,
    );
  }

  const rows = normalizedOrder.map((key) => {
    if (key === 'tools') {
      return { key: 'tools', label: 'Tools', body: toolsString };
    }
    const entry = skillsCatalog[key];
    if (!entry || !entry.label || !entry.body) {
      throw new Error(`skillsCatalog.${key} must define both "label" and "body".`);
    }
    return {
      key,
      label: String(entry.label).trim(),
      body: String(entry.body).replace(/\s+/g, ' ').trim(),
    };
  });

  return { order: normalizedOrder, rows };
}

function tokenizeWithHighlights(text, highlights) {
  if (!highlights || highlights.length === 0) {
    return [{ text, bold: false }];
  }
  const uniquePhrases = [...new Set(highlights.filter(Boolean))].sort((a, b) => b.length - a.length);
  if (uniquePhrases.length === 0) {
    return [{ text, bold: false }];
  }

  const chunks = [];
  let cursor = 0;
  while (cursor < text.length) {
    let bestIdx = -1;
    let bestPhrase = null;
    for (const phrase of uniquePhrases) {
      const idx = text.indexOf(phrase, cursor);
      if (idx < 0) continue;
      if (bestIdx < 0 || idx < bestIdx || (idx === bestIdx && phrase.length > bestPhrase.length)) {
        bestIdx = idx;
        bestPhrase = phrase;
      }
    }
    if (bestIdx < 0) {
      chunks.push({ text: text.slice(cursor), bold: false });
      break;
    }
    if (bestIdx > cursor) {
      chunks.push({ text: text.slice(cursor, bestIdx), bold: false });
    }
    chunks.push({ text: bestPhrase, bold: true, matchedHighlight: bestPhrase });
    cursor = bestIdx + bestPhrase.length;
  }

  return chunks;
}

function validateHighlightsByRole(resolvedBullets, highlights) {
  if (!highlights || highlights.length === 0) {
    return { totalMatches: 0, byRole: {} };
  }
  if (!Array.isArray(highlights)) {
    throw new Error('`highlights` must be an array of exact substrings.');
  }
  const cleaned = highlights.map((h) => {
    if (typeof h !== 'string' || !h.trim()) {
      throw new Error('Every entry in `highlights` must be a non-empty string.');
    }
    return h;
  });

  const matchedPhrases = new Set();
  const byRole = {};
  let totalMatches = 0;

  for (const roleKey of ROLE_KEYS) {
    const items = resolvedBullets[roleKey] || [];
    let roleCount = 0;
    for (const bullet of items) {
      const chunks = tokenizeWithHighlights(bullet.text, cleaned);
      for (const chunk of chunks) {
        if (chunk.bold && chunk.matchedHighlight) {
          matchedPhrases.add(chunk.matchedHighlight);
          roleCount += 1;
          totalMatches += 1;
        }
      }
    }
    if (roleCount > MAX_HIGHLIGHTS_PER_ROLE) {
      throw new Error(
        `Highlight guardrail violated: role "${roleKey}" has ${roleCount} bolded spans (max ${MAX_HIGHLIGHTS_PER_ROLE} per role).`,
      );
    }
    byRole[roleKey] = roleCount;
  }

  const unmatched = cleaned.filter((h) => !matchedPhrases.has(h));
  if (unmatched.length > 0) {
    throw new Error(
      `Highlight(s) did not match any rendered bullet: ${unmatched.map((u) => `"${u}"`).join(', ')}. ` +
      'Check exact spelling/casing against the selected bullets.',
    );
  }

  if (totalMatches > MAX_HIGHLIGHTS_TOTAL) {
    throw new Error(
      `Highlight guardrail violated: document has ${totalMatches} bolded spans (max ${MAX_HIGHLIGHTS_TOTAL} total).`,
    );
  }

  return { totalMatches, byRole };
}

function runVoiceLint({ summary, subtitle, skillsRows, resolvedBullets, strictVoice }) {
  const emDashHits = [];
  const checkEmDash = (label, text) => {
    if (text && text.includes('\u2014')) {
      emDashHits.push(`${label}: "${text.slice(0, 90)}"`);
    }
  };
  checkEmDash('subtitle', subtitle);
  checkEmDash('summary', summary);
  for (const row of skillsRows) {
    checkEmDash(`skills.${row.key}.label`, row.label);
    checkEmDash(`skills.${row.key}.body`, row.body);
  }
  for (const roleKey of ROLE_KEYS) {
    for (const b of resolvedBullets[roleKey] || []) {
      checkEmDash(`bullet.${b.id}`, b.text);
    }
  }
  if (emDashHits.length > 0) {
    throw new Error(
      `Voice 2026 violation: em dash (\u2014) found in rendered copy:\n  - ${emDashHits.join('\n  - ')}`,
    );
  }

  const participleWarnings = [];
  const checkParticiples = (label, text) => {
    if (!text) return;
    const re = /,\s+([A-Za-z]+ing)\b/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      const word = m[1].toLowerCase();
      if (VOICE_ING_NON_PARTICIPLES.has(word)) continue;
      participleWarnings.push(`${label}: trailing ", ${m[1]}..." clause`);
    }
  };
  checkParticiples('summary', summary);
  for (const roleKey of ROLE_KEYS) {
    for (const b of resolvedBullets[roleKey] || []) {
      checkParticiples(`bullet.${b.id}`, b.text);
    }
  }

  if (strictVoice && participleWarnings.length > 0) {
    throw new Error(
      `Voice 2026 strict lint failed (trailing -ing participle clauses):\n  - ${participleWarnings.join('\n  - ')}`,
    );
  }

  return { participleWarnings };
}

function loadBulletLibrary() {
  const libPath = path.join(root, 'src/content/resume-bullets.yaml');
  if (!fs.existsSync(libPath)) {
    return { earlierDates: {}, overlapWarnings: [], bullets: {} };
  }
  const parsed = YAML.parse(fs.readFileSync(libPath, 'utf8')) || {};
  return {
    earlierDates: parsed.earlierDates || {},
    overlapWarnings: parsed.overlapWarnings || [],
    bullets: parsed.bullets || {},
  };
}

function resolveModularBullets(bulletLib, selectedByRole) {
  const seenOrders = new Map();
  const selectedIds = [];
  const noDirectReportsIds = [];
  const resolved = {};

  for (const roleKey of ROLE_KEYS) {
    const ids = selectedByRole[roleKey];
    if (!ids) {
      resolved[roleKey] = null;
      continue;
    }
    if (!Array.isArray(ids)) {
      throw new Error(`bullets.${roleKey} must be an array of bullet IDs.`);
    }
    resolved[roleKey] = ids.map((rawId) => {
      const id = String(rawId).trim();
      const entry = bulletLib.bullets[id];
      if (!entry) {
        throw new Error(`Unknown bullet ID "${id}" under role "${roleKey}".`);
      }
      if (entry.roleKey !== roleKey) {
        throw new Error(
          `Role mismatch: bullet "${id}" belongs to "${entry.roleKey}" and cannot be used under "${roleKey}".`,
        );
      }
      if (seenOrders.has(entry.order)) {
        throw new Error(
          `Duplicate bullet order ${entry.order}: "${seenOrders.get(entry.order)}" and "${id}" cannot both be selected.`,
        );
      }
      seenOrders.set(entry.order, id);
      selectedIds.push(id);
      if (/\b(?:no|zero)\s+direct\s+reports\b/i.test(entry.text)) {
        noDirectReportsIds.push(id);
      }
      return { id, ...entry };
    });
  }

  if (noDirectReportsIds.length > 1) {
    throw new Error(
      `Single-use constraint violated: "no/zero direct reports" phrasing appears in ${noDirectReportsIds.length} bullets (${noDirectReportsIds.join(', ')}). Use at most once per resume.`,
    );
  }

  const selectedSet = new Set(selectedIds);
  const warnings = [];
  for (const rule of bulletLib.overlapWarnings || []) {
    const hitA = (rule.groupA || []).filter((id) => selectedSet.has(id));
    const hitB = (rule.groupB || []).filter((id) => selectedSet.has(id));
    if (hitA.length > 0 && hitB.length > 0) {
      warnings.push(`${hitA.join('/')} + ${hitB.join('/')}: ${rule.reason}`);
    }
  }

  return { resolved, selectedIds, warnings };
}

function loadConfig() {
  const raw = fs.readFileSync(path.join(root, 'src/content/resume.yaml'), 'utf8');
  const parsed = YAML.parse(raw) || {};
  const max = Number(parsed.maxSentences || 5);
  const defaultSubtitle = parsed.defaultSubtitle ? String(parsed.defaultSubtitle).trim() : DEFAULT_SUBTITLE;
  const skillsCatalog = parsed.skillsCatalog || null;
  const defaultSkillsOrder = parsed.defaultSkillsOrder || null;
  const defaultBullets = parsed.defaultBullets || null;
  const rawVariants = { ...(parsed.variants || {}) };

  // Optionally merge private/external variants kept outside the public repo.
  const explicitVariantsPath = CLI['variants-file']
    ? path.resolve(process.cwd(), CLI['variants-file'])
    : null;
  const defaultPrivateVariantsPath = path.resolve(root, '..', 'vault', '04-resume-source', 'resume-variants.yaml');
  const externalVariantsPath = explicitVariantsPath || (fs.existsSync(defaultPrivateVariantsPath) ? defaultPrivateVariantsPath : null);
  if (explicitVariantsPath && !fs.existsSync(explicitVariantsPath)) {
    throw new Error(`External variants file not found: ${explicitVariantsPath}`);
  }
  if (externalVariantsPath) {
    const extParsed = YAML.parse(fs.readFileSync(externalVariantsPath, 'utf8')) || {};
    const extVariants = extParsed.variants && typeof extParsed.variants === 'object'
      ? extParsed.variants
      : extParsed;
    Object.assign(rawVariants, extVariants);
  }

  const variants = {};
  for (const [vKey, val] of Object.entries(rawVariants)) {
    if (typeof val === 'string') {
      variants[vKey] = {
        summary: val.replace(/\s+/g, ' ').trim(),
        subtitle: null,
        tools: null,
        skillsOrder: null,
        bullets: null,
        highlights: null,
      };
    } else if (val && typeof val === 'object') {
      let toolsVal = null;
      if (val.tools) {
        if (Array.isArray(val.tools)) {
          toolsVal = val.tools.join(' \u00b7 ');
        } else if (typeof val.tools === 'string') {
          let t = val.tools.trim();
          if (!t.includes('·') && !t.includes('\u00b7') && t.includes(',')) {
            t = t.split(',').map((s) => s.trim()).filter(Boolean).join(' \u00b7 ');
          }
          toolsVal = t;
        }
      }
      variants[vKey] = {
        summary: val.summary ? String(val.summary).replace(/\s+/g, ' ').trim() : '',
        subtitle: val.subtitle ? String(val.subtitle).replace(/\s+/g, ' ').trim() : null,
        tools: toolsVal,
        skillsOrder: val.skillsOrder || null,
        bullets: val.bullets || null,
        highlights: val.highlights || null,
      };
    }
  }

  if (variants.stock) {
    throw new Error('"stock" is a reserved alias for the default summary. Rename that variant in src/content/resume.yaml.');
  }
  const stockFlag = Boolean(CLI.stock);
  const strictVoice = Boolean(CLI['strict-voice']);
  const asked = CLI.summary || process.env.RESUME_SUMMARY || null;
  if (stockFlag && asked && asked !== 'default' && asked !== 'stock') {
    throw new Error(`--stock contradicts --summary=${asked}. Pass one or the other.`);
  }
  const wanted = (stockFlag || !asked || asked === 'stock') ? 'default' : asked;
  const explicitStock = stockFlag || asked === 'stock';
  const targetVariant = variants[wanted];
  if (!targetVariant) {
    throw new Error(
      `Summary variant "${wanted}" is not in src/content/resume.yaml. Available: ` +
      Object.keys(variants).join(', ') + '. Refusing to fall back to the default.',
    );
  }

  const text = targetVariant.summary;
  if (!text) {
    throw new Error(`Variant "${wanted}" has no summary text in src/content/resume.yaml.`);
  }

  const sentences = (text.match(/[.!?](?:\s|$)/g) || []).length;
  if (sentences > max) {
    throw new Error(
      `Summary variant "${wanted}" has ${sentences} sentences; the cap is ${max}. ` +
      'Cut it, or change maxSentences in src/content/resume.yaml on purpose.',
    );
  }

  const customSubtitle = Boolean(targetVariant.subtitle && !explicitStock && wanted !== 'default');
  const subtitle = customSubtitle ? targetVariant.subtitle : defaultSubtitle;

  const cliTools = parseCliTools();
  const variantTools = (!explicitStock && targetVariant.tools) ? targetVariant.tools : null;
  const customTools = Boolean(cliTools || (variantTools && wanted !== 'default'));
  const tools = cliTools || variantTools || ANCHOR_TOOLS;

  const cliSkillsOrder = parseCliSkillsOrder();
  const variantSkillsOrder = (!explicitStock && targetVariant.skillsOrder)
    ? targetVariant.skillsOrder
    : null;
  const activeSkillsOrder = cliSkillsOrder || variantSkillsOrder || defaultSkillsOrder;
  const customSkillsOrder = Boolean(cliSkillsOrder || (variantSkillsOrder && wanted !== 'default'));
  const skills = resolveSkills(skillsCatalog, activeSkillsOrder, tools);

  const cliBullets = parseCliBullets();
  const baseBullets = defaultBullets ? { ...defaultBullets } : {};
  const variantBullets = (!explicitStock && targetVariant.bullets)
    ? targetVariant.bullets
    : (wanted === 'default' && targetVariant.bullets ? targetVariant.bullets : {});
  const mergedBullets = {
    ...baseBullets,
    ...variantBullets,
    ...(cliBullets || {}),
  };

  const bulletLib = loadBulletLibrary();
  const modular = resolveModularBullets(bulletLib, mergedBullets);

  for (const roleKey of REQUIRED_ROLE_KEYS) {
    if (!modular.resolved[roleKey] || modular.resolved[roleKey].length === 0) {
      throw new Error(
        `Missing required bullets for role "${roleKey}". Ensure defaultBullets in src/content/resume.yaml and src/content/resume-bullets.yaml define it.`,
      );
    }
  }

  const cliHighlights = parseCliHighlights();
  const variantHighlights = (!explicitStock && targetVariant.highlights)
    ? targetVariant.highlights
    : [];
  const highlights = cliHighlights !== null ? cliHighlights : variantHighlights;
  const highlightStats = validateHighlightsByRole(modular.resolved, highlights);

  const voiceLint = runVoiceLint({
    summary: text,
    subtitle,
    skillsRows: skills.rows,
    resolvedBullets: modular.resolved,
    strictVoice,
  });

  return {
    text,
    subtitle,
    customSubtitle,
    tools,
    customTools,
    skills,
    customSkillsOrder,
    highlights,
    highlightStats,
    voiceLint,
    key: wanted,
    sentences,
    max,
    stock: explicitStock,
    bulletLib,
    modular,
    mergedBullets,
  };
}

const noPublicFlag = Boolean(CLI['no-public']);
if (noPublicFlag && !CLI.out) {
  throw new Error('--no-public requires --out=<path> so the build has an output target.');
}
const customOutPath = CLI.out ? path.resolve(process.cwd(), CLI.out) : null;
const WRITE_OUT = noPublicFlag ? customOutPath : DEFAULT_OUT;
fs.mkdirSync(path.dirname(WRITE_OUT), { recursive: true });

const CONFIG = loadConfig();

const siteCfg = YAML.parse(fs.readFileSync(path.join(root, 'src/content/site.yaml'), 'utf8')) || {};
const CONTACT_EMAIL = String(siteCfg.contactEmail || '').trim();
const LINKEDIN = String(siteCfg.linkedInUrl || '').trim().replace(/^https?:\/\//, '');
if (!CONTACT_EMAIL || !LINKEDIN) {
  throw new Error('src/content/site.yaml must define both contactEmail and linkedInUrl.');
}

/*
  LAYOUT, and the page budget that governs it.

  TWO PAGES. It must not become three. Everything here is invisible to a
  résumé parser - parsers discard spacing, weight and colour and read the text
  stream - so the spacing below buys legibility for a human reader at zero ATS
  cost. What WOULD cost something is structure: no columns, no tables, no text
  inside drawn graphics, no icon glyphs for bullets, and no contact details in
  a page band. Those are the parser-visible choices and they stay as they are.

  If a change here spills onto a third page, recover the space from MARGIN_Y /
  MARGIN_X before reducing LINE_GAP or BODY_SIZE. Opening up the leading is the
  entire point of this pass; tightening it back to win space defeats it.

  Page count is asserted at the bottom of this file, so a spill is loud.
*/
const BODY_SIZE = 10;      // was 9.7
const LINE_GAP = 3;        // was 1 - the main legibility win
const BULLET_LINE_GAP = 1.3; // tighter intra-bullet line spacing for cohesion
const BULLET_GAP = 0.42;   // was 0.35 - separation after each bullet paragraph
const SECTION_GAP = 1.0;   // was 0.7 - air above a section heading
const MARGIN_Y = 40;       // was 46 - recovers vertical space so both page 1 and page 2 remain balanced
const MARGIN_X = 54;

const doc = new PDFDocument({
  size: 'LETTER',
  margins: { top: MARGIN_Y, bottom: MARGIN_Y, left: MARGIN_X, right: MARGIN_X },
  info: {
    Title: 'Sebastian Moronta - Resume',
    Author: 'Sebastian Moronta',
  },
});
const outStream = fs.createWriteStream(WRITE_OUT);
doc.pipe(outStream);

// Page budget is a standing decision, so it is counted and reported.
let pageCount = 1;
doc.on('pageAdded', () => { pageCount += 1; });

const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;

function rule(color = RULE, width = 0.75) {
  const y = doc.y;
  doc.moveTo(doc.page.margins.left, y).lineTo(doc.page.width - doc.page.margins.right, y)
    .lineWidth(width).strokeColor(color).stroke();
  doc.moveDown(0.5);
}

function sectionHeading(text) {
  doc.moveDown(SECTION_GAP);
  doc.font('Helvetica-Bold').fontSize(10.5).fillColor(FOREST)
    .text(text.toUpperCase(), { characterSpacing: 0.8 });
  doc.moveDown(0.15);
  rule(FOREST, 1.25);
}

function estimateBulletHeight(item, highlights = []) {
  const chunks = tokenizeWithHighlights(item, highlights);
  const hasBold = chunks.some((c) => c.bold);
  doc.font('Helvetica').fontSize(BODY_SIZE);
  // Helvetica-Bold has ~6% wider glyph advance; use a slight conservative width margin when bold runs are present.
  const effectiveWidth = hasBold ? pageWidth * 0.97 : pageWidth;
  return doc.heightOfString(`\u2022  ${item}`, { width: effectiveWidth, lineGap: BULLET_LINE_GAP });
}

// A role heading stranded with zero or one bullet at the foot of a page reads
// awkwardly. Pass the role's bullets (after ordering) and keep the heading with
// at least the first two bullets (or one if the role only has one).
function roleHeading(title, dates, keepWith, highlights = []) {
  const leadBullets = Array.isArray(keepWith) ? keepWith.slice(0, 2) : (keepWith ? [keepWith] : []);
  if (leadBullets.length > 0) {
    doc.font('Helvetica-Bold').fontSize(10.5);
    const headingH = doc.heightOfString(title, { width: pageWidth });
    const bulletsH = leadBullets.reduce((sum, b) => sum + estimateBulletHeight(b, highlights) + 6, 0);
    // +9pt covers the moveDown(0.4) between the heading and the first bullet.
    if (doc.y + headingH + bulletsH + 9 > doc.page.maxY()) doc.addPage();
  }
  doc.font('Helvetica-Bold').fontSize(10.5).fillColor(INK);
  const y = doc.y;
  doc.text(title, doc.page.margins.left, y, { continued: false });
  doc.font('Helvetica-Oblique').fontSize(9.5).fillColor(MUTED)
    .text(dates, doc.page.margins.left, y, { width: pageWidth, align: 'right' });
  doc.moveDown(0.4);
}

const LEAD_IN_MAX = 60;

function splitLeadIn(item) {
  const i = item.indexOf(': ');
  if (i < 0 || i > LEAD_IN_MAX) return null;
  const lead = item.slice(0, i);
  if (/[.;]/.test(lead)) return null; // a sentence that happens to end in a colon
  return { lead: lead + ':', rest: item.slice(i + 1) };
}

function renderBulletChunks(pdfDoc, chunks, options) {
  chunks.forEach((chunk, index) => {
    const isLast = index === chunks.length - 1;
    pdfDoc
      .font(chunk.bold ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(BODY_SIZE)
      .fillColor(INK)
      .text(chunk.text, {
        ...options,
        continued: !isLast,
      });
  });
}

function bullets(items, highlights = []) {
  items.forEach((item) => {
    const bh = estimateBulletHeight(item, highlights);
    if (doc.y + bh > doc.page.maxY()) doc.addPage();

    const parts = splitLeadIn(item);
    let chunks;
    if (parts) {
      chunks = [
        { text: `\u2022  ${parts.lead}`, bold: true },
        ...tokenizeWithHighlights(parts.rest, highlights),
      ];
    } else {
      const tokenized = tokenizeWithHighlights(item, highlights);
      if (tokenized.length > 0 && !tokenized[0].bold) {
        chunks = [
          { ...tokenized[0], text: `\u2022  ${tokenized[0].text}` },
          ...tokenized.slice(1),
        ];
      } else {
        chunks = [{ text: '\u2022  ', bold: false }, ...tokenized];
      }
    }

    renderBulletChunks(doc, chunks, {
      width: pageWidth,
      align: 'left',
      indent: 0,
      lineGap: BULLET_LINE_GAP,
    });
    doc.moveDown(BULLET_GAP);
  });
  doc.moveDown(0.3);
}

// ---- Header ----
doc.font('Helvetica-Bold').fontSize(20).fillColor(INK).text('SEBASTIAN MORONTA');
doc.moveDown(0.1);
doc.font('Helvetica').fontSize(10.5).fillColor(FOREST).text(CONFIG.subtitle);
doc.moveDown(0.2);
// C1 (2026-08-31): Metro, email, site, and LinkedIn only. Never include home city or personal mobile.
doc.font('Helvetica').fontSize(9.3).fillColor(MUTED)
  .text('Charlotte, NC  \u00b7  ' + CONTACT_EMAIL + '  \u00b7  sebastianmoronta.com  \u00b7  ' + LINKEDIN);
doc.moveDown(0.5);
rule(FOREST, 1.5);

// ---- Summary ----
sectionHeading('Summary');
doc.font('Helvetica').fontSize(BODY_SIZE).fillColor(INK)
  .text(CONFIG.text, { width: pageWidth, lineGap: LINE_GAP });

// ---- Skills ----
sectionHeading('Skills');

doc.font('Helvetica').fontSize(9.5);
const toolsH = doc.heightOfString(`Tools: ${CONFIG.tools}`, { width: pageWidth, lineGap: 1.5 });
if (toolsH > 28) {
  throw new Error(
    `Tools line in Skills exceeds the 2-line layout ceiling (measured ${toolsH.toFixed(1)}pt). ` +
    `Content: "${CONFIG.tools}". Prune tools in src/content/resume.yaml to ensure the résumé does not exceed two pages.`
  );
}

CONFIG.skills.rows.forEach(({ label, body }) => {
  doc.font('Helvetica-Bold').fontSize(9.5).fillColor(INK).text(`${label}: `, { continued: true, width: pageWidth, lineGap: 1.5 });
  doc.font('Helvetica').fillColor(INK).text(body, { width: pageWidth, lineGap: 1.5 });
  doc.moveDown(0.35);
});

// ---- Professional Experience ----
sectionHeading('Professional Experience');

doc.font('Helvetica-Bold').fontSize(10).fillColor(INK).text('V Digital Services / Voice Media Group - Nov 2021 \u2013 Jul 2026');
doc.moveDown(0.3);

const directorBullets = CONFIG.modular.resolved.director.map((b) => b.text);
roleHeading('Revenue Growth & Sales Development Director', 'Apr 2025 \u2013 Jul 2026', directorBullets, CONFIG.highlights);
bullets(directorBullets, CONFIG.highlights);

const channelBullets = CONFIG.modular.resolved.channel.map((b) => b.text);
roleHeading('Partner Channel Manager', 'Jun 2022 \u2013 Apr 2025', channelBullets, CONFIG.highlights);
bullets(channelBullets, CONFIG.highlights);

const coordinatorBullets = CONFIG.modular.resolved.coordinator.map((b) => b.text);
roleHeading('Partner Channel Coordinator', 'Nov 2021 \u2013 May 2022', coordinatorBullets, CONFIG.highlights);
bullets(coordinatorBullets, CONFIG.highlights);

// ---- Education ----
sectionHeading('Education');
doc.font('Helvetica-Bold').fontSize(9.7).fillColor(INK).text('Master of Communications and Media Management (M.C.M.M.)', { continued: false });
doc.font('Helvetica').fontSize(9.3).fillColor(MUTED).text('Colorado State University \u00b7 2019 \u2013 2021');
doc.font('Helvetica').fontSize(9.3).fillColor(INK).text('Research design, media analytics, and data visualization for decision-making.');
doc.moveDown(0.65);
doc.font('Helvetica-Bold').fontSize(9.7).fillColor(INK).text('B.S., Business Management & Organizational Leadership');
doc.font('Helvetica').fontSize(9.3).fillColor(MUTED).text('University of Massachusetts Dartmouth \u00b7 2019');
doc.font('Helvetica').fontSize(9.3).fillColor(INK).text('Minor in Creative Writing.');
doc.moveDown(0.35);

// ---- Projects ----
sectionHeading('Projects');
doc.font('Helvetica-Bold').fontSize(9.7).fillColor(INK).text('Campus Disc Golf Course');
doc.font('Helvetica').fontSize(9.3).fillColor(MUTED).text('UMass Dartmouth \u00b7 2016 \u2013 2018');
doc.font('Helvetica').fontSize(9.3).fillColor(INK).text(
  'Coordinated five campus organizations to secure funding and build a 9-hole course on unused campus ' +
  'land, authored the budget-hearing application and the founding club constitution, and founded the ' +
  'players\u2019 group that still runs it - now more than four times its original size, hosting community ' +
  'events and fundraisers.',
  { width: pageWidth, lineGap: 1.5 }
);
doc.moveDown(0.35);

// ---- Earlier Experience ----
const earlierItems = CONFIG.modular.resolved.earlier || [];
if (earlierItems.length > 0) {
  sectionHeading('Earlier Experience');
  earlierItems.forEach((b, idx) => {
    const dateStr = CONFIG.bulletLib.earlierDates[b.company] || '';
    const companyDisplay = b.company === 'The Torch' ? 'The Torch, UMass Dartmouth' : b.company;
    doc.font('Helvetica-Bold').fontSize(9.7).fillColor(INK).text(`${b.title} - ${companyDisplay}`);
    if (dateStr) {
      doc.font('Helvetica').fontSize(9.3).fillColor(MUTED).text(dateStr);
    }
    const earlierChunks = tokenizeWithHighlights(b.text, CONFIG.highlights);
    earlierChunks.forEach((chunk, chunkIdx) => {
      doc
        .font(chunk.bold ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(9.3)
        .fillColor(INK)
        .text(chunk.text, {
          width: pageWidth,
          lineGap: 1.5,
          continued: chunkIdx < earlierChunks.length - 1,
        });
    });
    doc.moveDown(idx < earlierItems.length - 1 ? 0.65 : 0.35);
  });
}

doc.end();
await finished(outStream);

if (!noPublicFlag) {
  const appId = CLI.id || (CONFIG.key !== 'default' && CONFIG.key !== 'stock' ? CONFIG.key : null);
  if (appId) {
    const draftDir = path.resolve(root, '..', 'vault', 'drafts', appId);
    if (fs.existsSync(draftDir)) {
      const namedPath = path.join(draftDir, 'Sebastian_Moronta_Resume.pdf');
      const legacyPath = path.join(draftDir, 'resume.pdf');
      fs.copyFileSync(WRITE_OUT, namedPath);
      fs.copyFileSync(WRITE_OUT, legacyPath);
      console.log('Copied to', namedPath);
    }
  }

  if (customOutPath && customOutPath !== WRITE_OUT) {
    fs.mkdirSync(path.dirname(customOutPath), { recursive: true });
    fs.copyFileSync(WRITE_OUT, customOutPath);
    console.log('Copied to', customOutPath);
  }
}

console.log('Written to', WRITE_OUT + (noPublicFlag ? ' [--no-public]' : ''));
console.log('Subtitle: ' + (CONFIG.customSubtitle ? '[custom] ' : '[default] ') + CONFIG.subtitle);
console.log('Summary: ' + CONFIG.key + (CONFIG.stock ? ' [stock, requested]' : '') +
  ' (' + CONFIG.sentences + '/' + CONFIG.max + ' sentences)');
console.log('Skills: ' + (CONFIG.customSkillsOrder ? '[custom] ' : '[default] ') + CONFIG.skills.order.join(' > '));
console.log('Tools: ' + (CONFIG.customTools ? '[custom] ' : '[anchor default] ') + CONFIG.tools);
const bulletSummary = ROLE_KEYS.map((rk) => {
  const items = CONFIG.modular.resolved[rk];
  return `${rk}=${items ? items.map((b) => b.id).join(',') || 'none' : 'none'}`;
}).join(' | ');
console.log('Bullets: ' + bulletSummary);
if (CONFIG.highlights.length > 0) {
  const roleBreakdown = Object.entries(CONFIG.highlightStats.byRole)
    .filter(([, count]) => count > 0)
    .map(([rk, count]) => `${rk}:${count}`)
    .join(', ');
  console.log(`Highlights: ${CONFIG.highlightStats.totalMatches}/${MAX_HIGHLIGHTS_TOTAL} spans (${roleBreakdown})`);
}
for (const w of CONFIG.modular.warnings) {
  console.log('WARNING [overlap]: ' + w);
}
for (const w of CONFIG.voiceLint.participleWarnings) {
  console.log('WARNING [voice-2026]: ' + w);
}
console.log('Pages: ' + pageCount);
if (pageCount > 2) {
  console.log('');
  console.log('  !! PAGE BUDGET EXCEEDED. This document is two pages by decision.');
  console.log('     Recover the space from MARGIN_Y / MARGIN_X at the top of this');
  console.log('     file, not from LINE_GAP or BODY_SIZE.');
  process.exitCode = 1;
}
