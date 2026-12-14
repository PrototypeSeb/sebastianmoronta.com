#!/usr/bin/env node
// generate-synthetic-panel.mjs
//
// Deterministic synthetic-data generator for the CS-03 dashboard rebuild.
// Produces gitignored raw CSVs (.data/) and aggregated src/data/dashboard.json.
//
// Method, per spec §5: RAMP FIRST, REVENUE SECOND.
//   1. Draw the five ramp-benchmark multisets directly so median/mean/min/max
//      land on the §3a targets exactly (mean within tolerance).
//   2. Draw the twelve ramp-by-class cells directly so §3b medians/n land exactly.
//   3. Only THEN build seller records and per-seller monthly revenue curves whose
//      cumulative sums are forced to cross $50k/$100k/$200k in the assigned
//      months — the curve is fit to the ramp table, never the other way round.
//   4. Assert every §3a/§3b target before any file is written (spec §5 step 6).
//
// No dependency outside the Node standard library. No Math.random anywhere —
// every draw comes from a seeded mulberry32 PRNG, so re-running this script
// produces byte-identical output.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE_ROOT = path.resolve(__dirname, "..");
const DATA_DIR = path.join(SITE_ROOT, ".data");
const DASHBOARD_JSON_PATH = path.join(SITE_ROOT, "src", "data", "dashboard.json");

const SEED = 20260903;

// ---------------------------------------------------------------------------
// Seeded PRNG — mulberry32. Deterministic, no Math.random.
// ---------------------------------------------------------------------------
function mulberry32(seed) {
  let t = seed >>> 0;
  return function rng() {
    t += 0x6d2b79f5;
    let r = t;
    r = Math.imul(r ^ (r >>> 15), r | 1);
    r ^= r + Math.imul(r ^ (r >>> 7), r | 61);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(SEED);

function randInt(min, max) {
  // inclusive of both ends
  return min + Math.floor(rng() * (max - min + 1));
}
function randFloat(min, max) {
  return min + rng() * (max - min);
}
function pick(arr) {
  return arr[Math.floor(rng() * arr.length)];
}
function shuffle(arr) {
  // Fisher-Yates, using the seeded rng — deterministic given rng call order.
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---------------------------------------------------------------------------
// Calendar helpers. Month index 0 == 2020-01. Panel runs 0..77 (78 months,
// 2020-01 .. 2026-06), per spec §2.
// ---------------------------------------------------------------------------
const PANEL_START_YEAR = 2020;
const PANEL_START_MONTH = 1; // 1-indexed
const PANEL_MONTHS = 78;

function idx(year, month) {
  return (year - PANEL_START_YEAR) * 12 + (month - PANEL_START_MONTH);
}
function idxToLabel(i) {
  const year = PANEL_START_YEAR + Math.floor(i / 12);
  const month = (i % 12) + 1;
  return `${year}-${String(month).padStart(2, "0")}`;
}
const PANEL_END = idx(2026, 6); // 77

// Activity windows, per spec §2.
const CALLS_WINDOW = [idx(2024, 10), idx(2026, 5)]; // 20 months
const MEETINGS_WINDOW = [idx(2024, 12), idx(2026, 6)]; // 19 months
const OPPS_WINDOW = [idx(2025, 1), idx(2026, 4)]; // 16 months

function inWindow(i, [a, b]) {
  return i >= a && i <= b;
}

// ---------------------------------------------------------------------------
// Stats helpers
// ---------------------------------------------------------------------------
function median(values) {
  const s = values.slice().sort((a, b) => a - b);
  const n = s.length;
  const mid = Math.floor(n / 2);
  return n % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
function mean(values) {
  return values.reduce((a, b) => a + b, 0) / values.length;
}

// ---------------------------------------------------------------------------
// STEP 1 (spec §5.1): draw the five §3a ramp-benchmark multisets directly.
//
// All five have odd n, so the sorted median is a single middle element. We
// build a left half in [min, median], the median itself, and a right half in
// [median, max], which makes min/max/median exact by construction regardless
// of what the interior values are. We then hill-climb the interior values
// (±1 at a time, direction fixed by the sign of the current mean error) until
// the mean lands inside the ±0.15 tolerance. Finally we shuffle for output.
// ---------------------------------------------------------------------------
function buildBenchmarkMultiset({ n, median: targetMedian, mean: targetMean, min, max }) {
  if (n % 2 !== 1) {
    throw new Error(`buildBenchmarkMultiset: expected odd n, got ${n}`);
  }
  const half = (n - 1) / 2;
  const left = new Array(half);
  const right = new Array(half);
  left[0] = min;
  right[half - 1] = max;
  for (let i = 1; i < half; i++) left[i] = randInt(min, targetMedian);
  for (let i = 0; i < half - 1; i++) right[i] = randInt(targetMedian, max);

  const arr = [...left, targetMedian, ...right];
  // indices 0 and half are fixed to preserve min/max exactly (targetMedian at
  // index `half` is also fixed — it's what makes the median exact).
  const leftAdjustable = [];
  for (let i = 1; i < half; i++) leftAdjustable.push(i);
  const rightAdjustable = [];
  for (let i = 0; i < half - 1; i++) rightAdjustable.push(half + 1 + i);
  const pool = [...leftAdjustable, ...rightAdjustable];

  const targetSum = targetMean * n;
  const tolerance = 0.15;
  let guard = 0;
  while (pool.length > 0 && guard < 200000) {
    guard++;
    const currentSum = arr.reduce((a, b) => a + b, 0);
    const currentMean = currentSum / n;
    if (Math.abs(currentMean - targetMean) <= tolerance) break;
    const diff = currentSum - targetSum;
    const delta = diff > 0 ? -1 : 1;
    const idxPick = pool[Math.floor(rng() * pool.length)];
    const newVal = arr[idxPick] + delta;
    if (idxPick < half) {
      if (newVal >= min && newVal <= targetMedian) arr[idxPick] = newVal;
    } else {
      if (newVal >= targetMedian && newVal <= max) arr[idxPick] = newVal;
    }
  }
  return shuffle(arr);
}

// ---------------------------------------------------------------------------
// STEP 2 (spec §5.3, drawn ahead of the seller build so the assertion block
// can run before anything else happens): draw the twelve §3b ramp-by-class
// cells directly. Only the median and n are targeted (§3b lists no mean/min/
// max), so this is a lighter version of the same construction.
// ---------------------------------------------------------------------------
function buildClassCell(n, targetMedian, { min = 1, max = 36 } = {}) {
  if (n === 1) return [targetMedian];
  if (n % 2 === 1) {
    const half = (n - 1) / 2;
    const left = Array.from({ length: half }, () => randInt(min, targetMedian));
    const right = Array.from({ length: half }, () => randInt(targetMedian, max));
    return shuffle([...left, targetMedian, ...right]);
  }
  // even n: two middle values must average to targetMedian.
  const half = n / 2;
  const m1 = Number.isInteger(targetMedian) ? targetMedian : Math.floor(targetMedian);
  const m2 = Number.isInteger(targetMedian) ? targetMedian : Math.ceil(targetMedian);
  const left = Array.from({ length: half - 1 }, () => randInt(min, m1));
  const right = Array.from({ length: half - 1 }, () => randInt(m2, max));
  return shuffle([...left, m1, m2, ...right]);
}

// ===========================================================================
// §3a — ramp benchmarks
// ===========================================================================
const BENCHMARK_DEFS = [
  { key: "m50k", label: "$50k cumulative", n: 27, median: 7.0, mean: 6.9, min: 1, max: 13 },
  { key: "m100k", label: "$100k cumulative", n: 23, median: 10.0, mean: 10.3, min: 4, max: 17 },
  { key: "m200k", label: "$200k cumulative", n: 15, median: 15.0, mean: 14.8, min: 6, max: 30 },
  { key: "mprofit", label: "Consistent profitability", n: 19, median: 10.0, mean: 11.4, min: 3, max: 35 },
  { key: "mstreak", label: "Sustained $10k/month streak", n: 23, median: 8.0, mean: 9.4, min: 3, max: 29 },
];

const benchmarkMultisets = {}; // key -> number[]
for (const def of BENCHMARK_DEFS) {
  benchmarkMultisets[def.key] = buildBenchmarkMultiset(def);
}

// ===========================================================================
// §3b — ramp by class. Table order per spec: m50k, m100k, mstreak, mprofit.
// ===========================================================================
const CLASS_DEFS = [
  {
    key: "m50k",
    label: "$50k cumulative",
    bounds: { min: 1, max: 13 },
    cells: [
      { class: "Green", median: 7.0, n: 7 },
      { class: "Silver", median: 8.5, n: 2 },
      { class: "Gold", median: 8.0, n: 9 },
    ],
  },
  {
    key: "m100k",
    label: "$100k cumulative",
    bounds: { min: 4, max: 17 },
    cells: [
      { class: "Green", median: 10.5, n: 6 },
      { class: "Silver", median: 8.0, n: 1 },
      { class: "Gold", median: 11.0, n: 7 },
    ],
  },
  {
    key: "mstreak",
    label: "Sustained $10k/month streak",
    bounds: { min: 3, max: 29 },
    cells: [
      { class: "Green", median: 10.0, n: 5 },
      { class: "Silver", median: 9.0, n: 2 },
      { class: "Gold", median: 9.5, n: 8 },
    ],
  },
  {
    key: "mprofit",
    label: "Consistent profitability",
    bounds: { min: 3, max: 35 },
    cells: [
      { class: "Green", median: 9.0, n: 4 },
      { class: "Silver", median: 8.0, n: 1 },
      { class: "Gold", median: 11.0, n: 7 },
    ],
  },
];

const classMultisets = {}; // `${key}:${class}` -> number[]
for (const row of CLASS_DEFS) {
  for (const cell of row.cells) {
    classMultisets[`${row.key}:${cell.class}`] = buildClassCell(cell.n, cell.median, row.bounds);
  }
}

// ===========================================================================
// ASSERTION BLOCK — spec §5 step 6. Mandatory. Runs before either file is
// written. Any miss throws, naming the specific target that failed.
// ===========================================================================
function assertBenchmarks() {
  for (const def of BENCHMARK_DEFS) {
    const values = benchmarkMultisets[def.key];
    if (values.length !== def.n) {
      throw new Error(
        `ASSERTION FAILED [${def.key}]: n = ${values.length}, expected ${def.n}`
      );
    }
    const m = median(values);
    if (m !== def.median) {
      throw new Error(
        `ASSERTION FAILED [${def.key}]: median = ${m}, expected exactly ${def.median}`
      );
    }
    const mn = mean(values);
    if (Math.abs(mn - def.mean) > 0.15 + 1e-9) {
      throw new Error(
        `ASSERTION FAILED [${def.key}]: mean = ${mn.toFixed(4)}, expected ${def.mean} +/- 0.15`
      );
    }
    const lo = Math.min(...values);
    const hi = Math.max(...values);
    if (lo !== def.min) {
      throw new Error(`ASSERTION FAILED [${def.key}]: min = ${lo}, expected exactly ${def.min}`);
    }
    if (hi !== def.max) {
      throw new Error(`ASSERTION FAILED [${def.key}]: max = ${hi}, expected exactly ${def.max}`);
    }
  }
}

function assertClassCells() {
  for (const row of CLASS_DEFS) {
    for (const cell of row.cells) {
      const values = classMultisets[`${row.key}:${cell.class}`];
      if (values.length !== cell.n) {
        throw new Error(
          `ASSERTION FAILED [rampByClass ${row.key}/${cell.class}]: n = ${values.length}, expected ${cell.n}`
        );
      }
      const m = median(values);
      if (m !== cell.median) {
        throw new Error(
          `ASSERTION FAILED [rampByClass ${row.key}/${cell.class}]: median = ${m}, expected exactly ${cell.median}`
        );
      }
    }
  }
}

assertBenchmarks();
assertClassCells();

// ===========================================================================
// STEP 3 (spec §5.1-2 continued, §5.4): build the 193 synthetic sellers and
// derive per-seller monthly revenue curves from the ramp table just drawn.
//
// Population split (193 total), per §3c as CORRECTED 2026-09-03:
//   - 73 "cohort" sellers, hired 2020-01 or later, full revenue history
//     observable. These carry the ramp-benchmark and ramp-by-class values.
//   - 120 sellers hired before 2020-01 (193 - 73). All 120 are already
//     "mature" by the time the panel opens (2020-01), which is what makes
//     activeSellers open near 120 rather than climb from zero. Of those 120:
//       - 38 "censored" sellers carry a computed benchmark value that is
//         really a data-window artifact: it equals the month count from
//         hire date to 2020-01, not an observed ramp.
//       - 82 carry no benchmark value on the sheet at all — present in
//         headcount, revenue and activity only.
//   Every ramp figure in §3a/§3b excludes all 120 pre-window sellers, not
//   just the 38 with a visible (artifact) value — hence excludedN = 120.
// ===========================================================================
const N_SELLERS = 193;
const N_COHORT = 73; // hired 2020-01 or later — the valid cohort, §3a
const N_PREWINDOW = N_SELLERS - N_COHORT; // 120 — hired before 2020-01
const N_CENSORED = 38; // of the 120, carry a censored benchmark value
const N_PREWINDOW_NO_VALUE = N_PREWINDOW - N_CENSORED; // 82 — no value at all

if (N_COHORT + N_PREWINDOW !== N_SELLERS) {
  throw new Error(
    `ASSERTION FAILED [population split]: ${N_COHORT} + ${N_PREWINDOW} != ${N_SELLERS}`
  );
}
if (N_CENSORED > N_PREWINDOW) {
  throw new Error(`ASSERTION FAILED [censored subset]: ${N_CENSORED} > ${N_PREWINDOW}`);
}

function sellerIdFor(n) {
  return `SLR-${String(n).padStart(3, "0")}`;
}

const sellers = []; // { id, hireIdx, group, class, checkpoints, curve }

// --- pre-window sellers (hired before 2020-01): 120 total. 38 carry a
// censored benchmark value, 82 carry none — both groups get hire dates from
// the same pre-window spread and both start their revenue curve already
// mature at panel open (see buildSellerCurve below). ---
{
  const earliest = idx(2013, 1); // arbitrary pre-window floor, just for spread
  const latest = idx(2019, 12);
  for (let i = 0; i < N_PREWINDOW; i++) {
    const hireIdx = randInt(earliest, latest);
    const isCensored = i < N_CENSORED;
    sellers.push({
      id: sellerIdFor(sellers.length + 1),
      hireIdx,
      group: isCensored ? "censored" : "prewindow",
      class: null,
      checkpoints: {},
      // months from hire to 2020-01 (idx 0) — only meaningful for the 38
      // that actually carry the censored value.
      monthsHireToWindow: isCensored ? 0 - hireIdx : null,
    });
  }
}

// --- cohort (post-2020, full history observable) sellers ---
// Hire dates spread 2020-01 .. 2024-06 so every benchmark's max value still
// fits inside the panel (latest max is mprofit at 35 months; a seller hired
// 2024-06 (idx 53) + 35 = idx 88, well past panel end at 77 for that one —
// so the earliest-runway benchmarks are assigned to the earliest-hired
// cohort sellers below).
const cohortStart = sellers.length;
{
  const earliest = idx(2020, 1);
  const latest = idx(2024, 6);
  for (let i = 0; i < N_COHORT; i++) {
    const hireIdx = randInt(earliest, latest);
    sellers.push({
      id: sellerIdFor(sellers.length + 1),
      hireIdx,
      group: "cohort",
      class: null,
      checkpoints: {},
    });
  }
}
const cohortSellers = sellers.slice(cohortStart, cohortStart + N_COHORT);

// --- verify the actual generated population matches the corrected §3c split
// exactly, not just the constants above. ---
{
  const actualCohort = sellers.filter((s) => s.group === "cohort").length;
  const actualCensored = sellers.filter((s) => s.group === "censored").length;
  const actualPrewindowNoValue = sellers.filter((s) => s.group === "prewindow").length;
  const actualPrewindowTotal = actualCensored + actualPrewindowNoValue;
  if (sellers.length !== N_SELLERS) {
    throw new Error(`ASSERTION FAILED [total sellers]: ${sellers.length}, expected ${N_SELLERS}`);
  }
  if (actualCohort !== N_COHORT) {
    throw new Error(`ASSERTION FAILED [cohort n]: ${actualCohort}, expected ${N_COHORT}`);
  }
  if (actualCohort + actualPrewindowTotal !== N_SELLERS) {
    throw new Error(
      `ASSERTION FAILED [population split]: ${actualCohort} + ${actualPrewindowTotal} != ${N_SELLERS}`
    );
  }
  if (actualCensored !== N_CENSORED) {
    throw new Error(`ASSERTION FAILED [censored n]: ${actualCensored}, expected ${N_CENSORED}`);
  }
  if (actualCensored > actualPrewindowTotal) {
    throw new Error(
      `ASSERTION FAILED [censored subset]: ${actualCensored} > ${actualPrewindowTotal}`
    );
  }
}

// --- assign cumulative checkpoints (m50k/m100k/m200k) to DISJOINT subsets of
// the 73 cohort sellers (27 + 23 + 15 = 65 <= 73), earliest-hired sellers
// first for the benchmarks with the largest max (most runway needed). This
// keeps each seller's own curve to at most one cumulative-dollar target, so
// there is no cross-benchmark ordering to reconcile on a single curve. ---
const byHireAsc = cohortSellers.slice().sort((a, b) => a.hireIdx - b.hireIdx || a.id.localeCompare(b.id));
let cursor = 0;
function takeEarliest(count) {
  const taken = byHireAsc.slice(cursor, cursor + count);
  cursor += count;
  return taken;
}
const m200kSellers = takeEarliest(15);
const m100kSellers = takeEarliest(23);
const m50kSellers = takeEarliest(27);
// remaining 8 cohort sellers carry no cumulative checkpoint.

const m200kValues = shuffle(benchmarkMultisets.m200k);
const m100kValues = shuffle(benchmarkMultisets.m100k);
const m50kValues = shuffle(benchmarkMultisets.m50k);
m200kSellers.forEach((s, i) => (s.checkpoints.m200k = m200kValues[i]));
m100kSellers.forEach((s, i) => (s.checkpoints.m100k = m100kValues[i]));
m50kSellers.forEach((s, i) => (s.checkpoints.m50k = m50kValues[i]));

// --- assign the streak / profitability checkpoints. These are monthly-floor
// targets rather than cumulative-dollar targets, so they can coexist with a
// cumulative checkpoint (or with each other) on the same seller's curve
// without an ordering conflict — the curve just has to clear each floor by
// its assigned month, in whatever order the months fall. Prefer earlier-hired
// sellers first here too, for runway (max mprofit = 35, max mstreak = 29). ---
const byHireAscAll = cohortSellers.slice().sort((a, b) => a.hireIdx - b.hireIdx || a.id.localeCompare(b.id));
function assignFloorCheckpoints(key, values) {
  const shuffledValues = shuffle(values);
  const candidates = byHireAscAll.filter((s) => PANEL_END - s.hireIdx + 1 >= Math.max(...values));
  const chosen = candidates.length >= values.length ? candidates.slice(0, values.length) : byHireAscAll.slice(0, values.length);
  chosen.forEach((s, i) => (s.checkpoints[key] = shuffledValues[i]));
}
assignFloorCheckpoints("mprofit", benchmarkMultisets.mprofit);
assignFloorCheckpoints("mstreak", benchmarkMultisets.mstreak);

// --- 18 of the 73 cohort sellers carry a class label (spec §3b: 7 Green / 2
// Silver / 9 Gold), for the raw seller dimension file. Prefer sellers that
// already carry checkpoints, for a fuller dimension row, but it's cosmetic —
// the rampByClass cells above are already independently exact. ---
{
  const withCheckpoints = cohortSellers.filter((s) => Object.keys(s.checkpoints).length > 0);
  const pool = withCheckpoints.length >= 18 ? withCheckpoints : cohortSellers;
  const chosen = shuffle(pool).slice(0, 18);
  const labels = [
    ...Array(7).fill("Green"),
    ...Array(2).fill("Silver"),
    ...Array(9).fill("Gold"),
  ];
  const shuffledLabels = shuffle(labels);
  chosen.forEach((s, i) => (s.class = shuffledLabels[i]));
}

// ---------------------------------------------------------------------------
// Revenue curve construction. Each seller gets a monthly-dollar array indexed
// from their first visible panel month (hireIdx for cohort/other sellers,
// panel start (0) for censored sellers, who are already "mature" by then)
// through PANEL_END.
//
// A seller with a cumulative checkpoint {threshold, month} gets an arithmetic
// ramp over months [1..month] (1-indexed from their curve start) whose sum is
// forced to equal the threshold exactly, then continues at a plateau (with
// seasonal variation) for the remainder of their tenure. A seller with no
// cumulative checkpoint just gets a smooth generic ramp-to-plateau.
//
// Floor checkpoints (mstreak / mprofit) are applied as a post-pass: once the
// cumulative-checkpoint region (if any) is respected, later months are
// clamped up to clear the $10k (streak) / $8k (profit) floor by the assigned
// month, held for a few months after.
// ---------------------------------------------------------------------------
function seasonalFactor(calIdx) {
  const month = (calIdx % 12) + 1; // 1-12
  let factor = 1.0;
  if (month === 10 || month === 11) factor *= 1.15;
  if (month === 12) factor *= 1.3;
  if (month === 1) factor *= 0.85;
  if (month === 2) factor *= 0.9;
  // 2020 Q2 trough (Apr, May, Jun 2020 => calIdx 3,4,5)
  if (calIdx >= 3 && calIdx <= 5) factor *= 0.55;
  return factor;
}

function buildArithmeticSegment(months, targetSum, startFloor) {
  // Returns `months` positive integers summing exactly to targetSum, roughly
  // increasing from startFloor. Falls back to a flat distribution + remainder
  // correction on the last month if the arithmetic step would go negative.
  if (months <= 0) return [];
  if (months === 1) return [Math.round(targetSum)];
  const avg = targetSum / months;
  let start = Math.max(1, Math.min(startFloor, avg * 0.4));
  let step = ((avg - start) * 2) / (months - 1);
  if (!Number.isFinite(step) || step < 0) step = 0;
  const vals = [];
  for (let t = 0; t < months; t++) {
    vals.push(Math.max(1, Math.round(start + step * t)));
  }
  // remainder correction on the last element so the sum is exact
  const sum = vals.reduce((a, b) => a + b, 0);
  vals[vals.length - 1] += Math.round(targetSum - sum);
  if (vals[vals.length - 1] < 1) vals[vals.length - 1] = 1;
  return vals;
}

function buildSellerCurve(seller) {
  // Both pre-window groups ("censored" and "prewindow") were hired before
  // the panel opens, so both are already mature by 2020-01 — the censored/
  // no-value distinction is only about which of them carries a ramp-figure
  // artifact (§3c), not about revenue shape.
  const isPreWindow = seller.group === "censored" || seller.group === "prewindow";
  const curveStartCal = isPreWindow ? 0 : seller.hireIdx;
  const length = PANEL_END - curveStartCal + 1;
  const curve = new Array(length).fill(0);

  const plateau = randInt(11000, 22000);

  if (isPreWindow) {
    // Already ramped by window open: steady curve with seasonal texture
    // from month 0, no visible ramp-up.
    for (let t = 0; t < length; t++) {
      const noise = randFloat(0.9, 1.1);
      curve[t] = Math.max(0, Math.round(plateau * noise * seasonalFactor(curveStartCal + t)));
    }
    return curve;
  }

  // Cumulative checkpoint, if any (m50k xor m100k xor m200k by construction).
  const cumulative = ["m50k", "m100k", "m200k"]
    .filter((k) => seller.checkpoints[k] != null)
    .map((k) => ({ key: k, months: seller.checkpoints[k], threshold: { m50k: 50000, m100k: 100000, m200k: 200000 }[k] }))[0];

  let filledThrough = 0;
  if (cumulative && cumulative.months <= length) {
    const segment = buildArithmeticSegment(cumulative.months, cumulative.threshold, 800);
    for (let t = 0; t < segment.length; t++) curve[t] = segment[t];
    filledThrough = cumulative.months;
  }

  // Fill the remainder with a smooth ramp-to-plateau (or, if there was a
  // cumulative segment, continue from near its last value).
  const lastVal = filledThrough > 0 ? curve[filledThrough - 1] : randInt(600, 1500);
  const rampMonths = Math.max(6, Math.min(18, length - filledThrough));
  for (let t = filledThrough; t < length; t++) {
    const monthsIntoRamp = t - filledThrough;
    const rampFrac = Math.min(1, monthsIntoRamp / rampMonths);
    const base = lastVal + (plateau - lastVal) * rampFrac;
    const noise = randFloat(0.9, 1.1);
    curve[t] = Math.max(0, Math.round(base * noise * seasonalFactor(curveStartCal + t)));
  }

  // Floor checkpoints: clamp months at/after the assigned month up to the
  // floor value, held for a short streak, but only in months after any
  // cumulative-checkpoint region so we never disturb an already-satisfied
  // cumulative crossing.
  const floorFrom = filledThrough;
  for (const [key, floorValue] of [
    ["mstreak", 10000],
    ["mprofit", 8000],
  ]) {
    const atMonth = seller.checkpoints[key];
    if (atMonth == null) continue;
    const t0 = atMonth - 1;
    if (t0 < floorFrom || t0 >= length) continue;
    for (let t = t0; t < Math.min(length, t0 + 3); t++) {
      if (curve[t] < floorValue) curve[t] = floorValue + randInt(0, 500);
    }
  }

  return curve;
}

for (const s of sellers) {
  s.curve = buildSellerCurve(s);
  s.curveStartCal = s.group === "censored" || s.group === "prewindow" ? 0 : s.hireIdx;
}

// ===========================================================================
// STEP 4 (spec §5.5): activity generation — exact row counts, distributed
// over the §2 windows, hitting the §2 distinct-seller counts exactly, and
// landing inside the §4 per-active-seller-per-month plausibility band.
// ===========================================================================
function buildActivityStream({ totalRows, window, distinctSellers, perSellerMonthRange, shape }) {
  const [wStart, wEnd] = window;
  const months = wEnd - wStart + 1;
  const pool = shuffle(sellers.map((s) => s.id)).slice(0, distinctSellers);

  // Month distribution. Without `shape` this is flat-plus-noise, which is what
  // the first version did — and it made activity statistically independent of
  // revenue, so the panel drawn from it showed four unrelated squiggles. The
  // whole point of the real model was that activity and revenue move together,
  // so the synthetic set has to reproduce that relationship or the chart
  // illustrates the opposite of what the case study claims.
  //
  // `shape` supplies per-month weights (see the call sites: revenue at month
  // + ACTIVITY_LEAD). Noise is still applied on top so the two series track
  // without being a rescaled copy of one another.
  const base = Math.floor(totalRows / months);
  const monthRows = new Array(months).fill(base);
  if (shape && shape.length === months) {
    const sum = shape.reduce((a, b) => a + b, 0);
    for (let i = 0; i < months; i++) {
      const w = (shape[i] / sum) * totalRows;
      monthRows[i] = Math.max(1, Math.round(w * randFloat(0.94, 1.06)));
    }
  } else {
    for (let i = 0; i < months; i++) {
      const bump = randInt(-Math.floor(base * 0.08), Math.floor(base * 0.08));
      monthRows[i] = Math.max(1, monthRows[i] + bump);
    }
  }
  let diff = totalRows - monthRows.reduce((a, b) => a + b, 0);
  // push any remaining diff onto the last month
  monthRows[months - 1] += diff;

  const [rateLo, rateHi] = perSellerMonthRange;
  const rows = []; // { sellerId, monthIdx }
  const perMonthCounts = new Array(months).fill(0);
  const distinctCovered = new Set();

  for (let m = 0; m < months; m++) {
    const rowsThisMonth = monthRows[m];
    const desiredActive = Math.max(
      1,
      Math.min(pool.length, Math.round(rowsThisMonth / randFloat(rateLo, rateHi)))
    );
    const activeSellers = shuffle(pool).slice(0, desiredActive);
    activeSellers.forEach((id) => distinctCovered.add(id));

    // distribute rowsThisMonth across activeSellers with random weights
    const weights = activeSellers.map(() => randFloat(0.6, 1.4));
    const weightSum = weights.reduce((a, b) => a + b, 0);
    const counts = weights.map((w) => Math.max(1, Math.round((w / weightSum) * rowsThisMonth)));
    let countDiff = rowsThisMonth - counts.reduce((a, b) => a + b, 0);
    counts[counts.length - 1] += countDiff;
    if (counts[counts.length - 1] < 1) {
      // borrow from the largest bucket rather than go negative
      const maxI = counts.indexOf(Math.max(...counts));
      counts[maxI] += counts[counts.length - 1] - 1;
      counts[counts.length - 1] = 1;
    }

    activeSellers.forEach((id, i) => {
      for (let r = 0; r < counts[i]; r++) rows.push({ sellerId: id, monthIdx: wStart + m });
    });
    perMonthCounts[m] = counts.reduce((a, b) => a + b, 0);
  }

  // Ensure every pool seller appears at least once across the window (so the
  // distinct-seller count comes out exactly `distinctSellers`), by swapping
  // in any missing seller for a random row belonging to an over-represented one.
  const missing = pool.filter((id) => !distinctCovered.has(id));
  if (missing.length > 0 && rows.length > missing.length) {
    const donorIdxs = shuffle(rows.map((_, i) => i)).slice(0, missing.length);
    donorIdxs.forEach((rowIdx, i) => {
      rows[rowIdx] = { sellerId: missing[i], monthIdx: rows[rowIdx].monthIdx };
    });
  }

  // recompute per-month totals (row reassignment above doesn't change counts,
  // just which seller a row belongs to, so perMonthCounts is still accurate)
  const distinctFinal = new Set(rows.map((r) => r.sellerId)).size;

  return { rows, perMonthCounts, months, wStart, distinctFinal };
}

// Monthly revenue is needed BEFORE the activity streams now, because the
// streams are shaped from it. It used to be computed in step 6; hoisted here
// and step 6 reuses it rather than recomputing (recomputing would double-add).
const monthlyRevenue = new Array(PANEL_MONTHS).fill(0);
const monthlyActiveSellers = new Array(PANEL_MONTHS).fill(0);
for (const s of sellers) {
  for (let cal = s.curveStartCal; cal <= PANEL_END; cal++) {
    if (cal < 0) continue;
    const t = cal - s.curveStartCal;
    monthlyRevenue[cal] += s.curve[t] ?? 0;
  }
}
for (let m = 0; m < PANEL_MONTHS; m++) {
  monthlyActiveSellers[m] = sellers.filter((s) => s.curveStartCal <= m).length;
}

// Activity LEADS revenue: calls made this month close into revenue next month.
// One month is a deliberately modest lead — enough that the relationship reads
// as directional on the chart rather than as two lines drawn on top of each
// other, and not so long that it implies a precision the real finding never
// claimed. The published copy says the relationship became visible; it does
// not put a coefficient or a lag figure on it, and neither does this.
const ACTIVITY_LEAD = 1;
function revenueShapeFor([wStart, wEnd]) {
  const out = [];
  for (let m = wStart; m <= wEnd; m++) {
    const src = Math.min(PANEL_END, m + ACTIVITY_LEAD);
    out.push(Math.max(1, monthlyRevenue[src] || 1));
  }
  return out;
}

const callsStream = buildActivityStream({
  totalRows: 120928,
  window: CALLS_WINDOW,
  distinctSellers: 59,
  perSellerMonthRange: [90, 140],
  shape: revenueShapeFor(CALLS_WINDOW),
});
const meetingsStream = buildActivityStream({
  totalRows: 11718,
  window: MEETINGS_WINDOW,
  distinctSellers: 81,
  perSellerMonthRange: [9, 14],
  shape: revenueShapeFor(MEETINGS_WINDOW),
});
const oppsStream = buildActivityStream({
  totalRows: 10583,
  window: OPPS_WINDOW,
  distinctSellers: 68,
  perSellerMonthRange: [8, 12],
  shape: revenueShapeFor(OPPS_WINDOW),
});

if (callsStream.rows.length !== 120928) {
  throw new Error(`ASSERTION FAILED [calls row count]: ${callsStream.rows.length}, expected 120928`);
}
if (meetingsStream.rows.length !== 11718) {
  throw new Error(`ASSERTION FAILED [meetings row count]: ${meetingsStream.rows.length}, expected 11718`);
}
if (oppsStream.rows.length !== 10583) {
  throw new Error(`ASSERTION FAILED [opportunities row count]: ${oppsStream.rows.length}, expected 10583`);
}
if (callsStream.distinctFinal !== 59) {
  throw new Error(`ASSERTION FAILED [calls distinct sellers]: ${callsStream.distinctFinal}, expected 59`);
}
if (meetingsStream.distinctFinal !== 81) {
  throw new Error(`ASSERTION FAILED [meetings distinct sellers]: ${meetingsStream.distinctFinal}, expected 81`);
}
if (oppsStream.distinctFinal !== 68) {
  throw new Error(`ASSERTION FAILED [opportunities distinct sellers]: ${oppsStream.distinctFinal}, expected 68`);
}

// ===========================================================================
// STEP 5: entity resolution (spec §3d). 214 CRM identities resolving to 193
// sellers; 17 sellers hold more than one identity. Reconciling "17 hold
// more than one, two of them hold three" against the exact 214 total forces
// one seller to hold four identities — see the closing report for the math.
// ===========================================================================
const DIVISION_SUFFIXES = ["RETAIL", "ENTERPRISE", "SMB", "PARTNER", "MIDMARKET", "STRATEGIC"];
const MARKET_SUFFIXES = Array.from({ length: 12 }, (_, i) => `MKT${String(i + 1).padStart(2, "0")}`);
const SUFFIX_POOL = [...DIVISION_SUFFIXES, ...MARKET_SUFFIXES];

const multiIdentityPlan = [
  ...Array(14).fill(2),
  ...Array(2).fill(3),
  ...Array(1).fill(4),
]; // 14 sellers x2, 2 sellers x3, 1 seller x4 => 17 sellers, 21 extra identities, 214 total

const multiIdentitySellers = shuffle(sellers).slice(0, multiIdentityPlan.length);
const identitiesBySeller = {}; // sellerId -> string[]
for (const s of sellers) identitiesBySeller[s.id] = [s.id];
multiIdentitySellers.forEach((s, i) => {
  const extraCount = multiIdentityPlan[i] - 1;
  const suffixes = shuffle(SUFFIX_POOL).slice(0, extraCount);
  suffixes.forEach((suf) => identitiesBySeller[s.id].push(`${s.id}-${suf}`));
});

const totalIdentities = Object.values(identitiesBySeller).reduce((a, arr) => a + arr.length, 0);
if (totalIdentities !== 214) {
  throw new Error(`ASSERTION FAILED [crmIdentities]: ${totalIdentities}, expected 214`);
}
const multiCount = Object.values(identitiesBySeller).filter((arr) => arr.length > 1).length;
if (multiCount !== 17) {
  throw new Error(`ASSERTION FAILED [multiIdentitySellers]: ${multiCount}, expected 17`);
}

// Pick the 3 richest identity chains for the panel (largest first: 4,3,3 in
// this composition), then re-sort that trio ascending so examples[0] is a
// 3-identity entry — the dashboard panel illustrates "one person, three
// records," so the first example has to actually show three, not four.
const entityExamples = multiIdentitySellers
  .slice()
  .sort((a, b) => identitiesBySeller[b.id].length - identitiesBySeller[a.id].length)
  .slice(0, 3)
  .sort((a, b) => identitiesBySeller[a.id].length - identitiesBySeller[b.id].length)
  .map((s) => ({ sellerId: s.id, identities: identitiesBySeller[s.id] }));

if (entityExamples[0].identities.length !== 3) {
  throw new Error(
    `ASSERTION FAILED [entityResolution.examples[0]]: ${entityExamples[0].identities.length} identities, expected exactly 3`
  );
}

// ===========================================================================
// STEP 6: assemble the monthly aggregate panel (78 months).
// ===========================================================================
// monthlyRevenue and monthlyActiveSellers are computed in step 4 above,
// because the activity streams are shaped from revenue.

// turn: base band 0.03-0.11, two spikes
const turnSpikeMonths = new Set();
while (turnSpikeMonths.size < 2) {
  turnSpikeMonths.add(randInt(5, PANEL_MONTHS - 5));
}
const monthlyTurn = new Array(PANEL_MONTHS).fill(0).map((_, m) => {
  if (turnSpikeMonths.has(m)) return Number(randFloat(0.1, 0.11).toFixed(4));
  return Number(randFloat(0.03, 0.08).toFixed(4));
});

const monthlyOrders = new Array(PANEL_MONTHS).fill(0);
const monthlyClients = new Array(PANEL_MONTHS).fill(0);
for (let m = 0; m < PANEL_MONTHS; m++) {
  if (monthlyRevenue[m] <= 0) continue;
  const avgOrderValue = randInt(2500, 5000);
  const orders = Math.max(0, Math.round(monthlyRevenue[m] / avgOrderValue));
  const clients = Math.max(0, Math.round(orders * randFloat(0.55, 0.8)));
  monthlyOrders[m] = orders;
  monthlyClients[m] = clients;
}

const monthly = [];
for (let m = 0; m < PANEL_MONTHS; m++) {
  monthly.push({
    month: idxToLabel(m),
    revenue: Math.round(monthlyRevenue[m]),
    activeSellers: monthlyActiveSellers[m],
    orders: monthlyOrders[m],
    clients: monthlyClients[m],
    turn: monthlyTurn[m],
    calls: inWindow(m, CALLS_WINDOW) ? callsStream.perMonthCounts[m - CALLS_WINDOW[0]] : null,
    meetings: inWindow(m, MEETINGS_WINDOW) ? meetingsStream.perMonthCounts[m - MEETINGS_WINDOW[0]] : null,
    opportunities: inWindow(m, OPPS_WINDOW) ? oppsStream.perMonthCounts[m - OPPS_WINDOW[0]] : null,
  });
}

// ===========================================================================
// STEP 7: assemble ramp / rampByClass output blocks (histograms included).
// ===========================================================================
function histogramOf(values) {
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return Array.from(counts.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([months, count]) => ({ months, count }));
}

const rampBenchmarksOut = BENCHMARK_DEFS.map((def) => {
  const values = benchmarkMultisets[def.key];
  return {
    key: def.key,
    label: def.label,
    n: def.n,
    median: median(values),
    mean: Number(mean(values).toFixed(1)),
    min: Math.min(...values),
    max: Math.max(...values),
    histogram: histogramOf(values),
  };
});

const rampByClassOut = {
  classes: ["Green", "Silver", "Gold"],
  classifiedN: 18,
  cohortN: 73,
  rows: CLASS_DEFS.map((row) => ({
    key: row.key,
    label: row.label,
    cells: row.cells.map((cell) => ({
      class: cell.class,
      median: median(classMultisets[`${row.key}:${cell.class}`]),
      n: cell.n,
    })),
  })),
};

// ===========================================================================
// FINAL ASSEMBLY — dashboard.json, matching spec §4 shape exactly.
// ===========================================================================
const dashboard = {
  meta: {
    synthetic: true,
    seed: SEED,
    generatedFrom: "generate-synthetic-panel.mjs",
    counts: {
      sellers: N_SELLERS,
      crmIdentities: 214,
      calls: 120928,
      meetings: 11718,
      opportunities: 10583,
      activityTotal: 120928 + 11718 + 10583,
      months: PANEL_MONTHS,
      years: 6,
      systems: 3,
    },
  },
  entityResolution: {
    crmIdentities: 214,
    resolvedSellers: N_SELLERS,
    multiIdentitySellers: 17,
    examples: entityExamples,
  },
  ramp: {
    cohort: {
      label: "Sellers hired 2020 or later",
      n: N_COHORT,
      preWindowN: N_PREWINDOW,
      censoredN: N_CENSORED,
      excludedN: N_PREWINDOW,
      excludedReason:
        "Hired before the revenue panel opens in January 2020, so the observed \"ramp\" is really months from hire date to the start of the data window, not to a revenue milestone. Excluded from every benchmark above.",
    },
    benchmarks: rampBenchmarksOut,
  },
  rampByClass: rampByClassOut,
  monthly,
};

// ===========================================================================
// Re-run the exact same §3a / §3b assertions against what will actually be
// written, so a bug introduced between construction and output would still
// be caught before the write.
// ===========================================================================
(function finalAssert() {
  for (const def of BENCHMARK_DEFS) {
    const out = dashboard.ramp.benchmarks.find((b) => b.key === def.key);
    if (!out) throw new Error(`ASSERTION FAILED: benchmark ${def.key} missing from output`);
    if (out.n !== def.n) throw new Error(`ASSERTION FAILED [${def.key}]: output n = ${out.n}, expected ${def.n}`);
    if (out.median !== def.median)
      throw new Error(`ASSERTION FAILED [${def.key}]: output median = ${out.median}, expected ${def.median}`);
    if (Math.abs(out.mean - def.mean) > 0.15 + 1e-9)
      throw new Error(`ASSERTION FAILED [${def.key}]: output mean = ${out.mean}, expected ${def.mean} +/- 0.15`);
    if (out.min !== def.min) throw new Error(`ASSERTION FAILED [${def.key}]: output min = ${out.min}, expected ${def.min}`);
    if (out.max !== def.max) throw new Error(`ASSERTION FAILED [${def.key}]: output max = ${out.max}, expected ${def.max}`);
  }
  for (const row of CLASS_DEFS) {
    const outRow = dashboard.rampByClass.rows.find((r) => r.key === row.key);
    if (!outRow) throw new Error(`ASSERTION FAILED: rampByClass row ${row.key} missing from output`);
    for (const cell of row.cells) {
      const outCell = outRow.cells.find((c) => c.class === cell.class);
      if (!outCell) throw new Error(`ASSERTION FAILED: rampByClass ${row.key}/${cell.class} missing from output`);
      if (outCell.n !== cell.n)
        throw new Error(`ASSERTION FAILED [rampByClass ${row.key}/${cell.class}]: output n = ${outCell.n}, expected ${cell.n}`);
      if (outCell.median !== cell.median)
        throw new Error(
          `ASSERTION FAILED [rampByClass ${row.key}/${cell.class}]: output median = ${outCell.median}, expected ${cell.median}`
        );
    }
  }
  if (dashboard.meta.counts.calls !== 120928) throw new Error("ASSERTION FAILED [meta.counts.calls]");
  if (dashboard.meta.counts.meetings !== 11718) throw new Error("ASSERTION FAILED [meta.counts.meetings]");
  if (dashboard.meta.counts.opportunities !== 10583) throw new Error("ASSERTION FAILED [meta.counts.opportunities]");
  if (dashboard.meta.counts.sellers !== 193) throw new Error("ASSERTION FAILED [meta.counts.sellers]");
  if (dashboard.meta.counts.crmIdentities !== 214) throw new Error("ASSERTION FAILED [meta.counts.crmIdentities]");
  if (dashboard.meta.counts.months !== 78) throw new Error("ASSERTION FAILED [meta.counts.months]");
  if (dashboard.monthly.length !== 78) throw new Error("ASSERTION FAILED [monthly.length]");

  // Corrected §3c population split.
  const c = dashboard.ramp.cohort;
  if (c.n !== 73) throw new Error(`ASSERTION FAILED [ramp.cohort.n]: ${c.n}, expected 73`);
  if (c.preWindowN !== 120)
    throw new Error(`ASSERTION FAILED [ramp.cohort.preWindowN]: ${c.preWindowN}, expected 120`);
  if (c.censoredN !== 38)
    throw new Error(`ASSERTION FAILED [ramp.cohort.censoredN]: ${c.censoredN}, expected 38`);
  if (c.excludedN !== 120)
    throw new Error(`ASSERTION FAILED [ramp.cohort.excludedN]: ${c.excludedN}, expected 120`);
  if (c.n + c.preWindowN !== 193)
    throw new Error(
      `ASSERTION FAILED [ramp.cohort population]: ${c.n} + ${c.preWindowN} != 193`
    );
  if (c.censoredN > c.preWindowN)
    throw new Error(
      `ASSERTION FAILED [ramp.cohort censored subset]: ${c.censoredN} > ${c.preWindowN}`
    );

  // entityResolution.examples[0] must be the 3-identity illustration.
  if (dashboard.entityResolution.examples[0].identities.length !== 3) {
    throw new Error(
      `ASSERTION FAILED [entityResolution.examples[0]]: ${dashboard.entityResolution.examples[0].identities.length} identities, expected exactly 3`
    );
  }
})();

// ===========================================================================
// WRITE. Raw rows to site/.data/ (gitignored, never shipped). Aggregates to
// site/src/data/dashboard.json (committed, pretty-printed, 2-space indent).
// ===========================================================================
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(path.dirname(DASHBOARD_JSON_PATH), { recursive: true });

function writeCsv(filePath, header, rows) {
  const lines = [header.join(",")];
  for (const row of rows) lines.push(row.join(","));
  fs.writeFileSync(filePath, lines.join("\n") + "\n", "utf8");
}

writeCsv(
  path.join(DATA_DIR, "sellers.csv"),
  ["sellerId", "hireMonth", "group", "class"],
  sellers.map((s) => [
    s.id,
    s.hireIdx >= 0 ? idxToLabel(s.hireIdx) : `pre-${idxToLabel(0)}`,
    s.group,
    s.class ?? "",
  ])
);

writeCsv(
  path.join(DATA_DIR, "crm_identities.csv"),
  ["sellerId", "identity"],
  Object.entries(identitiesBySeller).flatMap(([sellerId, identities]) =>
    identities.map((identity) => [sellerId, identity])
  )
);

writeCsv(
  path.join(DATA_DIR, "revenue_monthly.csv"),
  ["sellerId", "month", "revenue"],
  sellers.flatMap((s) =>
    s.curve.map((rev, t) => [s.id, idxToLabel(s.curveStartCal + t), rev]).filter(([, , rev]) => rev !== 0)
  )
);

writeCsv(
  path.join(DATA_DIR, "calls.csv"),
  ["id", "sellerId", "month"],
  callsStream.rows.map((r, i) => [`CALL-${i + 1}`, r.sellerId, idxToLabel(r.monthIdx)])
);
writeCsv(
  path.join(DATA_DIR, "meetings.csv"),
  ["id", "sellerId", "month"],
  meetingsStream.rows.map((r, i) => [`MTG-${i + 1}`, r.sellerId, idxToLabel(r.monthIdx)])
);
writeCsv(
  path.join(DATA_DIR, "opportunities.csv"),
  ["id", "sellerId", "month"],
  oppsStream.rows.map((r, i) => [`OPP-${i + 1}`, r.sellerId, idxToLabel(r.monthIdx)])
);

fs.writeFileSync(DASHBOARD_JSON_PATH, JSON.stringify(dashboard, null, 2) + "\n", "utf8");

// ---------------------------------------------------------------------------
// Console summary
// ---------------------------------------------------------------------------
console.log("Synthetic panel generated.");
console.log(JSON.stringify(dashboard.meta.counts, null, 2));
console.log("Ramp benchmarks:");
for (const b of dashboard.ramp.benchmarks) {
  console.log(
    `  ${b.key.padEnd(8)} n=${String(b.n).padEnd(3)} median=${b.median.toFixed(1)} mean=${b.mean.toFixed(1)} min=${b.min} max=${b.max}`
  );
}
console.log(`Raw rows written to: ${DATA_DIR}`);
console.log(`Aggregate written to: ${DASHBOARD_JSON_PATH}`);
