# Mezyk M4+2 Engine Simulation

Extremely realistic* browser simulation of the M4+2 double-piston internal
combustion engine by Polish inventor Piotr Mezyk, developed with
Dr Adam Ciesiolkiewicz at the Silesian University of Technology.

*Honest scope: a 0D thermodynamic model with exact slider-crank kinematics,
not CFD and not bench-validated. No public dynamometer data was found to
calibrate against, so every output is a model estimate under stated
assumptions. Inventor-side claims repeated in secondary sources (about 70%
efficiency, 150 hp from 1000 cc) are labelled as claims in the UI and are
not confirmed by this model; the default operating point gives roughly
36% net efficiency in the model.

## The engine (from sources)

- Two coaxial opposed pistons in one working space, joined cylinders with a
  common ring-shaped head, two crankshafts.
- One piston works a two-stroke cycle, the other a four-stroke cycle; the
  four-stroke crankshaft rotates twice as fast as the two-stroke one.
- Charge exchange in the two-stroke module: exhaust ports, scavenging, then
  filling at overpressure from a mechanical compressor through a rotary
  valve; the four-stroke piston assists as a dynamic boosting / valve system.
- Fuel injection, ignition by two spark plugs, two-stage combustion
  (isochoric then isobaric character), prolonged expansion.
- Variable compression ratio during operation by changing relative piston
  position / crankshaft polar angle alpha = 40 +- 20 deg; stroke quotient
  k = S4/S2 in (1/2, 1). The model reproduces alpha strongly changing CR.
- Patents: PL 195052 (1999), applications P-350472 (2001), P-355931 (2002).
  Awards include Brussels Eureka gold 2002 and Concours Lepine silver 2004.

## Model

- Exact slider-crank for both pistons, theta4 = 2*theta2 + alpha.
- Single-zone first-law integration in crank angle (0.5 deg steps):
  orifice flow through exhaust ports and rotary intake valve, scavenging
  short-circuit loss, two-term Wiebe heat release, Woschni-flavoured wall
  heat loss, FMEP friction, torque of both shafts by virtual work.
- Controls: rpm, boost, lambda, ignition, alpha, stroke ratio k, relative
  piston position (CR), fuel (petrol / E85 / LPG / hydrogen / diesel),
  simplified HCCI threshold mode, presets, slow motion.
- Live cross-section with charge particles, p-V diagram, pressure and
  dual-shaft torque chart, phase readout (exhaust, scavenging, filling,
  compression, two-stage combustion, expansion).
- Reproducible batch analysis: up to 1000 seeded runs with ±5% variation in
  RPM, boost, and lambda, mean/min/max plus P05/P25/median/P75/P95 summaries,
  and CSV/JSON downloads. Non-finite metric values are omitted from summary
  calculations and exported as empty CSV cells / JSON nulls.
- A/B scenario comparison accepts two imported scenario files or compares
  current settings with a one-parameter variant. It reports every changed
  setting and paired B−A metric differences, with deterministic bootstrap
  intervals. Markdown, Polish-labelled CSV, and JSON reports are available;
  CSV/JSON include both parameter sets and their diff. The intervals describe
  model run-to-run variability, not experimental accuracy. The default repeat
  default repeat seed is `m4plus2-demo`.
- Scenario settings can be exported and imported as versioned JSON. Imports
  validate every simulation parameter and report actionable errors in Polish.
- Cycle analysis groups consecutive sampled phases in integration order, reports their angular durations, indicated work and sampled pressure, temperature and shaft-torque peaks, and exports the full trace as CSV or a versioned JSON report with settings and summary. Phase work uses the integrator's left-endpoint pressure times volume change; positive work is expansion, negative work is compression, and friction is excluded. Phase boundaries have the resolution of the simulation step and angles wrap at 360°.
- Step-size comparison runs the same settings at 2°, 1°, 0.5° and 0.25° and reports successive signed differences and percentage changes for six metrics, with CSV/JSON exports. A zero or unavailable denominator gives no percentage. These differences neither estimate numerical error nor validate the model.
- Local sensitivity profile perturbs each numeric parameter in both directions
  around the current operating point, ranks the dimensionless elasticity and
  reports the metric range. CSV and JSON downloads retain the full profile.

## Run / test

Open `index.html` via any static server (ES modules need http), e.g.
`python3 -m http.server`. Tests: `node tests/sim.test.mjs`.

## Sources

- IZOLING research page, double-pistons M4+2 description and patents:
  https://izoling.pl/old_website_backup/www.izoling.pl/badania/czytaj/engine.html
- Secondary summaries of the M4+2 (efficiency and power figures are claims
  from those summaries, not independently verified here).

All code and graphics are original Antler & Paw Labs work. No copied assets,
no AI-generated graphics. This is an educational simulation, not affiliated
with the inventor.
