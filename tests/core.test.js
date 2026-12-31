import test from "node:test";
import assert from "node:assert/strict";
import { CONFIG } from "../js/config.js";
import { computeRiskFromFeatures, effectiveRisk, activityIndex, rawSpikeForTremor } from "../js/model.js";
import { getNeighbors, runAStar } from "../js/routing.js";
import { parseSensorCsv, sanitizeCsvCell } from "../js/csv.js";
import { clearPersistedState, readPersistedState, writePersistedState } from "../js/state.js";
import { assessWaterSystem } from "../js/track2/water.js";
import { planHarvester, scoreSpiceSites } from "../js/track2/extraction.js";
import { DEMO_LEDGER, flagTransactions } from "../js/track2/fraud.js";
import { validateCisternSnapshot } from "../js/track2/dashboard.js";

const HEADER = "column,row,tremor_sigma,wind_kmh,temp_c,moisture,historical_density";
const EXAMPLE_ROW = "3,2,3.8,24,43,0.26,0.52";

function makeGrid() {
  const cells = {};
  for (let row = 0; row < CONFIG.grid.rows; row++) {
    for (let column = 0; column < CONFIG.grid.cols; column++) {
      const key = `${column},${row}`;
      cells[key] = { key, c: column, r: row, risk: 0 };
    }
  }
  return cells;
}

test("parseSensorCsv accepts a valid row and normalizes optional headers", () => {
  const records = parseSensorCsv(`\uFEFF${HEADER},sensor_status\r\n${EXAMPLE_ROW},live\r\n`);
  assert.equal(records.length, 1);
  assert.deepEqual(records[0], {
    key: "3,2",
    status: "LIVE",
    tremor: 3.8,
    wind: 24,
    temp: 43,
    moisture: 0.26,
    hist: 0.52,
  });
});

test("parseSensorCsv rejects malformed, duplicate, and oversized input", () => {
  assert.throws(() => parseSensorCsv(`${HEADER}\n3,2,3.8`), /expected 7 columns/);
  assert.throws(() => parseSensorCsv(`${HEADER}\n${EXAMPLE_ROW}\n${EXAMPLE_ROW}`), /duplicate grid coordinate/);
  assert.throws(() => parseSensorCsv(`${HEADER}\n${EXAMPLE_ROW}\n`.repeat(100_000)), /1 MB or smaller/);
});

test("sanitizeCsvCell escapes RFC-4180 quotes and neutralizes formula prefixes", () => {
  assert.equal(sanitizeCsvCell('a,"b"'), '"a,""b"""');
  for (const prefix of ["=", "+", "-", "@", "\t", "\r"]) {
    assert.equal(sanitizeCsvCell(`${prefix}value`), `"\'${prefix}value"`);
  }
  assert.equal(sanitizeCsvCell(-12), '"-12"');
});

test("computeRiskFromFeatures clamps the score and records transparent contributions", () => {
  const cell = {
    tremor: 10,
    hist: 1,
    temp: 100,
    moisture: 0,
    wind: 200,
    windBlocked: false,
  };
  assert.equal(computeRiskFromFeatures(cell), 98);
  assert.deepEqual(cell.shap, { tremor: 52, hist: 24, temp: 12, moisture: 8, wind: 8 });
});

test("activityIndex sums the rounded risk components exactly", () => {
  const cell = {
    tremor: 10,
    hist: 1,
    temp: 100,
    moisture: 0,
    wind: 200,
    windBlocked: false,
  };
  computeRiskFromFeatures(cell);
  const components = Object.values(cell.shap).reduce((a, b) => a + b, 0);
  assert.equal(activityIndex(cell), components);
});

test("sandworm raw signal stays above the filtered tremor", () => {
  assert.ok(rawSpikeForTremor(3.8, () => 0) > 3.8);
  assert.ok(rawSpikeForTremor(3.8, () => 1) > 3.8);
});

test("effectiveRisk decays active SPIKE and SANDWORM targets during forecast", () => {
  const cells = { "3,2": { key: "3,2", c: 3, r: 2, risk: 90 } };
  for (const scenarioMode of ["SPIKE", "SANDWORM"]) {
    const score = effectiveRisk(cells["3,2"], {
      forecastMin: 90,
      cells,
      activeEventTargets: new Set(["3,2"]),
      scenarioMode,
    });
    assert.ok(score < cells["3,2"].risk, `${scenarioMode} score should decay`);
  }
});

test("risk-weighted A* finds a connected route around a high-risk cell", () => {
  const cells = makeGrid();
  cells["3,2"].risk = 100;
  const path = runAStar({
    cells,
    startKey: "0,3",
    goalKey: "6,2",
    weightLambda: 20,
  });
  assert.equal(path[0], "0,3");
  assert.equal(path.at(-1), "6,2");
  assert.ok(path.length > 1);
  assert.ok(!path.includes("3,2"));
  for (let index = 1; index < path.length; index++) {
    const previous = cells[path[index - 1]];
    assert.ok(getNeighbors(previous.c, previous.r).includes(path[index]));
  }
});

test("Track 2 water hooks forecast shortage and flag threatened pipeline crossings", () => {
  const result = assessWaterSystem({
    cisterns: [{ id: "C-1", capacity_l: 1000, level_l: 100, burn_l_per_hour: 10 }],
    pipelines: [{ id: "P-1", hex_ids: ["1,1", "2,1"] }],
    riskByHex: { "1,1": 20, "2,1": 75 },
  });
  assert.equal(result.cisterns[0].hoursToShortage, 10);
  assert.equal(result.cisterns[0].shortageImminent, true);
  assert.equal(result.pipelines[0].flagged, true);
});

test("Track 2 extraction ranks yield against risk and pauses unsafe harvesting", () => {
  const riskByHex = { "1,1": 10, "2,2": 90 };
  const ranked = scoreSpiceSites([
    { id: "low", hex_id: "1,1", spice_yield: 60, fuel_cost: 3 },
    { id: "high", hex_id: "2,2", spice_yield: 100, fuel_cost: 4 },
  ], riskByHex, { lambda: 1 });
  assert.equal(ranked[0].id, "low");
  const paused = planHarvester({
    currentHex: "2,2",
    sites: [{ id: "unsafe", hex_id: "2,2", spice_yield: 100 }],
    riskByHex,
    route: () => ["2,2"],
  });
  assert.equal(paused.action, "PAUSE");
});

test("Track 2 fraud hooks flag low-risk emergency draws and loss claims", () => {
  const rows = flagTransactions([
    { id: "TX-1", type: "spice_loss_claim", hex_id: "1,1", amount: 10 },
    { id: "TX-2", type: "emergency_water_draw", hex_id: "2,2", amount: 20 },
  ], { "1,1": 12, "2,2": 82 });
  assert.equal(rows[0].flagged, true);
  assert.equal(rows[1].flagged, false);
});

test("synthetic transaction ledger distinguishes low-risk claims from higher-risk activity", () => {
  const rows = flagTransactions(DEMO_LEDGER, {
    "0,0": 19,
    "3,2": 51,
    "5,4": 70,
    "1,1": 70,
    "2,4": 70,
    "4,1": 70,
    "0,5": 70,
    "6,2": 70,
    "1,4": 70,
  });
  assert.equal(rows[0].flagged, true);
  assert.equal(rows[1].flagged, false);
});

test("operation settings support legacy defaults and reject invalid persisted cistern readings", () => {
  const defaults = validateCisternSnapshot();
  assert.equal(defaults.length, 3);
  assert.throws(() => validateCisternSnapshot([
    { id: "CIS-ALPHA", level_l: 18001, burn_l_per_hour: 1 },
    { id: "CIS-SIETCH", level_l: 100, burn_l_per_hour: 1 },
    { id: "CIS-RIDGE", level_l: 100, burn_l_per_hour: 1 },
  ]), /invalid/);
});

test("local session state round-trips and can be cleared", () => {
  const values = new Map();
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
  writePersistedState(storage, { scenarioMode: "SPIKE", alertThreshold: 75 });
  assert.deepEqual(readPersistedState(storage), {
    scenarioMode: "SPIKE",
    alertThreshold: 75,
    version: CONFIG.persistence.version,
  });
  clearPersistedState(storage);
  assert.equal(readPersistedState(storage), null);
});
