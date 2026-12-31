export const CONFIG = Object.freeze({
  grid: Object.freeze({ cols: 7, rows: 6 }),
  defaults: Object.freeze({
    startKey: "0,3",
    goalKey: "6,2",
    hotKey: "3,2",
    lambdaWeight: 5,
    alertThreshold: 70,
    sandwormThreshold: 60,
    scenarioMode: "BASELINE",
  }),
  scoring: Object.freeze({
    activityWeights: Object.freeze({ risk: 0.58, tremor: 0.27, history: 0.15 }),
  }),
  controls: Object.freeze({
    lambdaWeight: Object.freeze({ min: 0, max: 10, step: 0.5 }),
    alertThreshold: Object.freeze({ min: 50, max: 90, step: 5 }),
    sandwormThreshold: Object.freeze({ min: 20, max: 100, step: 5 }),
    forecastMin: Object.freeze({ min: 0, max: 90, step: 15 }),
  }),
  forecast: Object.freeze({
    driftColumnPerStep: 0.85,
    driftRowPerStep: 0.25,
    driftFalloff: 0.55,
    decayPerStep: 0.12,
    minDecay: 0.55,
  }),
  csv: Object.freeze({ maxBytes: 1024 * 1024 }),
  persistence: Object.freeze({
    key: "dunewatch.session.v1",
    version: 1,
  }),
});
