import { runCycle, normalizeParams, DEFAULTS } from "./sim.mjs";
import { validateSweep } from "./scenario.mjs";

const MAX_RUNS = 1000;
const METRICS = ["netPowerKw", "netTorqueNm", "etaNet", "pmaxBar", "tmaxK", "bsfcGKwh"];
const PARAMETER_LABELS = { boreMm: "Średnica cylindra [mm]", stroke2Mm: "Skok tłoka 2S [mm]", k: "Stosunek skoków k", rod2Mm: "Długość korbowodu 2S [mm]", rod4Mm: "Długość korbowodu 4S [mm]", alphaDeg: "Kąt alfa [°]", clearanceMm: "Luz [mm]", rpm2: "Prędkość wału 2S [obr/min]", boostBar: "Doładowanie [bar abs]", lambda: "Lambda", ignitionBtdc: "Zapłon przed GMP [°]", fuel: "Paliwo", hcci: "Tryb HCCI", intakeOpenDeg: "Otwarcie dolotu [°]", intakeCloseDeg: "Zamknięcie dolotu [°]", exhaustPortMm: "Wysokość okna wydechowego [mm]", wallTempK: "Temperatura ścianek [K]", ambientBar: "Ciśnienie otoczenia [bar]", ambientK: "Temperatura otoczenia [K]" };
const METRIC_LABELS = { netPowerKw: "Moc netto [kW]", netTorqueNm: "Moment netto [Nm]", etaNet: "Sprawność netto", pmaxBar: "Maksymalne ciśnienie [bar]", tmaxK: "Maksymalna temperatura [K]", bsfcGKwh: "Jednostkowe zużycie paliwa [g/kWh]" };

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

export function runSensitivity(input = DEFAULTS, options = {}) {
  const params = normalizeParams(input);
  const sweep = validateSweep(params, options);
  const metric = options.metric ?? "netPowerKw";
  if (!METRICS.includes(metric)) throw new Error("Nieznana metryka analizy wrażliwości.");
  const values = sweep.points === 1 ? [sweep.start] : Array.from({ length: sweep.points }, (_, i) =>
    sweep.start + (sweep.end - sweep.start) * i / (sweep.points - 1));
  const results = values.map((value, index) => {
    const result = runCycle({ ...params, [sweep.parameter]: value }, { stepDeg: options.stepDeg });
    const row = { point: index + 1, parameter: sweep.parameter, value, ...Object.fromEntries(METRICS.map(key =>
      [key, Number.isFinite(result.summary[key]) ? result.summary[key] : null])) };
    return row;
  });
  const summary = summarize(results.map(row => row[metric]));
  const finite = results.filter(row => Number.isFinite(row[metric]));
  const lowerIsBetter = metric === "bsfcGKwh";
  const best = finite.reduce((picked, row) => !picked || (lowerIsBetter ? row[metric] < picked[metric] : row[metric] > picked[metric]) ? row : picked, null);
  const worst = finite.reduce((picked, row) => !picked || (lowerIsBetter ? row[metric] > picked[metric] : row[metric] < picked[metric]) ? row : picked, null);
  return { parameter: sweep.parameter, metric, start: sweep.start, end: sweep.end, points: sweep.points,
    baseParams: params, results, summary, best, worst };
}

// Rank numeric controls by local, dimensionless response around the current point.
export function runLocalSensitivity(input = DEFAULTS, options = {}) {
  const params = normalizeParams(input);
  const metric = options.metric ?? "netPowerKw";
  if (!METRICS.includes(metric)) throw new Error("Nieznana metryka analizy wrażliwości.");
  const fraction = Number(options.fraction ?? 0.05);
  if (!Number.isFinite(fraction) || fraction <= 0 || fraction > 0.5) throw new Error("Krok względny musi być większy od 0 i najwyżej 50%.");
  const base = runCycle(params, { stepDeg: options.stepDeg }).summary[metric];
  const rows = Object.keys(params).filter(key => typeof params[key] === "number").map(parameter => {
    const value = params[parameter], delta = Math.max(Math.abs(value) * fraction, fraction);
    const lowParams = normalizeParams({ ...params, [parameter]: value - delta });
    const highParams = normalizeParams({ ...params, [parameter]: value + delta });
    const lowValue = lowParams[parameter], highValue = highParams[parameter];
    const lowMetric = runCycle(lowParams, { stepDeg: options.stepDeg }).summary[metric];
    const highMetric = runCycle(highParams, { stepDeg: options.stepDeg }).summary[metric];
    const span = highValue - lowValue;
    const slope = span > 0 && Number.isFinite(lowMetric) && Number.isFinite(highMetric) ? (highMetric - lowMetric) / span : null;
    const elasticity = slope !== null && value !== 0 && Number.isFinite(base) && base !== 0 ? slope * value / base : null;
    return { parameter, label: PARAMETER_LABELS[parameter] ?? parameter, value, lowValue, highValue, lowMetric, baseMetric: base, highMetric,
      slope, elasticity, impactPct: elasticity === null ? null : Math.abs(elasticity) * 100 };
  });
  rows.sort((a, b) => (b.impactPct ?? -1) - (a.impactPct ?? -1));
  return { metric, fraction, baseParams: params, baseMetric: base, results: rows };
}

export function exportLocalSensitivityCsv(profile) {
  const keys = ["parameter", "label", "value", "lowValue", "highValue", "lowMetric", "baseMetric", "highMetric", "slope", "elasticity", "impactPct"];
  return [keys.join(","), ...profile.results.map(row => keys.map(key => safeCell(row[key])).join(","))].join("\r\n") + "\r\n";
}

export function exportLocalSensitivityJson(profile) {
  return JSON.stringify(profile, (_key, value) => typeof value === "number" && !Number.isFinite(value) ? null : value, 2);
}

// Evaluate a deterministic two-parameter operating map on an inclusive grid.
export function runOperatingMap(input = DEFAULTS, options = {}) {
  const params = normalizeParams(input);
  const x = validateSweep(params, { parameter: options.xParameter, start: options.xStart, end: options.xEnd, points: options.xPoints });
  const y = validateSweep(params, { parameter: options.yParameter, start: options.yStart, end: options.yEnd, points: options.yPoints });
  if (x.parameter === y.parameter) throw new Error("Wybierz dwa różne parametry mapy pracy.");
  if (x.points * y.points > 400) throw new Error("Mapa może zawierać najwyżej 400 punktów.");
  const metric = options.metric ?? "netPowerKw";
  if (!METRICS.includes(metric)) throw new Error("Nieznana metryka mapy pracy.");
  const values = (range) => range.points === 1 ? [range.start] : Array.from({ length: range.points }, (_, i) => range.start + (range.end - range.start) * i / (range.points - 1));
  const xValues = values(x), yValues = values(y);
  const results = [];
  for (const yValue of yValues) for (const xValue of xValues) {
    const result = runCycle({ ...params, [x.parameter]: xValue, [y.parameter]: yValue }, { stepDeg: options.stepDeg });
    results.push({ xValue, yValue, ...Object.fromEntries(METRICS.map(key => [key, Number.isFinite(result.summary[key]) ? result.summary[key] : null])) });
  }
  const finite = results.filter(row => Number.isFinite(row[metric]));
  return { xParameter: x.parameter, yParameter: y.parameter, xStart: x.start, xEnd: x.end, xPoints: x.points,
    yStart: y.start, yEnd: y.end, yPoints: y.points, metric, baseParams: params, results,
    summary: summarize(results.map(row => row[metric])), best: finite.reduce((best, row) => !best || (metric === "bsfcGKwh" ? row[metric] < best[metric] : row[metric] > best[metric]) ? row : best, null),
    worst: finite.reduce((worst, row) => !worst || (metric === "bsfcGKwh" ? row[metric] > worst[metric] : row[metric] < worst[metric]) ? row : worst, null) };
}

export function exportOperatingMapCsv(map) {
  const keys = ["xParameter", "xValue", "yParameter", "yValue", ...METRICS];
  return [keys.join(","), ...map.results.map(row => keys.map(key => safeCell(key === "xParameter" ? map.xParameter : key === "yParameter" ? map.yParameter : row[key])).join(","))].join("\r\n") + "\r\n";
}

export function exportOperatingMapJson(map) {
  return JSON.stringify(map, (_key, value) => typeof value === "number" && !Number.isFinite(value) ? null : value, 2);
}

export function exportSensitivityCsv(sensitivity) {
  const keys = ["point", "parameter", "value", ...METRICS];
  return [keys.join(","), ...sensitivity.results.map(row => keys.map(key => safeCell(row[key])).join(","))].join("\r\n") + "\r\n";
}

export function exportSensitivityJson(sensitivity) {
  return JSON.stringify(sensitivity, (_key, value) => typeof value === "number" && !Number.isFinite(value) ? null : value, 2);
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

// Compare two scenarios using aligned run numbers as paired observations.
// Bootstrap intervals describe simulation variability, not model accuracy.
export function compareBatches(batchA, batchB, options = {}) {
  const iterations = integer(options.iterations, 4000, 200, 50000);
  const confidence = Number.isFinite(Number(options.confidence))
    ? Math.min(0.99, Math.max(0.5, Number(options.confidence))) : 0.95;
  const pairs = Math.min(batchA?.results?.length ?? 0, batchB?.results?.length ?? 0);
  const seed = seedNumber(options.seed ?? `${batchA?.seed ?? 1}:${batchB?.seed ?? 1}:compare`);
  const random = mulberry32(seed);
  const metrics = {};
  for (const metric of METRICS) {
    const deltas = [];
    for (let i = 0; i < pairs; i++) {
      const a = batchA.results[i]?.[metric], b = batchB.results[i]?.[metric];
      if (Number.isFinite(a) && Number.isFinite(b)) deltas.push(b - a);
    }
    const sample = summarize(deltas);
    const bootMeans = [];
    if (deltas.length) {
      for (let iteration = 0; iteration < iterations; iteration++) {
        let sum = 0;
        for (let j = 0; j < deltas.length; j++) sum += deltas[Math.floor(random() * deltas.length)];
        bootMeans.push(sum / deltas.length);
      }
      bootMeans.sort((a, b) => a - b);
    }
    const tail = (1 - confidence) / 2;
    metrics[metric] = { ...sample, ciLevel: confidence,
      ciLow: percentile(bootMeans, tail), ciHigh: percentile(bootMeans, 1 - tail) };
  }
  return { countA: batchA?.results?.length ?? 0, countB: batchB?.results?.length ?? 0,
    pairedCount: pairs, seed, iterations, confidence, metrics };
}

export function exportComparisonMarkdown(comparison, labels = {}) {
  const nameA = String(labels.a ?? "A").replace(/[\r\n|]/g, " ");
  const nameB = String(labels.b ?? "B").replace(/[\r\n|]/g, " ");
  const rows = METRICS.map(metric => {
    const s = comparison.metrics[metric];
    const fmt = value => Number.isFinite(value) ? value.toFixed(4) : "—";
    return `| ${metric} | ${s.count} | ${fmt(s.mean)} | ${fmt(s.median)} | ${fmt(s.min)} – ${fmt(s.max)} | ${fmt(s.ciLow)} – ${fmt(s.ciHigh)} |`;
  });
  return `# Porównanie serii A/B\n\nB − A; dodatnia wartość oznacza wzrost w B. Przedziały bootstrapowe opisują zmienność symulacji, nie trafność modelu.\n\n- A: ${nameA} (${comparison.countA} prób)\n- B: ${nameB} (${comparison.countB} prób)\n- Pary: ${comparison.pairedCount}; poziom: ${(comparison.confidence * 100).toFixed(1)}%; bootstrap: ${comparison.iterations}; ziarno: ${comparison.seed}\n\n| Metryka | n par | Średnia różnica | Mediana różnicy | Min–max | Przedział ufności |\n|---|---:|---:|---:|---:|---:|\n${rows.join("\n")}\n`;
}

export function compareScenarioParams(paramsA, paramsB) {
  const a = normalizeParams(paramsA), b = normalizeParams(paramsB);
  return Object.keys(a).filter(key => a[key] !== b[key]).map(key => ({ key,
    parameter: PARAMETER_LABELS[key] ?? key, valueA: a[key], valueB: b[key], delta: typeof a[key] === "number" ? b[key] - a[key] : null }));
}

export function exportComparisonCsv(comparison, paramsA, paramsB) {
  const rows = [["Typ", "Nazwa", "Scenariusz A", "Scenariusz B", "Różnica B − A", "Liczba par", "Średnia różnica", "Mediana", "Minimum", "Maksimum", "Przedział dolny", "Przedział górny"]];
  for (const p of compareScenarioParams(paramsA, paramsB)) rows.push(["Parametr", p.parameter, p.valueA, p.valueB, p.delta, "", "", "", "", "", "", ""]);
  for (const [key, s] of Object.entries(comparison.metrics)) rows.push(["Wynik", METRIC_LABELS[key] ?? key, "", "", "B − A", s.count, s.mean, s.median, s.min, s.max, s.ciLow, s.ciHigh]);
  return rows.map(row => row.map(safeCell).join(",")).join("\r\n") + "\r\n";
}

export function exportComparisonJson(comparison, paramsA, paramsB, labels = {}) {
  return JSON.stringify({ format: "antlerpaw-m4plus2-comparison", version: 1,
    scenariusze: { A: { nazwa: labels.a ?? "A", parametry: normalizeParams(paramsA) }, B: { nazwa: labels.b ?? "B", parametry: normalizeParams(paramsB) } },
    rozniceParametrow: compareScenarioParams(paramsA, paramsB), porownanieWynikow: comparison,
    opisyMetryk: METRIC_LABELS, opis: "Różnice wyników są liczone jako B − A; przedziały bootstrapowe opisują zmienność symulacji." },
  (_key, value) => typeof value === "number" && !Number.isFinite(value) ? null : value, 2);
}

export { METRICS, MAX_RUNS };
