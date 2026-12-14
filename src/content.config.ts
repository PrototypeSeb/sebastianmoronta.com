// Content collection schemas validated at build time via Zod.
//
// Key design choices:
// 1. `beats` is a variable-length array so retrospectives and case studies share
//    one collection schema without hardcoding section counts.
// 2. Non-rendering provenance fields (`ledgerRow`, `ledgerRows`, `ledgerNote`)
//    travel alongside metrics for review traceability without entering HTML.
import { defineCollection } from 'astro:content';
import { glob, file } from 'astro/loaders';
import { z } from 'astro/zod';
import { parse as parseYaml } from 'yaml';

// Astro's file() loader expects an array or id-keyed map. Wrapping flat
// singleton YAML files (home.yaml, site.yaml) under one fixed id avoids
// forcing synthetic wrapper keys onto disk.
function singletonYaml(id: string) {
  return (text: string) => ({ [id]: parseYaml(text) });
}

// ---- shared pieces -----------------------------------------------------

const linkOut = z.object({
  label: z.string(),
  // Empty slug renders as a pending label rather than a broken href.
  slug: z.string().optional(),
});

const stat = z.object({
  value: z.string(), // string, not number — "$4.6M" and "333" are both display-rail cells.
  label: z.string(),
  ledgerRow: z.string().optional(), // non-rendering provenance ID
  // Controls promotion into the homepage hero flank when heroFlank is 'stats-split'.
  flank: z.boolean().default(false),
});

const beat = z.object({
  heading: z.string(),
  body: z.string(), // markdown rendered at build time
  linkOuts: z.array(linkOut).default([]),
  ledgerRows: z.array(z.string()).optional(), // non-rendering provenance IDs
  panels: z
    .array(z.enum(['gap', 'model', 'identity', 'activity', 'ramp', 'classes']))
    .default([]),
});

// ---- case studies --------------------------------------------------------

const caseStudies = defineCollection({
  loader: glob({ pattern: '**/*.yaml', base: './src/content/case-studies' }),
  schema: z.object({
    title: z.string(), // full title used in <title> and metadata
    displayTitle: z.string().max(24), // Anton display title budget (<=24 chars)
    kind: z.enum(['case-study', 'retrospective']),
    category: z.enum(['work', 'personal']).default('work'),
    labelLine: z.string(),
    dek: z.string().optional(),
    intro: z.string().optional(), // markdown lede above the first beat
    order: z.number(),
    published: z.boolean().default(false),
    stats: z.array(stat).max(4).default([]),
    beats: z.array(beat).min(1),
    metaDescription: z.string().max(160).optional(),
    pullQuote: z.string().optional(),
    pullQuoteAttribution: z.string().optional(),
    artifactUrl: z.string().optional(),
    artifactLabel: z.string().optional(),
    ledgerNote: z.string().optional(), // non-rendering review note
  }),
});

// ---- home page (singleton) ------------------------------------------------

const advantageItem = z.object({
  title: z.string(),
  tag: z.string(),
  icon: z.enum([
    'salesforce',
    'looker',
    'ai',
    'marketing',
    'communication',
    'speaking',
    'leadership',
    'enablement',
  ]),
});

const timelineEntry = z.object({
  title: z.string(),
  org: z.string(),
});

const timelineColumn = z.object({
  year: z.string(),
  entries: z.array(timelineEntry).min(1),
});

const testimonialItem = z.object({
  quote: z.string(),
  author: z.string(),
  role: z.string().optional(),
  org: z.string(),
});

const home = defineCollection({
  loader: file('./src/content/home.yaml', { parser: singletonYaml('home') }),
  schema: z.object({
    heroTitle: z.string(),
    heroSubtitleLines: z.array(z.string()).default([]),
    biography: z.string().optional(),
    locationLabel: z.string().optional(),
    highlights: z.array(z.string()).default([]),
    portraitSrc: z.string().optional(),
    stats: z.array(stat).max(6),
    heroFlank: z.enum(['focus', 'stats-all', 'stats-split']).default('stats-split'),
    advantages: z.array(advantageItem).default([]),
    timeline: z.array(timelineColumn).default([]),
    testimonials: z.array(testimonialItem).default([]),
    quoteLines: z.array(z.string()).min(1).max(3).optional(),
    quoteAttribution: z.string().optional(),
  }),
});

// ---- site settings (singleton) --------------------------------------------

const siteSettings = defineCollection({
  loader: file('./src/content/site.yaml', { parser: singletonYaml('site') }),
  schema: z.object({
    nav: z.array(z.object({ label: z.string(), href: z.string() })),
    footerNote: z.string(),
    contactEmail: z.email(),
    linkedInUrl: z.url(),
    resumeFile: z.string().optional(),
    metaDescriptionDefault: z.string().max(160),
  }),
});

export const collections = {
  'case-studies': caseStudies,
  home,
  site: siteSettings,
};
