import { escapeHtml } from "../render.js";
import { runAStar } from "../routing.js";
import { sanitizeCsvCell } from "../csv.js";
import { assessWaterSystem } from "./water.js";
import { planHarvester, scoreSpiceSites } from "./extraction.js";
import { DEMO_LEDGER, flagTransactions } from "./fraud.js";

const DEMO_CISTERNS = Object.freeze([
  Object.freeze({ id: "CIS-ALPHA", outpost: "Alpha Outpost", capacity_l: 18000, level_l: 12800, burn_l_per_hour: 520 }),
  Object.freeze({ id: "CIS-SIETCH", outpost: "Sietch Station", capacity_l: 12000, level_l: 7400, burn_l_per_hour: 460 }),
  Object.freeze({ id: "CIS-RIDGE", outpost: "Ridge Camp", capacity_l: 8000, level_l: 5600, burn_l_per_hour: 180 }),
]);

const DEMO_PIPELINES = Object.freeze([
  Object.freeze({ id: "PIPE-ALPHA-RIDGE", label: "Alpha → Ridge B", hex_ids: Object.freeze(["0,3", "1,3", "2,3", "3,2", "4,2", "5,2", "6,2"]) }),
  Object.freeze({ id: "PIPE-SIETCH-RELAY", label: "Sietch → Relay", hex_ids: Object.freeze(["1,1", "2,1", "3,2", "4,3", "5,4"]) }),
]);

const DEMO_SPICE_SITES = Object.freeze([
  Object.freeze({ id: "SP-01", hex_id: "1,1", deposit_density: 0.72, spice_yield: 620, fuel_cost: 52 }),
  Object.freeze({ id: "SP-02", hex_id: "2,4", deposit_density: 0.84, spice_yield: 760, fuel_cost: 68 }),
  Object.freeze({ id: "SP-03", hex_id: "4,1", deposit_density: 0.61, spice_yield: 540, fuel_cost: 45 }),
  Object.freeze({ id: "SP-04", hex_id: "5,4", deposit_density: 0.91, spice_yield: 880, fuel_cost: 92 }),
  Object.freeze({ id: "SP-05", hex_id: "3,2", deposit_density: 0.98, spice_yield: 1040, fuel_cost: 120 }),
  Object.freeze({ id: "SP-06", hex_id: "0,5", deposit_density: 0.57, spice_yield: 490, fuel_cost: 38 }),
]);

function formatHours(hours) {
  if (!Number.isFinite(hours)) return "No shortage at current burn";
  if (hours < 1) return `${Math.round(hours * 60)} min`;
  return `${hours.toFixed(1)} h`;
}

function meterTone(level) {
  if (level <= 20) return "bg-[#F04452]";
  if (level <= 40) return "bg-[#FFD600]";
  return "bg-[#35B96F]";
}

export function validateCisternSnapshot(snapshot) {
  if (snapshot === undefined) return DEMO_CISTERNS.map(cistern => ({ ...cistern }));
  if (!Array.isArray(snapshot) || snapshot.length !== DEMO_CISTERNS.length) {
    throw new RangeError("Saved operations data must include every demo cistern.");
  }
  return DEMO_CISTERNS.map((defaults, index) => {
    const saved = snapshot[index];
    if (!saved || saved.id !== defaults.id ||
        !Number.isFinite(saved.level_l) || saved.level_l < 0 || saved.level_l > defaults.capacity_l ||
        !Number.isFinite(saved.burn_l_per_hour) || saved.burn_l_per_hour < 0 || saved.burn_l_per_hour > 3000) {
      throw new RangeError(`Saved cistern readings for ${defaults.id} are invalid.`);
    }
    return { ...defaults, level_l: saved.level_l, burn_l_per_hour: saved.burn_l_per_hour };
  });
}

export function createOperationsDashboard({ document, getData, onChange = () => {}, downloadCsvFile, showToast }) {
  const cisterns = validateCisternSnapshot();
  const dispositions = new Map(DEMO_LEDGER.map(tx => [tx.id, "pending"]));
  let ledger = [...DEMO_LEDGER];
  const root = document.getElementById("viewOperations");

  function getDisposition(id) {
    return dispositions.get(id) || "pending";
  }
  function setDisposition(id, value) {
    dispositions.set(id, value);
    onChange();
    render();
  }

  function getResults() {
    const data = getData();
    const riskByHex = Object.fromEntries(
      Object.values(data.cells).map(cell => [cell.key, data.effectiveRisk(cell)]),
    );
    const water = assessWaterSystem({
      cisterns,
      pipelines: DEMO_PIPELINES,
      riskByHex,
      highThreatThreshold: data.alertThreshold,
    });
    const rankedSites = scoreSpiceSites(DEMO_SPICE_SITES, riskByHex, {
      lambda: data.lambdaWeight,
    });
    const harvestPlan = planHarvester({
      currentHex: data.startKey,
      sites: DEMO_SPICE_SITES,
      riskByHex,
      lambda: data.lambdaWeight,
      highRiskThreshold: data.alertThreshold,
      route: (startKey, goalKey) => runAStar({
        cells: data.cells,
        startKey,
        goalKey,
        weightLambda: data.lambdaWeight,
        getRisk: cell => riskByHex[cell.key],
      }),
    });
    const transactions = flagTransactions(ledger, riskByHex);
    const directPath = runAStar({ cells: data.cells, startKey: data.startKey, goalKey: data.goalKey, weightLambda: 0, getRisk: cell => riskByHex[cell.key] });
    const safePath = runAStar({ cells: data.cells, startKey: data.startKey, goalKey: data.goalKey, weightLambda: data.lambdaWeight, getRisk: cell => riskByHex[cell.key] });
    const pathRisk = path => path.length ? Math.max(...path.map(k => riskByHex[k])) : 0;
    const directExp = pathRisk(directPath);
    const safeExp = pathRisk(safePath);
    const riskAvoided = Math.max(0, directExp - safeExp);
    const lowestBuffer = Math.min(...water.cisterns.map(c => c.hoursToShortage === Infinity ? Number.MAX_VALUE : c.hoursToShortage));
    const impactKpis = {
      harvestersPaused: harvestPlan.action === "PAUSE" ? 1 : 0,
      pipelinesFlagged: water.pipelines.filter(p => p.flagged).length,
      lowestWaterBuffer: lowestBuffer === Number.MAX_VALUE ? null : lowestBuffer,
      riskAvoided: riskAvoided,
    };
    // Water transfer: move water from the fullest cistern to the neediest (lowest %).
    const byLevel = [...water.cisterns].sort((a, b) => b.level_l / b.capacity_l - a.level_l / a.capacity_l);
    const donor = byLevel[0];
    const receiver = byLevel[byLevel.length - 1];
    let waterTransfer = null;
    if (donor && receiver && donor.id !== receiver.id) {
      const headroom = donor.level_l - Math.round(donor.capacity_l * 0.35);
      const need = Math.round(receiver.capacity_l * 0.6) - receiver.level_l;
      const amount = Math.max(0, Math.min(headroom, need));
      if (amount > 0) {
        waterTransfer = { donor: donor.id, donorOutpost: donor.outpost, receiver: receiver.id, receiverOutpost: receiver.outpost, amount };
      }
    }
    return { data, riskByHex, water, rankedSites, harvestPlan, transactions, impactKpis, waterTransfer, directExp, safeExp };
  }

  function render() {
    const { data, water, rankedSites, harvestPlan, transactions, impactKpis, waterTransfer } = getResults();
    const shortages = water.cisterns.filter(cistern => cistern.shortageImminent).length;
    const flaggedPipelines = water.pipelines.filter(pipeline => pipeline.flagged).length;
    const flaggedTransactions = transactions.filter(transaction => transaction.flagged).length;
    const actionText = harvestPlan.action === "PAUSE"
      ? "PAUSE · no safe site"
      : `${harvestPlan.action} · ${harvestPlan.target.id}`;

    document.getElementById("operationsCisternCount").textContent =
      `${shortages} / ${water.cisterns.length}`;
    document.getElementById("operationsPipelineCount").textContent =
      `${flaggedPipelines} / ${water.pipelines.length}`;
    document.getElementById("operationsHarvestAction").textContent = actionText;
    document.getElementById("operationsFraudCount").textContent =
      `${flaggedTransactions} / ${transactions.length}`;

    // Live impact KPI strip
    document.getElementById("opsImpactHarvesters").textContent = String(impactKpis.harvestersPaused);
    document.getElementById("opsImpactPipelines").textContent = String(impactKpis.pipelinesFlagged);
    document.getElementById("opsImpactWater").textContent = impactKpis.lowestWaterBuffer === null ? "∞" : impactKpis.lowestWaterBuffer.toFixed(1);
    document.getElementById("opsImpactRisk").textContent = `${impactKpis.riskAvoided}/100`;

    // Water transfer suggestion
    const wtEl = document.getElementById("opsWaterTransfer");
    if (waterTransfer) {
      wtEl.textContent = `Move ${waterTransfer.amount} L from ${waterTransfer.donorOutpost} (${waterTransfer.donor}) to ${waterTransfer.receiverOutpost} (${waterTransfer.receiver}) to buffer the lowest cistern.`;
      wtEl.className = "text-xs text-[#166534]";
    } else {
      wtEl.textContent = "No transfer needed: cisterns are balanced or no safe surplus is available.";
      wtEl.className = "text-xs text-[#554C59]";
    }
    document.getElementById("operationsCisterns").innerHTML = water.cisterns.map(cistern => {
      const percent = Math.round((cistern.level_l / cistern.capacity_l) * 100);
      const status = cistern.shortageImminent
        ? `<span class="rounded-full bg-[#FDF0EA] px-2 py-1 text-[10px] font-bold text-[#C92D3B]">SHORTAGE WATCH</span>`
        : `<span class="rounded-full bg-[#E8F4F3] px-2 py-1 text-[10px] font-bold text-[#166534]">SUPPLIED</span>`;
      return `
        <article class="rounded-xl border border-[#DFDBD2] bg-white p-3">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div><h4 class="text-xs font-bold text-[#252525]">${escapeHtml(cistern.outpost)}</h4><p class="mt-0.5 font-mono text-[10px] text-[#777777]">${escapeHtml(cistern.id)}</p></div>
            ${status}
          </div>
          <div class="mt-3 flex items-center justify-between text-[10px] font-semibold text-[#252525]"><span>Stored water</span><span>${cistern.level_l.toLocaleString()} / ${cistern.capacity_l.toLocaleString()} L · ${percent}%</span></div>
          <div class="mt-1 h-2 overflow-hidden rounded-full bg-[#E6F0F7]" role="img" aria-label="${percent}% cistern capacity">
            <div class="h-full ${meterTone(percent)}" style="width:${percent}%"></div>
          </div>
          <div class="mt-3 grid grid-cols-2 gap-2">
            <label class="text-[10px] font-semibold text-[#554C59]">Level (L)
              <input data-cistern-id="${escapeHtml(cistern.id)}" data-cistern-field="level_l" type="number" min="0" max="${cistern.capacity_l}" step="100" value="${cistern.level_l}" class="mt-1 w-full rounded-lg border border-[#DFDBD2] px-2 py-1 text-xs text-[#252525]" aria-label="${escapeHtml(cistern.outpost)} water level in litres" />
            </label>
            <label class="text-[10px] font-semibold text-[#554C59]">Burn rate (L/h)
              <input data-cistern-id="${escapeHtml(cistern.id)}" data-cistern-field="burn_l_per_hour" type="number" min="0" max="3000" step="10" value="${cistern.burn_l_per_hour}" class="mt-1 w-full rounded-lg border border-[#DFDBD2] px-2 py-1 text-xs text-[#252525]" aria-label="${escapeHtml(cistern.outpost)} burn rate in litres per hour" />
            </label>
          </div>
          <p class="mt-2 text-[10px] text-[#554C59]">Estimated time to shortage: <strong class="text-[#252525]">${formatHours(cistern.hoursToShortage)}</strong></p>
        </article>`;
    }).join("");

    document.getElementById("operationsPipelines").innerHTML = water.pipelines.map(pipeline => {
      const crossings = pipeline.highThreatCrossings.length
        ? pipeline.highThreatCrossings.map(crossing => `(${escapeHtml(crossing.hexId)}) ${crossing.riskScore}`).join(", ")
        : "No high-risk crossings";
      const tone = pipeline.flagged
        ? "border-[#F04452]/30 bg-[#FFF1F1] text-[#C92D3B]"
        : "border-[#35B96F]/30 bg-[#F3FBF6] text-[#166534]";
      return `<li class="rounded-lg border p-3 ${tone}"><div class="flex items-center justify-between gap-2"><strong class="text-xs">${escapeHtml(pipeline.label)}</strong><span class="text-[10px] font-bold">${pipeline.flagged ? "RISK FLAG" : "CLEAR"}</span></div><p class="mt-1 text-[10px]">Peak crossing ${pipeline.maxRiskScore}/100 · ${crossings}</p></li>`;
    }).join("");

    document.getElementById("operationsHarvestStatus").textContent = actionText;
    document.getElementById("operationsHarvestRoute").textContent = harvestPlan.path?.length
      ? harvestPlan.path.map(key => data.cells[key].id).join(" → ")
      : harvestPlan.reason;
    document.getElementById("operationsSpiceSites").innerHTML = rankedSites.map(site => {
      const target = harvestPlan.target?.id === site.id;
      const status = site.risk_score >= data.alertThreshold ? "PAUSE" : target ? harvestPlan.action : "AVAILABLE";
      return `
        <tr class="${target ? "bg-[#F3FBF6]" : "bg-white"}">
          <td class="px-3 py-2 font-mono text-[10px] font-bold text-[#252525]">${escapeHtml(site.id)}${target ? " · PLAN" : ""}</td>
          <td class="px-3 py-2 text-right font-mono text-[10px] text-[#554C59]">${escapeHtml(site.hex_id)}</td>
          <td class="px-3 py-2 text-right text-xs text-[#252525]">${Math.round(site.deposit_density * 100)}%</td>
          <td class="px-3 py-2 text-right text-xs text-[#252525]">${site.spice_yield}</td>
          <td class="px-3 py-2 text-right text-xs text-[#252525]">${site.fuel_cost}</td>
          <td class="px-3 py-2 text-right text-xs text-[#252525]">${site.risk_score}/100</td>
          <td class="px-3 py-2 text-right text-xs text-[#252525]">${Math.round(site.priority_score)}</td>
          <td class="px-3 py-2 text-right text-[10px] font-bold ${status === "PAUSE" ? "text-[#C92D3B]" : "text-[#166534]"}">${escapeHtml(status)}</td>
        </tr>`;
    }).join("");

    document.getElementById("operationsLedger").innerHTML = transactions.map(transaction => {
      const disposition = getDisposition(transaction.id);
      const resolved = disposition !== "pending";
      const toneMap = { pending: "border-[#DFDBD2] bg-white", approved: "border-[#35B96F]/30 bg-[#F3FBF6]", escalated: "border-[#C84B11]/30 bg-[#FDF0EA]", dismissed: "border-[#415457]/30 bg-[#F5F2EC]" };
      const labelMap = { pending: transaction.flagged ? "REVIEW" : "CLEAR", approved: "APPROVED", escalated: "ESCALATED", dismissed: "DISMISSED" };
      const tone = toneMap[disposition];
      const label = labelMap[disposition];
      let actionsHtml;
      if (resolved) {
        actionsHtml = `<span class="text-[9px] font-semibold text-[#415457]">${label}</span>`;
      } else {
        actionsHtml = `<div class="flex gap-1"><button data-tx-id="${escapeHtml(transaction.id)}" data-tx-disposition="approved" class="px-1.5 py-0.5 rounded border border-[#35B96F]/40 bg-[#35B96F]/10 text-[9px] font-bold text-[#166534] hover:bg-[#35B96F]/20">Approve</button><button data-tx-id="${escapeHtml(transaction.id)}" data-tx-disposition="escalated" class="px-1.5 py-0.5 rounded border border-[#C84B11]/40 bg-[#C84B11]/10 text-[9px] font-bold text-[#C84B11] hover:bg-[#C84B11]/20">Escalate</button><button data-tx-id="${escapeHtml(transaction.id)}" data-tx-disposition="dismissed" class="px-1.5 py-0.5 rounded border border-[#415457]/40 bg-[#415457]/10 text-[9px] font-bold text-[#415457] hover:bg-[#415457]/20">Dismiss</button></div>`;
      }
      return `
      <tr class="${transaction.flagged && !resolved ? "bg-[#FFF1F1]" : "bg-white"}">
        <td class="px-3 py-2 font-mono text-[10px] font-bold text-[#252525]">${escapeHtml(transaction.id)}</td>
        <td class="px-3 py-2 text-xs text-[#252525]">${escapeHtml(transaction.type.replaceAll("_", " "))}</td>
        <td class="px-3 py-2 text-right text-xs text-[#252525]">${escapeHtml(transaction.hex_id)}</td>
        <td class="px-3 py-2 text-right text-xs text-[#252525]">${transaction.risk_score}/100</td>
        <td class="px-3 py-2 text-right text-xs text-[#252525]">${transaction.amount}</td>
        <td class="px-3 py-2 text-right text-[10px] font-bold ${resolved ? "text-[#166534]" : (transaction.flagged ? "text-[#C92D3B]" : "text-[#166534]")}">${label}</td>
        <td class="px-3 py-2 text-right">${actionsHtml}</td>
      </tr>`;
    }).join("");
    document.getElementById("operationsLedgerSummary").textContent =
      `${flaggedTransactions} of ${transactions.length} synthetic transactions flagged for review · ${transactions.filter(t => getDisposition(t.id) !== "pending").length} resolved.`;
    document.getElementById("operationsStatus").textContent =
      `Updated from current hex risk scores · threshold ${data.alertThreshold}/100 · synthetic inputs`;
  }

  function exportReport() {
    const { data, water, rankedSites, harvestPlan, transactions } = getResults();
    const rows = [
      ["record_type", "id", "hex_id", "risk_score_0_to_100", "status", "details"],
      ...water.cisterns.map(cistern => [
        "cistern",
        cistern.id,
        cistern.outpost,
        "",
        cistern.shortageImminent ? "SHORTAGE_WATCH" : "SUPPLIED",
        `${cistern.level_l}/${cistern.capacity_l} L; burn ${cistern.burn_l_per_hour} L/h; shortage ${formatHours(cistern.hoursToShortage)}`,
      ]),
      ...water.pipelines.map(pipeline => [
        "pipeline",
        pipeline.id,
        pipeline.hex_ids.join(" "),
        pipeline.maxRiskScore,
        pipeline.flagged ? "RISK_FLAG" : "CLEAR",
        pipeline.highThreatCrossings.map(crossing => crossing.hexId).join(" "),
      ]),
      ...rankedSites.map(site => [
        "spice_site",
        site.id,
        site.hex_id,
        site.risk_score,
        site.risk_score >= data.alertThreshold ? "PAUSE" : harvestPlan.target?.id === site.id ? harvestPlan.action : "AVAILABLE",
        `density ${Math.round(site.deposit_density * 100)}%; yield ${site.spice_yield}; fuel ${site.fuel_cost}; priority ${Math.round(site.priority_score)}`,
      ]),
      ...transactions.map(transaction => [
        "transaction",
        transaction.id,
        transaction.hex_id,
        transaction.risk_score,
        transaction.flagged ? "REVIEW" : "CLEAR",
        `${transaction.type}; amount ${transaction.amount}; ${transaction.reasons.join(" ")}`,
      ]),
    ];
    const csv = rows.map(row => row.map(sanitizeCsvCell).join(",")).join("\r\n");
    downloadCsvFile("dunewatch_operations_report.csv", csv);
    showToast("Exported water, extraction, pipeline, and ledger report.", "teal");
  }

  function handleInputChange(event) {
    const input = event.target.closest("[data-cistern-id][data-cistern-field]");
    if (!input) return;
    const cistern = cisterns.find(item => item.id === input.dataset.cisternId);
    const value = input.valueAsNumber;
    const max = input.dataset.cisternField === "level_l" ? cistern.capacity_l : 3000;
    if (!Number.isFinite(value) || value < 0 || value > max) {
      input.setAttribute("aria-invalid", "true");
      document.getElementById("operationsStatus").textContent =
        `Enter a value between 0 and ${max.toLocaleString()} for ${input.dataset.cisternField.replaceAll("_", " ")}.`;
      return;
    }
    input.removeAttribute("aria-invalid");
    cistern[input.dataset.cisternField] = value;
    onChange();
    render();
  }

  function bind() {
    root.addEventListener("change", handleInputChange);
    root.addEventListener("click", event => {
      const button = event.target.closest("[data-tx-id][data-tx-disposition]");
      if (!button) return;
      setDisposition(button.dataset.txId, button.dataset.txDisposition);
    });
    document.getElementById("btnRecalculateOperations").addEventListener("click", render);
    document.getElementById("btnExportOperations").addEventListener("click", exportReport);
    const btnLog = document.getElementById("btnLogTestTx");
    const result = document.getElementById("fraudTxResult");
    if (btnLog && result) {
      btnLog.addEventListener("click", () => {
        const type = document.getElementById("fraudTxType").value;
        const hex = document.getElementById("fraudTxHex").value.trim();
        const amount = Number(document.getElementById("fraudTxAmount").value);
        if (!/^\d+,\d+$/.test(hex)) {
          result.textContent = "Enter a valid hex like 3,2.";
          result.className = "mt-2 text-[10px] text-[#C84B11]";
          return;
        }
        if (!Number.isFinite(amount) || amount < 0) {
          result.textContent = "Enter a valid non-negative amount.";
          result.className = "mt-2 text-[10px] text-[#C84B11]";
          return;
        }
        const id = `TX-TEST-${Date.now()}`;
        const tx = Object.freeze({ id, type, hex_id: hex, amount });
        ledger.push(tx);
        dispositions.set(id, "pending");
        result.textContent = `Logged ${id} (${type}, ${hex}, ${amount} L). It will appear on recalculate.`;
        result.className = "mt-2 text-[10px] text-[#166534]";
      });
    }
  }

  function reset() {
    cisterns.splice(0, cisterns.length, ...DEMO_CISTERNS.map(cistern => ({ ...cistern })));
    ledger.splice(0, ledger.length, ...DEMO_LEDGER.map(tx => ({ ...tx })));
    dispositions.clear();
    DEMO_LEDGER.forEach(tx => dispositions.set(tx.id, "pending"));
    render();
  }

  function restoreSnapshot(snapshot) {
    cisterns.splice(0, cisterns.length, ...validateCisternSnapshot(snapshot));
    render();
  }

  function snapshot() {
    return cisterns.map(({ id, level_l, burn_l_per_hour }) => ({ id, level_l, burn_l_per_hour }));
  }

  function getLedger() {
    return ledger.map(tx => ({ ...tx }));
  }
  function getDispositions() {
    return Object.fromEntries(dispositions);
  }
  function setLedger(ledgerRows) {
    if (Array.isArray(ledgerRows)) {
      ledger.splice(0, ledger.length, ...ledgerRows.map(tx => ({ ...tx })));
    }
  }
  function setDispositions(map) {
    if (map && typeof map === "object") {
      dispositions.clear();
      for (const [id, value] of Object.entries(map)) {
        dispositions.set(id, value);
      }
    }
  }

  return {
    bind,
    render,
    reset,
    restoreSnapshot,
    snapshot,
    validateSnapshot: validateCisternSnapshot,
    getLedger,
    getDispositions,
    setLedger,
    setDispositions,
    getResults,
  };

  return { bind, render, reset, restoreSnapshot, snapshot, validateSnapshot: validateCisternSnapshot };
}
