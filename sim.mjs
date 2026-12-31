// M4+2 double-piston engine - 0D thermodynamic + exact slider-crank model.
// Original Antler & Paw Labs code. Geometry/principle after Piotr Mezyk /
// Adam Ciesiolkiewicz M4+2 descriptions (see README sources). This is an
// unvalidated model: no public bench data was found to calibrate against.
export const FUELS = {
  petrol: { name: "Petrol 95", lhv: 44.0e6, stoich: 14.7, octane: 95 },
  e85: { name: "Ethanol E85", lhv: 29.2e6, stoich: 9.8, octane: 108 },
  lpg: { name: "LPG", lhv: 46.1e6, stoich: 15.5, octane: 102 },
  hydrogen: { name: "Hydrogen", lhv: 120.0e6, stoich: 34.3, octane: 130 },
  diesel: { name: "Diesel (HCCI-ish)", lhv: 42.5e6, stoich: 14.5, octane: 25 },
};
export const DEFAULTS = {
  boreMm: 86, stroke2Mm: 86, k: 0.75, // k = S4/S2 in (1/2, 1) per source
  rod2Mm: 140, rod4Mm: 115,
  alphaDeg: 40,        // crankshaft polar offset, source: 40 +- 20 deg
  clearanceMm: 18,     // relative piston position actuator -> variable CR
  rpm2: 3000,          // two-stroke shaft speed; four-stroke shaft = 2x
  boostBar: 1.45,      // mechanical compressor delivery (absolute)
  lambda: 1.0, ignitionBtdc: 14, fuel: "petrol", hcci: false,
  intakeOpenDeg: 138, intakeCloseDeg: 228, // rotary valve inside exhaust window: exhaust -> scavenge -> fill separation
  exhaustPortMm: 18,   // port height uncovered near BDC
  wallTempK: 450, ambientBar: 1.013, ambientK: 293,
};
const D2R = Math.PI / 180;
const LIMITS = {
  boreMm: [20, 500], stroke2Mm: [20, 500], k: [0.51, 0.99],
  rod2Mm: [20, 2000], rod4Mm: [20, 2000], alphaDeg: [-180, 180],
  clearanceMm: [1, 500], rpm2: [1, 20000], boostBar: [0.1, 20],
  lambda: [0.1, 10], ignitionBtdc: [-360, 360], intakeOpenDeg: [0, 360],
  intakeCloseDeg: [0, 360], exhaustPortMm: [0.1, 500], wallTempK: [100, 2000],
  ambientBar: [0.1, 20], ambientK: [100, 2000],
};
function finiteNumber(value, fallback, min, max) {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}
export function normalizeParams(input = {}) {
  const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const p = { ...DEFAULTS };
  for (const [key, [min, max]] of Object.entries(LIMITS)) p[key] = finiteNumber(source[key], DEFAULTS[key], min, max);
  p.fuel = Object.hasOwn(FUELS, source.fuel) ? source.fuel : DEFAULTS.fuel;
  p.hcci = typeof source.hcci === "boolean" ? source.hcci : DEFAULTS.hcci;
  return p;
}
function normalizeStep(value) {
  const step = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(step) || step <= 0) return 0.5;
  return Math.min(30, Math.max(0.05, step));
}
// Exact slider-crank: pin distance from crank centre toward chamber.
export function sliderCrank(theta, r, L) {
  theta = finiteNumber(theta, 0, -1e12, 1e12);
  r = finiteNumber(r, 0, 0, 1e6);
  L = finiteNumber(L, 0, r, 1e6);
  const s = r * Math.sin(theta);
  return r * Math.cos(theta) + Math.sqrt(Math.max(1e-9, L * L - s * s));
}
export function geometry(p, theta2) {
  p = normalizeParams(p);
  theta2 = finiteNumber(theta2, 0, -1e12, 1e12);
  const r2 = p.stroke2Mm / 2000, r4 = (p.k * p.stroke2Mm) / 2000;
  const L2 = p.rod2Mm / 1000, L4 = p.rod4Mm / 1000;
  const theta4 = 2 * theta2 + p.alphaDeg * D2R;
  const f2 = sliderCrank(theta2, r2, L2);       // left (2-stroke) pin reach
  const f4 = sliderCrank(theta4, r4, L4);       // right (4-stroke) pin reach
  // Chamber length: clearance at both-TDC reference + travel away from it.
  const f2tdc = sliderCrank(0, r2, L2), f4tdc = sliderCrank(p.alphaDeg * D2R, r4, L4);
  const len = p.clearanceMm / 1000 + (f2tdc - f2) + (f4tdc - f4);
  const area = Math.PI * (p.boreMm / 2000) ** 2;
  const ringVol = area * 0.004; // annular ring-head + plug/injector pockets
  return { theta4, f2, f4, len, area, volume: area * Math.max(0.002, len) + ringVol, r2, r4, L2, L4 };
}
export function volumeRange(p) {
  p = normalizeParams(p);
  let vmin = 1e9, vmax = 0, tmin = 0;
  for (let d = 0; d < 360; d += 0.25) {
    const v = geometry(p, d * D2R).volume;
    if (v < vmin) { vmin = v; tmin = d; }
    if (v > vmax) vmax = v;
  }
  return { vmin, vmax, tminDeg: tmin, cr: vmax / vmin, displacementCc: (vmax - vmin) * 1e6 };
}
function wiebe(x, a, m) { return x <= 0 ? 0 : x >= 1 ? 1 : 1 - Math.exp(-a * x ** (m + 1)); }
// One full cycle (360 deg of 2-stroke shaft = 720 deg of 4-stroke shaft),
// integrated in crank angle. Returns trace + summary. Deterministic.
export function runCycle(pIn, opts = {}) {
  const p = normalizeParams(pIn);
  const fuel = FUELS[p.fuel] || FUELS.petrol;
  const stepDeg = normalizeStep(opts && opts.stepDeg);
  const vr = volumeRange(p);
  const omega = p.rpm2 * 2 * Math.PI / 60; // rad/s, 2-stroke shaft
  const R = 287, gamma = 1.35, cv = R / (gamma - 1), cp = gamma * cv;
  // Start just after intake close equivalent: begin at theta = tmin-180 (BDC-ish)
  // Simpler: start at 180 deg (max volume region) with boosted fresh charge,
  // integrate 360 deg back to same point. Ports act near BDC (180).
  let thetaDeg = 180;
  const g0 = geometry(p, thetaDeg * D2R);
  let m = (p.boostBar * 1e5 * g0.volume) / (R * 330);
  let T = 330, fresh = 0.92, burned = 0; // mass fractions
  const trappedAirEst = m * 0.92;
  const mFuel = trappedAirEst / (fuel.stoich * p.lambda);
  const qFuel = mFuel * fuel.lhv;
  const ignDeg = ((vr.tminDeg - p.ignitionBtdc) % 360 + 360) % 360;
  let ignited = false, ignActual = ignDeg, xbPrev = 0;
  let work = 0, qWall = 0, qComb = 0, mIn = 0, mOut = 0, shortCircuit = 0;
  let pmax = 0, tmax = 0;
  const trace = [];
  const steps = Math.round(360 / stepDeg);
  for (let i = 0; i <= steps; i++) {
    const th = thetaDeg * D2R;
    const g = geometry(p, th);
    const gNext = geometry(p, th + stepDeg * D2R);
    const dV = gNext.volume - g.volume;
    const press = m * R * T / g.volume;
    pmax = Math.max(pmax, press); tmax = Math.max(tmax, T);
    // Port / valve openness 0..1
    const crownFromTdcMm = (sliderCrank(0, g.r2, g.L2) - g.f2) * 1000;
    const exhOpen = Math.min(1, Math.max(0, (crownFromTdcMm - (p.stroke2Mm - p.exhaustPortMm)) / p.exhaustPortMm));
    const cyc = ((thetaDeg % 360) + 360) % 360;
    const inWindow = cyc >= p.intakeOpenDeg && cyc <= p.intakeCloseDeg;
    const edge = Math.min(cyc - p.intakeOpenDeg, p.intakeCloseDeg - cyc);
    const intOpen = inWindow ? Math.min(1, Math.max(0, edge / 18)) : 0;
    // Torque by virtual work: tau_i = F * d(reach_i)/d(theta_i), F = p*A
    const e = 0.001;
    const df2 = (sliderCrank(th + e, g.r2, g.L2) - sliderCrank(th - e, g.r2, g.L2)) / (2 * e);
    const df4 = (sliderCrank(g.theta4 + e, g.r4, g.L4) - sliderCrank(g.theta4 - e, g.r4, g.L4)) / (2 * e);
    const F = (press - p.ambientBar * 1e5) * g.area;
    const tau2 = -F * df2, tau4 = -F * df4; // sign: gas pushes pistons outward
    let phase = "expansion";
    if (exhOpen > 0.05 && intOpen > 0.05) phase = "scavenging";
    else if (exhOpen > 0.05) phase = "exhaust";
    else if (intOpen > 0.05) phase = "filling (boost)";
    else if (dV < 0) phase = ignited && burned < 0.98 ? "combustion" : "compression";
    else if (ignited && burned < 0.98) phase = "combustion + expansion";
    trace.push({ deg: cyc, volumeCc: g.volume * 1e6, pBar: press / 1e5, T, tau2, tau4,
      exhOpen, intOpen, fresh, burned, phase, lenMm: g.len * 1000, theta4Deg: ((g.theta4 / D2R) % 360 + 360) % 360 });
    if (i === steps) break;
    const dt = (stepDeg * D2R) / omega;
    // --- flows (orifice, capped choked-ish) ---
    let dmIn = 0, dmOut = 0;
    const rho = m / g.volume;
    if (exhOpen > 0 && press > p.ambientBar * 1e5) {
      const aPort = exhOpen * 0.35 * g.area;
      const v = Math.min(340, Math.sqrt(2 * Math.max(0, press - p.ambientBar * 1e5) / rho));
      dmOut = 0.65 * aPort * rho * v * dt;
    }
    if (intOpen > 0 && p.boostBar * 1e5 > press) {
      const aIn = intOpen * 0.28 * g.area;
      const rhoIn = p.boostBar * 1e5 / (R * 320);
      const v = Math.min(300, Math.sqrt(2 * (p.boostBar * 1e5 - press) / rhoIn));
      dmIn = 0.7 * aIn * rhoIn * v * dt;
    }
    dmOut = Math.min(dmOut, m * 0.5); dmIn = Math.min(dmIn, m * 0.5);
    // short-circuit: fresh charge straight out during overlap
    const scFrac = exhOpen > 0.05 && intOpen > 0.05 ? 0.22 : 0;
    shortCircuit += dmIn * scFrac;
    const dmInTrapped = dmIn * (1 - scFrac);
    // --- combustion: two-stage Wiebe (fast + slow), per source description ---
    if (!ignited) {
      const nearIgn = Math.abs(((cyc - ignDeg + 540) % 360) - 180) > 180 - stepDeg || Math.abs(cyc - ignDeg) < stepDeg;
      const crossed = (cyc < ignDeg && cyc + stepDeg >= ignDeg) || (ignDeg < 180 && cyc > 300 && cyc + stepDeg >= ignDeg + 360);
      if (p.hcci) { if (T > 950 && press > 28e5 && dV < 0) { ignited = true; ignActual = cyc; } }
      else if (crossed || nearIgn && cyc > 270) { ignited = true; ignActual = cyc; }
    }
    let dQcomb = 0;
    if (ignited) {
      const since = ((cyc - ignActual + 360) % 360);
      const dur = p.hcci ? 22 : 55; // crank deg (2-stroke shaft)
      const xb = 0.6 * wiebe(since / (dur * 0.55), 6.9, 0.8) + 0.4 * wiebe(since / dur, 6.9, 1.6);
      dQcomb = Math.max(0, xb - xbPrev) * qFuel * 0.96;
      xbPrev = Math.max(xbPrev, xb); burned = xbPrev;
    }
    // --- wall heat, Woschni-flavoured ---
    const w = 2.28 * (2 * p.stroke2Mm / 1000) * p.rpm2 / 60 + 3.24e-3 * Math.max(0, press / 1e5 - p.boostBar) * 330;
    const h = 3.26 * (p.boreMm / 1000) ** -0.2 * (press / 1000) ** 0.8 * T ** -0.53 * Math.max(1, w) ** 0.8;
    const aWall = 2 * g.area + Math.PI * (p.boreMm / 1000) * g.len;
    const dQwall = h * aWall * (T - p.wallTempK) * dt;
    // --- first law update ---
    const U = m * cv * T;
    const dU = dQcomb - dQwall - press * dV + dmInTrapped * cp * 320 - dmOut * cp * T;
    const mNew = Math.max(1e-6, m + dmInTrapped - dmOut);
    // composition mixing (fresh fraction of trapped mass)
    fresh = Math.min(1, Math.max(0, (fresh * m - fresh * dmOut + dmInTrapped) / mNew));
    if (ignited && burned > 0.5) fresh = Math.min(fresh, 1 - burned * 0.9);
    m = mNew;
    T = Math.min(3200, Math.max(250, (U + dU) / (m * cv)));
    work += press * dV; qWall += dQwall; qComb += dQcomb; mIn += dmIn; mOut += dmOut;
    thetaDeg += stepDeg;
  }
  const cyclesPerSec = p.rpm2 / 60;
  const imepBar = work / (vr.vmax - vr.vmin) / 1e5;
  const fmepBar = 0.55 + 0.00012 * p.rpm2 + 0.02 * (pmax / 1e5) * 0.1;
  const netWork = work - fmepBar * 1e5 * (vr.vmax - vr.vmin);
  const summary = {
    cr: vr.cr, displacementCc: vr.displacementCc, vminCc: vr.vmin * 1e6, vmaxCc: vr.vmax * 1e6,
    tminDeg: vr.tminDeg, pmaxBar: pmax / 1e5, tmaxK: tmax,
    imepBar, fmepBar, indicatedWorkJ: work, netWorkJ: netWork,
    indicatedPowerKw: work * cyclesPerSec / 1000, netPowerKw: netWork * cyclesPerSec / 1000,
    netTorqueNm: netWork / (2 * Math.PI), // per 2-stroke shaft revolution
    etaIndicated: qFuel > 0 ? work / qFuel : 0, etaNet: qFuel > 0 ? netWork / qFuel : 0,
    bsfcGKwh: netWork > 0 ? (mFuel * cyclesPerSec * 3600 * 1000) / (netWork * cyclesPerSec / 1000) : Infinity,
    fuelMgPerCycle: mFuel * 1e6, qFuelJ: qFuel, qWallJ: qWall, qCombJ: qComb,
    scavengingShortCircuitPct: mIn > 0 ? 100 * shortCircuit / mIn : 0,
    rpm4: p.rpm2 * 2, ignActualDeg: ignActual, ignited,
    meanPistonSpeed2: 2 * (p.stroke2Mm / 1000) * p.rpm2 / 60,
    meanPistonSpeed4: 2 * (p.k * p.stroke2Mm / 1000) * (p.rpm2 * 2) / 60,
  };
  return { trace, summary, params: p };
}
export function phaseAt(p, deg) {
  const { trace } = runCycle(p, { stepDeg: 2 });
  let best = trace[0];
  for (const t of trace) if (Math.abs(t.deg - deg) < Math.abs(best.deg - deg)) best = t;
  return best.phase;
}
