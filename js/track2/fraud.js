import { readRiskScore } from "./shared.js";

export const DEMO_LEDGER = Object.freeze([
  Object.freeze({ id: "TX-1001", type: "spice_loss_claim", hex_id: "0,0", amount: 72 }),
  Object.freeze({ id: "TX-1002", type: "emergency_water_draw", hex_id: "3,2", amount: 180 }),
  Object.freeze({ id: "TX-1003", type: "spice_loss_claim", hex_id: "5,4", amount: 210 }),
  Object.freeze({ id: "TX-1004", type: "emergency_water_draw", hex_id: "1,1", amount: 95 }),
  Object.freeze({ id: "TX-1005", type: "spice_loss_claim", hex_id: "2,4", amount: 130 }),
  Object.freeze({ id: "TX-1006", type: "supply_requisition", hex_id: "4,1", amount: 60 }),
  Object.freeze({ id: "TX-1007", type: "emergency_water_draw", hex_id: "0,5", amount: 150 }),
  Object.freeze({ id: "TX-1008", type: "spice_loss_claim", hex_id: "3,2", amount: 88 }),
  Object.freeze({ id: "TX-1009", type: "fuel_advance", hex_id: "6,2", amount: 200 }),
  Object.freeze({ id: "TX-1010", type: "spice_loss_claim", hex_id: "1,4", amount: 160 }),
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
