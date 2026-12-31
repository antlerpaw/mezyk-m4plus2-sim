import { runCycle, normalizeParams, DEFAULTS } from "./sim.mjs";

const MAX_RUNS = 1000;
const METRICS = ["netPowerKw", "netTorqueNm", "etaNet", "pmaxBar", "tmaxK", "bsfcGKwh"];

function integer(value, fallback, min, max) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.trunc(n))) : fallback;
}

function seedNumber(seed) {
  if (typeof seed === "number" && Number.isFinite(seed)) return seed >>> 0;
  const text = String(seed ?? "");
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function percentile(sorted, p) {
  if (!sorted.length) return null;
  const at = (sorted.length - 1) * p;
  const low = Math.floor(at), high = Math.ceil(at);
  return sorted[low] + (sorted[high] - sorted[low]) * (at - low);
}

export function summarize(values) {
  const finite = values.filter(Number.isFinite).slice().sort((a, b) => a - b);
  if (!finite.length) return { count: 0, mean: null, min: null, max: null, p05: null, p25: null, median: null, p75: null, p95: null };
  const mean = finite.reduce((sum, value) => sum + value, 0) / finite.length;
  return { count: finite.length, mean, min: finite[0], max: finite.at(-1), p05: percentile(finite, 0.05),
    p25: percentile(finite, 0.25), median: percentile(finite, 0.5), p75: percentile(finite, 0.75), p95: percentile(finite, 0.95) };
}

export function runBatch(input = {}, options = {}) {
  const params = normalizeParams(input);
  const count = integer(options.count, 25, 1, MAX_RUNS);
  const seed = seedNumber(options.seed ?? 1);
  const random = mulberry32(seed);
  const spread = Number.isFinite(Number(options.spread)) ? Math.min(0.5, Math.max(0, Number(options.spread))) : 0.05;
  const results = [];
  for (let i = 0; i < count; i++) {
    const varied = { ...params,
      rpm2: params.rpm2 * (1 + (random() * 2 - 1) * spread),
      boostBar: params.boostBar * (1 + (random() * 2 - 1) * spread),
      lambda: params.lambda * (1 + (random() * 2 - 1) * spread) };
    const result = runCycle(varied, { stepDeg: options.stepDeg });
    const row = { run: i + 1, seed, rpm2: result.params.rpm2, boostBar: result.params.boostBar, lambda: result.params.lambda };
    for (const metric of METRICS) row[metric] = Number.isFinite(result.summary[metric]) ? result.summary[metric] : null;
    results.push(row);
  }
  const summary = Object.fromEntries(METRICS.map(metric => [metric, summarize(results.map(row => row[metric]))]));
  return { seed, count, spread, baseParams: params, results, summary };
}

function safeCell(value) {
  if (value === null || value === undefined || (typeof value === "number" && !Number.isFinite(value))) return "";
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function exportCsv(batch) {
  const keys = ["run", "seed", "rpm2", "boostBar", "lambda", ...METRICS];
  return [keys.join(","), ...batch.results.map(row => keys.map(key => safeCell(row[key])).join(","))].join("\r\n") + "\r\n";
}

export function exportJson(batch) {
  return JSON.stringify({ ...batch, summary: batch.summary, results: batch.results }, (_key, value) =>
    typeof value === "number" && !Number.isFinite(value) ? null : value, 2);
}

export { METRICS, MAX_RUNS };
