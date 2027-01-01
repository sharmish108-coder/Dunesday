import { CONFIG } from "./config.js";
import {
  activityIndex as calculateActivityIndex,
  cellKey,
  computeRiskFromFeatures as scoreRisk,
  effectiveRisk as calculateEffectiveRisk,
  makeH3Id,
  rawSpikeForTremor,
} from "./model.js";
import { getNeighbors, runAStar as findAStar } from "./routing.js";
import { createMapRenderer } from "./map-renderer.js";
import { parseSensorCsv, sanitizeCsvCell } from "./csv.js";
import { clearPersistedState, readPersistedState, writePersistedState } from "./state.js";
import {
  createAlertRenderer,
  escapeHtml,
  setLiveSummary as renderLiveSummary,
  updateScenarioPill as renderScenarioPill,
} from "./render.js";
import { activateView } from "./ui.js";
import { createOperationsDashboard } from "./track2/dashboard.js";

'use strict';

(function () {

// =========================================================================
    // STATE MODEL
    // =========================================================================
    const COLS = CONFIG.grid.cols;
    const ROWS = CONFIG.grid.rows;
    let START_KEY = CONFIG.defaults.startKey; // Base Camp Alpha
    let GOAL_KEY  = CONFIG.defaults.goalKey; // Extraction Ridge B (Omega)
    const HOT_KEY = CONFIG.defaults.hotKey; // Sector 4 primary cell: H3_8842a9f

    let lambdaWeight = CONFIG.defaults.lambdaWeight;
    let alertThreshold = CONFIG.defaults.alertThreshold;
    let sandwormThreshold = CONFIG.defaults.sandwormThreshold;
    let liveRunning = true;
    let scenarioMode = CONFIG.defaults.scenarioMode; // BASELINE | SPIKE | SANDWORM | WIND | DROPOUT | CSV_IMPORT
    let selectedKey = HOT_KEY;
    let activeEventTargets = new Set();
    let convoyProgress = 0; // 0..1 along safe route
    let pulsePhase = 0;
    let falseAlarmsBlocked = 0;
    let cells = {};
    let baselineCells = {};
    let importedDataName = "";
    let safePath = [];
    let directPath = [];
    let logs = [];
    let logSequence = 0;
    let liveTimer = null;
    let animFrame = null;
    let mapMode = "INSPECT";
    let forecastMin = CONFIG.controls.forecastMin.min;
    let forecastTimer = null;
    let soundOn = false;
    let audioCtx = null;
    let mapLayer = "risk";
    let lastMapDrawAt = 0;
    let previousFrameAt = 0;
    let activePage = "map";
    let persistenceReady = false;
    let persistenceTimer = null;
    let animationReducedMotion = false;
    const mapRenderer = createMapRenderer({
      document,
      window,
      getState: () => ({
        cells,
        mapLayer,
        alertThreshold,
        sandwormThreshold,
        selectedKey,
        safePath,
        directPath,
        convoyProgress,
        pulsePhase,
        startKey: START_KEY,
        goalKey: GOAL_KEY,
      }),
      effectiveRisk,
      activityIndex,
    });
    const alertRenderer = createAlertRenderer({
      document,
      getLogs: () => logs,
      renderAlertSeverityChart,
    });
    const operationsDashboard = createOperationsDashboard({
      document,
      getData: () => ({
        cells,
        effectiveRisk,
        alertThreshold,
        lambdaWeight,
        startKey: START_KEY,
        goalKey: GOAL_KEY,
      }),
      onChange: scheduleStatePersistence,
      downloadCsvFile,
      showToast,
    });

    function playTone(freq = 520, dur = 0.14, type = "sine") {
      if (!soundOn) return;
      try {
        const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextConstructor) throw new Error("Web Audio is not supported by this browser.");
        if (!audioCtx) audioCtx = new AudioContextConstructor();
        if (audioCtx.state === "suspended") {
          const resumeResult = audioCtx.resume();
          if (typeof resumeResult?.catch === "function") {
            resumeResult.catch(error => reportAudioError(error));
          }
        }
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
        gain.gain.setValueAtTime(0.06, audioCtx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start();
        osc.stop(audioCtx.currentTime + dur);
      } catch (error) {
        reportAudioError(error);
      }
    }

    function reportAudioError(error) {
      console.error("DUNEWATCH sound playback failed.", error);
      showToast("Sound is unavailable in this browser.", "amber");
    }

    function effectiveRisk(cell) {
      return calculateEffectiveRisk(cell, {
        forecastMin,
        cells,
        activeEventTargets,
        scenarioMode,
      });
    }

    function activityIndex(cell) {
      return calculateActivityIndex(cell, effectiveRisk(cell));
    }

    function evidenceQuality(cell) {
      if (cell.status === "INTERPOLATED") return 62;
      if (cell.windBlocked) return 68;
      return 90;
    }

    // Waveform ring buffer (30 points)
    const MAX_PTS = 30;
    let waveLabels = [];
    let rawSeries = [];
    let filtSeries = [];
    let signalChart = null;
    let analyticsRiskChart = null;
    let analyticsZonesChart = null;
    let analyticsWaterChart = null;
    let analyticsSpiceChart = null;
    let analyticsFraudChart = null;
    let alertSeverityChart = null;
    let tickCount = 0;
    const analyticsThresholdGuide = {
      id: "dunewatchRiskThreshold",
      afterDatasetsDraw(chart) {
        const scale = chart.scales.x;
        if (!scale) return;
        const x = scale.getPixelForValue(alertThreshold);
        const { top, bottom } = chart.chartArea;
        const context = chart.ctx;
        context.save();
        context.beginPath();
        context.setLineDash([5, 4]);
        context.strokeStyle = "#F04452";
        context.lineWidth = 2;
        context.moveTo(x, top);
        context.lineTo(x, bottom);
        context.stroke();
        context.restore();
      }
    };

    function initCells() {
      cells = {};
      activeEventTargets.clear();
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          const k = cellKey(c, r);
          // Natural spatial baseline: slight ridge risk near center-south
          const distCenter = Math.hypot(c - 3, r - 2.3);
          const baseHist = Math.max(0.08, Math.min(0.62, 0.44 - distCenter * 0.08 + ((c * 7 + r * 13) % 10) * 0.015));
          const tremor = Number((0.45 + Math.max(0, 0.9 - distCenter * 0.25) + ((c + r) % 3) * 0.12).toFixed(2));
          const wind = 14 + ((c * 5 + r * 3) % 11);
          const temp = 37 + ((c * 2 + r * 3) % 8);
          const moisture = Number((0.18 + ((c + r * 2) % 5) * 0.04).toFixed(2));
          cells[k] = {
            c, r, key: k,
            id: makeH3Id(c, r),
            tremor,
            rawSpike: tremor,
            wind,
            temp,
            moisture,
            hist: Number(baseHist.toFixed(2)),
            sandworm: wind >= 20 && tremor >= 3.5 ? "ACTIVE" : "NONE",
            status: "LIVE", // LIVE | INTERPOLATED
            windBlocked: false,
            risk: 0,
            shap: { tremor: 0, hist: 0, temp: 0, moisture: 0, wind: 0 }
          };
        }
      }
      recomputeAllRisks();
      captureCellBaseline();
    }

    function cloneCellMap(source) {
      return Object.fromEntries(Object.entries(source).map(([key, cell]) => [
        key,
        { ...cell, shap: { ...cell.shap } }
      ]));
    }

    function captureCellBaseline() {
      baselineCells = cloneCellMap(cells);
    }

    function updateDataSourceStatus(note = "") {
      const liveCount = Object.values(cells).filter(cell => cell.status === "LIVE").length;
      const estimatedCount = Object.values(cells).length - liveCount;
      const source = importedDataName
        ? `${importedDataName}: ${liveCount} live · ${estimatedCount} estimated`
        : "Demo dataset active";
      document.getElementById("csvImportStatus").textContent = note ? `${source} · ${note}` : source;
    }

    function reportPersistenceError(error) {
      console.error("DUNEWATCH could not access saved session data.", error);
      showToast("Session changes could not be saved in this browser.", "amber");
    }

    function createPersistedSnapshot() {
      const serializeCells = source => Object.values(source).map(cell => ({
        key: cell.key,
        c: cell.c,
        r: cell.r,
        tremor: cell.tremor,
        rawSpike: cell.rawSpike,
        wind: cell.wind,
        temp: cell.temp,
        moisture: cell.moisture,
        hist: cell.hist,
        status: cell.status,
        windBlocked: cell.windBlocked,
        sandworm: cell.sandworm,
        sandwormProb: cell.sandwormProb ?? null,
      }));
      return {
        scenarioMode,
        cells: serializeCells(cells),
        baselineCells: serializeCells(baselineCells),
        activeEventTargets: [...activeEventTargets],
        startKey: START_KEY,
        goalKey: GOAL_KEY,
        selectedKey,
        lambdaWeight,
        alertThreshold,
        sandwormThreshold,
        forecastMin,
        falseAlarmsBlocked,
        mapLayer,
        importedDataName,
        logs,
        operations: operationsDashboard.snapshot(),
      };
    }

    function persistStateNow() {
      if (!persistenceReady) return;
      if (persistenceTimer !== null) {
        clearTimeout(persistenceTimer);
        persistenceTimer = null;
      }
      try {
        writePersistedState(window.localStorage, createPersistedSnapshot());
      } catch (error) {
        reportPersistenceError(error);
      }
    }

    function scheduleStatePersistence() {
      if (!persistenceReady) return;
      if (persistenceTimer !== null) clearTimeout(persistenceTimer);
      persistenceTimer = window.setTimeout(persistStateNow, 200);
    }

    function configureRangeControl(id, range) {
      const input = document.getElementById(id);
      input.min = String(range.min);
      input.max = String(range.max);
      input.step = String(range.step);
    }

    function restorePersistedState(saved) {
      const allowedScenarios = new Set(["BASELINE", "SPIKE", "SANDWORM", "WIND", "DROPOUT", "CSV_IMPORT"]);
      const validGridKey = key => typeof key === "string" && /^\d+,\d+$/.test(key) && Boolean(cells[key]);
      const finiteInRange = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
      const allowedLayers = new Set(["risk", "activity", "tremor", "coverage"]);
      const allowedSeverities = new Set(["CRITICAL", "FILTERED", "WARN", "INFO"]);

      if (!allowedScenarios.has(saved.scenarioMode) || !Array.isArray(saved.cells) ||
          saved.cells.length !== COLS * ROWS || !Array.isArray(saved.baselineCells) ||
          saved.baselineCells.length !== COLS * ROWS ||
          !Array.isArray(saved.logs) || saved.logs.length > 40) {
        throw new Error("Saved DUNEWATCH session is incomplete or invalid.");
      }
      if (!validGridKey(saved.startKey) || !validGridKey(saved.goalKey) || saved.startKey === saved.goalKey ||
          !validGridKey(saved.selectedKey)) {
        throw new Error("Saved convoy endpoints or selected cell are invalid.");
      }
      if (!finiteInRange(saved.lambdaWeight, CONFIG.controls.lambdaWeight.min, CONFIG.controls.lambdaWeight.max) ||
          saved.lambdaWeight % CONFIG.controls.lambdaWeight.step !== 0 ||
          !finiteInRange(saved.alertThreshold, CONFIG.controls.alertThreshold.min, CONFIG.controls.alertThreshold.max) ||
          saved.alertThreshold % CONFIG.controls.alertThreshold.step !== 0 ||
          !finiteInRange(saved.sandwormThreshold, CONFIG.controls.sandwormThreshold.min, CONFIG.controls.sandwormThreshold.max) ||
          saved.sandwormThreshold % CONFIG.controls.sandwormThreshold.step !== 0 ||
          !finiteInRange(saved.forecastMin, CONFIG.controls.forecastMin.min, CONFIG.controls.forecastMin.max) ||
          saved.forecastMin % CONFIG.controls.forecastMin.step !== 0 ||
          !Number.isInteger(saved.falseAlarmsBlocked) || saved.falseAlarmsBlocked < 0 ||
          !allowedLayers.has(saved.mapLayer) ||
          typeof saved.importedDataName !== "string" || saved.importedDataName.length > 255 ||
          !Array.isArray(saved.activeEventTargets) ||
          saved.activeEventTargets.some(key => !validGridKey(key))) {
        throw new Error("Saved DUNEWATCH settings are invalid.");
      }

      const restoreCells = savedCells => {
        const restored = {};
        for (const savedCell of savedCells) {
          if (!Number.isInteger(savedCell.c) || !Number.isInteger(savedCell.r) ||
              savedCell.c < 0 || savedCell.c >= COLS || savedCell.r < 0 || savedCell.r >= ROWS) {
            throw new Error("Saved sensor cell has invalid coordinates.");
          }
          const key = cellKey(savedCell.c, savedCell.r);
          if (savedCell.key !== key || restored[key] ||
              !finiteInRange(savedCell.tremor, 0, 10) ||
              !finiteInRange(savedCell.rawSpike, 0, 10) ||
              !finiteInRange(savedCell.wind, 0, 200) ||
              !finiteInRange(savedCell.temp, -100, 100) ||
              !finiteInRange(savedCell.moisture, 0, 1) ||
              !finiteInRange(savedCell.hist, 0, 1) ||
              !["LIVE", "INTERPOLATED"].includes(savedCell.status) ||
              typeof savedCell.windBlocked !== "boolean") {
            throw new Error(`Saved sensor cell ${key} is invalid.`);
          }
          restored[key] = {
            ...cells[key],
            tremor: savedCell.tremor,
            rawSpike: savedCell.rawSpike,
            wind: savedCell.wind,
            temp: savedCell.temp,
            moisture: savedCell.moisture,
            hist: savedCell.hist,
            status: savedCell.status,
            windBlocked: savedCell.windBlocked,
            sandworm: savedCell.sandworm === "ACTIVE" ? "ACTIVE" : "NONE",
            ...(finiteInRange(savedCell.sandwormProb, 0, 100) ? { sandwormProb: savedCell.sandwormProb } : {}),
          };
        }
        if (Object.keys(restored).length !== COLS * ROWS) {
          throw new Error("Saved session does not contain every grid cell.");
        }
        return restored;
      };
      const restoredCells = restoreCells(saved.cells);
      const restoredBaselineCells = restoreCells(saved.baselineCells);
      const restoredOperations = operationsDashboard.validateSnapshot(saved.operations);

      const restoredLogs = saved.logs.map((item, index) => {
        if (!item || !Number.isInteger(item.id) || item.id < 1 ||
            typeof item.ts !== "string" || !/^\d{2}:\d{2}:\d{2}$/.test(item.ts) ||
            !allowedSeverities.has(item.severity) ||
            typeof item.message !== "string" || item.message.length > 600 ||
            typeof item.acknowledged !== "boolean") {
          throw new Error(`Saved alert ${index + 1} is invalid.`);
        }
        return { ...item };
      });

      cells = restoredCells;
      baselineCells = restoredBaselineCells;
      scenarioMode = saved.scenarioMode;
      activeEventTargets = new Set(saved.activeEventTargets);
      START_KEY = saved.startKey;
      GOAL_KEY = saved.goalKey;
      selectedKey = saved.selectedKey;
      lambdaWeight = saved.lambdaWeight;
      alertThreshold = saved.alertThreshold;
      sandwormThreshold = saved.sandwormThreshold;
      forecastMin = saved.forecastMin;
      falseAlarmsBlocked = saved.falseAlarmsBlocked;
      mapLayer = saved.mapLayer;
      importedDataName = saved.importedDataName;
      logs = restoredLogs;
      logSequence = Math.max(0, ...logs.map(item => item.id));
      recomputeAllRisks();
      operationsDashboard.restoreSnapshot(restoredOperations);

      document.getElementById("sliderLambda").value = String(lambdaWeight);
      document.getElementById("valLambda").textContent =
        `${lambdaWeight <= 2 ? "Speed" : lambdaWeight >= 7.5 ? "Max Safety" : "Balanced"} (${lambdaWeight.toFixed(1)})`;
      document.getElementById("sliderThresh").value = String(alertThreshold);
      document.getElementById("valThresh").textContent = String(alertThreshold);
      document.getElementById("sliderSandworm").value = String(sandwormThreshold);
      document.getElementById("valSandworm").textContent = String(sandwormThreshold);
      document.getElementById("sliderForecast").value = String(forecastMin);
      document.getElementById("valForecast").textContent = forecastMin === 0 ? "NOW (+0 min)" : `T+${forecastMin} min`;
      document.getElementById("btnPlayForecast").textContent = "▶ Play Forecast";
      document.getElementById("mapLayer").value = mapLayer;
      updateMapLegend();
      updateDataSourceStatus("session restored");
      setLiveSummary("Session restored:", "Previous sensor data, settings, route, and alerts were restored from this browser.", "teal");
      const presentation = {
        BASELINE: ["BASELINE PATROL", "CLEAN SIGNAL", "teal"],
        SPIKE: ["SIMULATED TREMOR ALERT", "SIMULATED TREMOR SIGNAL", "orange"],
        SANDWORM: ["SIMULATED SANDWORM ALERT", "SIMULATED SANDWORM SIGNAL", "orange"],
        WIND: ["WIND FALSE ALARM BLOCKED", "WIND SPIKE REJECTED", "amber"],
        DROPOUT: ["DUST OUTAGE · AUTO-FILLED", "H3 INTERPOLATION ACTIVE", "amber"],
        CSV_IMPORT: ["CSV DATA ACTIVE", "CSV DATA LOADED", "teal"],
      }[scenarioMode];
      const verdict = document.getElementById("filterVerdict");
      verdict.textContent = presentation[1];
      verdict.className = presentation[2] === "orange"
        ? "rounded-full bg-[#FDF0EA] px-2.5 py-0.5 text-[10px] font-bold text-[#C84B11]"
        : presentation[2] === "amber"
          ? "rounded-full bg-[#FDF6E6] px-2.5 py-0.5 text-[10px] font-bold text-[#B57B1B]"
          : "rounded-full bg-[#E8F4F3] px-2.5 py-0.5 text-[10px] font-bold text-[#0A5C5E]";
      updateScenarioPill(`${presentation[0]} · RESTORED`, presentation[2]);
    }

    function computeRiskFromFeatures(cell) {
      return scoreRisk(cell);
    }

    function recomputeAllRisks() {
      // Pass 1: score all LIVE cells
      for (const k of Object.keys(cells)) {
        if (cells[k].status === "LIVE") {
          computeRiskFromFeatures(cells[k]);
        }
      }
      const liveCells = Object.values(cells).filter(cell => cell.status === "LIVE");
      // Pass 2: H3 neighbor spatial interpolation for DROPOUT cells
      for (const k of Object.keys(cells)) {
        const cell = cells[k];
        if (cell.status === "INTERPOLATED") {
          let nbs = getNeighbors(cell.c, cell.r)
            .map(nk => cells[nk])
            .filter(nc => nc.status === "LIVE");
          if (nbs.length === 0 && liveCells.length > 0) {
            const nearestDistance = Math.min(...liveCells.map(source => Math.hypot(source.c - cell.c, source.r - cell.r)));
            nbs = liveCells.filter(source => Math.hypot(source.c - cell.c, source.r - cell.r) === nearestDistance);
          }
          if (nbs.length > 0) {
            cell.tremor = Number((nbs.reduce((s, n) => s + n.tremor, 0) / nbs.length).toFixed(2));
            cell.rawSpike = Number((nbs.reduce((s, n) => s + n.rawSpike, 0) / nbs.length).toFixed(2));
            cell.wind   = Math.round(nbs.reduce((s, n) => s + n.wind, 0) / nbs.length);
            cell.temp   = Math.round(nbs.reduce((s, n) => s + n.temp, 0) / nbs.length);
            cell.moisture = Number((nbs.reduce((s, n) => s + n.moisture, 0) / nbs.length).toFixed(2));
            cell.hist   = Number((nbs.reduce((s, n) => s + n.hist, 0) / nbs.length).toFixed(2));
          }
          computeRiskFromFeatures(cell);
        }
      }
      computeRoutes();
    }

    // =========================================================================
    // REAL A* RISK-WEIGHTED ROUTING
    // =========================================================================
    function runAStar(weightLambda) {
      return findAStar({
        cells,
        startKey: START_KEY,
        goalKey: GOAL_KEY,
        weightLambda,
        getRisk: effectiveRisk,
      });
    }

    function computeRoutes() {
      directPath = runAStar(0);            // pure shortest distance
      safePath = runAStar(lambdaWeight);   // risk-weighted A*
    }

    function pathExposure(path) {
      if (!path.length) return 0;
      const peak = Math.max(...path.map(k => effectiveRisk(cells[k])));
      return peak;
    }

    // =========================================================================
    // TOAST & ALERT LOG
    // =========================================================================
    function addLog(severity, message) {
      const now = new Date();
      const ts = now.toTimeString().slice(0, 8);
      logs.unshift({ id: ++logSequence, ts, severity, message, acknowledged: false });
      if (logs.length > 40) logs.pop();
      renderLog();
      scheduleStatePersistence();
    }

    function renderLog() {
      alertRenderer.renderLog();
    }

    function renderAlertCenter() {
      alertRenderer.renderAlertCenter();
    }

    function getAnalyticsData() {
      const scored = Object.values(cells)
        .map(cell => ({ cell, score: effectiveRisk(cell) }))
        .sort((a, b) => b.score - a.score || a.cell.id.localeCompare(b.cell.id));
      const total = scored.length;
      const lowLimit = alertThreshold - 22;
      const liveSensors = scored.filter(item => item.cell.status === "LIVE").length;
      const high = scored.filter(item => item.score >= alertThreshold).length;
      const watch = scored.filter(item => item.score >= lowLimit && item.score < alertThreshold).length;
      const low = total - high - watch;
      return {
        scored,
        total,
        mean: total ? Math.round(scored.reduce((sum, item) => sum + item.score, 0) / total) : 0,
        liveSensors,
        high,
        low,
        watch,
        routeRisk: pathExposure(safePath),
        routeHops: Math.max(0, safePath.length - 1)
      };
    }

    function renderAnalytics() {
      const data = getAnalyticsData();
      document.getElementById("analyticsMeanRisk").textContent = `${data.mean}/100`;
      document.getElementById("analyticsHighZones").textContent = String(data.high);
      document.getElementById("analyticsHighThreshold").textContent = `Score ≥ ${alertThreshold}`;
      document.getElementById("analyticsCoverage").textContent = `${data.liveSensors}/${data.total}`;
      document.getElementById("analyticsEstimated").textContent = `${data.total - data.liveSensors} estimated from neighbors`;
      document.getElementById("analyticsRouteRisk").textContent = `${data.routeRisk}/100`;
      document.getElementById("analyticsRouteHops").textContent = `${data.routeHops} route hops`;

      const bands = [
        { name: `Low · < ${alertThreshold - 22}`, count: data.low, color: "#166534" },
        { name: `Watch · ${alertThreshold - 22}–${alertThreshold - 1}`, count: data.watch, color: "#FFD600" },
        { name: `High · ≥ ${alertThreshold}`, count: data.high, color: "#F04452" }
      ];
      document.getElementById("analyticsChartThreshold").textContent = `Threshold: ${alertThreshold}/100`;
      document.getElementById("analyticsRiskBands").innerHTML = bands.map(band => {
        const width = data.total ? (band.count / data.total) * 100 : 0;
        const unit = band.count === 1 ? "zone" : "zones";
        return `
          <div>
            <div class="mb-1 flex justify-between text-xs font-semibold text-[#252525]">
              <span>${band.name}</span>
              <span>${band.count} ${unit}</span>
            </div>
            <div class="h-3 overflow-hidden rounded-full bg-[#E6F0F7]" role="img" aria-label="${band.count} ${band.name} risk ${unit}">
              <div class="h-full rounded-full transition-all duration-300" style="width:${width}%;background:${band.color}"></div>
            </div>
          </div>
        `;
      }).join("");

      const topZones = data.scored.slice(0, 5);
      document.getElementById("analyticsHotspots").innerHTML = topZones.map(({ cell, score }) => `
        <button type="button" class="btn rounded-xl border border-[#38A9E8]/25 bg-white p-3 text-left hover:bg-[#E6F0F7]" data-analytics-cell="${cell.key}">
          <span class="block font-mono text-[10px] font-bold text-[#554C59]">${escapeHtml(cell.id)}</span>
          <span class="mt-1 block text-xl font-extrabold text-[#252525]">${score}/100</span>
          <span class="text-[10px] font-semibold ${cell.status === "LIVE" ? "text-[#166534]" : "text-[#715E00]"}">${cell.status === "LIVE" ? "Live sensor" : "Neighbor estimate"}</span>
        </button>
      `).join("");
      renderAnalyticsCharts(data, bands, topZones);
      renderOpsCharts(operationsDashboard.getResults());
      document.getElementById("analyticsUpdated").textContent =
        `Source: ${importedDataName || "synthetic demo grid"} · updates with the current grid`;
    }

    function renderAnalyticsCharts(data, bands, topZones) {
      const analyticsView = document.getElementById("viewAnalytics");
      if (analyticsView.classList.contains("hidden")) return;

      const riskCanvas = document.getElementById("analyticsRiskChart");
      const riskFallback = document.getElementById("analyticsRiskFallback");
      const zonesCanvas = document.getElementById("analyticsZonesChart");
      const zonesFallback = document.getElementById("analyticsZonesFallback");
      const bandColors = bands.map(band => band.color);

      if (typeof Chart !== "function") {
        riskCanvas.classList.add("hidden");
        zonesCanvas.classList.add("hidden");
        riskFallback.classList.remove("hidden");
        zonesFallback.classList.remove("hidden");
        riskFallback.innerHTML = bands.map(band => {
          const width = data.total ? (band.count / data.total) * 100 : 0;
          return `<div><div class="mb-1 flex justify-between text-[11px] font-semibold"><span>${escapeHtml(band.name)}</span><span>${band.count}</span></div><div class="h-3 overflow-hidden rounded-full bg-[#E6F0F7]"><div class="h-full rounded-full" style="width:${width}%;background:${band.color}"></div></div></div>`;
        }).join("");
        zonesFallback.innerHTML = topZones.map(({ cell, score }) => {
          const color = score >= alertThreshold ? "#F04452" : score >= alertThreshold - 22 ? "#FFD600" : "#166534";
          return `<div class="grid grid-cols-[90px_1fr_48px] items-center gap-2 text-[10px]"><span class="font-mono font-semibold">${escapeHtml(cell.id)}</span><div class="h-3 overflow-hidden rounded-full bg-[#E6F0F7]"><div class="h-full rounded-full" style="width:${score}%;background:${color}"></div></div><span class="text-right font-bold">${score}/100</span></div>`;
        }).join("");
        return;
      }

      riskCanvas.classList.remove("hidden");
      zonesCanvas.classList.remove("hidden");
      riskFallback.classList.add("hidden");
      zonesFallback.classList.add("hidden");
      analyticsRiskChart = updateDataChart(analyticsRiskChart, riskCanvas, {
        type: "doughnut",
        data: {
          labels: bands.map(band => band.name),
          datasets: [{ data: bands.map(band => band.count), backgroundColor: bandColors, borderColor: "#FFFFFF", borderWidth: 4, hoverOffset: 5 }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: "66%",
          animation: false,
          plugins: {
            legend: { display: false },
            tooltip: { callbacks: { label: context => `${context.label}: ${context.raw} zones` } }
          }
        }
      });

      analyticsZonesChart = updateDataChart(analyticsZonesChart, zonesCanvas, {
        type: "bar",
        data: {
          labels: topZones.map(({ cell }) => cell.id),
          datasets: [{
            label: "Risk score",
            data: topZones.map(({ score }) => score),
            backgroundColor: topZones.map(({ score }) => score >= alertThreshold ? "#F04452" : score >= alertThreshold - 22 ? "#FFD600" : "#166534"),
            borderRadius: 6,
            maxBarThickness: 26
          }]
        },
        options: {
          indexAxis: "y",
          responsive: true,
          maintainAspectRatio: false,
          animation: false,
          scales: {
            x: { min: 0, max: 100, grid: { color: "rgba(56,169,232,0.15)" }, ticks: { stepSize: 20, color: "#554C59", callback: value => `${value}` } },
            y: { grid: { display: false }, ticks: { color: "#252525", font: { family: '"IBM Plex Mono", monospace', size: 10 } } }
          },
          plugins: {
            legend: { display: false },
            tooltip: { callbacks: { label: context => `Risk score: ${context.raw}/100` } }
          }
        },
        plugins: [analyticsThresholdGuide]
      });
    }

    function renderOpsCharts(ops) {
      const { water, rankedSites, transactions } = ops;
      const analyticsView = document.getElementById("viewAnalytics");
      if (!analyticsView || analyticsView.classList.contains("hidden")) return;

      const waterCanvas = document.getElementById("analyticsWaterChart");
      const waterFallback = document.getElementById("analyticsWaterFallback");
      if (typeof Chart === "function") {
        analyticsWaterChart = updateDataChart(analyticsWaterChart, waterCanvas, {
          type: "bar",
          data: {
            labels: water.cisterns.map(c => escapeHtml(c.outpost)),
            datasets: [{
              label: "Hours to shortage",
              data: water.cisterns.map(c => c.hoursToShortage === Infinity ? null : Number(c.hoursToShortage.toFixed(1))),
              backgroundColor: water.cisterns.map(c => c.shortageImminent ? "#F04452" : "#35B96F"),
            }]
          },
          options: {
            responsive: true, maintainAspectRatio: false, animation: false,
            plugins: { legend: { display: false } },
            scales: { y: { beginAtZero: true, title: { display: true, text: "Hours" } } }
          }
        });
        waterCanvas.classList.remove("hidden");
        waterFallback.classList.add("hidden");
      } else {
        waterCanvas.classList.add("hidden");
        waterFallback.classList.remove("hidden");
        waterFallback.innerHTML = water.cisterns.map(c => `<div class="mb-1 flex justify-between text-[10px]"><span>${escapeHtml(c.outpost)}</span><span>${c.hoursToShortage === Infinity ? "\u221e" : c.hoursToShortage.toFixed(1)} h</span></div>`).join("");
      }

      const spiceCanvas = document.getElementById("analyticsSpiceChart");
      const spiceFallback = document.getElementById("analyticsSpiceFallback");
      if (typeof Chart === "function") {
        analyticsSpiceChart = updateDataChart(analyticsSpiceChart, spiceCanvas, {
          type: "bar",
          data: {
            labels: rankedSites.map(s => escapeHtml(s.id)),
            datasets: [{
              label: "Yield",
              data: rankedSites.map(s => s.spice_yield),
              backgroundColor: rankedSites.map(s => {
                if (s.risk_score >= ops.data.alertThreshold) return "#F04452";
                if (ops.harvestPlan.target?.id === s.id) return "#166534";
                return "#FFD600";
              }),
            }]
          },
          options: {
            responsive: true, maintainAspectRatio: false, animation: false,
            plugins: { legend: { display: false } },
            scales: { y: { beginAtZero: true, title: { display: true, text: "Yield" } } }
          }
        });
        spiceCanvas.classList.remove("hidden");
        spiceFallback.classList.add("hidden");
      } else {
        spiceCanvas.classList.add("hidden");
        spiceFallback.classList.remove("hidden");
        spiceFallback.innerHTML = rankedSites.map(s => `<div class="mb-1 flex justify-between text-[10px]"><span>${escapeHtml(s.id)}</span><span>${s.spice_yield}</span></div>`).join("");
      }

      const fraudCanvas = document.getElementById("analyticsFraudChart");
      const fraudFallback = document.getElementById("analyticsFraudFallback");
      const flagged = transactions.filter(t => t.flagged).length;
      const clear = transactions.length - flagged;
      if (typeof Chart === "function") {
        analyticsFraudChart = updateDataChart(analyticsFraudChart, fraudCanvas, {
          type: "doughnut",
          data: {
            labels: ["Flagged", "Clear"],
            datasets: [{ data: [flagged, clear], backgroundColor: ["#C84B11", "#166534"], borderColor: "#FFFFFF", borderWidth: 4 }]
          },
          options: { responsive: true, maintainAspectRatio: false, animation: false, plugins: { legend: { display: false } } }
        });
        fraudCanvas.classList.remove("hidden");
        fraudFallback.classList.add("hidden");
      } else {
        fraudCanvas.classList.add("hidden");
        fraudFallback.classList.remove("hidden");
        fraudFallback.innerHTML = `<div class="mb-1 flex justify-between text-[10px]"><span>Flagged</span><span>${flagged}</span></div><div class="mb-1 flex justify-between text-[10px]"><span>Clear</span><span>${clear}</span></div>`;
      }
    }

    function updateDataChart(chart, canvas, config) {
      if (!chart) return new Chart(canvas.getContext("2d"), config);
      chart.data = config.data;
      chart.options = config.options;
      chart.update("none");
      return chart;
    }

    function renderAlertSeverityChart() {
      const categories = [
        { name: "Critical", severity: "CRITICAL", color: "#F04452" },
        { name: "Warning", severity: "WARN", color: "#FFD600" },
        { name: "Filtered", severity: "FILTERED", color: "#38A9E8" },
        { name: "Info", severity: "INFO", color: "#166534" }
      ];
      const counts = categories.map(category => logs.filter(item => item.severity === category.severity).length);
      document.getElementById("alertSeverityLegend").innerHTML = categories.map((category, index) => `
        <div class="flex items-center gap-2 rounded-lg bg-[#FAF7F1] px-2.5 py-2">
          <span class="h-2.5 w-2.5 shrink-0 rounded-full" style="background:${category.color}"></span>
          <span class="flex-1">${category.name}</span><strong>${counts[index]}</strong>
        </div>
      `).join("");
      if (document.getElementById("viewAlerts").classList.contains("hidden")) return;

      const canvas = document.getElementById("alertSeverityChart");
      const fallback = document.getElementById("alertSeverityFallback");
      const total = counts.reduce((sum, count) => sum + count, 0);
      if (!total) {
        canvas.classList.add("hidden");
        fallback.classList.remove("hidden");
        fallback.innerHTML = '<p class="pt-12 text-center text-xs text-[#554C59]">Run a scenario to populate the event chart.</p>';
        return;
      }
      if (typeof Chart !== "function") {
        canvas.classList.add("hidden");
        fallback.classList.remove("hidden");
        fallback.innerHTML = categories.map((category, index) => {
          const width = (counts[index] / total) * 100;
          return `<div><div class="mb-1 flex justify-between text-[11px] font-semibold"><span>${category.name}</span><span>${counts[index]}</span></div><div class="h-3 overflow-hidden rounded-full bg-[#E6F0F7]"><div class="h-full rounded-full" style="width:${width}%;background:${category.color}"></div></div></div>`;
        }).join("");
        return;
      }
      canvas.classList.remove("hidden");
      fallback.classList.add("hidden");
      alertSeverityChart = updateDataChart(alertSeverityChart, canvas, {
        type: "doughnut",
        data: {
          labels: categories.map(category => category.name),
          datasets: [{ data: counts, backgroundColor: categories.map(category => category.color), borderColor: "#FFFFFF", borderWidth: 4, hoverOffset: 5 }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: "62%",
          animation: false,
          plugins: {
            legend: { display: false },
            tooltip: { callbacks: { label: context => `${context.label}: ${context.raw} events` } }
          }
        }
      });
    }

    function exportAnalyticsSnapshot() {
      const data = getAnalyticsData();
      const snapshot = {
        generated_at: new Date().toISOString(),
        data_source: importedDataName || "synthetic demo grid",
        score_notice: "Relative heuristic scores; not calibrated probabilities or real-world warnings.",
        zones: data.total,
        mean_risk_score: data.mean,
        alert_threshold: alertThreshold,
        zones_by_band: { low: data.low, watch: data.watch, high: data.high },
        sensor_coverage: { live: data.liveSensors, estimated: data.total - data.liveSensors },
        risk_weighted_route: { peak_score: data.routeRisk, hops: data.routeHops },
        top_zones: data.scored.slice(0, 5).map(({ cell, score }) => ({
          cell_id: cell.id, column: cell.c, row: cell.r, risk_score: score, sensor_status: cell.status
        }))
      };
      const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "dunewatch-risk-snapshot.json";
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 0);
      showToast("Downloaded the current risk snapshot.", "teal");
    }

    function showToast(msg, tone = "teal") {
      const wrap = document.getElementById("toastWrap");
      const styles = {
        orange: { bar: "border-l-[#C84B11] bg-[#FDF0EA]", text: "text-[#7A2E0B]", icon: "!", iconBg: "bg-[#C84B11]" },
        amber:  { bar: "border-l-[#B45309] bg-[#FFFBEB]", text: "text-[#78350F]", icon: "!", iconBg: "bg-[#B45309]" },
        teal:   { bar: "border-l-[#0A5C5E] bg-[#ECF7F5]", text: "text-[#134E4A]", icon: "i", iconBg: "bg-[#0A5C5E]" },
      };
      const style = styles[tone] || styles.teal;
      const el = document.createElement("div");
      el.className = `toast-enter pointer-events-auto flex items-start gap-3 rounded-xl border border-[#D6D3D1] border-l-4 ${style.bar} px-4 py-3 text-sm font-semibold shadow-lg`;
      el.setAttribute("role", "status");
      el.setAttribute("aria-live", "polite");
      el.innerHTML = `<span class="mt-0.5 inline-flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full ${style.iconBg} text-[11px] font-bold text-white">${style.icon}</span><span class="min-w-0 flex-1 ${style.text}"></span><button type="button" class="ml-1 flex-shrink-0 rounded p-0.5 text-[#6B7280] hover:bg-black/5 hover:text-[#111827]" aria-label="Dismiss notification"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button>`;
      el.querySelector("span:nth-child(2)").textContent = msg;
      const close = () => { if (el.isConnected) el.remove(); };
      el.querySelector("button").addEventListener("click", close);
      wrap.appendChild(el);
      setTimeout(close, 4200);
    }

    // =========================================================================
    // MAP RENDERER ADAPTER
    // =========================================================================
    function updateMapLegend() {
      mapRenderer.updateMapLegend();
    }

    function drawMap() {
      mapRenderer.drawMap();
    }

    // =========================================================================
    // UI SYNC
    // =========================================================================
    function renderThreatWatchlist() {
      const rankedCells = Object.values(cells)
        .map(cell => ({ cell, score: activityIndex(cell) }))
        .sort((a, b) => b.score - a.score || Number(b.cell.status === "LIVE") - Number(a.cell.status === "LIVE"));
      const watched = rankedCells.filter(item => item.score >= sandwormThreshold).length;
      const summary = document.getElementById("watchlistSummary");
      summary.textContent = `${watched} zone${watched === 1 ? "" : "s"} above activity score ${sandwormThreshold}`;

      document.getElementById("threatWatchlist").innerHTML = rankedCells.slice(0, 5).map(({ cell, score }) => {
        const isWatch = score >= sandwormThreshold;
        const isSelected = cell.key === selectedKey;
        const tone = isWatch
          ? "border-[#C84B11]/40 bg-[#FDF0EA]"
          : "border-[#DFDBD2] bg-white";
        const state = cell.status === "INTERPOLATED" ? "ESTIMATED" : isWatch ? "WATCH" : "MONITOR";
        return `
          <button type="button" data-cell-key="${cell.key}" aria-pressed="${isSelected}"
            class="btn rounded-xl border p-3 text-left ${tone} ${isSelected ? "ring-2 ring-[#0A5C5E]" : ""}">
            <span class="flex items-center justify-between gap-2">
              <span class="font-mono text-[11px] font-bold text-[#0B1E21]">${cell.id}</span>
              <span class="text-[9px] font-extrabold uppercase ${isWatch ? "text-[#C84B11]" : "text-[#415457]"}">${state}</span>
            </span>
            <span class="mt-2 block text-lg font-extrabold text-[#0B1E21]">${score}/100 <span class="text-[10px] font-semibold text-[#415457]">activity score</span></span>
            <span class="mt-0.5 block text-[10px] text-[#415457]">Risk score ${effectiveRisk(cell)}/100 · ${cell.status === "LIVE" ? "live sensors" : "neighbor estimate"}</span>
          </button>
        `;
      }).join("");
    }

    function renderKPIsAndInspector() {
      const all = Object.values(cells);
      let peakCell = all[0];
      let peakRisk = effectiveRisk(all[0]);
      let highCount = 0;
      let liveCount = 0;
      for (const c of all) {
        const er = effectiveRisk(c);
        if (er > peakRisk || (er === peakRisk && peakCell.status !== "LIVE" && c.status === "LIVE")) {
          peakRisk = er;
          peakCell = c;
        }
        if (er >= alertThreshold) highCount++;
        if (c.status === "LIVE") liveCount++;
      }

      document.getElementById("kpiPeakRisk").textContent = `${peakRisk}/100`;
      document.getElementById("kpiPeakCell").textContent = peakCell.id;
      const pkSt = document.getElementById("kpiPeakStatus");
      if (peakRisk >= alertThreshold) {
        pkSt.textContent = "HIGH · Score meets alert threshold";
        pkSt.className = "mt-0.5 text-[11px] font-bold text-[#C84B11]";
      } else if (peakRisk >= alertThreshold - 22) {
        pkSt.textContent = "WATCH · Elevated tremors";
        pkSt.className = "mt-0.5 text-[11px] font-semibold text-[#B57B1B]";
      } else {
        pkSt.textContent = "Nominal · No breach";
        pkSt.className = "mt-0.5 text-[11px] font-semibold text-[#0A5C5E]";
      }

      document.getElementById("kpiHighCount").textContent = `${highCount}`;
      document.getElementById("kpiThreshLabel").textContent = `≥ ${alertThreshold} score`;

      const safeExp = pathExposure(safePath);
      const directExp = pathExposure(directPath);
      document.getElementById("kpiRouteRisk").textContent = `${safeExp}/100`;
      document.getElementById("kpiRouteRisk").className = `text-2xl font-extrabold ${safeExp >= alertThreshold ? "text-[#C84B11]" : "text-[#0A5C5E]"}`;
      document.getElementById("kpiRouteDist").textContent = `${safePath.length - 1} hops`;

      const delta = directExp - safeExp;
      const cmpPill = document.getElementById("routeComparePill");
      if (cmpPill) {
        cmpPill.innerHTML = `Direct: <span class="font-bold text-[#C84B11]">${directExp}/100</span> vs Safe: <span class="font-bold text-[#0A5C5E]">${safeExp}/100</span>`;
      }
      const deltaEl = document.getElementById("kpiRouteDelta");
      if (delta > 3) {
        deltaEl.textContent = `Avoids ${delta} score points vs. direct`;
        deltaEl.className = "mt-0.5 text-[11px] font-bold text-[#0A5C5E]";
      } else if (safeExp >= alertThreshold) {
        deltaEl.textContent = `Increase λ to detour danger`;
        deltaEl.className = "mt-0.5 text-[11px] font-bold text-[#C84B11]";
      } else {
        deltaEl.textContent = `Optimal corridor active`;
        deltaEl.className = "mt-0.5 text-[11px] font-medium text-[#415457]";
      }

      document.getElementById("kpiFilterState").textContent = `${liveCount}/${all.length}`;
      const ib = document.getElementById("kpiInterpBadge");
      if (liveCount < all.length) {
        ib.textContent = `${all.length - liveCount} H3 FILL`;
        ib.className = "rounded-full bg-[#FDF6E6] px-2 py-0.5 text-[10px] font-bold text-[#B57B1B]";
      } else {
        ib.textContent = "LIVE";
        ib.className = "rounded-full bg-[#E8F4F3] px-2 py-0.5 text-[10px] font-bold text-[#0A5C5E]";
      }
      document.getElementById("kpiFilterSub").textContent = `${falseAlarmsBlocked} wind false alarm${falseAlarmsBlocked === 1 ? "" : "s"} blocked`;

      // Map warning overlay
      const banner = document.getElementById("mapOverlayBanner");
      if (highCount > 0) {
        banner.classList.remove("hidden");
        banner.textContent = `⚠ ${highCount} high-risk zone${highCount > 1 ? "s" : ""} · Review the risk-weighted route`;
      } else {
        banner.classList.add("hidden");
      }

      // Inspector
      const sc = cells[selectedKey];
      document.getElementById("inspCellId").textContent = sc.id;
      document.getElementById("inspCoords").textContent = `Grid (col ${sc.c}, row ${sc.r}) · Sensor: ${sc.status === "LIVE" ? "Live" : "Interpolated"}`;
      const scEff = effectiveRisk(sc);
      document.getElementById("inspScore").textContent = `${scEff}/100`;
      document.getElementById("inspActivity").textContent = `${activityIndex(sc)}/100`;
      const quality = evidenceQuality(sc);
      document.getElementById("inspConfidence").textContent = `Evidence quality: ${quality}/100 · ${sc.status === "LIVE" ? "live sensor evidence" : "neighbor-estimated sensors"}`;

      const bar = document.getElementById("inspScoreBar");
      bar.style.width = `${scEff}%`;
      const badge = document.getElementById("inspBadge");
      const act = document.getElementById("inspAction");
      const tTint = document.getElementById("inspTerrainTint");
      const tLbl  = document.getElementById("inspTerrainLabel");
      if (scEff >= alertThreshold) {
        bar.style.background = "#F04452";
        if (tTint) tTint.className = "absolute inset-0 bg-[#C84B11]/35 transition-colors duration-300";
        if (tLbl) tLbl.textContent = "BREACH ANOMALY";
        badge.textContent = "HIGH";
        badge.className = "rounded-full bg-[#FDF0EA] px-2.5 py-1 text-[11px] font-extrabold text-[#C84B11]";
        act.textContent = "Recommended: Reroute East via Ridge B";
        act.className = "mt-2 text-xs font-bold text-[#C84B11]";
      } else if (scEff >= alertThreshold - 22) {
        bar.style.background = "#FFD600";
        if (tTint) tTint.className = "absolute inset-0 bg-[#C68B2C]/28 transition-colors duration-300";
        if (tLbl) tLbl.textContent = "ELEVATED TREMOR";
        badge.textContent = "WATCH";
        badge.className = "rounded-full bg-[#FDF6E6] px-2.5 py-1 text-[11px] font-extrabold text-[#B57B1B]";
        act.textContent = "Recommended: Reduce convoy speed, monitor";
        act.className = "mt-2 text-xs font-semibold text-[#B57B1B]";
      } else {
        bar.style.background = "#166534";
        if (tTint) tTint.className = "absolute inset-0 bg-[#0A5C5E]/15 transition-colors duration-300";
        if (tLbl) tLbl.textContent = "CALM RIPPLES";
        badge.textContent = "LOW";
        badge.className = "rounded-full bg-[#E8F4F3] px-2.5 py-1 text-[11px] font-extrabold text-[#0A5C5E]";
        act.textContent = "Recommended: Standard corridor speed";
        act.className = "mt-2 text-xs font-semibold text-[#0A5C5E]";
      }

      document.getElementById("inspTremor").textContent = `+${sc.tremor.toFixed(1)}σ`;
      document.getElementById("inspWind").textContent = `${sc.wind} km/h`;
      document.getElementById("inspTemp").textContent = `${sc.temp}°C`;
      document.getElementById("inspHist").textContent = sc.hist.toFixed(2);

      const sigTag = document.getElementById("inspSignalTag");
      if (sc.status === "INTERPOLATED") {
        sigTag.textContent = "H3 Neighbor Fill";
        sigTag.className = "rounded bg-[#FDF6E6] px-1.5 py-0.5 text-[10px] font-bold text-[#B57B1B]";
      } else if (sc.windBlocked) {
        sigTag.textContent = "Wind Spike Blocked";
        sigTag.className = "rounded bg-[#FDF6E6] px-1.5 py-0.5 text-[10px] font-bold text-[#B57B1B]";
      } else {
        sigTag.textContent = "Verified Signal";
        sigTag.className = "rounded bg-[#E8F4F3] px-1.5 py-0.5 text-[10px] font-bold text-[#0A5C5E]";
      }

      // Score contribution bars
      const rows = [
        { label: "Sub-surface tremor", val: sc.shap.tremor, max: 52, color: "#F04452" },
        { label: "Historical breach density", val: sc.shap.hist, max: 24, color: "#FFD600" },
        { label: "Ground temp anomaly", val: sc.shap.temp, max: 12, color: "#38A9E8" },
        { label: "Low soil moisture", val: sc.shap.moisture, max: 8, color: "#166534" },
        { label: "Surface wind (filtered)", val: sc.shap.wind, max: 8, color: "#FF6FAE" },
      ];
      document.getElementById("shapBars").innerHTML = rows.map(r => {
        const pct = Math.max(4, Math.min(100, Math.round((r.val / r.max) * 100)));
        return `
          <div>
            <div class="flex justify-between text-[11px]">
              <span class="text-[#415457]">${r.label}</span>
              <span class="font-mono font-bold text-[#0B1E21]">+${r.val} pts</span>
            </div>
            <div class="mt-0.5 h-1.5 w-full overflow-hidden rounded-full bg-[#EFECE5]">
              <div class="h-full rounded-full transition-all duration-300" style="width:${pct}%; background:${r.color}"></div>
            </div>
          </div>
        `;
      }).join("");
      renderThreatWatchlist();
      renderAnalytics();
      scheduleStatePersistence();
    }

    function setLiveSummary(prefix, body, tone = "teal") {
      const bar = document.getElementById("liveSummaryBar");
      const tones = {
        teal:   { wrap: "border-l-[#0A5C5E] border-t-[#D7EDEA] bg-[#ECF7F5]", iconBg: "bg-[#0A5C5E]", strong: "text-[#0A5C5E]" },
        amber:  { wrap: "border-l-[#B45309] border-t-[#FDE68A] bg-[#FFFBEB]", iconBg: "bg-[#B45309]", strong: "text-[#92400E]" },
        orange: { wrap: "border-l-[#C84B11] border-t-[#FED7AA] bg-[#FFF7ED]", iconBg: "bg-[#C84B11]", strong: "text-[#9A3412]" },
      };
      const t = tones[tone] || tones.teal;
      bar.className = `flex items-start gap-3 border-l-4 border-t px-4 py-3 text-sm font-medium text-[#1F2937] ${t.wrap}`;
      bar.innerHTML = `<span class="mt-0.5 inline-flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full ${t.iconBg} text-[11px] font-bold text-white">i</span><p class="min-w-0 flex-1"><strong class="${t.strong}"></strong> </p>`;
      bar.querySelector("strong").textContent = prefix;
      bar.querySelector("p").append(document.createTextNode(body));
    }

    function updateScenarioPill(label, tone = "teal") {
      const pill = document.getElementById("scenarioPill");
      const tones = {
        teal:   "border-[#0A5C5E]/25 bg-[#D9EEEC] text-[#0A5C5E]",
        amber:  "border-[#B45309]/30 bg-[#FEF3C7] text-[#92400E]",
        orange: "border-[#C84B11]/30 bg-[#FED7AA] text-[#9A3412]",
      };
      pill.className = `rounded-full border px-3 py-1.5 text-xs font-bold tracking-wide ${tones[tone] || tones.teal}`;
      pill.textContent = label;
    }

    // =========================================================================
    // CHART.JS SIGNAL FILTER WAVEFORM
    // =========================================================================
    function drawFallbackChart() {
      const canvas = document.getElementById("signalChart");
      const rect = canvas.parentElement.getBoundingClientRect();
      if (rect.width < 20 || rect.height < 20) return;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      const ctx = canvas.getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, rect.width, rect.height);

      const plot = { left: 34, right: rect.width - 12, top: 26, bottom: rect.height - 26 };
      const y = value => plot.bottom - (Math.max(0, Math.min(4.5, value)) / 4.5) * (plot.bottom - plot.top);
      ctx.font = '16px "DM Sans", sans-serif';
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.strokeStyle = "rgba(56,169,232,0.2)";
      ctx.fillStyle = "#554C59";
      for (let value = 0; value <= 4; value++) {
        const py = y(value);
        ctx.beginPath();
        ctx.moveTo(plot.left, py);
        ctx.lineTo(plot.right, py);
        ctx.stroke();
        ctx.fillText(String(value), plot.left - 7, py);
      }

      const drawSeries = (values, color, dash = []) => {
        ctx.beginPath();
        values.forEach((value, index) => {
          const x = plot.left + (index / Math.max(1, values.length - 1)) * (plot.right - plot.left);
          if (index === 0) ctx.moveTo(x, y(value));
          else ctx.lineTo(x, y(value));
        });
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.setLineDash(dash);
        ctx.stroke();
        ctx.setLineDash([]);
      };
      drawSeries(rawSeries, "#FFD600", [4, 3]);
      drawSeries(filtSeries, filtSeries.at(-1) >= 2.6 ? "#F04452" : "#166534");

      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillStyle = "#554C59";
      ctx.fillText("— Raw Sensor (σ)", plot.left, 5);
      ctx.fillStyle = filtSeries[filtSeries.length - 1] >= 2.6 ? "#F04452" : "#166534";
      ctx.fillText("— Filtered Deep-Band (σ)", plot.left + 118, 5);
    }

    function initChart() {
      for (let i = 0; i < MAX_PTS; i++) {
        waveLabels.push(`-${(MAX_PTS - i) * 2}s`);
        rawSeries.push(Number((0.9 + Math.sin(i * 0.4) * 0.25).toFixed(2)));
        filtSeries.push(Number((0.8 + Math.sin(i * 0.4) * 0.15).toFixed(2)));
      }
      if (typeof Chart !== "function") {
        drawFallbackChart();
        return;
      }
      Chart.defaults.font.family = '"DM Sans", sans-serif';
      const ctx = document.getElementById("signalChart").getContext("2d");
      signalChart = new Chart(ctx, {
        type: "line",
        data: {
          labels: waveLabels,
          datasets: [
            {
              label: "Raw Sensor (σ)",
              data: rawSeries,
              borderColor: "#FFD600",
              backgroundColor: "rgba(255,214,0,0.18)",
              borderWidth: 2,
              borderDash: [4, 3],
              pointRadius: 0,
              tension: 0.35
            },
            {
              label: "Filtered Deep-Band (σ)",
              data: filtSeries,
              borderColor: "#166534",
              backgroundColor: "rgba(22,101,52,0.16)",
              fill: true,
              borderWidth: 2.5,
              pointRadius: 0,
              tension: 0.35
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          animation: false,
          interaction: { mode: "index", intersect: false },
          scales: {
            y: { min: 0, max: 4.5, grid: { color: "rgba(56,169,232,0.2)" }, ticks: { font: { size: 13 }, color: "#554C59" } },
            x: { grid: { display: false }, ticks: { maxTicksLimit: 7, font: { size: 13 }, color: "#554C59" } }
          },
          plugins: {
            legend: { labels: { boxWidth: 14, font: { size: 13, weight: "600" }, color: "#252525" } }
          }
        }
      });
    }

    function pushWavePoint(rawVal, filtVal) {
      tickCount++;
      waveLabels.shift();
      waveLabels.push(`+${tickCount * 2}s`);
      rawSeries.shift();
      rawSeries.push(Number(rawVal.toFixed(2)));
      filtSeries.shift();
      filtSeries.push(Number(filtVal.toFixed(2)));
      if (signalChart) {
        signalChart.data.datasets[1].borderColor = filtVal >= 2.6 ? "#F04452" : "#166534";
        signalChart.data.datasets[1].backgroundColor = filtVal >= 2.6 ? "rgba(240,68,82,0.14)" : "rgba(22,101,52,0.14)";
        signalChart.update("none");
      } else {
        drawFallbackChart();
      }
    }

    function stepTelemetry() {
      const sel = cells[selectedKey];
      const jitter = (Math.random() - 0.5) * 0.22;
      let raw = sel.rawSpike + jitter;
      let filt = sel.tremor + jitter * 0.5;
      if (scenarioMode === "WIND") {
        raw = 3.2 + Math.random() * 0.7;
        filt = Math.min(1.2, sel.tremor + (Math.random() - 0.5) * 0.12);
      }
      pushWavePoint(Math.max(0.2, raw), Math.max(0.2, filt));
    }

    function prepareScenarioState(mode) {
      cells = cloneCellMap(baselineCells);
      scenarioMode = mode;
      activeEventTargets.clear();
      forecastMin = CONFIG.controls.forecastMin.min;
      if (forecastTimer) {
        clearInterval(forecastTimer);
        forecastTimer = null;
      }
      document.getElementById("btnPlayForecast").textContent = "▶ Play Forecast";
      document.getElementById("sliderForecast").value = String(CONFIG.controls.forecastMin.min);
      document.getElementById("valForecast").textContent = "NOW (+0 min)";
      falseAlarmsBlocked = 0;
      recomputeAllRisks();
      updateDataSourceStatus("scenario overlay active");
    }

    // =========================================================================
    // TRIGGER SANDWORM ALERT
    // =========================================================================
    function triggerSandworm(targetKey = HOT_KEY) {
      prepareScenarioState("SANDWORM");
      activeEventTargets.add(targetKey);
      selectedKey = targetKey;
      const c = cells[targetKey];
      c.status = "LIVE";
      c.windBlocked = false;
      c.tremor = Math.max(c.tremor, 3.8);
      c.rawSpike = rawSpikeForTremor(c.tremor);
      recomputeAllRisks();
      c.sandworm = "ACTIVE";
      c.sandwormProb = activityIndex(c);
      pushWavePoint(Math.max(0.2, c.rawSpike), c.tremor);
      updateDataSourceStatus("scenario overlay active");
      document.getElementById("filterVerdict").textContent = "SIMULATED SANDWORM SIGNAL";
      document.getElementById("filterVerdict").className = "rounded-full bg-[#FDF0EA] px-2.5 py-0.5 text-[10px] font-bold text-[#C84B11]";
      updateScenarioPill("SIMULATED SANDWORM ALERT", "orange");
      setLiveSummary("Simulated Sandworm Alert:", `Deep sandworm tremors (+${c.tremor.toFixed(1)}σ) detected in ${c.id} (risk score ${c.risk}/100). The demo route recalculated around the high-score zone.`, "orange");
      addLog("CRITICAL", `Sandworm scenario: +${c.tremor.toFixed(1)}σ in ${c.id} (risk score ${c.risk}/100). Demo route recalculated via Ridge B.`);
      playTone(680, 0.18, "sawtooth"); setTimeout(() => playTone(440, 0.22, "sawtooth"), 150);
      showToast(`Sandworm scenario flagged ${c.id}; demo route recalculated.`, "orange");
      renderKPIsAndInspector();
      drawMap();
    }


    // =========================================================================
    // DEMO SCENARIO ACTIONS
    // =========================================================================
    function triggerSpike(targetKey = HOT_KEY) {
      prepareScenarioState("SPIKE");
      activeEventTargets.add(targetKey);
      const c = cells[targetKey];
      c.status = "LIVE";
      c.windBlocked = false;
      c.tremor = 3.4;
      c.rawSpike = 3.6;
      c.temp = 48;
      c.hist = 0.78;
      selectedKey = targetKey;
      recomputeAllRisks();
      pushWavePoint(c.rawSpike, c.tremor);
      updateDataSourceStatus("scenario overlay active");
      document.getElementById("filterVerdict").textContent = "SIMULATED TREMOR SIGNAL";
      document.getElementById("filterVerdict").className = "rounded-full bg-[#FDF0EA] px-2.5 py-0.5 text-[10px] font-bold text-[#C84B11]";
      updateScenarioPill("SIMULATED TREMOR ALERT", "orange");
      setLiveSummary("Simulated Tremor Alert:", `Deep tremor (+${c.tremor.toFixed(1)}σ) detected in ${c.id} (risk score ${c.risk}/100). The demo route recalculated around the high-score zone.`, "orange");
      addLog("CRITICAL", `Tremor scenario: +${c.tremor.toFixed(1)}σ in ${c.id} (risk score ${c.risk}/100). Demo route recalculated via Ridge B.`);
      playTone(680, 0.18, "sawtooth"); setTimeout(() => playTone(440, 0.22, "sawtooth"), 150);
      showToast(`Tremor scenario flagged ${c.id}; demo route recalculated.`, "orange");
      renderKPIsAndInspector();
      drawMap();
    }

    function triggerWindTest() {
      prepareScenarioState("WIND");
      const c = cells[selectedKey];
      c.status = "LIVE";
      c.wind = 68;
      c.rawSpike = 3.5;
      c.windBlocked = true;
      c.tremor = Math.min(c.tremor, 1.05);
      falseAlarmsBlocked++;
      recomputeAllRisks();
      pushWavePoint(3.55, 0.92);
      updateDataSourceStatus("scenario overlay active");
      document.getElementById("filterVerdict").textContent = "WIND SPIKE REJECTED";
      document.getElementById("filterVerdict").className = "rounded-full bg-[#FDF6E6] px-2.5 py-0.5 text-[10px] font-bold text-[#B57B1B]";
      updateScenarioPill("WIND FALSE ALARM BLOCKED", "amber");
      setLiveSummary("False Alarm Ignored:", `Strong 68 km/h surface wind spiked the raw sensor in ${c.id}, but no deep tremor was found. Convoy stayed on the fastest route.`, "amber");
      addLog("FILTERED", `Raw gust spike (68 km/h) on ${c.id} blocked by deep-band filter — 0 false alarm triggered.`);
      playTone(520, 0.12, "triangle");
      showToast("Wind spike rejected — convoy stays on optimal route.", "amber");
      renderKPIsAndInspector();
      drawMap();
    }

    function triggerDropout() {
      prepareScenarioState("DROPOUT");
      const liveCount = Object.values(cells).filter(cell => cell.status === "LIVE").length;
      const outageLimit = Math.min(2, Math.max(0, liveCount - 1));
      const outageKeys = ["2,2", "4,3"]
        .filter(key => cells[key].status === "LIVE")
        .slice(0, outageLimit);
      const additionalKeys = Object.values(cells)
        .filter(cell => cell.status === "LIVE" && !outageKeys.includes(cell.key))
        .sort((a, b) => effectiveRisk(b) - effectiveRisk(a))
        .slice(0, outageLimit - outageKeys.length)
        .map(cell => cell.key);
      outageKeys.push(...additionalKeys);
      if (outageKeys.length === 0) {
        scenarioMode = importedDataName ? "CSV_IMPORT" : "BASELINE";
        updateDataSourceStatus("outage needs at least two live sensors");
        document.getElementById("filterVerdict").textContent = "OUTAGE NOT RUN";
        document.getElementById("filterVerdict").className = "rounded-full bg-[#FDF6E6] px-2.5 py-0.5 text-[10px] font-bold text-[#B57B1B]";
        updateScenarioPill("OUTAGE NEEDS 2 SENSORS", "amber");
        setLiveSummary("Outage Not Run:", "At least two live sensors are needed to demonstrate neighbor interpolation.", "amber");
        addLog("WARN", "Dust outage was not applied because fewer than two live sensors were available.");
        showToast("Keep at least two live sensors to demonstrate interpolation.", "amber");
        renderKPIsAndInspector();
        drawMap();
        return;
      }
      for (const key of outageKeys) cells[key].status = "INTERPOLATED";
      selectedKey = outageKeys[0];
      recomputeAllRisks();
      updateDataSourceStatus("scenario overlay active");
      document.getElementById("filterVerdict").textContent = "H3 INTERPOLATION ACTIVE";
      document.getElementById("filterVerdict").className = "rounded-full bg-[#FDF6E6] px-2.5 py-0.5 text-[10px] font-bold text-[#B57B1B]";
      updateScenarioPill("DUST OUTAGE · AUTO-FILLED", "amber");
      const dropped = outageKeys.length;
      const droppedIds = outageKeys.map(key => cells[key].id).join(", ");
      setLiveSummary("Dust Storm Backup:", `${dropped} sensor${dropped === 1 ? "" : "s"} lost signal (${droppedIds}). Risk scores were estimated from nearby live zones.`, "amber");
      addLog("WARN", `Dust storm dropped ${dropped} sensor${dropped === 1 ? "" : "s"} (${droppedIds}). Scores filled via H3 neighbors.`);
      playTone(360, 0.16, "square");
      showToast(`${dropped} node${dropped === 1 ? "" : "s"} offline — H3 neighbor interpolation active.`, "amber");
      renderKPIsAndInspector();
      drawMap();
    }

    function resetAll() {
      try {
        clearPersistedState(window.localStorage);
      } catch (error) {
        reportPersistenceError(error);
      }
      scenarioMode = CONFIG.defaults.scenarioMode;
      selectedKey = HOT_KEY;
      START_KEY = CONFIG.defaults.startKey;
      GOAL_KEY = CONFIG.defaults.goalKey;
      lambdaWeight = CONFIG.defaults.lambdaWeight;
      alertThreshold = CONFIG.defaults.alertThreshold;
      falseAlarmsBlocked = 0;
      convoyProgress = 0;
      forecastMin = CONFIG.controls.forecastMin.min;
      sandwormThreshold = CONFIG.defaults.sandwormThreshold;
      mapLayer = "risk";
      activeEventTargets.clear();
      if (forecastTimer) { clearInterval(forecastTimer); forecastTimer = null; }
      const bp = document.getElementById("btnPlayForecast");
      if (bp) bp.textContent = "▶ Play Forecast";
      const sf = document.getElementById("sliderForecast");
      if (sf) sf.value = String(CONFIG.controls.forecastMin.min);
      const vf = document.getElementById("valForecast");
      if (vf) vf.textContent = "NOW (+0 min)";
      const sw = document.getElementById("sliderSandworm");
      if (sw) sw.value = String(CONFIG.defaults.sandwormThreshold);
      const vw = document.getElementById("valSandworm");
      if (vw) vw.textContent = String(CONFIG.defaults.sandwormThreshold);
      document.getElementById("csvImportStatus").textContent = "Demo dataset active";
      document.getElementById("sliderLambda").value = String(CONFIG.defaults.lambdaWeight);
      document.getElementById("valLambda").textContent = `Balanced (${CONFIG.defaults.lambdaWeight.toFixed(1)})`;
      document.getElementById("sliderThresh").value = String(CONFIG.defaults.alertThreshold);
      document.getElementById("valThresh").textContent = String(CONFIG.defaults.alertThreshold);
      document.getElementById("mapLayer").value = "risk";
      updateMapLegend();
      mapMode = "INSPECT";
      logs = [];
      logSequence = 0;
      const mi = document.getElementById("modeInspect");
      const ms = document.getElementById("modeStart");
      const mg = document.getElementById("modeGoal");
      if (mi && ms && mg) {
        mi.className = "btn rounded-md bg-[#0B1E21] px-2 py-1 text-white";
        ms.className = "btn rounded-md px-2 py-1 text-[#415457] hover:bg-white";
        mg.className = "btn rounded-md px-2 py-1 text-[#415457] hover:bg-white";
      }
      importedDataName = "";
      initCells();
      operationsDashboard.reset();
      updateDataSourceStatus();
      document.getElementById("filterVerdict").textContent = "CLEAN SIGNAL";
      document.getElementById("filterVerdict").className = "rounded-full bg-[#E8F4F3] px-2.5 py-0.5 text-[10px] font-bold text-[#0A5C5E]";
      updateScenarioPill("BASELINE PATROL", "teal");
      setLiveSummary("Demo Status:", "All 42 simulated zones are reporting normally. The risk-weighted route currently runs from Alpha to Ridge B.", "teal");
      pushWavePoint(1.0, 0.85);
      addLog("INFO", "Session reset to demo defaults.");
      showToast("Demo defaults restored; saved data and alerts were cleared.", "teal");
      renderKPIsAndInspector();
      drawMap();
    }

    async function importSensorFile(file) {
      if (file.size === 0) throw new Error("The selected CSV file is empty.");
      if (file.size > CONFIG.csv.maxBytes) throw new Error("CSV files must be 1 MB or smaller.");

      const records = parseSensorCsv(await file.text());
      const imported = new Map(records.map(record => [record.key, record]));
      initCells();
      for (const cell of Object.values(cells)) {
        const record = imported.get(cell.key);
        if (!record) {
          cell.status = "INTERPOLATED";
          continue;
        }
        cell.status = record.status;
        cell.tremor = record.tremor;
        cell.rawSpike = record.tremor;
        cell.wind = record.wind;
        cell.temp = record.temp;
        cell.moisture = record.moisture;
        cell.hist = record.hist;
        cell.windBlocked = false;
      }

      scenarioMode = "CSV_IMPORT";
      forecastMin = CONFIG.controls.forecastMin.min;
      if (forecastTimer) {
        clearInterval(forecastTimer);
        forecastTimer = null;
      }
      document.getElementById("btnPlayForecast").textContent = "▶ Play Forecast";
      document.getElementById("sliderForecast").value = String(CONFIG.controls.forecastMin.min);
      document.getElementById("valForecast").textContent = "NOW (+0 min)";
      falseAlarmsBlocked = 0;
      recomputeAllRisks();
      captureCellBaseline();

      const liveCount = records.filter(record => record.status === "LIVE").length;
      const estimatedCount = Object.values(cells).filter(cell => cell.status === "INTERPOLATED").length;
      importedDataName = file.name;
      selectedKey = Object.values(cells)
        .sort((a, b) => effectiveRisk(b) - effectiveRisk(a) || Number(b.status === "LIVE") - Number(a.status === "LIVE"))[0].key;
      const selectedTremor = cells[selectedKey].tremor;
      pushWavePoint(selectedTremor, selectedTremor);
      document.getElementById("filterVerdict").textContent = "CSV DATA LOADED";
      document.getElementById("filterVerdict").className = "rounded-full bg-[#E8F4F3] px-2.5 py-0.5 text-[10px] font-bold text-[#0A5C5E]";
      updateScenarioPill("CSV DATA ACTIVE", "teal");
      const liveRows = `${liveCount} live environmental sensor row${liveCount === 1 ? "" : "s"}`;
      const estimatedZones = `${estimatedCount} zone${estimatedCount === 1 ? " was" : "s were"} estimated`;
      setLiveSummary("Imported Data:", `${liveRows} loaded. ${estimatedZones} from nearby live sensors.`, "teal");
      addLog("INFO", `Imported ${liveRows}; ${estimatedZones} from neighbors.`);
      updateDataSourceStatus("CSV data active");
      showToast(`Scored ${liveRows}; ${estimatedZones} from neighbors.`, "teal");
      renderKPIsAndInspector();
      drawMap();
    }

    function downloadCsvFile(filename, csv) {
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    }

    function exportCsv() {
      const csv = [["timestamp", "severity", "status", "message"], ...logs.map(log => [
        log.ts, log.severity, log.acknowledged ? "reviewed" : "needs_review", log.message
      ])]
        .map(row => row.map(sanitizeCsvCell).join(","))
        .join("\n");
      downloadCsvFile("dunewatch_sector4_alerts.csv", csv);
      showToast("Exported alert log CSV.", "teal");
    }

    function exportRiskGrid() {
      const header = ["cell_id", "column", "row", "risk_score_0_to_100", "activity_score_0_to_100", "evidence_quality_0_to_100", "sensor_status", "tremor_sigma", "wind_kmh", "temp_c", "moisture", "historical_density"];
      const rows = Object.values(cells).map(cell => [
        cell.id, cell.c, cell.r, effectiveRisk(cell), activityIndex(cell), evidenceQuality(cell),
        cell.status, cell.tremor.toFixed(2), cell.wind, cell.temp, cell.moisture.toFixed(2), cell.hist.toFixed(2)
      ]);
      const csv = [header, ...rows].map(row => row.map(sanitizeCsvCell).join(",")).join("\n");
      downloadCsvFile("dunewatch_sector4_risk_grid.csv", csv);
      showToast("Exported 42-zone risk grid.", "teal");
    }

    function downloadCsvTemplate() {
      const csv = [
        "column,row,tremor_sigma,wind_kmh,temp_c,moisture,historical_density",
        "3,2,3.8,24,43,0.26,0.52"
      ].join("\n");
      downloadCsvFile("dunewatch_environmental_sensor_template.csv", csv);
      showToast("Downloaded CSV template with one example row.", "teal");
    }

    // =========================================================================
    // EVENT BINDINGS & INIT
    // =========================================================================
    function startLiveLoop() {
      if (liveTimer) clearInterval(liveTimer);
      liveTimer = setInterval(() => {
        if (liveRunning && !document.hidden) stepTelemetry();
      }, 1500);
    }

    function startAnimLoop() {
      if (animationReducedMotion) {
        drawMap();
        return;
      }
      if (document.hidden || activePage !== "map" || animFrame !== null) return;
      previousFrameAt = 0;
      const loop = now => {
        animFrame = null;
        if (document.hidden || activePage !== "map" || animationReducedMotion) return;
        const elapsed = previousFrameAt ? Math.min(now - previousFrameAt, 50) : 0;
        previousFrameAt = now;
        pulsePhase += elapsed * 0.0015;
        convoyProgress = (convoyProgress + elapsed * 0.000132) % 1;
        if (now - lastMapDrawAt >= 1000 / 30) {
          drawMap();
          lastMapDrawAt = now;
        }
        animFrame = requestAnimationFrame(loop);
      };
      animFrame = requestAnimationFrame(loop);
    }

    function updateAnimationLifecycle() {
      animationReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (document.hidden || activePage !== "map" || animationReducedMotion) {
        if (animFrame !== null) cancelAnimationFrame(animFrame);
        animFrame = null;
        previousFrameAt = 0;
        if (!document.hidden && activePage === "map" && animationReducedMotion) drawMap();
        return;
      }
      startAnimLoop();
    }

    window.addEventListener("load", () => {
      configureRangeControl("sliderLambda", CONFIG.controls.lambdaWeight);
      configureRangeControl("sliderThresh", CONFIG.controls.alertThreshold);
      configureRangeControl("sliderSandworm", CONFIG.controls.sandwormThreshold);
      configureRangeControl("sliderForecast", CONFIG.controls.forecastMin);
      initCells();
      let restored = false;
      try {
        const saved = readPersistedState(window.localStorage);
        if (saved) {
          restorePersistedState(saved);
          restored = true;
        }
      } catch (error) {
        reportPersistenceError(error);
      }
      initChart();
      if (!restored) addLog("INFO", "DUNEWATCH demo ready with 42 simulated Sector 4 zones.");
      renderKPIsAndInspector();
      drawMap();
      startLiveLoop();
      persistenceReady = true;
      scheduleStatePersistence();
      animationReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      updateAnimationLifecycle();
      document.addEventListener("visibilitychange", updateAnimationLifecycle);
      const motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)");
      if (typeof motionPreference.addEventListener === "function") {
        motionPreference.addEventListener("change", updateAnimationLifecycle);
      } else {
        motionPreference.addListener(updateAnimationLifecycle);
      }
      window.addEventListener("pagehide", persistStateNow);
      operationsDashboard.bind();

      // Tabs
      const tabs = {
        map: document.getElementById("tabMap"),
        analytics: document.getElementById("tabAnalytics"),
        alerts: document.getElementById("tabAlerts"),
        operations: document.getElementById("tabOperations"),
        model: document.getElementById("tabModel")
      };
      const views = {
        map: document.getElementById("viewMap"),
        analytics: document.getElementById("viewAnalytics"),
        alerts: document.getElementById("viewAlerts"),
        operations: document.getElementById("viewOperations"),
        model: document.getElementById("viewModel")
      };
      const mapIntro = [
        document.getElementById("mapHero"),
        document.getElementById("scenarioControls"),
        document.getElementById("dataImportPanel")
      ];
      const csvInput = document.getElementById("environmentCsvInput");

      function activatePage(page) {
        activePage = page;
        activateView(page, {
          tabs,
          views,
          mapIntro,
          drawMap,
          renderAnalytics,
          renderAlertCenter,
          renderOperations: operationsDashboard.render,
        });
        updateAnimationLifecycle();
      }

      Object.entries(tabs).forEach(([name, tab]) => {
        tab.addEventListener("click", () => activatePage(name));
      });

      // Live toggle
      document.getElementById("btnLiveToggle").addEventListener("click", () => {
        liveRunning = !liveRunning;
        document.getElementById("liveLabel").textContent = liveRunning ? "Demo Feed" : "Paused";
        document.getElementById("btnLiveToggle").setAttribute("aria-pressed", String(liveRunning));
        const dot = document.getElementById("liveDot");
        dot.className = liveRunning ? "badge-pulse h-2 w-2 rounded-full bg-[#0A5C5E]" : "h-2 w-2 rounded-full bg-[#415457]";
      });

      // Scenario buttons
      document.getElementById("btnSpike").addEventListener("click", () => triggerSpike(HOT_KEY));
      document.getElementById("btnSandworm").addEventListener("click", () => triggerSandworm(selectedKey));
      document.getElementById("btnWind").addEventListener("click", triggerWindTest);
      document.getElementById("btnDropout").addEventListener("click", triggerDropout);
      document.getElementById("btnReset").addEventListener("click", resetAll);
      document.getElementById("btnSpikeSelected").addEventListener("click", () => triggerSpike(selectedKey));
      document.getElementById("btnExportCsv").addEventListener("click", exportCsv);
      document.getElementById("btnExportGrid").addEventListener("click", exportRiskGrid);
      document.getElementById("btnImportCsv").addEventListener("click", () => csvInput.click());
      document.getElementById("btnDownloadTemplate").addEventListener("click", downloadCsvTemplate);
      csvInput.addEventListener("change", async () => {
        const file = csvInput.files[0];
        if (!file) return;
        const status = document.getElementById("csvImportStatus");
        status.textContent = `Validating ${file.name}…`;
        try {
          await importSensorFile(file);
        } catch (error) {
          const message = error instanceof Error ? error.message : "Unable to read this CSV file.";
          status.textContent = `Import failed: ${message}`;
          showToast(`CSV import failed: ${message}`, "orange");
        } finally {
          csvInput.value = "";
        }
      });
      document.getElementById("btnClearLog").addEventListener("click", () => {
        logs = [];
        logSequence = 0;
        renderLog();
        scheduleStatePersistence();
      });
      document.getElementById("alertSearch").addEventListener("input", renderAlertCenter);
      document.getElementById("alertSeverityFilter").addEventListener("change", renderAlertCenter);
      document.getElementById("btnAcknowledgeAll").addEventListener("click", () => {
        logs.forEach(item => { item.acknowledged = true; });
        renderLog();
        scheduleStatePersistence();
        showToast("All retained events marked as reviewed.", "teal");
      });
      document.getElementById("alertCenterList").addEventListener("click", event => {
        const button = event.target.closest("[data-alert-id]");
        if (!button) return;
        const log = logs.find(item => item.id === Number(button.dataset.alertId));
        if (!log) return;
        log.acknowledged = true;
        renderLog();
        scheduleStatePersistence();
      });
      document.getElementById("btnAlertExport").addEventListener("click", exportCsv);
      document.getElementById("btnExportSnapshot").addEventListener("click", exportAnalyticsSnapshot);
      document.getElementById("analyticsHotspots").addEventListener("click", event => {
        const button = event.target.closest("[data-analytics-cell]");
        if (!button || !cells[button.dataset.analyticsCell]) return;
        selectedKey = button.dataset.analyticsCell;
        renderKPIsAndInspector();
        activatePage("map");
      });

      // Sliders
      document.getElementById("sliderLambda").addEventListener("input", (e) => {
        lambdaWeight = parseFloat(e.target.value);
        const modeTxt = lambdaWeight <= 2 ? "Speed" : lambdaWeight >= 7.5 ? "Max Safety" : "Balanced";
        document.getElementById("valLambda").textContent = `${modeTxt} (${lambdaWeight.toFixed(1)})`;
        computeRoutes();
        renderKPIsAndInspector();
        drawMap();
      });

      document.getElementById("sliderThresh").addEventListener("input", (e) => {
        alertThreshold = parseInt(e.target.value, 10);
        document.getElementById("valThresh").textContent = `${alertThreshold}`;
        renderKPIsAndInspector();
        drawMap();
      });

      // Canvas click hit-testing
      document.getElementById("hexMap").addEventListener("click", (e) => {
        const canvas = e.currentTarget;
        const rect = canvas.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        let best = null;
        let bestD = Infinity;
        for (const meta of mapRenderer.getHexMeta()) {
          const d = Math.hypot(mx - meta.x, my - meta.y);
          if (d < meta.r && d < bestD) {
            bestD = d;
            best = meta.key;
          }
        }
        if (best) {
          if (mapMode === "START") {
            if (best === GOAL_KEY) {
              showToast("Convoy start and destination must be different zones.", "amber");
              return;
            }
            START_KEY = best;
            convoyProgress = 0;
            computeRoutes();
            addLog("INFO", `Convoy start moved to ${cells[best].id}. A* route recalculated.`);
            showToast(`Start set to ${cells[best].id}`, "teal");
            playTone(580, 0.08, "sine");
          } else if (mapMode === "GOAL") {
            if (best === START_KEY) {
              showToast("Convoy start and destination must be different zones.", "amber");
              return;
            }
            GOAL_KEY = best;
            convoyProgress = 0;
            computeRoutes();
            addLog("INFO", `Convoy destination moved to ${cells[best].id}. A* route recalculated.`);
            showToast(`Destination set to ${cells[best].id}`, "teal");
            playTone(640, 0.08, "sine");
          } else {
            selectedKey = best;
            playTone(460, 0.05, "sine");
          }
          renderKPIsAndInspector();
          drawMap();
        }
      });

      const btnSound = document.getElementById("btnSound");
      btnSound.addEventListener("click", () => {
        soundOn = !soundOn;
        btnSound.textContent = soundOn ? "Sound: On" : "Sound: Off";
        btnSound.className = soundOn
          ? "btn rounded-xl border border-[#0A5C5E]/40 bg-[#E8F4F3] px-2.5 py-1.5 text-xs font-bold text-[#0A5C5E]"
          : "btn rounded-xl border border-[#DFDBD2] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#415457] hover:bg-[#FAF7F1]";
        if (soundOn) playTone(620, 0.10, "sine");
      });

      const modeBtns = {
        INSPECT: document.getElementById("modeInspect"),
        START:   document.getElementById("modeStart"),
        GOAL:    document.getElementById("modeGoal"),
      };
      function setMapMode(m) {
        mapMode = m;
        for (const [k, b] of Object.entries(modeBtns)) {
          b.className = k === m
            ? "btn rounded-md bg-[#0B1E21] px-2 py-1 text-white"
            : "btn rounded-md px-2 py-1 text-[#415457] hover:bg-white";
        }
      }
      modeBtns.INSPECT.addEventListener("click", () => setMapMode("INSPECT"));
      modeBtns.START.addEventListener("click", () => {
        setMapMode("START");
        showToast("Click any map zone to move Convoy Start.", "teal");
      });
      modeBtns.GOAL.addEventListener("click", () => {
        setMapMode("GOAL");
        showToast("Click any map zone to move Convoy Destination.", "teal");
      });
      const sliderSandworm = document.getElementById("sliderSandworm");
      if (sliderSandworm) {
        sliderSandworm.addEventListener("input", (e) => {
          sandwormThreshold = parseInt(e.target.value, 10);
          document.getElementById("valSandworm").textContent = `${sandwormThreshold}`;
          renderKPIsAndInspector();
          drawMap();
        });
      }
      document.getElementById("mapLayer").addEventListener("change", (e) => {
        mapLayer = e.target.value;
        updateMapLegend();
        drawMap();
        scheduleStatePersistence();
      });

      document.getElementById("threatWatchlist").addEventListener("click", (event) => {
        const button = event.target.closest("button[data-cell-key]");
        if (!button) return;
        selectedKey = button.dataset.cellKey;
        mapLayer = "activity";
        document.getElementById("mapLayer").value = mapLayer;
        updateMapLegend();
        renderKPIsAndInspector();
        drawMap();
      });

      const sliderFc = document.getElementById("sliderForecast");
      const valFc    = document.getElementById("valForecast");
      const btnPlay  = document.getElementById("btnPlayForecast");
      function applyForecast(mins) {
        forecastMin = mins;
        sliderFc.value = String(mins);
        valFc.textContent = mins === 0 ? "NOW (+0 min)" : `T+${mins} min`;
        computeRoutes();
        renderKPIsAndInspector();
        drawMap();
      }
      sliderFc.addEventListener("input", (e) => applyForecast(parseInt(e.target.value, 10)));
      btnPlay.addEventListener("click", () => {
        if (forecastTimer) {
          clearInterval(forecastTimer);
          forecastTimer = null;
          btnPlay.textContent = "▶ Play Forecast";
          return;
        }
        btnPlay.textContent = "⏸ Stop Forecast";
        applyForecast(forecastMin >= CONFIG.controls.forecastMin.max
          ? CONFIG.controls.forecastMin.min
          : forecastMin);
        forecastTimer = setInterval(() => {
          const current = Number(sliderFc.value);
          applyForecast(current >= CONFIG.controls.forecastMin.max
            ? CONFIG.controls.forecastMin.min
            : current + CONFIG.controls.forecastMin.step);
        }, 1100);
      });



      window.addEventListener("resize", () => {
        drawMap();
        if (!signalChart) drawFallbackChart();
      });
    });
})();
