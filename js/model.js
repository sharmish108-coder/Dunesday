import { CONFIG } from "./config.js";

export function cellKey(column, row) {
  return `${column},${row}`;
}

export function makeH3Id(column, row) {
  if (cellKey(column, row) === CONFIG.defaults.hotKey) return "H3_8842a9f";
  const hash = ((column * 73856093) ^ (row * 19349663) ^ 0x8842a00) >>> 0;
  return `H3_${hash.toString(16).slice(0, 7)}`;
}

export function rawSpikeForTremor(filteredTremor, random = Math.random) {
  const sample = random();
  if (!Number.isFinite(filteredTremor) || !Number.isFinite(sample) || sample < 0 || sample > 1) {
    throw new RangeError("Filtered tremor and random sample must be finite values in range.");
  }
  return Number((filteredTremor + 0.25 + sample * 0.2).toFixed(2));
}

export function computeRiskFromFeatures(cell) {
  const tremor = Math.min(52, cell.tremor * 15.5);
  const history = Math.min(24, cell.hist * 36);
  const temperature = Math.max(0, Math.min(12, (cell.temp - 34) * 0.85));
  const moisture = Math.max(0, Math.min(8, (0.35 - cell.moisture) * 28));
  const wind = cell.windBlocked ? 0 : Math.min(8, Math.max(0, (cell.wind - 25) * 0.18));
  const risk = Math.max(4, Math.min(98, Math.round(tremor + history + temperature + moisture + wind)));
  cell.risk = risk;
  cell.shap = {
    tremor: Math.round(tremor),
    hist: Math.round(history),
    temp: Math.round(temperature),
    moisture: Math.round(moisture),
    wind: Math.round(wind),
  };
  return risk;
}

export function effectiveRisk(cell, {
  forecastMin = 0,
  cells = {},
  activeEventTargets = new Set(),
  scenarioMode = CONFIG.defaults.scenarioMode,
} = {}) {
  if (forecastMin <= 0) return cell.risk;

  const steps = forecastMin / 30;
  const targets = activeEventTargets instanceof Set
    ? [...activeEventTargets]
    : Array.isArray(activeEventTargets) ? activeEventTargets : [];
  const activeTargets = targets.map(key => cells[key]).filter(Boolean);
  const driftSources = activeTargets.length
    ? activeTargets
    : [cells[CONFIG.defaults.hotKey]].filter(Boolean);
  const driftBoost = driftSources.reduce((boost, source) => {
    const sourceColumn = source.c + steps * CONFIG.forecast.driftColumnPerStep;
    const sourceRow = source.r + steps * CONFIG.forecast.driftRowPerStep;
    const distance = Math.hypot(cell.c - sourceColumn, cell.r - sourceRow);
    return Math.max(
      boost,
      Math.max(0, (source.risk - 45) * Math.exp(-distance * distance * CONFIG.forecast.driftFalloff)),
    );
  }, 0);
  const decay = Math.max(CONFIG.forecast.minDecay, 1 - steps * CONFIG.forecast.decayPerStep);
  const shouldDecay = ["SPIKE", "SANDWORM"].includes(scenarioMode) && targets.includes(cell.key);
  const baseRisk = shouldDecay ? cell.risk * decay : cell.risk;
  return Math.max(4, Math.min(98, Math.round(Math.max(baseRisk, 28 + driftBoost))));
}

export function activityIndex(cell, riskScore = cell.risk) {
  const shap = cell.shap;
  if (shap) {
    return Math.round(shap.tremor + shap.hist + shap.temp + shap.moisture + shap.wind);
  }
  const tremor = Math.min(52, cell.tremor * 15.5);
  const history = Math.min(24, cell.hist * 36);
  const temperature = Math.max(0, Math.min(12, (cell.temp - 34) * 0.85));
  const moisture = Math.max(0, Math.min(8, (0.35 - cell.moisture) * 28));
  const wind = cell.windBlocked ? 0 : Math.min(8, Math.max(0, (cell.wind - 25) * 0.18));
  return Math.round(tremor + history + temperature + moisture + wind);
}
