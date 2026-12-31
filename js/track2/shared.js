export function readRiskScore(riskByHex, hexId) {
  const value = riskByHex instanceof Map ? riskByHex.get(hexId) : riskByHex?.[hexId];
  if (!Number.isFinite(value) || value < 0 || value > 100) {
    throw new RangeError(`Hex ${hexId} must have a risk_score from 0 to 100.`);
  }
  return value;
}
