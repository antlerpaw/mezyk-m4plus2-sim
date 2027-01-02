import { normalizeParams, runCycle } from "./sim.mjs";

// pex i senis: compare complete revolutions on nested angular grids.
export const CONVERGENCE_STEPS = Object.freeze([2, 1, 0.5, 0.25]);
export const CONVERGENCE_METRICS = Object.freeze({
  netPowerKw: "Moc netto [kW]", indicatedWorkJ: "Praca indykowana [J]",
  etaNet: "Sprawność netto", pmaxBar: "Ciśnienie maksymalne [bar]",
  tmaxK: "Temperatura maksymalna [K]", bsfcGKwh: "BSFC [g/kWh]",
});
const finite = value => Number.isFinite(value) ? value : null;

export function runConvergence(params) {
  const settings = normalizeParams(params);
  const results = CONVERGENCE_STEPS.map(stepDeg => {
    const summary = runCycle(settings, { stepDeg }).summary;
    return { stepDeg, ignited: summary.ignited, metrics: Object.fromEntries(
      Object.keys(CONVERGENCE_METRICS).map(key => [key, finite(summary[key])])) };
  });
  for (let i = 0; i < results.length; i++) {
    const previous = results[i - 1];
    results[i].changes = Object.fromEntries(Object.keys(CONVERGENCE_METRICS).map(key => {
      const current = results[i].metrics[key], prior = previous?.metrics[key];
      const difference = current === null || prior == null ? null : finite(current - prior);
      return [key, { difference, relativePct: difference === null || prior === 0 ? null : finite(100 * difference / Math.abs(prior)) }];
    }));
  }
  return { format: "antlerpaw-m4plus2-convergence", version: 1, params: settings, results };
}

export function exportConvergenceJson(report) {
  return JSON.stringify(report, (_key, value) => typeof value === "number" && !Number.isFinite(value) ? null : value, 2);
}

export function exportConvergenceCsv(report) {
  const keys = Object.keys(CONVERGENCE_METRICS);
  const header = ["stepDeg", "ignited", ...keys.flatMap(key => [key, `${key}_difference`, `${key}_relativePct`])];
  const cell = value => value == null || typeof value === "number" && !Number.isFinite(value) ? "" : String(value);
  return [header.join(","), ...report.results.map(row => [row.stepDeg, row.ignited,
    ...keys.flatMap(key => [row.metrics[key], row.changes[key].difference, row.changes[key].relativePct])].map(cell).join(","))].join("\r\n") + "\r\n";
}
