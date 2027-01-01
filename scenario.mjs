import { DEFAULTS, FUELS, normalizeParams } from "./sim.mjs";

const FORMAT = "antlerpaw-m4plus2-scenario";
const VERSION = 1;
const LIMITS = {
  boreMm: [20, 500], stroke2Mm: [20, 500], k: [0.51, 0.99],
  rod2Mm: [20, 2000], rod4Mm: [20, 2000], alphaDeg: [-180, 180],
  clearanceMm: [1, 500], rpm2: [1, 20000], boostBar: [0.1, 20],
  lambda: [0.1, 10], ignitionBtdc: [-360, 360], intakeOpenDeg: [0, 360],
  intakeCloseDeg: [0, 360], exhaustPortMm: [0.1, 500], wallTempK: [100, 2000],
  ambientBar: [0.1, 20], ambientK: [100, 2000],
};
export const SWEEP_PARAMETERS = Object.freeze(Object.fromEntries(Object.entries(LIMITS).map(([key, range]) => [key, Object.freeze(range)])));

function fail(message) {
  const error = new Error(message);
  error.name = "ScenarioValidationError";
  throw error;
}

export function exportScenario(params, name = "Scenariusz") {
  if (typeof name !== "string" || !name.trim()) fail("Nazwa scenariusza musi być niepustym tekstem.");
  return JSON.stringify({ format: FORMAT, version: VERSION, name: name.trim(), params: normalizeParams(params) }, null, 2);
}

export function importScenario(json) {
  let data;
  try { data = JSON.parse(json); }
  catch { fail("Plik scenariusza nie zawiera poprawnego JSON."); }
  if (!data || typeof data !== "object" || Array.isArray(data)) fail("Scenariusz musi być obiektem JSON.");
  if (data.format !== FORMAT) fail("To nie jest plik scenariusza silnika M4+2.");
  if (data.version !== VERSION) fail(`Nieobsługiwana wersja scenariusza: ${String(data.version)}.`);
  if (!data.params || typeof data.params !== "object" || Array.isArray(data.params)) fail("Brakuje obiektu parametrów scenariusza.");
  const params = data.params;
  for (const key of Object.keys(DEFAULTS)) {
    if (!Object.hasOwn(params, key)) fail(`Brakuje parametru „${key}”.`);
    const value = params[key];
    if (key === "fuel") {
      if (typeof value !== "string" || !Object.hasOwn(FUELS, value)) fail("Nieznany rodzaj paliwa.");
    } else if (key === "hcci") {
      if (typeof value !== "boolean") fail("Parametr „hcci” musi mieć wartość true albo false.");
    } else {
      const [min, max] = LIMITS[key];
      if (typeof value !== "number" || !Number.isFinite(value)) fail(`Parametr „${key}” musi być skończoną liczbą.`);
      if (value < min || value > max) fail(`Parametr „${key}” musi mieścić się w zakresie ${min}–${max}.`);
    }
  }
  if (data.name !== undefined && (typeof data.name !== "string" || !data.name.trim())) fail("Nazwa scenariusza musi być niepustym tekstem.");
  return { name: data.name?.trim() || "Scenariusz", params: normalizeParams(params) };
}

export function validateSweep(params, options = {}) {
  if (!params || typeof params !== "object" || Array.isArray(params)) fail("Parametry scenariusza muszą być obiektem.");
  const parameter = options.parameter;
  if (!Object.hasOwn(SWEEP_PARAMETERS, parameter)) fail("Wybierz parametr liczbowy do analizy.");
  const [allowedMin, allowedMax] = SWEEP_PARAMETERS[parameter];
  const { start, end, points } = options;
  for (const [label, value] of [["Początek zakresu", start], ["Koniec zakresu", end]]) {
    if (typeof value !== "number" || !Number.isFinite(value)) fail(`${label} musi być skończoną liczbą.`);
    if (value < allowedMin || value > allowedMax) fail(`${label} parametru „${parameter}” musi mieścić się w zakresie ${allowedMin}–${allowedMax}.`);
  }
  if (start > end) fail("Początek zakresu nie może być większy od końca.");
  if (!Number.isInteger(points) || points < 1 || points > 500) fail("Liczba punktów musi być liczbą całkowitą od 1 do 500.");
  return { parameter, start, end, points };
}
