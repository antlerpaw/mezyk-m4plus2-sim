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
