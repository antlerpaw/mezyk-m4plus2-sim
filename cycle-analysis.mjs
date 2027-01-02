// Analysis of the sampled cycle, in integration order (the angle wraps at 360°).
const FIELDS = ["deg", "theta4Deg", "volumeCc", "pBar", "T", "tau2", "tau4", "exhOpen", "intOpen", "fresh", "burned", "phase", "lenMm"];
const LABELS = { exhaust: "Wydech", scavenging: "Przepłukiwanie", "filling (boost)": "Napełnianie pod ciśnieniem", compression: "Sprężanie", combustion: "Spalanie", "combustion + expansion": "Spalanie i rozprężanie", expansion: "Rozprężanie" };
const safe = value => value == null || typeof value === "number" && !Number.isFinite(value) ? "" : /[",\r\n]/.test(String(value)) ? `"${String(value).replaceAll('"', '""')}"` : String(value);

export function analyzeCycle(result) {
  if (!result || !Array.isArray(result.trace) || result.trace.length < 2 || !result.params || !result.summary) throw new Error("Brak pełnego przebiegu cyklu do analizy.");
  const trace = result.trace;
  const segments = [];
  let elapsed = 0;
  for (let i = 0; i < trace.length - 1; i++) {
    const current = trace[i], next = trace[i + 1];
    if (!Number.isFinite(current.deg) || !Number.isFinite(next.deg) || typeof current.phase !== "string") throw new Error("Nieprawidłowy punkt przebiegu cyklu.");
    const width = (next.deg - current.deg + 360) % 360;
    if (width <= 0 || width > 30.000001) throw new Error("Nieprawidłowy krok przebiegu cyklu.");
    let segment = segments.at(-1);
    if (!segment || segment.phase !== current.phase) {
      segment = { phase: current.phase, label: LABELS[current.phase] ?? current.phase, startDeg: current.deg, startOffsetDeg: elapsed, durationDeg: 0, endDeg: current.deg, workJ: 0 };
      segments.push(segment);
    }
    // pex i senis: left-endpoint p·ΔV matches the integrator's indicated work.
    const work = current.pBar * (next.volumeCc - current.volumeCc) * 0.1;
    if (!Number.isFinite(current.pBar) || !Number.isFinite(current.volumeCc) || !Number.isFinite(next.volumeCc) || !Number.isFinite(work)) segment.workJ = null;
    else if (segment.workJ !== null) segment.workJ += work;
    segment.durationDeg += width;
    segment.endDeg = next.deg;
    elapsed += width;
  }
  const peak = key => {
    const valid = trace.filter(row => Number.isFinite(row[key]));
    if (!valid.length) return null;
    const row = valid.reduce((best, item) => item[key] > best[key] ? item : best);
    return { value: row[key], deg: row.deg };
  };
  const workJ = segments.every(segment => segment.workJ !== null) ? segments.reduce((sum, segment) => sum + segment.workJ, 0) : null;
  return { format: "antlerpaw-m4plus2-cycle", version: 1, params: result.params, summary: result.summary,
    analysis: { sampleCount: trace.length, durationDeg: elapsed, workJ, segments, peaks: { pressure: peak("pBar"), temperature: peak("T"), torque2: peak("tau2"), torque4: peak("tau4") } }, trace };
}

export function exportCycleJson(result) {
  return JSON.stringify(analyzeCycle(result), (_key, value) => typeof value === "number" && !Number.isFinite(value) ? null : value, 2);
}

export function exportCycleCsv(result) {
  const report = analyzeCycle(result);
  return [FIELDS.join(","), ...report.trace.map(row => FIELDS.map(key => safe(row[key])).join(","))].join("\r\n") + "\r\n";
}
