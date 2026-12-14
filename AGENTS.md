# sebastianmoronta.com — repository brief

This repository is the public source for `sebastianmoronta.com`, a hiring-manager credibility site
built with Astro and deployed to Cloudflare Pages on push to `main`.

## Standing rules for this repo

1. **The publication gate is blocking.** Run `npm run build` followed by `npm run gate` before
   merging or deploying any content or asset change. Never commit partner/client company names,
   client-level or rate-card figures, personal contact data beyond `me@sebastianmoronta.com` /
   LinkedIn / metro area (`Charlotte, NC`), or unverified claims.
2. **Confidential evidence never enters this repo.** Raw exports, private workbooks, company-specific
   resume variants, and private gate blocklists stay outside this repository.
3. **`src/styles/tokens.css` is the design system.** Light theme only in v1; colours, typography,
   spacing, borders, and motion durations come from `tokens.css`.
4. **Green carries structure.** Structural rules use `--bd-structural` (`--forest`); incidental
   separators stay neutral (`--rule` / `--rule-strong`).
5. **Anton has no tabular figures (`tnum`).** Display figures are per-cell left-aligned (never
   stacked or right-aligned into columns), section numbers use `--secnum-w`, and percentages live
   in Literata prose rather than display stat rails.

## Intentional patterns (not bugs)

- **`singletonYaml()` in `src/content.config.ts`** bridges flat YAML files (`home.yaml`, `site.yaml`)
  with Astro's `file()` loader without requiring synthetic wrapper keys on disk.
- **Empty `linkOuts[].slug` values** intentionally render as pending labels rather than broken links.
- **`ledgerRow` / `ledgerRows` / `ledgerNote`** intentionally do not render; they record provenance
  for review without exposing private source files.
