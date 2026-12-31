import { readRiskScore } from "./shared.js";

export function scoreSpiceSites(sites, riskByHex, { lambda = 5, fuelCostByHex = {} } = {}) {
  if (!Number.isFinite(lambda) || lambda < 0) throw new RangeError("Extraction risk weight must be non-negative.");
  return sites.map(site => {
    const riskScore = readRiskScore(riskByHex, site.hex_id);
    const fuelCost = site.fuel_cost ?? fuelCostByHex[site.hex_id] ?? 0;
    if (!Number.isFinite(site.spice_yield) || !Number.isFinite(fuelCost) || fuelCost < 0) {
      throw new RangeError(`Invalid yield or fuel cost for spice site ${site.id}.`);
    }
    return {
      ...site,
      risk_score: riskScore,
      fuel_cost: fuelCost,
      priority_score: site.spice_yield - lambda * riskScore - fuelCost,
    };
  }).sort((left, right) => right.priority_score - left.priority_score);
}

export function planHarvester({
  currentHex,
  sites,
  riskByHex,
  route,
  lambda = 5,
  highRiskThreshold = 70,
  fuelCostByHex = {},
}) {
  if (typeof route !== "function") throw new TypeError("A route callback is required for harvester planning.");
  const rankedSites = scoreSpiceSites(sites, riskByHex, { lambda, fuelCostByHex });
  const target = rankedSites.find(site => site.risk_score < highRiskThreshold);
  if (!target) {
    return { action: "PAUSE", reason: "No extraction site is below the high-risk threshold.", candidates: rankedSites };
  }
  const path = route(currentHex, target.hex_id);
  return {
    action: currentHex === target.hex_id ? "HARVEST" : "REROUTE",
    target,
    path,
    candidates: rankedSites,
  };
}
