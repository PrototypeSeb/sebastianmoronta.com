// Automated confidentiality and integrity gate run over the built site (dist/),
// every tracked source file in the repository, and the decoded text of
// public/resume.pdf.
//
// Private blocklist rules (partner/client names, unapproved colleague names,
// rate-card figures, and personal home-city patterns) live OUTSIDE this public
// repository so sensitive strings are never committed to public source.
// Set GATE_RULES_FILE=/path/to/rules.json or place rules at
// ../vault/publication-gate-rules.json to enable private checks locally.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import YAML from 'yaml';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

// ---- PDF text extraction -------------------------------------------------
// public/resume.pdf uses Base-14 Helvetica with /WinAnsiEncoding and Flate
// streams. Inflating each content stream and decoding TJ/Tj operators lets the
// exact same regex checks run over the published PDF without external binaries.
function pdfText(file) {
  if (!fs.existsSync(file)) return '';
  const buf = fs.readFileSync(file);
  const latin = buf.toString('latin1');
  let out = '';
  const re = /stream\r?\n/g;
  let m;
  while ((m = re.exec(latin))) {
    const start = m.index + m[0].length;
    const end = latin.indexOf('endstream', start);
    if (end < 0) continue;
    let body;
    try {
      body = zlib.inflateSync(buf.subarray(start, end)).toString('latin1');
    } catch {
      continue; // Non-Flate stream (e.g., embedded binary asset)
    }
    for (const op of body.match(/(?:\[(?:[^\][\\]|\\.)*\]|\((?:\\.|[^\\)])*\)|<[0-9a-fA-F\s]*>)\s*T[Jj]/g) || []) {
      let run = '';
      for (const s of op.match(/<[0-9a-fA-F\s]*>/g) || []) {
        const hex = s.slice(1, -1).replace(/\s+/g, '');
        if (hex.length % 2) continue;
        run += Buffer.from(hex, 'hex').toString('latin1');
      }
      for (const s of op.match(/\((?:\\.|[^\\)])*\)/g) || []) {
        run += s.slice(1, -1).replace(/\\([()\\])/g, '$1');
      }
      if (run) out += run + '\n';
    }
  }
  return out;
}

function getTrackedTextFiles() {
  const skipExt = /\.(png|jpg|jpeg|ico|woff2|ttf|pdf|webp|avif)$/i;
  const skipFiles = new Set(['package-lock.json', 'scripts/publication-gate.mjs']);
  let tracked = [];
  try {
    tracked = execSync('git ls-files', { cwd: root, encoding: 'utf8' })
      .trim()
      .split(/\r?\n/)
      .filter(Boolean);
  } catch {
    // Fallback if run outside a git worktree (e.g., CI archive without .git)
    tracked = walk(path.join(root, 'src')).map((f) => path.relative(root, f).split(path.sep).join('/'));
  }
  return tracked.filter((rel) => {
    const norm = rel.split(path.sep).join('/');
    if (skipFiles.has(norm) || skipExt.test(norm)) return false;
    return fs.existsSync(path.join(root, rel));
  });
}

function loadPrivateChecks() {
  const envPath = process.env.GATE_RULES_FILE ? path.resolve(process.cwd(), process.env.GATE_RULES_FILE) : null;
  const defaultVaultPath = path.resolve(root, '..', 'vault', 'publication-gate-rules.json');
  const rulesPath = envPath || (fs.existsSync(defaultVaultPath) ? defaultVaultPath : null);
  if (envPath && !fs.existsSync(envPath)) {
    throw new Error(`GATE_RULES_FILE not found: ${envPath}`);
  }
  if (!rulesPath) {
    return { loadedFrom: null, checks: [] };
  }
  const parsed = JSON.parse(fs.readFileSync(rulesPath, 'utf8'));
  const checks = (parsed.checks || []).map((rule) => [
    rule.name,
    new RegExp(rule.pattern, rule.flags || ''),
  ]);
  return { loadedFrom: rulesPath, checks };
}

const distDir = path.join(root, 'dist');
if (!fs.existsSync(distDir)) {
  console.error('FAIL  dist/ not found — run `npm run build` before `npm run gate`');
  process.exit(1);
}

const htmlFiles = walk(distDir).filter((f) => f.endsWith('.html'));
const trackedFiles = getTrackedTextFiles();
const resumePath = path.join(root, 'public', 'resume.pdf');
const resumeText = pdfText(resumePath);

const corpus = [
  ...htmlFiles.map((f) => [path.relative(root, f).split(path.sep).join('/'), fs.readFileSync(f, 'utf8')]),
  ...trackedFiles.map((rel) => [rel.split(path.sep).join('/'), fs.readFileSync(path.join(root, rel), 'utf8')]),
  ...(resumeText ? [['public/resume.pdf (decoded)', resumeText]] : []),
];

const privateRules = loadPrivateChecks();
if (privateRules.loadedFrom) {
  console.log(`info  loaded ${privateRules.checks.length} private check(s) from ${path.basename(privateRules.loadedFrom)}`);
} else {
  console.log('info  running public-safe checks only (set GATE_RULES_FILE to enable private blocklist)');
}

const publicChecks = [
  ['4a · retired "30-50 accounts" claim', /30[-–]50 accounts/i],
  ['4b · retired "50.3%" growth figure', /50\.3\s*%/],
  ['4c · retired "designed the price increase" claim', /designed the (pricing|price) increase/i],
  ['4d · retired "ran the AI content experiment" claim', /ran the ai content/i],
  ['4e · retired censoring-discovery claim', /\b(i|he)\s+(found|caught|discovered|identified)\b[^.]{0,60}(censor|left-censor)/i],
  ['4f · retired "led the account-management team" claim', /led the account[- ]management team/i],
  ['4g · retired "44%" retention artifact', /\b44\s*%\s*(?:client\s+|account\s+|annual\s+)?retention\b/i],
  ['4h · retired adoption split (7 adopted / 5 attempted)', /\b7\s+adopted\b[^.\n]{0,30}\b5\s+attempted\b/i],
  ['9a · phone numbers', /(?:\+?1[-. ]?)?\(?\d{3}\)?[-. ]\d{3}[-. ]\d{4}/],
  ['9c · street address', /\b\d{2,5}\s+(N|S|E|W|NE|NW|SE|SW)?\.?\s?[A-Z][a-z]+\s+(St|Street|Ave|Avenue|Rd|Road|Blvd|Dr|Drive|Ln|Lane|Ct|Court)\b/],
  ['9d · retired contact@ mailbox', /contact@sebastianmoronta\.com/i],
];

const checks = [...privateRules.checks, ...publicChecks];

let failures = 0;
for (const [name, re] of checks) {
  const hits = [];
  for (const [f, text] of corpus) {
    const m = text.match(re);
    if (m) hits.push(`${f}: "${m[0].slice(0, 60)}"`);
  }
  if (hits.length) {
    failures++;
    console.log(`FAIL  ${name}`);
    hits.slice(0, 4).forEach((h) => console.log(`        ${h}`));
  } else {
    console.log(`pass  ${name}`);
  }
}

// Check 7 — shipped dataset must be explicitly flagged synthetic
const dash = JSON.parse(fs.readFileSync(path.join(root, 'src', 'data', 'dashboard.json'), 'utf8'));
console.log(dash.meta?.synthetic === true ? 'pass  7 · dataset flagged synthetic' : 'FAIL  7 · dataset not flagged synthetic');
if (dash.meta?.synthetic !== true) failures++;

// Check 6 — every built page carrying a ramp figure must carry the post-2020 cohort scope
const rampPages = htmlFiles.filter((f) => /median of seven months|months to \$50k|\$50k cumulative/i.test(fs.readFileSync(f, 'utf8')));
for (const f of rampPages) {
  const t = fs.readFileSync(f, 'utf8').replace(/<[^>]+>/g, ' ');
  const scoped = /hired (after|2020 or later)|post-2020 cohort|revenue panel opens in 2020/i.test(t);
  console.log(`${scoped ? 'pass' : 'FAIL'}  6 · cohort scope visible on ${path.relative(distDir, f).split(path.sep).join('/')}`);
  if (!scoped) failures++;
}

// ---- Resume PDF checks ---------------------------------------------------
if (!resumeText) {
  console.log('FAIL  R0 · resume.pdf could not be decoded — the gate cannot read it');
  failures++;
} else {
  const decoded = /SEBASTIAN MORONTA/.test(resumeText);
  console.log(`${decoded ? 'pass' : 'FAIL'}  R1 · resume.pdf decoded and readable`);
  if (!decoded) failures++;

  const siteCfg = YAML.parse(fs.readFileSync(path.join(root, 'src', 'content', 'site.yaml'), 'utf8')) || {};
  const wantEmail = String(siteCfg.contactEmail || '').trim();
  const emails = [...new Set(resumeText.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+/g) || [])];
  const emailOk = Boolean(wantEmail) && emails.length === 1 && emails[0] === wantEmail;
  console.log(
    `${emailOk ? 'pass' : 'FAIL'}  R2 · resume.pdf publishes ${wantEmail || '(missing contactEmail)'}` +
      (emailOk ? '' : ` — found ${emails.join(', ') || 'none'}`)
  );
  if (!emailOk) failures++;

  const oldCount = /\b(four|4)\s+semiannual|(~?90%\+?|substantial majority)[^.\n]{0,60}(semiannual|business review)/i.test(resumeText);
  console.log(`${oldCount ? 'FAIL' : 'pass'}  R4 · resume.pdf says six business reviews, unhedged`);
  if (oldCount) failures++;

  const stale = /~?10\s*months?\s+to\s+(sustained\s+|consistent\s+)?profitability/i.test(resumeText);
  console.log(`${stale ? 'FAIL' : 'pass'}  R3 · retired 10-month profitability figure absent`);
  if (stale) failures++;
}

console.log('');
if (failures > 0) {
  console.error(`${failures} MECHANICAL CHECK(S) FAILED`);
  process.exit(1);
}
console.log('all mechanical checks pass');
