# sebastianmoronta.com

Personal credibility site, case-study archive, and automated career-asset pipeline built with **Astro 7**, **TypeScript**, and **Node.js**, deployed statically to **Cloudflare Pages**.

Live site: [https://sebastianmoronta.com](https://sebastianmoronta.com)

---

## Architecture Overview

This repository houses four coordinated build pipelines designed to keep published copy, data visualizations, social cards, and the downloadable resume PDF synchronized from structured YAML sources:

```text
src/content/
├── site.yaml                ──▶ Global nav, contact, canonical metadata, JSON-LD
├── home.yaml                ──▶ Homepage hero, advantages, timeline, testimonials
├── case-studies/*.yaml      ──▶ Zod-validated case studies & retrospectives
├── resume-bullets.yaml      ──▶ Modular experience bullet bank (role + guardrail metadata)
└── resume.yaml              ──▶ Resume skills catalog, default composition, showcase variants

scripts/
├── generate-resume.mjs      ──▶ YAML-to-PDF resume compiler (PDFKit, Voice lint, 2-page budget)
├── generate-synthetic-panel.mjs ─▶ Seeded mulberry32 synthetic dataset generator (dashboard.json)
├── publication-gate.mjs     ──▶ Automated confidentiality & PDF-decoding pre-publish gate
├── generate-og-image.mjs    ──▶ Design-token-driven 1200×630 Open Graph card generator (Sharp)
└── generate-favicon.mjs     ──▶ Multi-size PNG & ICO favicon generator from tokens.css (Sharp)
```

### 1. Static Editorial Site (Astro + Zod Content Collections)
- **Zero-framework client footprint:** Pure Astro components with lightweight, progressive-enhancement inline scripts (scroll reveal with safe no-JS fallback, scroll progress rail, accessible mobile drawer, and testimonial carousel).
- **Schema-enforced content:** `src/content.config.ts` validates all YAML collections via Zod, including display-title character budgets, enum-restricted inline visualization panels, and non-rendering `ledgerRow` / `ledgerRows` provenance fields.
- **Token-driven styling:** Design tokens (color palette, WCAG AA/AAA contrast pairings, typography scale, spacing, borders, and `prefers-reduced-motion` overrides) live in `src/styles/tokens.css` and are consumed by both CSS and the Node asset generators.
- **Self-hosted typography:** OFL-licensed `Anton`, `Literata`, and `Manrope` served locally from `public/fonts/` with zero third-party font CDN requests.

### 2. Modular YAML-to-PDF Resume Compiler (`npm run generate:resume`)
Generates an ATS-clean, single-column, two-page `public/resume.pdf` directly from `src/content/resume.yaml`, `src/content/resume-bullets.yaml`, `src/content/site.yaml`, and `src/styles/tokens.css`:
- **Modular bullet composition:** Selects and orders bullets by ID per role (`director`, `channel`, `coordinator`, `earlier`), enforcing role ownership, unique order numbers, single-use phrasing constraints, and overlap warnings.
- **Dynamic skill ordering & substring bolding:** Validates full category coverage in `skillsCatalog` and enforces highlight caps (max 2 bolded spans per role, max 4 per document).
- **Automated style & layout guardrails:** Enforces a strict sentence cap on summaries, Voice 2026 linting (rejecting em dashes and flagging trailing participle clauses), a 2-line ceiling on the Tools row, and a hard 2-page PDF budget.
- **Private variant isolation:** Supports loading external, non-public variants via `--variants-file=<path>` so company-specific job applications never enter the public repository.

### 3. Deterministic Synthetic Data Pipeline (`npm run generate:data`)
Rebuilds the multi-system sales analytics case study (*When a hire pays off*) without exposing real personnel, client, or partner records:
- Uses a fixed-seed **mulberry32 PRNG** (no `Math.random`) so outputs are byte-identical across runs.
- Constructs 193 synthetic sellers (73 post-2020 cohort + 120 pre-window), 214 CRM identities (entity resolution chains), and 143,229 synthetic activity rows across 78 months.
- Runs pre-write and post-assembly assertions verifying exact benchmark medians, sample sizes, population splits, and `meta.synthetic === true` before emitting `src/data/dashboard.json`. Raw CSV rows write to gitignored `.data/`.

### 4. Automated Confidentiality & Integrity Gate (`npm run gate`)
Runs over every built HTML page in `dist/`, every tracked source file in Git, and the **inflated/decoded Flate text streams** of `public/resume.pdf` (no external PDF binary required):
- Verifies zero leaked phone numbers, street addresses, retired contact emails, or retracted claims.
- Supports loading a private blocklist outside the public repository via `GATE_RULES_FILE=/path/to/rules.json` (or auto-detected locally) so confidential terms never appear in public source.
- Confirms `dashboard.json` is flagged synthetic, cohort scope is visible on ramp-benchmark pages, and `public/resume.pdf` decodes cleanly and matches `site.yaml`'s published contact address.
- Exits non-zero (`1`) on any failure for CI/pre-publish gating.

---

## Local Development

**Requirements:** Node.js `>= 22.23.4`

```bash
npm install
npm run dev              # Start local Astro dev server
```

### Build & Verification Commands

| Command | Purpose |
| --- | --- |
| `npm run verify` | Run full verification suite (`typecheck` → `build` → `gate`) |
| `npm run typecheck` | Sync Astro types and run strict TypeScript/template checks (`astro check`) |
| `npm run build` | Build static production output + sitemap to `dist/` |
| `npm run preview` | Preview built `dist/` locally |
| `npm run gate` | Run automated confidentiality & PDF integrity checks (requires `dist/`) |
| `npm run generate:resume` | Rebuild `public/resume.pdf` from YAML sources (`-- --summary=<key>`) |
| `npm run generate:data` | Regenerate synthetic panel CSVs (`.data/`) and `src/data/dashboard.json` |
| `npm run generate:og` | Regenerate `public/og-card.png` from `tokens.css` and `home.yaml` |
| `npm run generate:favicon` | Regenerate `public/favicon*.png`, `apple-touch-icon.png`, and `favicon.ico` |

---

## Privacy & Public-Repository Posture

This repository is intentionally structured as the public-facing boundary of a wider workspace. Raw workbooks, confidential partner/client identifiers, private blocklist rules, and company-specific application drafts live outside this Git tree. Every published metric traces to a non-rendering ledger reference, and every visual artifact for employer analytics uses deterministic synthetic data.
