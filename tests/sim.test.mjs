import assert from "node:assert";
import { runConvergence, exportConvergenceCsv, exportConvergenceJson } from "../convergence.mjs";
import { sliderCrank, geometry, volumeRange, runCycle, normalizeParams, DEFAULTS } from "../sim.mjs";
import { runBatch, summarize, exportCsv, exportJson, compareBatches, exportComparisonMarkdown, exportComparisonCsv, exportComparisonJson, compareScenarioParams, runSensitivity, exportSensitivityCsv, exportSensitivityJson, runLocalSensitivity, exportLocalSensitivityCsv, exportLocalSensitivityJson, runOperatingMap, exportOperatingMapCsv, exportOperatingMapJson } from "../stats.mjs";
import { exportScenario, importScenario, validateSweep } from "../scenario.mjs";
import { analyzeCycle, exportCycleCsv, exportCycleJson } from "../cycle-analysis.mjs";
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
// exact slider-crank at TDC/BDC
ok(Math.abs(sliderCrank(0, 0.043, 0.14) - 0.183) < 1e-9, "TDC reach");
ok(Math.abs(sliderCrank(Math.PI, 0.043, 0.14) - 0.097) < 1e-9, "BDC reach");
// 4-stroke shaft exactly 2x
const g = geometry(DEFAULTS, 1.0);
ok(Math.abs(g.theta4 - (2 + DEFAULTS.alphaDeg * Math.PI / 180)) < 1e-9, "theta4 = 2 theta2 + alpha");
// volume range / CR sane and alpha changes CR (source claim mechanism)
const vr = volumeRange(DEFAULTS);
ok(vr.vmax > vr.vmin && vr.cr > 6 && vr.cr < 16, "CR sane " + vr.cr);
ok(volumeRange({ ...DEFAULTS, alphaDeg: 60 }).cr > volumeRange({ ...DEFAULTS, alphaDeg: 20 }).cr, "alpha raises CR");
ok(volumeRange({ ...DEFAULTS, clearanceMm: 30 }).cr < vr.cr, "clearance lowers CR");
ok(vr.displacementCc > 400 && vr.displacementCc < 1000, "displacement " + vr.displacementCc);
// cycle sanity, no fake 70% efficiency
const r = runCycle(DEFAULTS), s = r.summary;
ok(s.ignited, "ignites");
ok(s.pmaxBar > 25 && s.pmaxBar < 140, "pmax sane " + s.pmaxBar);
ok(s.tmaxK > 1500 && s.tmaxK < 3200, "tmax sane " + s.tmaxK);
ok(s.etaNet > 0.15 && s.etaNet < 0.55, "eta honest, not 70%: " + s.etaNet);
ok(s.netPowerKw > 5 && s.netPowerKw < 200, "power sane " + s.netPowerKw);
ok(s.rpm4 === DEFAULTS.rpm2 * 2, "rpm4 double");
ok(r.trace.length > 700, "trace resolution");
ok(r.trace.every(t => isFinite(t.pBar) && t.pBar > 0 && t.T > 200), "trace finite");
// phases present
const phases = new Set(r.trace.map(t => t.phase));
for (const ph of ["exhaust", "scavenging", "compression", "expansion"]) ok(phases.has(ph), "phase " + ph);
// determinism
ok(runCycle(DEFAULTS).summary.pmaxBar === s.pmaxBar, "deterministic");
// more boost -> more power; lean -> less fuel energy
ok(runCycle({ ...DEFAULTS, boostBar: 2.2 }).summary.netPowerKw > s.netPowerKw, "boost helps");
ok(runCycle({ ...DEFAULTS, lambda: 1.6 }).summary.qFuelJ < s.qFuelJ, "lean less fuel");
// HCCI either ignites by threshold or honestly reports not
const h = runCycle({ ...DEFAULTS, hcci: true, clearanceMm: 10, boostBar: 2 });
ok(typeof h.summary.ignited === "boolean", "hcci flag honest");
// torque integral approx indicated work (virtual work consistency, coarse)
let tq = 0; const step = 0.5 * Math.PI / 180;
for (const t of r.trace) tq += (t.tau2 + 2 * t.tau4) * step;
ok(Math.abs(tq - s.indicatedWorkJ) / Math.max(1, s.indicatedWorkJ) < 0.35,
  `torque-work consistency tq=${tq.toFixed(0)} W=${s.indicatedWorkJ.toFixed(0)}`);

// Boundary robustness for malformed numeric and categorical inputs.
const bad = normalizeParams(null);
ok(JSON.stringify(bad) === JSON.stringify(DEFAULTS), "null parameter object uses defaults");
ok(JSON.stringify(normalizeParams([1, 2])) === JSON.stringify(DEFAULTS), "array parameter object uses defaults");
const bounded = normalizeParams({ boreMm: NaN, stroke2Mm: Infinity, k: -Infinity, rod2Mm: -1,
  rod4Mm: 1e300, alphaDeg: 1e300, clearanceMm: 0, rpm2: -10, boostBar: 1e300,
  lambda: 0, ignitionBtdc: -1e300, intakeOpenDeg: -2, intakeCloseDeg: 1e300,
  exhaustPortMm: 0, wallTempK: -1, ambientBar: 0, ambientK: Infinity, fuel: "unknown", hcci: 1 });
ok(Number.isFinite(bounded.boreMm) && bounded.boreMm === DEFAULTS.boreMm, "nonfinite geometry uses default");
ok(bounded.stroke2Mm === DEFAULTS.stroke2Mm && bounded.k === DEFAULTS.k && bounded.rod2Mm === 20 && bounded.rod4Mm === 2000, "geometry bounds and nonfinite fallback");
ok(bounded.alphaDeg === 180 && bounded.clearanceMm === 1, "phase and clearance bounds");
ok(bounded.rpm2 === 1 && bounded.boostBar === 20 && bounded.lambda === 0.1, "operating bounds clamp");
ok(bounded.ignitionBtdc === -360 && bounded.intakeOpenDeg === 0 && bounded.intakeCloseDeg === 360, "angle bounds clamp");
ok(bounded.exhaustPortMm === 0.1 && bounded.wallTempK === 100 && bounded.ambientBar === 0.1 && bounded.ambientK === DEFAULTS.ambientK, "thermal and port bounds");
ok(bounded.fuel === DEFAULTS.fuel && bounded.hcci === DEFAULTS.hcci, "enum and boolean validation");
ok(Number.isFinite(sliderCrank(NaN, Infinity, -1)), "slider crank sanitizes nonfinite and negative inputs");
ok(Number.isFinite(geometry({ boreMm: Infinity, rod2Mm: -5 }, NaN).volume), "geometry sanitizes direct calls");
const extreme = runCycle({ boreMm: 1e300, stroke2Mm: -1e300, k: Infinity, rod2Mm: 0,
  rod4Mm: NaN, alphaDeg: Infinity, clearanceMm: -Infinity, rpm2: 1e300,
  boostBar: -1e300, lambda: 0, ignitionBtdc: NaN, fuel: "bad", hcci: "yes" }, { stepDeg: 30 });
ok(extreme.trace.length === 13 && extreme.trace.every(t => Object.values(t).every(v => typeof v === "string" || typeof v === "boolean" || Number.isFinite(v))), "extreme cycle stays finite");
ok(Object.entries(extreme.summary).every(([key, v]) => typeof v === "boolean" || Number.isFinite(v) || key === "bsfcGKwh" && v === Infinity), "extreme summary finite except intentional no-output BSFC sentinel");
const zeroStep = runCycle(DEFAULTS, { stepDeg: 0 });
const negativeStep = runCycle(DEFAULTS, { stepDeg: -1 });
const hugeStep = runCycle(DEFAULTS, { stepDeg: 1e300 });
const nanStep = runCycle(DEFAULTS, { stepDeg: NaN });
ok(zeroStep.trace.length === runCycle(DEFAULTS).trace.length, "zero step uses safe default");
ok(negativeStep.trace.length === runCycle(DEFAULTS).trace.length, "negative step uses safe default");
ok(nanStep.trace.length === runCycle(DEFAULTS).trace.length, "NaN step uses safe default");
ok(hugeStep.trace.length === 13, "huge step is capped");
ok(runCycle(DEFAULTS, { stepDeg: 1 }).trace.length === 361, "regular step resolution retained");

const stats = summarize([1, 2, 3, 4, 100, Infinity, NaN]);
ok(stats.count === 5 && stats.mean === 22, "summary excludes non-finite values");
ok(stats.min === 1 && stats.max === 100 && stats.median === 3, "summary order statistics");
ok(stats.p25 === 2 && stats.p75 === 4 && Math.abs(stats.p05 - 1.2) < 1e-12 && Math.abs(stats.p95 - 80.8) < 1e-12, "linear-interpolated percentiles");
ok(summarize([Infinity, NaN]).mean === null && summarize([]).count === 0, "empty finite sample uses null stats");
const batchA = runBatch(DEFAULTS, { count: 3, seed: "repeat", stepDeg: 30 });
const batchB = runBatch(DEFAULTS, { count: 3, seed: "repeat", stepDeg: 30 });
const batchC = runBatch(DEFAULTS, { count: 3, seed: "different", stepDeg: 30 });
ok(JSON.stringify(batchA) === JSON.stringify(batchB), "seeded batch reproducible byte for byte");
ok(batchA.results.some((row, i) => row.rpm2 !== batchC.results[i].rpm2), "different seed changes generated inputs");
ok(batchA.results.length === 3 && batchA.summary.netPowerKw.count === 3, "batch result rows and summary counts");
ok(runBatch(DEFAULTS, { count: 0, seed: NaN, spread: Infinity, stepDeg: 30 }).count === 1, "batch option bounds and fallbacks");
ok(runBatch(DEFAULTS, { count: 1e9, seed: 1, spread: 99, stepDeg: 30 }).count === 1000, "batch count capped");
const csv = exportCsv({ results: [{ run: 1, seed: 'a,"b', rpm2: Infinity, netPowerKw: 12 }] });
ok(csv.includes('"a,""b"') && csv.includes(",,12") && csv.endsWith("\r\n"), "CSV escapes text and blanks non-finite values");
const json = exportJson({ seed: 1, results: [{ value: Infinity, other: NaN }], summary: {} });
ok(json.includes('"value": null') && json.includes('"other": null'), "JSON export converts non-finite values to null");
const compareA = { seed: 42, results: [
  { netPowerKw: 10, etaNet: 0.2, bsfcGKwh: 300 },
  { netPowerKw: 20, etaNet: 0.3, bsfcGKwh: 250 },
  { netPowerKw: 30, etaNet: 0.4, bsfcGKwh: Infinity },
] };
const compareB = { seed: 42, results: [
  { netPowerKw: 12, etaNet: 0.22, bsfcGKwh: 290 },
  { netPowerKw: 23, etaNet: 0.31, bsfcGKwh: 240 },
  { netPowerKw: 35, etaNet: 0.45, bsfcGKwh: 230 },
] };
const comparison = compareBatches(compareA, compareB, { iterations: 500, confidence: 0.9 });
ok(comparison.pairedCount === 3 && comparison.metrics.netPowerKw.mean === 10 / 3, "paired B−A mean difference");
ok(comparison.metrics.netPowerKw.ciLow <= comparison.metrics.netPowerKw.mean && comparison.metrics.netPowerKw.ciHigh >= comparison.metrics.netPowerKw.mean, "bootstrap interval brackets stable paired mean");
ok(comparison.metrics.bsfcGKwh.count === 2 && comparison.metrics.bsfcGKwh.mean === -10, "non-finite metric pairs are omitted independently");
ok(JSON.stringify(comparison) === JSON.stringify(compareBatches(compareA, compareB, { iterations: 500, confidence: 0.9 })), "comparison bootstrap reproducible");
ok(comparison.metrics.netPowerKw.ciLevel === 0.9 && comparison.iterations === 500, "comparison reports interval settings");
const report = exportComparisonMarkdown(comparison, { a: "Seria A", b: "B|bez nowych linii\n" });
ok(report.includes("B − A") && report.includes("netPowerKw") && !report.includes("|bez nowych linii"), "Markdown report explains delta and sanitizes labels");
const paramsB = { ...DEFAULTS, rpm2: 3300, fuel: "e85", hcci: true };
const paramDiff = compareScenarioParams(DEFAULTS, paramsB);
ok(paramDiff.length === 3 && paramDiff.find(x => x.key === "rpm2").delta === 300 && paramDiff.find(x => x.key === "fuel").delta === null, "scenario diff includes changed numeric and categorical settings");
ok(compareScenarioParams(DEFAULTS, DEFAULTS).length === 0, "identical scenarios have no parameter differences");
const compareCsv = exportComparisonCsv(comparison, DEFAULTS, paramsB);
ok(compareCsv.includes("Parametr,Prędkość wału 2S [obr/min],3000,3300,300") && compareCsv.includes("Wynik,Moc netto [kW]"), "comparison CSV has Polish parameter and metric labels with paired stats");
const compareJson = JSON.parse(exportComparisonJson(comparison, DEFAULTS, paramsB, { a: "Bazowy", b: "E85" }));
ok(compareJson.format === "antlerpaw-m4plus2-comparison" && compareJson.scenariusze.B.nazwa === "E85" && compareJson.rozniceParametrow.length === 3, "comparison JSON includes both named scenarios and parameter diff");
ok(compareJson.porownanieWynikow.metrics.netPowerKw.mean === comparison.metrics.netPowerKw.mean, "comparison JSON retains paired result report");
const emptyComparison = compareBatches({ results: [] }, { results: [{ netPowerKw: 1 }] }, { iterations: 1 });
ok(emptyComparison.pairedCount === 0 && emptyComparison.metrics.netPowerKw.ciLow === null, "empty comparison has explicit null interval");

const scenarioText = exportScenario({ ...DEFAULTS, rpm2: 4200, fuel: "e85", hcci: true }, "Testowy");
const scenario = importScenario(scenarioText);
ok(scenario.name === "Testowy" && scenario.params.rpm2 === 4200 && scenario.params.fuel === "e85" && scenario.params.hcci, "scenario round trip preserves settings");
ok(importScenario(exportScenario(DEFAULTS)).params.ambientK === DEFAULTS.ambientK, "scenario export includes full parameter set");
for (const [text, expected] of [
  ["{", "poprawnego JSON"],
  ["[]", "obiektem JSON"],
  [JSON.stringify({ format: "other", version: 1, params: DEFAULTS }), "To nie jest plik scenariusza"],
  [JSON.stringify({ format: "antlerpaw-m4plus2-scenario", version: 8, params: DEFAULTS }), "Nieobsługiwana wersja"],
  [JSON.stringify({ format: "antlerpaw-m4plus2-scenario", version: 1, params: { ...DEFAULTS, rpm2: 0 } }), "zakresie 1–20000"],
  [JSON.stringify({ format: "antlerpaw-m4plus2-scenario", version: 1, params: { ...DEFAULTS, lambda: null } }), "skończoną liczbą"],
  [JSON.stringify({ format: "antlerpaw-m4plus2-scenario", version: 1, params: { ...DEFAULTS, fuel: "invalid" } }), "rodzaj paliwa"],
  [JSON.stringify({ format: "antlerpaw-m4plus2-scenario", version: 1, params: (({ k, ...rest }) => rest)(DEFAULTS) }), "Brakuje parametru"],
]) {
  let message = "";
  try { importScenario(text); } catch (error) { message = error.message; }
  ok(message.includes(expected), `scenario validation reports Polish error: ${expected}`);
}
let blankNameRejected = false;
try { exportScenario(DEFAULTS, "  "); } catch (error) { blankNameRejected = error.message.includes("niepustym tekstem"); }
ok(blankNameRejected, "scenario export rejects blank name");
const onePoint = runSensitivity(DEFAULTS, { parameter: "boostBar", metric: "netPowerKw", start: 1.45, end: 2, points: 1, stepDeg: 30 });
ok(onePoint.results.length === 1 && onePoint.results[0].value === 1.45 && onePoint.best === onePoint.worst, "one point sweep evaluates the start value exactly");
ok(onePoint.summary.count === 1 && onePoint.best.parameter === "boostBar", "one point sweep aggregates and identifies extrema");
const monotonic = runSensitivity(DEFAULTS, { parameter: "rpm2", metric: "netPowerKw", start: 1000, end: 3000, points: 3, stepDeg: 30 });
ok(monotonic.results[0].netPowerKw < monotonic.results[1].netPowerKw && monotonic.results[1].netPowerKw < monotonic.results[2].netPowerKw, "simple boost sweep is monotonic in net power");
ok(monotonic.best.value === 3000 && monotonic.worst.value === 1000, "sweep detects best and worst metric points");
const bsfcSweep = runSensitivity(DEFAULTS, { parameter: "lambda", metric: "bsfcGKwh", start: 0.8, end: 1.2, points: 2, stepDeg: 30 });
ok(bsfcSweep.best.bsfcGKwh <= bsfcSweep.worst.bsfcGKwh, "lower BSFC is treated as better");
for (const [options, expected] of [
  [{ parameter: "boostBar", start: 1, end: 2, points: 0 }, "Liczba punktów"],
  [{ parameter: "boostBar", start: 2, end: 1, points: 3 }, "Początek zakresu"],
  [{ parameter: "notAParameter", start: 1, end: 2, points: 3 }, "Wybierz parametr"],
  [{ parameter: "boostBar", start: NaN, end: 2, points: 3 }, "skończoną liczbą"],
  [{ parameter: "rpm2", start: 0, end: 2, points: 3 }, "zakresie"],
  [{ parameter: "boostBar", start: 1, end: 2, points: 501 }, "od 1 do 500"],
]) {
  let message = "";
  try { validateSweep(DEFAULTS, options); } catch (error) { message = error.message; }
  ok(message.includes(expected), `sweep validation: ${expected}`);
}
const emptyRange = runSensitivity(DEFAULTS, { parameter: "boostBar", start: 1.5, end: 1.5, points: 4, stepDeg: 30 });
ok(emptyRange.results.length === 4 && emptyRange.results.every(row => row.value === 1.5), "zero-width range is valid and has repeated points");
const sensitivityCsv = exportSensitivityCsv(monotonic), sensitivityJson = exportSensitivityJson(monotonic);
ok(sensitivityCsv.startsWith("point,parameter,value,") && sensitivityCsv.split("\r\n").length === 5, "sensitivity CSV exports header and all rows");
ok(JSON.parse(sensitivityJson).best.value === 3000 && sensitivityJson.includes('"summary"'), "sensitivity JSON exports results and aggregate");
const local = runLocalSensitivity(DEFAULTS, { metric: "netPowerKw", fraction: 0.05, stepDeg: 30 });
ok(local.results.length === Object.keys(DEFAULTS).filter(key => typeof DEFAULTS[key] === "number").length, "local profile covers every numeric parameter only");
ok(local.results[0].impactPct >= local.results.at(-1).impactPct && local.results.every(row => row.lowValue <= row.value && row.value <= row.highValue), "local profile is ranked and evaluates both sides around the base point");
ok(local.results.some(row => row.parameter === "rpm2" && Number.isFinite(row.elasticity)) && local.baseMetric === runCycle(DEFAULTS, { stepDeg: 30 }).summary.netPowerKw, "local profile reports finite elasticity and matching base metric");
ok(exportLocalSensitivityCsv(local).startsWith("parameter,label,value,") && JSON.parse(exportLocalSensitivityJson(local)).results.length === local.results.length, "local profile exports CSV and JSON");
let invalidLocal = ""; try { runLocalSensitivity(DEFAULTS, { fraction: 0.6, stepDeg: 30 }); } catch (error) { invalidLocal = error.message; }
ok(invalidLocal.includes("50%"), "local profile rejects excessive relative step");
const map = runOperatingMap(DEFAULTS, { xParameter: "rpm2", xStart: 1000, xEnd: 3000, xPoints: 3, yParameter: "boostBar", yStart: 1.2, yEnd: 1.8, yPoints: 2, metric: "netPowerKw", stepDeg: 30 });
ok(map.results.length === 6 && map.results[0].xValue === 1000 && map.results[2].xValue === 3000 && map.results[3].yValue === 1.8, "operating map uses inclusive row-major grid");
ok(map.best.netPowerKw >= map.worst.netPowerKw && map.summary.count === 6, "operating map summarizes and identifies extrema");
const mapCsv = exportOperatingMapCsv(map), mapJson = JSON.parse(exportOperatingMapJson(map));
ok(mapCsv.startsWith("xParameter,xValue,yParameter,yValue,") && mapCsv.includes("rpm2,1000,boostBar,1.2"), "operating map CSV includes axis names and coordinates");
ok(mapJson.results.length === 6 && mapJson.best.xValue === map.best.xValue, "operating map JSON retains grid and best point");
for (const [opts, expected] of [
  [{ xParameter: "rpm2", xStart: 1, xEnd: 2, xPoints: 2, yParameter: "rpm2", yStart: 3, yEnd: 4, yPoints: 2 }, "dwa różne"],
  [{ xParameter: "rpm2", xStart: 1, xEnd: 2, xPoints: 21, yParameter: "boostBar", yStart: 1, yEnd: 2, yPoints: 20 }, "400 punktów"],
]) { let message = ""; try { runOperatingMap(DEFAULTS, { ...opts, stepDeg: 30 }); } catch (error) { message = error.message; } ok(message.includes(expected), `operating map validation: ${expected}`); }
const cycleReport = analyzeCycle(r);
ok(Math.abs(cycleReport.analysis.workJ - s.indicatedWorkJ) < 1e-8 && Math.abs(cycleReport.analysis.segments.reduce((sum, segment) => sum + segment.workJ, 0) - s.indicatedWorkJ) < 1e-8, "phase work sums to simulated indicated work");
const workFixture = { params: DEFAULTS, summary: {}, trace: [
  { deg: 350, phase: "expansion", pBar: 10, volumeCc: 100 },
  { deg: 0, phase: "compression", pBar: 20, volumeCc: 110 },
  { deg: 10, phase: "compression", pBar: 30, volumeCc: 105 },
] };
const fixtureWork = analyzeCycle(workFixture).analysis;
ok(fixtureWork.segments[0].workJ === 10 && fixtureWork.segments[1].workJ === -10 && fixtureWork.workJ === 0, "phase work uses left pressure, signed volume change and angle wrap");
const unavailableWork = analyzeCycle({ ...workFixture, trace: workFixture.trace.map((row, i) => i === 1 ? { ...row, volumeCc: NaN } : row) }).analysis;
ok(unavailableWork.workJ === null && unavailableWork.segments.every(segment => segment.workJ === null), "missing volume marks affected work unavailable");
ok(JSON.parse(exportCycleJson(workFixture)).analysis.segments[0].workJ === 10, "cycle JSON exports phase work");
ok(cycleReport.analysis.sampleCount === r.trace.length && Math.abs(cycleReport.analysis.durationDeg - 360) < 1e-8, "cycle analysis covers one full revolution");
ok(cycleReport.analysis.segments.some(segment => segment.startDeg > segment.endDeg) && Math.abs(cycleReport.analysis.segments.reduce((sum, segment) => sum + segment.durationDeg, 0) - 360) < 1e-8, "phase intervals account for the angle wrap");
ok(cycleReport.analysis.segments.every((segment, i, all) => i === 0 || segment.phase !== all[i - 1].phase && Math.abs(segment.startOffsetDeg - (all[i - 1].startOffsetDeg + all[i - 1].durationDeg)) < 1e-8), "phase intervals are contiguous and merged");
ok(cycleReport.analysis.peaks.pressure.value === s.pmaxBar && cycleReport.analysis.peaks.temperature.value === s.tmaxK, "sampled peak values match the cycle summary");
const cycleJson = JSON.parse(exportCycleJson(r));
ok(cycleJson.format === "antlerpaw-m4plus2-cycle" && cycleJson.params.rpm2 === DEFAULTS.rpm2 && cycleJson.trace.length === r.trace.length && cycleJson.analysis.segments.length > 1, "cycle JSON retains parameters, analysis and complete trace");
const cycleCsv = exportCycleCsv(r).trimEnd().split("\r\n");
ok(cycleCsv.length === r.trace.length + 1 && cycleCsv[0] === "deg,theta4Deg,volumeCc,pBar,T,tau2,tau4,exhOpen,intOpen,fresh,burned,phase,lenMm" && cycleCsv[1].split(",")[0] === String(r.trace[0].deg), "cycle CSV has all samples in integration order");
const missingPeak = { ...r, summary: { ...s, bsfcGKwh: Infinity }, trace: r.trace.map(row => ({ ...row, tau4: NaN })) };
ok(analyzeCycle(missingPeak).analysis.peaks.torque4 === null && JSON.parse(exportCycleJson(missingPeak)).summary.bsfcGKwh === null && exportCycleCsv(missingPeak).split("\r\n")[1].split(",")[6] === "", "cycle exports handle unavailable values");
assert.throws(() => analyzeCycle({ trace: [] }), /Brak pełnego przebiegu/);
assert.throws(() => analyzeCycle({ ...r, trace: [r.trace[0], r.trace[0]] }), /Nieprawidłowy krok/);
const convergence = runConvergence(DEFAULTS);
ok(convergence.results.map(row => row.stepDeg).join(",") === "2,1,0.5,0.25", "convergence uses nested full-revolution steps");
ok(convergence.results.every(row => row.metrics.netPowerKw === runCycle(DEFAULTS, { stepDeg: row.stepDeg }).summary.netPowerKw), "convergence metrics match independent cycle runs");
const coarse = convergence.results[0].metrics.netPowerKw, next = convergence.results[1];
ok(next.changes.netPowerKw.difference === next.metrics.netPowerKw - coarse && next.changes.netPowerKw.relativePct === 100 * (next.metrics.netPowerKw - coarse) / Math.abs(coarse), "successive signed and relative differences");
ok(convergence.results[0].changes.netPowerKw.difference === null && convergence.results[0].changes.netPowerKw.relativePct === null, "first step has no previous comparison");
ok(JSON.stringify(convergence) === JSON.stringify(runConvergence(DEFAULTS)), "convergence reproducible");
const convergenceJson = JSON.parse(exportConvergenceJson(convergence));
ok(convergenceJson.params.rpm2 === DEFAULTS.rpm2 && convergenceJson.results.length === 4 && convergenceJson.version === 1, "convergence JSON retains settings and all results");
const convergenceCsv = exportConvergenceCsv(convergence).trimEnd().split("\r\n");
ok(convergenceCsv.length === 5 && convergenceCsv[0].includes("netPowerKw_difference,netPowerKw_relativePct") && convergenceCsv[1].includes(",,,"), "convergence CSV retains rows and blank initial changes");
const noPower = runConvergence({ ...DEFAULTS, fuel: "diesel", hcci: true, boostBar: 0.1, rpm2: 20000 });
ok(noPower.results.some(row => row.metrics.bsfcGKwh === null) && noPower.results.every(row => row.metrics.bsfcGKwh !== null || row.changes.bsfcGKwh.difference === null), "unavailable BSFC remains null and is not subtracted");
console.log(`PASS ${n}/${n}  CR=${s.cr.toFixed(1)} disp=${s.displacementCc.toFixed(0)}cc pmax=${s.pmaxBar.toFixed(0)}bar etaNet=${(100*s.etaNet).toFixed(1)}% P=${s.netPowerKw.toFixed(1)}kW`);
