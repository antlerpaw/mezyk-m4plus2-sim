import assert from "node:assert";
import { sliderCrank, geometry, volumeRange, runCycle, DEFAULTS } from "../sim.mjs";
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
console.log(`PASS ${n}/${n}  CR=${s.cr.toFixed(1)} disp=${s.displacementCc.toFixed(0)}cc pmax=${s.pmaxBar.toFixed(0)}bar etaNet=${(100*s.etaNet).toFixed(1)}% P=${s.netPowerKw.toFixed(1)}kW`);
