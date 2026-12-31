'use strict';

(function () {

// =========================================================================
    // STATE MODEL
    // =========================================================================
    const COLS = 7;
    const ROWS = 6;
    let START_KEY = "0,3"; // Base Camp Alpha
    let GOAL_KEY  = "6,2"; // Extraction Ridge B (Omega)
    const HOT_KEY   = "3,2"; // Sector 4 primary cell: H3_8842a9f

    let lambdaWeight = 5.0;
    let alertThreshold = 70;
    let sandwormThreshold = 60;
    let liveRunning = true;
    let scenarioMode = "BASELINE"; // BASELINE | SPIKE | WIND | DROPOUT
    let selectedKey = HOT_KEY;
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
    let forecastMin = 0;
    let forecastTimer = null;
    let soundOn = false;
    let audioCtx = null;
    let mapLayer = "risk";
    let lastMapDrawAt = 0;
    let previousFrameAt = 0;

    function playTone(freq = 520, dur = 0.14, type = "sine") {
      if (!soundOn) return;
      try {
        if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        if (audioCtx.state === "suspended") audioCtx.resume();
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
      } catch (e) {}
    }

    function effectiveRisk(cell) {
      if (forecastMin <= 0) return cell.risk;
      const steps = forecastMin / 30;
      const src = cells[HOT_KEY];
      const srcC = src.c + steps * 0.85;
      const srcR = src.r + steps * 0.25;
      const dist = Math.hypot(cell.c - srcC, cell.r - srcR);
      const driftBoost = Math.max(0, (src.risk - 45) * Math.exp(-dist * dist * 0.55));
      const decay = Math.max(0.55, 1 - steps * 0.12);
      const base = (cell.key === HOT_KEY && scenarioMode === "SPIKE") ? cell.risk * decay : cell.risk;
      return Math.max(4, Math.min(98, Math.round(Math.max(base, 28 + driftBoost))));
    }

    function activityIndex(cell) {
      const tremorIndex = Math.min(100, (cell.tremor / 4.5) * 100);
      return Math.round(effectiveRisk(cell) * 0.58 + tremorIndex * 0.27 + cell.hist * 100 * 0.15);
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

    // Hex layout cache for crisp hit-testing
    let hexMeta = [];
    let hexRadius = 36;

    function cellKey(c, r) { return `${c},${r}`; }

    function makeH3Id(c, r) {
      if (cellKey(c, r) === HOT_KEY) return "H3_8842a9f";
      const hash = ((c * 73856093) ^ (r * 19349663) ^ 0x8842a00) >>> 0;
      return "H3_" + hash.toString(16).slice(0, 7);
    }

    function initCells() {
      cells = {};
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

    function computeRiskFromFeatures(cell) {
      // Interpretable scoring proxy mirroring XGBoost monotonic contributions
      const tContrib = Math.min(52, cell.tremor * 15.5);
      const hContrib = Math.min(24, cell.hist * 36);
      const tempContrib = Math.max(0, Math.min(12, (cell.temp - 34) * 0.85));
      const mContrib = Math.max(0, Math.min(8, (0.35 - cell.moisture) * 28));
      const wContrib = cell.windBlocked ? 0 : Math.min(8, Math.max(0, (cell.wind - 25) * 0.18));
      const total = Math.max(4, Math.min(98, Math.round(tContrib + hContrib + tempContrib + mContrib + wContrib)));
      cell.risk = total;
      cell.shap = {
        tremor: Math.round(tContrib),
        hist: Math.round(hContrib),
        temp: Math.round(tempContrib),
        moisture: Math.round(mContrib),
        wind: Math.round(wContrib)
      };
    }

    function getNeighbors(c, r) {
      // Odd-r offset hex grid neighbors
      const parity = r & 1;
      const dirs = parity
        ? [[1,0],[0,-1],[1,-1],[-1,0],[0,1],[1,1]]
        : [[1,0],[-1,-1],[0,-1],[-1,0],[-1,1],[0,1]];
      const out = [];
      for (const [dc, dr] of dirs) {
        const nc = c + dc, nr = r + dr;
        if (nc >= 0 && nc < COLS && nr >= 0 && nr < ROWS) {
          out.push(cellKey(nc, nr));
        }
      }
      return out;
    }

    function hexDistance(a, b) {
      const aq = a.c - (a.r - (a.r & 1)) / 2;
      const bq = b.c - (b.r - (b.r & 1)) / 2;
      const dq = aq - bq;
      const dr = a.r - b.r;
      return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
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
      const open = [START_KEY];
      const cameFrom = {};
      const gScore = {};
      const fScore = {};
      const gNode = cells[GOAL_KEY];

      for (const k of Object.keys(cells)) {
        gScore[k] = Infinity;
        fScore[k] = Infinity;
      }
      gScore[START_KEY] = 0;
      fScore[START_KEY] = hexDistance(cells[START_KEY], gNode);

      const closed = new Set();
      while (open.length > 0) {
        open.sort((a, b) => fScore[a] - fScore[b]);
        const current = open.shift();
        if (current === GOAL_KEY) {
          const path = [current];
          let cur = current;
          while (cameFrom[cur]) {
            cur = cameFrom[cur];
            path.unshift(cur);
          }
          return path;
        }
        closed.add(current);
        const currCell = cells[current];
        for (const nb of getNeighbors(currCell.c, currCell.r)) {
          if (closed.has(nb)) continue;
          const pBreach = effectiveRisk(cells[nb]) / 100;
          // cost(edge) = distance (1) + λ * P(breach)
          const tentativeG = gScore[current] + 1 + weightLambda * pBreach;
          if (tentativeG < gScore[nb]) {
            cameFrom[nb] = current;
            gScore[nb] = tentativeG;
            const nCell = cells[nb];
            fScore[nb] = tentativeG + hexDistance(nCell, gNode);
            if (!open.includes(nb)) open.push(nb);
          }
        }
      }
      return [START_KEY, GOAL_KEY];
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
    function escapeHtml(value) {
      const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
      return String(value).replace(/[&<>"']/g, char => entities[char]);
    }

    function addLog(severity, message) {
      const now = new Date();
      const ts = now.toTimeString().slice(0, 8);
      logs.unshift({ id: ++logSequence, ts, severity, message, acknowledged: false });
      if (logs.length > 40) logs.pop();
      renderLog();
    }

    function renderLog() {
      const feed = document.getElementById("alertFeed");
      if (!logs.length) {
        feed.innerHTML = `<div class="rounded-xl border border-dashed border-[#DFDBD2] p-4 text-center text-xs text-[#415457]">No events logged yet. Inject a scenario above to test alerts.</div>`;
        renderAlertCenter();
        return;
      }
      feed.innerHTML = logs.map(item => {
        const cls = item.severity === "CRITICAL"
          ? "border-[#C84B11]/40 bg-[#FDF0EA] text-[#8E3208]"
          : item.severity === "FILTERED"
          ? "border-[#C68B2C]/40 bg-[#FDF6E6] text-[#7A5110]"
          : item.severity === "WARN"
          ? "border-[#415457]/30 bg-[#F5F2EC] text-[#0B1E21]"
          : "border-[#0A5C5E]/30 bg-[#E8F4F3] text-[#0A5C5E]";
        return `
          <div class="rounded-xl border px-3 py-2 ${cls}">
            <div class="flex items-center justify-between text-[10px] font-bold uppercase">
              <span>${escapeHtml(item.severity)}</span>
              <span class="font-mono opacity-80">${escapeHtml(item.ts)}</span>
            </div>
            <p class="mt-0.5 text-[11px] font-medium leading-snug text-[#0B1E21]">${escapeHtml(item.message)}</p>
          </div>
        `;
      }).join("");
      renderAlertCenter();
    }

    function renderAlertCenter() {
      const total = logs.length;
      const unread = logs.filter(item => !item.acknowledged).length;
      const critical = logs.filter(item => item.severity === "CRITICAL").length;
      const warnings = logs.filter(item => item.severity === "WARN").length;
      document.getElementById("alertTotalCount").textContent = String(total);
      document.getElementById("alertUnreadCount").textContent = String(unread);
      document.getElementById("alertCriticalCount").textContent = String(critical);
      document.getElementById("alertWarningCount").textContent = String(warnings);
      renderAlertSeverityChart();

      const query = document.getElementById("alertSearch").value.trim().toLowerCase();
      const severity = document.getElementById("alertSeverityFilter").value;
      const visible = logs.filter(item =>
        (severity === "ALL" || item.severity === severity) &&
        (!query || `${item.severity} ${item.ts} ${item.message}`.toLowerCase().includes(query))
      );
      document.getElementById("alertResultsLabel").textContent =
        `Showing ${visible.length} of ${total} events · ${unread} need review`;
      const list = document.getElementById("alertCenterList");
      if (!visible.length) {
        list.innerHTML = `<p class="rounded-xl border border-dashed border-[#DFDBD2] p-6 text-center text-sm text-[#415457]">${total ? "No events match these filters." : "No events yet. Run a scenario to populate the timeline."}</p>`;
        return;
      }

      list.innerHTML = visible.map(item => {
        const tone = item.severity === "CRITICAL" ? "border-[#C84B11]/40 bg-[#FDF0EA]"
          : item.severity === "WARN" ? "border-[#C68B2C]/40 bg-[#FDF6E6]"
          : item.severity === "FILTERED" ? "border-[#38A9E8]/40 bg-[#E6F0F7]"
          : "border-[#0A5C5E]/30 bg-[#E8F4F3]";
        const status = item.acknowledged ? "Reviewed" : "Acknowledge";
        return `
          <article class="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 ${tone}">
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-2 text-[10px] font-bold uppercase tracking-wide">
                <span>${escapeHtml(item.severity)}</span>
                <time class="font-mono font-medium normal-case">${escapeHtml(item.ts)}</time>
                ${item.acknowledged ? '<span class="rounded-full bg-white/80 px-2 py-0.5">Reviewed</span>' : '<span class="rounded-full bg-white/80 px-2 py-0.5">Needs review</span>'}
              </div>
              <p class="mt-1 break-words text-xs font-medium leading-relaxed text-[#0B1E21]">${escapeHtml(item.message)}</p>
            </div>
            <button type="button" class="btn rounded-lg border border-[#0A5C5E]/30 bg-white px-3 py-1.5 text-[10px] font-bold text-[#0A5C5E]" data-alert-id="${item.id}" ${item.acknowledged ? "disabled" : ""}>
              ${status}
            </button>
          </article>
        `;
      }).join("");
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
      document.getElementById("analyticsUpdated").textContent =
        `Source: ${escapeHtml(importedDataName || "synthetic demo grid")} · updates with the current grid`;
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
      const bg = tone === "orange" ? "bg-[#C84B11]" : tone === "amber" ? "bg-[#B57B1B]" : "bg-[#0B1E21]";
      const el = document.createElement("div");
      el.className = `toast-enter pointer-events-auto rounded-xl px-4 py-2.5 text-xs font-semibold text-white shadow-lg ${bg}`;
      el.textContent = msg;
      wrap.appendChild(el);
      setTimeout(() => { el.remove(); }, 3400);
    }

    // =========================================================================
    // CANVAS HEX MAP RENDERER
    // =========================================================================
    function getRiskColors(risk, isInterpolated, threshold = alertThreshold) {
      if (risk >= threshold) {
        return { fill: isInterpolated ? "rgba(255,111,174,0.55)" : "#F04452", stroke: "#C92D3B", text: "#FFFFFF" };
      }
      if (risk >= threshold - 22) {
        return { fill: isInterpolated ? "rgba(255,214,0,0.45)" : "rgba(255,214,0,0.82)", stroke: "#A88600", text: "#252525" };
      }
      return { fill: isInterpolated ? "rgba(22,101,52,0.3)" : "rgba(22,101,52,0.56)", stroke: "#166534", text: "#252525" };
    }

    function getMapMetric(cell) {
      if (mapLayer === "activity") return activityIndex(cell);
      if (mapLayer === "tremor") return Math.round(Math.min(100, (cell.tremor / 4.5) * 100));
      if (mapLayer === "coverage") return cell.status === "LIVE" ? 100 : 45;
      return effectiveRisk(cell);
    }

    function getMapColors(value, cell, threshold) {
      if (mapLayer === "coverage") {
        return cell.status === "LIVE"
          ? { fill: "rgba(22,101,52,0.56)", stroke: "#166534", text: "#252525" }
          : { fill: "rgba(56,169,232,0.32)", stroke: "#38A9E8", text: "#252525" };
      }
      return getRiskColors(value, cell.status === "INTERPOLATED", threshold);
    }

    function updateMapLegend() {
      const labels = mapLayer === "activity"
        ? ["Low activity", "Watch", "High activity"]
        : mapLayer === "tremor"
        ? ["Low tremor", "Watch", "High tremor"]
        : mapLayer === "coverage"
        ? ["Live", "Interpolated", ""]
        : ["Low", "Watch", "High"];
      document.querySelector("#legendLow span:last-child").textContent = labels[0];
      document.querySelector("#legendMid span:last-child").textContent = labels[1];
      document.querySelector("#legendHigh span:last-child").textContent = labels[2];
      document.getElementById("legendHigh").classList.toggle("hidden", mapLayer === "coverage");
    }

    function drawHex(ctx, cx, cy, r) {
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const ang = (Math.PI / 180) * (60 * i - 30);
        const x = cx + r * Math.cos(ang);
        const y = cy + r * Math.sin(ang);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
    }

    function computeHexCenters(width, height) {
      const padX = 48;
      const padY = 44;
      const maxRByW = (width - padX * 2) / (Math.sqrt(3) * (COLS + 0.5));
      const maxRByH = (height - padY * 2) / (1.5 * (ROWS - 1) + 2);
      hexRadius = Math.max(22, Math.min(46, Math.min(maxRByW, maxRByH)));
      const dx = Math.sqrt(3) * hexRadius;
      const dy = 1.5 * hexRadius;
      const gridW = dx * (COLS - 1) + dx * 0.5;
      const gridH = dy * (ROWS - 1);
      const startX = (width - gridW) / 2;
      const startY = (height - gridH) / 2;

      const map = {};
      hexMeta = [];
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          const offset = (r & 1) ? dx * 0.5 : 0;
          const x = startX + c * dx + offset;
          const y = startY + r * dy;
          const k = cellKey(c, r);
          map[k] = { x, y };
          hexMeta.push({ key: k, x, y, r: hexRadius });
        }
      }
      return map;
    }

    function drawMap() {
      const canvas = document.getElementById("hexMap");
      const rect = canvas.parentElement.getBoundingClientRect();
      if (!rect || rect.width < 20 || rect.height < 20) return;
      const dpr = window.devicePixelRatio || 1;
      if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) {
        canvas.width = Math.round(rect.width * dpr);
        canvas.height = Math.round(rect.height * dpr);
      }
      const ctx = canvas.getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, rect.width, rect.height);

      // Warm subtle dune contour background arcs
      ctx.save();
      ctx.strokeStyle = "rgba(230, 185, 63, 0.2)";
      ctx.lineWidth = 1.5;
      for (let i = 0; i < 6; i++) {
        ctx.beginPath();
        ctx.moveTo(0, rect.height * (0.2 + i * 0.14));
        ctx.bezierCurveTo(
          rect.width * 0.35, rect.height * (0.08 + i * 0.15),
          rect.width * 0.65, rect.height * (0.3 + i * 0.13),
          rect.width, rect.height * (0.18 + i * 0.14)
        );
        ctx.stroke();
      }
      ctx.restore();

      const centers = computeHexCenters(rect.width, rect.height);

      // Draw hex cells
      for (const meta of hexMeta) {
        const cell = cells[meta.key];
        const effR = getMapMetric(cell);
        const threshold = mapLayer === "activity" ? sandwormThreshold : mapLayer === "coverage" ? 80 : alertThreshold;
        const col = getMapColors(effR, cell, threshold);
        drawHex(ctx, meta.x, meta.y, meta.r - 2.5);
        ctx.fillStyle = col.fill;
        ctx.fill();

        if (cell.status === "INTERPOLATED") {
          ctx.setLineDash([4, 3]);
          ctx.lineWidth = 1.8;
          ctx.strokeStyle = "#554C59";
        } else if (meta.key === selectedKey) {
          ctx.setLineDash([]);
          ctx.lineWidth = 3.2;
          ctx.strokeStyle = "#252525";
        } else {
          ctx.setLineDash([]);
          ctx.lineWidth = 1.1;
          ctx.strokeStyle = col.stroke;
        }
        ctx.stroke();
        ctx.setLineDash([]);

        // Pulsing halo for high-risk active cells
        if (mapLayer !== "coverage" && effR >= threshold) {
          const pulse = 0.5 + 0.5 * Math.sin(pulsePhase * 4);
          ctx.save();
          drawHex(ctx, meta.x, meta.y, meta.r + 1 + pulse * 5);
          ctx.strokeStyle = `rgba(231, 107, 107, ${0.45 - pulse * 0.3})`;
          ctx.lineWidth = 2.5;
          ctx.stroke();
          ctx.restore();
        }

      }

      // Draw Direct route (dashed rust orange)
      if (directPath.length > 1) {
        ctx.save();
        ctx.beginPath();
        directPath.forEach((k, i) => {
          const p = centers[k];
          if (i === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        });
        ctx.strokeStyle = "rgba(231, 107, 107, 0.72)";
        ctx.lineWidth = 2.5;
        ctx.setLineDash([6, 6]);
        ctx.stroke();
        ctx.restore();
      }

      // Draw Safe A* route (solid bold teal)
      if (safePath.length > 1) {
        ctx.save();
        ctx.beginPath();
        safePath.forEach((k, i) => {
          const p = centers[k];
          if (i === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        });
        ctx.strokeStyle = "#166534";
        ctx.lineWidth = 4.5;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.stroke();

        // Moving Convoy Marker
        const totalSegs = safePath.length - 1;
        const pos = convoyProgress * totalSegs;
        const idx = Math.min(totalSegs - 1, Math.floor(pos));
        const frac = pos - idx;
        const pA = centers[safePath[idx]];
        const pB = centers[safePath[Math.min(safePath.length - 1, idx + 1)]];
        if (pA && pB) {
          const cx = pA.x + (pB.x - pA.x) * frac;
          const cy = pA.y + (pB.y - pA.y) * frac;

        ctx.beginPath();
        ctx.arc(cx, cy, 9, 0, Math.PI * 2);
        ctx.fillStyle = "#252525";
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = "#FFD600";
        ctx.stroke();
        }
        ctx.restore();
      }

      // Crisp text labels drawn on top of route lines so nothing cuts through numbers
      for (const meta of hexMeta) {
        const cell = cells[meta.key];
        const effR = getMapMetric(cell);
        const threshold = mapLayer === "activity" ? sandwormThreshold : mapLayer === "coverage" ? 80 : alertThreshold;
        const col = getMapColors(effR, cell, threshold);
        const onRoute = safePath.includes(meta.key);
        ctx.save();
        if (onRoute) {
          ctx.fillStyle = mapLayer !== "coverage" && effR >= threshold ? "rgba(231, 107, 107, 0.82)" : "rgba(255, 255, 255, 0.82)";
          ctx.beginPath();
          safeRoundRect(ctx, meta.x - 20, meta.y - 12, 40, 24, 6);
          ctx.fill();
        }
        ctx.fillStyle = onRoute && (mapLayer === "coverage" || effR < threshold) ? "#252525" : col.text;
        ctx.font = `800 ${Math.max(13, Math.round(hexRadius * 0.442))}px "DM Sans", sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(`${effR}`, meta.x, meta.y - (hexRadius > 30 ? 4 : 0));

        if (hexRadius > 30) {
          ctx.font = `600 11.05px "DM Sans", sans-serif`;
          ctx.globalAlpha = 0.88;
          const sub = cell.status === "INTERPOLATED" ? "AUTO"
            : mapLayer === "activity" ? "ACTIVITY"
            : mapLayer === "tremor" ? `${cell.tremor.toFixed(1)}σ`
            : mapLayer === "coverage" ? cell.status
            : cell.windBlocked ? "WIND OK"
            : meta.key === START_KEY ? "BASE α"
            : meta.key === GOAL_KEY ? "RIDGE B"
            : meta.key === HOT_KEY ? "SEC-4"
            : `(${cell.c},${cell.r})`;
          ctx.fillText(sub, meta.x, meta.y + 11.05);
          ctx.globalAlpha = 1;
        }
        ctx.restore();
      }

      // Start & Goal Pins
      const sp = centers[START_KEY];
      const gp = centers[GOAL_KEY];
      const sLbl = START_KEY === "0,3" ? "ALPHA" : "START";
      const gLbl = GOAL_KEY  === "6,2" ? "RIDGE B" : "GOAL";
      drawPin(ctx, sp.x, sp.y - hexRadius * 0.94, sLbl, "#38A9E8");
      drawPin(ctx, gp.x, gp.y - hexRadius * 0.94, gLbl, "#166534");
    }

    function safeRoundRect(ctx, x, y, w, h, r) {
      if (typeof ctx.roundRect === "function") {
        ctx.roundRect(x, y, w, h, r);
        return;
      }
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h - r);
      ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - r);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
    }

    function drawPin(ctx, x, y, label, bg) {
      const cy = Math.max(12, y);
      ctx.save();
      ctx.font = '700 11.7px "DM Sans", sans-serif';
      const tw = ctx.measureText(label).width;
      const bw = tw + 15.6;
      const bh = 20.8;
      ctx.fillStyle = bg;
      ctx.beginPath();
      safeRoundRect(ctx, x - bw / 2, cy - bh / 2, bw, bh, 7.8);
      ctx.fill();
      ctx.fillStyle = "#FFFFFF";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, x, cy + 0.5);
      ctx.restore();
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
    }

    function setLiveSummary(prefix, body, tone = "teal") {
      const el = document.getElementById("liveSummaryBar");
      if (!el) return;
      const color = tone === "orange" ? "text-[#C84B11]" : tone === "amber" ? "text-[#B57B1B]" : "text-[#0A5C5E]";
      el.innerHTML = `<strong class="${color}">${prefix}</strong> ${body}`;
    }

    function updateScenarioPill(label, tone = "teal") {
      const el = document.getElementById("scenarioPill");
      el.textContent = label;
      el.className = tone === "orange"
        ? "rounded-full bg-[#FDF0EA] px-3 py-1 text-[11px] font-bold text-[#C84B11]"
        : tone === "amber"
        ? "rounded-full bg-[#FDF6E6] px-3 py-1 text-[11px] font-bold text-[#B57B1B]"
        : "rounded-full bg-[#E8F4F3] px-3 py-1 text-[11px] font-bold text-[#0A5C5E]";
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
      ctx.font = '13px "DM Sans", sans-serif';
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
            y: { min: 0, max: 4.5, grid: { color: "rgba(56,169,232,0.2)" }, ticks: { font: { size: 10 }, color: "#554C59" } },
            x: { grid: { display: false }, ticks: { maxTicksLimit: 7, font: { size: 10 }, color: "#554C59" } }
          },
          plugins: {
            legend: { labels: { boxWidth: 12, font: { size: 11, weight: "600" }, color: "#252525" } }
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
      } else if (scenarioMode === "SPIKE" && selectedKey === HOT_KEY) {
        raw = 3.4 + Math.random() * 0.45;
        filt = 3.35 + Math.random() * 0.28;
      }
      pushWavePoint(Math.max(0.2, raw), Math.max(0.2, filt));
    }

    function prepareScenarioState(mode) {
      cells = cloneCellMap(baselineCells);
      scenarioMode = mode;
      forecastMin = 0;
      if (forecastTimer) {
        clearInterval(forecastTimer);
        forecastTimer = null;
      }
      document.getElementById("btnPlayForecast").textContent = "▶ Play Forecast";
      document.getElementById("sliderForecast").value = "0";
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
      selectedKey = targetKey;
      const c = cells[targetKey];
      c.status = "LIVE";
      c.windBlocked = false;
      c.tremor = Math.max(c.tremor, 3.8);
      c.rawSpike = 3.45 + Math.random() * 0.25;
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
      const c = cells[targetKey];
      c.status = "LIVE";
      c.windBlocked = false;
      c.tremor = 3.4;
      c.rawSpike = 3.6;
      c.temp = 48;
      c.hist = 0.78;
      selectedKey = targetKey;
      recomputeAllRisks();
      pushWavePoint(3.65, 3.40);
      updateDataSourceStatus("scenario overlay active");
      document.getElementById("filterVerdict").textContent = "SIMULATED TREMOR SIGNAL";
      document.getElementById("filterVerdict").className = "rounded-full bg-[#FDF0EA] px-2.5 py-0.5 text-[10px] font-bold text-[#C84B11]";
      updateScenarioPill("SIMULATED TREMOR ALERT", "orange");
      setLiveSummary("Simulated Tremor Alert:", `Deep tremor (+3.4σ) detected in ${c.id} (risk score ${c.risk}/100). The demo route recalculated around the high-score zone.`, "orange");
      addLog("CRITICAL", `Tremor scenario: +3.4σ in ${c.id} (risk score ${c.risk}/100). Demo route recalculated via Ridge B.`);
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
      scenarioMode = "BASELINE";
      selectedKey = HOT_KEY;
      START_KEY = "0,3";
      GOAL_KEY  = "6,2";
      lambdaWeight = 5;
      alertThreshold = 70;
      falseAlarmsBlocked = 0;
      convoyProgress = 0;
      forecastMin = 0;
      sandwormThreshold = 60;
      mapLayer = "risk";
      updateMapLegend();
      if (forecastTimer) { clearInterval(forecastTimer); forecastTimer = null; }
      const bp = document.getElementById("btnPlayForecast");
      if (bp) bp.textContent = "▶ Play Forecast";
      const sf = document.getElementById("sliderForecast");
      if (sf) sf.value = "0";
      const vf = document.getElementById("valForecast");
      if (vf) vf.textContent = "NOW (+0 min)";
      const sw = document.getElementById("sliderSandworm");
      if (sw) sw.value = "60";
      const vw = document.getElementById("valSandworm");
      if (vw) vw.textContent = "60";
      document.getElementById("csvImportStatus").textContent = "Demo dataset active";
      document.getElementById("sliderLambda").value = "5";
      document.getElementById("valLambda").textContent = "Balanced (5.0)";
      document.getElementById("sliderThresh").value = "70";
      document.getElementById("valThresh").textContent = "70";
      document.getElementById("mapLayer").value = "risk";
      mapMode = "INSPECT";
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
      updateDataSourceStatus();
      document.getElementById("filterVerdict").textContent = "CLEAN SIGNAL";
      document.getElementById("filterVerdict").className = "rounded-full bg-[#E8F4F3] px-2.5 py-0.5 text-[10px] font-bold text-[#0A5C5E]";
      updateScenarioPill("BASELINE PATROL", "teal");
      setLiveSummary("Demo Status:", "All 42 simulated zones are reporting normally. The risk-weighted route currently runs from Alpha to Ridge B.", "teal");
      pushWavePoint(1.0, 0.85);
      addLog("INFO", "Sector 4 reset to nominal baseline patrol.");
      showToast("Baseline restored.", "teal");
      renderKPIsAndInspector();
      drawMap();
    }

    function parseCsvRows(text) {
      const rows = [];
      let row = [];
      let field = "";
      let inQuotes = false;
      let quoteClosed = false;
      text = text.replace(/^\uFEFF/, "");

      const finishField = () => {
        row.push(field);
        field = "";
        quoteClosed = false;
      };
      const finishRow = () => {
        finishField();
        if (row.some(value => value.trim() !== "")) rows.push(row);
        row = [];
      };

      for (let i = 0; i < text.length; i++) {
        const char = text[i];
        if (inQuotes) {
          if (char === '"' && text[i + 1] === '"') {
            field += '"';
            i++;
          } else if (char === '"') {
            inQuotes = false;
            quoteClosed = true;
          } else {
            field += char;
          }
          continue;
        }

        if (char === ",") {
          finishField();
        } else if (char === "\n" || char === "\r") {
          if (char === "\r" && text[i + 1] === "\n") i++;
          finishRow();
        } else if (quoteClosed) {
          if (!/\s/.test(char)) throw new Error("Unexpected text after a quoted CSV value.");
        } else if (char === '"') {
          if (field.trim() !== "") throw new Error("A quoted CSV value must start at the beginning of its field.");
          field = "";
          inQuotes = true;
        } else {
          field += char;
        }
      }

      if (inQuotes) throw new Error("CSV contains an unclosed quoted field.");
      if (field !== "" || row.length > 0) finishRow();
      return rows;
    }

    function parseSensorCsv(text) {
      const rows = parseCsvRows(text);
      if (rows.length < 2) throw new Error("CSV needs a header row and at least one sensor row.");

      const headers = rows[0].map(value => value.trim().toLowerCase());
      if (new Set(headers).size !== headers.length) throw new Error("CSV header names must be unique.");
      const required = ["column", "row", "tremor_sigma", "wind_kmh", "temp_c", "moisture", "historical_density"];
      const missingHeaders = required.filter(header => !headers.includes(header));
      if (missingHeaders.length) throw new Error(`Missing required columns: ${missingHeaders.join(", ")}.`);
      const indexes = Object.fromEntries(headers.map((header, index) => [header, index]));
      const seen = new Set();
      const records = [];

      const readNumber = (values, name, min, max, integer = false, rowNumber) => {
        const raw = values[indexes[name]]?.trim();
        const value = Number(raw);
        if (raw === "" || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
          throw new Error(`CSV row ${rowNumber}: ${name} must be ${integer ? "an integer" : "a number"} from ${min} to ${max}.`);
        }
        return value;
      };

      for (let index = 1; index < rows.length; index++) {
        const values = rows[index];
        const rowNumber = index + 1;
        if (values.length !== headers.length) {
          throw new Error(`CSV row ${rowNumber}: expected ${headers.length} columns, found ${values.length}.`);
        }
        const c = readNumber(values, "column", 0, COLS - 1, true, rowNumber);
        const r = readNumber(values, "row", 0, ROWS - 1, true, rowNumber);
        const key = cellKey(c, r);
        if (seen.has(key)) throw new Error(`CSV row ${rowNumber}: duplicate grid coordinate (${c}, ${r}).`);
        seen.add(key);

        const status = indexes.sensor_status === undefined
          ? "LIVE"
          : values[indexes.sensor_status].trim().toUpperCase();
        if (status !== "LIVE" && status !== "INTERPOLATED") {
          throw new Error(`CSV row ${rowNumber}: sensor_status must be LIVE or INTERPOLATED.`);
        }
        const id = indexes.cell_id === undefined ? "" : values[indexes.cell_id].trim();
        if (id && id !== makeH3Id(c, r)) throw new Error(`CSV row ${rowNumber}: cell_id does not match column and row.`);

        records.push({
          key,
          status,
          tremor: readNumber(values, "tremor_sigma", 0, 10, false, rowNumber),
          wind: readNumber(values, "wind_kmh", 0, 200, false, rowNumber),
          temp: readNumber(values, "temp_c", -100, 100, false, rowNumber),
          moisture: readNumber(values, "moisture", 0, 1, false, rowNumber),
          hist: readNumber(values, "historical_density", 0, 1, false, rowNumber)
        });
        if (records.length > COLS * ROWS) throw new Error(`CSV cannot contain more than ${COLS * ROWS} sensor rows.`);
      }

      if (!records.some(record => record.status === "LIVE")) {
        throw new Error("CSV needs at least one LIVE sensor row so missing zones can be estimated.");
      }
      return records;
    }

    async function importSensorFile(file) {
      if (file.size === 0) throw new Error("The selected CSV file is empty.");
      if (file.size > 1024 * 1024) throw new Error("CSV files must be 1 MB or smaller.");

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
      forecastMin = 0;
      if (forecastTimer) {
        clearInterval(forecastTimer);
        forecastTimer = null;
      }
      document.getElementById("btnPlayForecast").textContent = "▶ Play Forecast";
      document.getElementById("sliderForecast").value = "0";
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
      const quote = value => `"${String(value).replace(/"/g, '""')}"`;
      const csv = [["timestamp", "severity", "status", "message"], ...logs.map(log => [
        log.ts, log.severity, log.acknowledged ? "reviewed" : "needs_review", log.message
      ])]
        .map(row => row.map(quote).join(","))
        .join("\n");
      downloadCsvFile("dunewatch_sector4_alerts.csv", csv);
      showToast("Exported alert log CSV.", "teal");
    }

    function exportRiskGrid() {
      const quote = value => `"${String(value).replace(/"/g, '""')}"`;
      const header = ["cell_id", "column", "row", "risk_score_0_to_100", "activity_score_0_to_100", "evidence_quality_0_to_100", "sensor_status", "tremor_sigma", "wind_kmh", "temp_c", "moisture", "historical_density"];
      const rows = Object.values(cells).map(cell => [
        cell.id, cell.c, cell.r, effectiveRisk(cell), activityIndex(cell), evidenceQuality(cell),
        cell.status, cell.tremor.toFixed(2), cell.wind, cell.temp, cell.moisture.toFixed(2), cell.hist.toFixed(2)
      ]);
      const csv = [header, ...rows].map(row => row.map(quote).join(",")).join("\n");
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
      if (animFrame) cancelAnimationFrame(animFrame);
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        drawMap();
        return;
      }
      const loop = () => {
        const now = performance.now();
        const elapsed = previousFrameAt ? Math.min(now - previousFrameAt, 50) : 0;
        previousFrameAt = now;
        pulsePhase += elapsed * 0.0015;
        convoyProgress = (convoyProgress + elapsed * 0.000132) % 1;
        const vm = document.getElementById("viewMap");
        if (vm && !vm.classList.contains("hidden") && now - lastMapDrawAt >= 1000 / 30) {
          drawMap();
          lastMapDrawAt = now;
        }
        animFrame = requestAnimationFrame(loop);
      };
      animFrame = requestAnimationFrame(loop);
    }

    window.addEventListener("load", () => {
      initCells();
      initChart();
      addLog("INFO", "DUNEWATCH demo ready with 42 simulated Sector 4 zones.");
      renderKPIsAndInspector();
      drawMap();
      startLiveLoop();
      startAnimLoop();

      // Tabs
      const tabs = {
        map: document.getElementById("tabMap"),
        analytics: document.getElementById("tabAnalytics"),
        alerts: document.getElementById("tabAlerts"),
        model: document.getElementById("tabModel")
      };
      const views = {
        map: document.getElementById("viewMap"),
        analytics: document.getElementById("viewAnalytics"),
        alerts: document.getElementById("viewAlerts"),
        model: document.getElementById("viewModel")
      };
      const mapIntro = [
        document.getElementById("mapHero"),
        document.getElementById("scenarioControls"),
        document.getElementById("dataImportPanel")
      ];
      const csvInput = document.getElementById("environmentCsvInput");

      function activatePage(activePage) {
        mapIntro.forEach(section => section.classList.toggle("hidden", activePage !== "map"));
        Object.entries(views).forEach(([name, view]) => {
          const active = name === activePage;
          view.classList.toggle("hidden", !active);
          tabs[name].className = active
            ? "btn rounded-lg bg-[#0A5C5E] px-3 py-1.5 text-xs font-semibold text-white"
            : "btn rounded-lg px-3 py-1.5 text-xs font-semibold text-[#415457] hover:bg-[#FAF7F1]";
          if (active) tabs[name].setAttribute("aria-current", "page");
          else tabs[name].removeAttribute("aria-current");
        });
        if (activePage === "map") drawMap();
        if (activePage === "analytics") renderAnalytics();
        if (activePage === "alerts") renderAlertCenter();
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
      document.getElementById("btnClearLog").addEventListener("click", () => { logs = []; renderLog(); });
      document.getElementById("alertSearch").addEventListener("input", renderAlertCenter);
      document.getElementById("alertSeverityFilter").addEventListener("change", renderAlertCenter);
      document.getElementById("btnAcknowledgeAll").addEventListener("click", () => {
        logs.forEach(item => { item.acknowledged = true; });
        renderLog();
        showToast("All retained events marked as reviewed.", "teal");
      });
      document.getElementById("alertCenterList").addEventListener("click", event => {
        const button = event.target.closest("[data-alert-id]");
        if (!button) return;
        const log = logs.find(item => item.id === Number(button.dataset.alertId));
        if (!log) return;
        log.acknowledged = true;
        renderLog();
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
        for (const meta of hexMeta) {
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
        applyForecast(forecastMin >= 90 ? 0 : forecastMin);
        forecastTimer = setInterval(() => {
          const current = Number(sliderFc.value);
          applyForecast(current >= 90 ? 0 : current + 15);
        }, 1100);
      });



      window.addEventListener("resize", () => {
        drawMap();
        if (!signalChart) drawFallbackChart();
      });
    });
})();
