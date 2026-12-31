import { readRiskScore } from "./shared.js";

export function assessWaterSystem({ cisterns, pipelines, riskByHex, highThreatThreshold = 70 }) {
  const cisternStatus = cisterns.map(cistern => {
    if (!(cistern.capacity_l > 0) || cistern.level_l < 0 || cistern.level_l > cistern.capacity_l || cistern.burn_l_per_hour < 0) {
      throw new RangeError(`Invalid cistern readings for ${cistern.id}.`);
    }
    const hoursToShortage = cistern.burn_l_per_hour === 0
      ? Infinity
      : cistern.level_l / cistern.burn_l_per_hour;
    return {
      ...cistern,
      hoursToShortage,
      shortageImminent: hoursToShortage <= 24,
    };
  });
  const pipelineStatus = pipelines.map(pipeline => {
    const crossings = pipeline.hex_ids.map(hexId => ({
      hexId,
      riskScore: readRiskScore(riskByHex, hexId),
    }));
    const threats = crossings.filter(crossing => crossing.riskScore >= highThreatThreshold);
    return {
      ...pipeline,
      maxRiskScore: Math.max(0, ...crossings.map(crossing => crossing.riskScore)),
      highThreatCrossings: threats,
      flagged: threats.length > 0,
    };
  });
  return { cisterns: cisternStatus, pipelines: pipelineStatus };
}
