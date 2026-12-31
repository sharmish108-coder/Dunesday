import { readRiskScore } from "./shared.js";

export const DEMO_LEDGER = Object.freeze([
  Object.freeze({ id: "TX-1001", type: "spice_loss_claim", hex_id: "0,0", amount: 72 }),
  Object.freeze({ id: "TX-1002", type: "emergency_water_draw", hex_id: "3,2", amount: 180 }),
]);

export function flagTransactions(transactions, riskByHex, { lowRiskCeiling = 30 } = {}) {
  return transactions.map(transaction => {
    const riskScore = readRiskScore(riskByHex, transaction.hex_id);
    const isRelevantType = ["spice_loss_claim", "emergency_water_draw"].includes(transaction.type);
    const reasons = isRelevantType && riskScore <= lowRiskCeiling
      ? ["Reported loss or emergency draw occurred in a low-risk hex."]
      : [];
    return { ...transaction, risk_score: riskScore, flagged: reasons.length > 0, reasons };
  });
}
