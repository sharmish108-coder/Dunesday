import { CONFIG } from "./config.js";
import { cellKey } from "./model.js";

export function createMapRenderer({ document, window, getState, effectiveRisk, activityIndex }) {
  let hexMeta = [];
  let hexRadius = 36;

  function getRiskColors(risk, isInterpolated, threshold) {
    if (risk >= threshold) {
      return { fill: isInterpolated ? "rgba(255,111,174,0.55)" : "#F04452", stroke: "#C92D3B", text: "#FFFFFF" };
    }
    if (risk >= threshold - 22) {
      return { fill: isInterpolated ? "rgba(255,214,0,0.45)" : "rgba(255,214,0,0.82)", stroke: "#A88600", text: "#252525" };
    }
    return { fill: isInterpolated ? "rgba(22,101,52,0.3)" : "rgba(22,101,52,0.56)", stroke: "#166534", text: "#252525" };
  }

  function getMapMetric(cell, state) {
    if (state.mapLayer === "activity") return activityIndex(cell);
    if (state.mapLayer === "tremor") return Math.round(Math.min(100, (cell.tremor / 4.5) * 100));
    if (state.mapLayer === "coverage") return cell.status === "LIVE" ? 100 : 45;
    return effectiveRisk(cell);
  }

  function getMapColors(value, cell, threshold, state) {
    if (state.mapLayer === "coverage") {
      return cell.status === "LIVE"
        ? { fill: "rgba(22,101,52,0.56)", stroke: "#166534", text: "#252525" }
        : { fill: "rgba(56,169,232,0.32)", stroke: "#38A9E8", text: "#252525" };
    }
    return getRiskColors(value, cell.status === "INTERPOLATED", threshold);
  }

  function updateMapLegend() {
    const { mapLayer } = getState();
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

  function drawHex(context, centerX, centerY, radius) {
    context.beginPath();
    for (let index = 0; index < 6; index++) {
      const angle = (Math.PI / 180) * (60 * index - 30);
      const x = centerX + radius * Math.cos(angle);
      const y = centerY + radius * Math.sin(angle);
      if (index === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    }
    context.closePath();
  }

  function computeHexCenters(width, height) {
    const columns = CONFIG.grid.cols;
    const rows = CONFIG.grid.rows;
    const paddingX = 48;
    const paddingY = 44;
    const maxRadiusByWidth = (width - paddingX * 2) / (Math.sqrt(3) * (columns + 0.5));
    const maxRadiusByHeight = (height - paddingY * 2) / (1.5 * (rows - 1) + 2);
    hexRadius = Math.max(22, Math.min(46, Math.min(maxRadiusByWidth, maxRadiusByHeight)));
    const dx = Math.sqrt(3) * hexRadius;
    const dy = 1.5 * hexRadius;
    const gridWidth = dx * (columns - 1) + dx * 0.5;
    const gridHeight = dy * (rows - 1);
    const startX = (width - gridWidth) / 2;
    const startY = (height - gridHeight) / 2;
    const centers = {};
    hexMeta = [];

    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const offset = (row & 1) ? dx * 0.5 : 0;
        const x = startX + column * dx + offset;
        const y = startY + row * dy;
        const key = cellKey(column, row);
        centers[key] = { x, y };
        hexMeta.push({ key, x, y, r: hexRadius });
      }
    }
    return centers;
  }

  function safeRoundRect(context, x, y, width, height, radius) {
    if (typeof context.roundRect === "function") {
      context.roundRect(x, y, width, height, radius);
      return;
    }
    context.moveTo(x + radius, y);
    context.lineTo(x + width - radius, y);
    context.quadraticCurveTo(x + width, y, x + width, y + radius);
    context.lineTo(x + width, y + height - radius);
    context.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
    context.lineTo(x + radius, y + height);
    context.quadraticCurveTo(x, y + height, x, y + height - radius);
    context.lineTo(x, y + radius);
    context.quadraticCurveTo(x, y, x + radius, y);
  }

  function drawPin(context, x, y, label, background) {
    const centerY = Math.max(12, y);
    context.save();
    context.font = '700 11.7px "DM Sans", sans-serif';
    const textWidth = context.measureText(label).width;
    const boxWidth = textWidth + 15.6;
    const boxHeight = 20.8;
    context.fillStyle = background;
    context.beginPath();
    safeRoundRect(context, x - boxWidth / 2, centerY - boxHeight / 2, boxWidth, boxHeight, 7.8);
    context.fill();
    context.fillStyle = "#FFFFFF";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(label, x, centerY + 0.5);
    context.restore();
  }

  function drawMap() {
    const state = getState();
    const canvas = document.getElementById("hexMap");
    const rect = canvas.parentElement.getBoundingClientRect();
    if (!rect || rect.width < 20 || rect.height < 20) return;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) {
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
    }
    const context = canvas.getContext("2d");
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, rect.width, rect.height);

    context.save();
    context.strokeStyle = "rgba(230, 185, 63, 0.2)";
    context.lineWidth = 1.5;
    for (let index = 0; index < 6; index++) {
      context.beginPath();
      context.moveTo(0, rect.height * (0.2 + index * 0.14));
      context.bezierCurveTo(
        rect.width * 0.35, rect.height * (0.08 + index * 0.15),
        rect.width * 0.65, rect.height * (0.3 + index * 0.13),
        rect.width, rect.height * (0.18 + index * 0.14),
      );
      context.stroke();
    }
    context.restore();

    const centers = computeHexCenters(rect.width, rect.height);
    const thresholdFor = () => state.mapLayer === "activity"
      ? state.sandwormThreshold
      : state.mapLayer === "coverage" ? 80 : state.alertThreshold;

    for (const meta of hexMeta) {
      const cell = state.cells[meta.key];
      const metric = getMapMetric(cell, state);
      const threshold = thresholdFor();
      const colors = getMapColors(metric, cell, threshold, state);
      drawHex(context, meta.x, meta.y, meta.r - 2.5);
      context.fillStyle = colors.fill;
      context.fill();

      if (cell.status === "INTERPOLATED") {
        context.setLineDash([4, 3]);
        context.lineWidth = 1.8;
        context.strokeStyle = "#554C59";
      } else if (meta.key === state.selectedKey) {
        context.setLineDash([]);
        context.lineWidth = 3.2;
        context.strokeStyle = "#252525";
      } else {
        context.setLineDash([]);
        context.lineWidth = 1.1;
        context.strokeStyle = colors.stroke;
      }
      context.stroke();
      context.setLineDash([]);

      if (state.mapLayer !== "coverage" && metric >= threshold) {
        const pulse = 0.5 + 0.5 * Math.sin(state.pulsePhase * 4);
        context.save();
        drawHex(context, meta.x, meta.y, meta.r + 1 + pulse * 5);
        context.strokeStyle = `rgba(231, 107, 107, ${0.45 - pulse * 0.3})`;
        context.lineWidth = 2.5;
        context.stroke();
        context.restore();
      }
    }

    if (state.directPath.length > 1) {
      context.save();
      context.beginPath();
      state.directPath.forEach((key, index) => {
        const point = centers[key];
        if (index === 0) context.moveTo(point.x, point.y);
        else context.lineTo(point.x, point.y);
      });
      context.strokeStyle = "rgba(231, 107, 107, 0.72)";
      context.lineWidth = 2.5;
      context.setLineDash([6, 6]);
      context.stroke();
      context.restore();
    }

    if (state.safePath.length > 1) {
      context.save();
      context.beginPath();
      state.safePath.forEach((key, index) => {
        const point = centers[key];
        if (index === 0) context.moveTo(point.x, point.y);
        else context.lineTo(point.x, point.y);
      });
      context.strokeStyle = "#166534";
      context.lineWidth = 4.5;
      context.lineCap = "round";
      context.lineJoin = "round";
      context.stroke();

      const totalSegments = state.safePath.length - 1;
      const position = state.convoyProgress * totalSegments;
      const segmentIndex = Math.min(totalSegments - 1, Math.floor(position));
      const segmentProgress = position - segmentIndex;
      const firstPoint = centers[state.safePath[segmentIndex]];
      const secondPoint = centers[state.safePath[Math.min(state.safePath.length - 1, segmentIndex + 1)]];
      if (firstPoint && secondPoint) {
        const x = firstPoint.x + (secondPoint.x - firstPoint.x) * segmentProgress;
        const y = firstPoint.y + (secondPoint.y - firstPoint.y) * segmentProgress;
        context.beginPath();
        context.arc(x, y, 9, 0, Math.PI * 2);
        context.fillStyle = "#252525";
        context.fill();
        context.lineWidth = 2.5;
        context.strokeStyle = "#FFD600";
        context.stroke();
      }
      context.restore();
    }

    for (const meta of hexMeta) {
      const cell = state.cells[meta.key];
      const metric = getMapMetric(cell, state);
      const threshold = thresholdFor();
      const colors = getMapColors(metric, cell, threshold, state);
      const onRoute = state.safePath.includes(meta.key);
      context.save();
      if (onRoute) {
        context.fillStyle = state.mapLayer !== "coverage" && metric >= threshold
          ? "rgba(231, 107, 107, 0.82)"
          : "rgba(255, 255, 255, 0.82)";
        context.beginPath();
        safeRoundRect(context, meta.x - 20, meta.y - 12, 40, 24, 6);
        context.fill();
      }
      context.fillStyle = onRoute && (state.mapLayer === "coverage" || metric < threshold)
        ? "#252525"
        : colors.text;
      context.font = `800 ${Math.max(13, Math.round(hexRadius * 0.442))}px "DM Sans", sans-serif`;
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillText(`${metric}`, meta.x, meta.y - (hexRadius > 30 ? 4 : 0));

      if (hexRadius > 30) {
        context.font = `600 11.05px "DM Sans", sans-serif`;
        context.globalAlpha = 0.88;
        const subLabel = cell.status === "INTERPOLATED" ? "AUTO"
          : state.mapLayer === "activity" ? "ACTIVITY"
            : state.mapLayer === "tremor" ? `${cell.tremor.toFixed(1)}σ`
              : state.mapLayer === "coverage" ? cell.status
                : cell.windBlocked ? "WIND OK"
                  : meta.key === state.startKey ? "BASE α"
                    : meta.key === state.goalKey ? "RIDGE B"
                      : meta.key === CONFIG.defaults.hotKey ? "SEC-4"
                        : `(${cell.c},${cell.r})`;
        context.fillText(subLabel, meta.x, meta.y + 11.05);
        context.globalAlpha = 1;
      }
      context.restore();
    }

    const startPoint = centers[state.startKey];
    const goalPoint = centers[state.goalKey];
    const startLabel = state.startKey === CONFIG.defaults.startKey ? "ALPHA" : "START";
    const goalLabel = state.goalKey === CONFIG.defaults.goalKey ? "RIDGE B" : "GOAL";
    drawPin(context, startPoint.x, startPoint.y - hexRadius * 0.94, startLabel, "#38A9E8");
    drawPin(context, goalPoint.x, goalPoint.y - hexRadius * 0.94, goalLabel, "#166534");
  }

  return {
    drawMap,
    updateMapLegend,
    getHexMeta: () => hexMeta,
  };
}
