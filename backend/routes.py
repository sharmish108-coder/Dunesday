from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from backend.database import get_connection
from backend.models import SensorRecord, AlertLog, Cistern, Pipeline, SpiceSite, Transaction, SensorUpdate


router = APIRouter(prefix="/api", tags=["DUNEWATCH"])


class SensorCreate(BaseModel):
    column: str
    row: int
    tremor_sigma: float
    wind_kmh: int
    temp_c: float
    moisture: float
    historical_density: float
    cell_id: str | None = None
    sensor_status: str | None = None


class SensorUpdate(BaseModel):
    key: str
    status: str
    tremor: float
    wind: int
    temp: float
    moisture: float
    hist: float
    cell_id: str | None = None
    sensor_status: str | None = None


@router.get("/cells")
async def listCells():
    conn = get_connection()
    cur = conn.cursor()
    rows = cur.execute(
        "SELECT key, c, r, status, tremor, rawSpike, wind, temp, moisture, hist, sandworm, windBlocked FROM sensor_records ORDER BY c, r"
    ).fetchall()
    cells = []
    for row in rows:
        cells.append({
            "key": row[0],
            "c": row[1],
            "r": row[2],
            "status": row[3],
            "tremor": row[4],
            "raw_spike": row[5],
            "wind": row[6],
            "temp": row[7],
            "moisture": row[8],
            "hist": row[9],
            "sandworm": row[10],
            "wind_blocked": row[11],
        })
    return {"cells": cells}


@router.get("/cell/{key}")
async def getCell(key: str):
    conn = get_connection()
    cur = conn.cursor()
    row = cur.execute(
        "SELECT status, tremor, rawSpike, wind, temp, moisture, hist, windBlocked, sandworm, sandwormProb FROM sensor_records WHERE key=?", (key,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail=f"Cell {key} not found.")
    return {
        "key": key,
        "status": row[0],
        "tremor": row[1],
        "raw_spike": row[2],
        "wind": row[3],
        "temp": row[4],
        "moisture": row[5],
        "hist": row[6],
        "wind_blocked": row[7],
        "sandworm": row[8],
        "sandworm_probability": row[9] if row[9] else None,
    }


@router.post("/cells/{key}/update")
async def updateCell(key: str, data: SensorUpdate):
    conn = get_connection()
    cur = conn.cursor()
    values = [data.status, data.tremor, data.rawSpike, data.wind, data.temp, data.moisture, data.hist]
    if data.cell_id or data.sensor_status:
        values.extend([data.cell_id or "", data.sensor_status or ""])
    cur.execute(
        "UPDATE sensor_records SET status=?, tremor=?, rawSpike=?, wind=?, temp=?, moisture=?, hist=?, windBlocked=?, sandworm=?, sandwormProb=? WHERE key=?",
        values,
        (key,),
    )
    conn.commit()
    return {"updated": True}


@router.get("/alert-logs")
async def listAlerts():
    conn = get_connection()
    cur = conn.cursor()
    rows = cur.execute(
        "SELECT id, severity, ts, message, acknowledged FROM alert_logs ORDER BY id DESC LIMIT 100 OFFSET 0"
    ).fetchall()
    logs = [{"id": int(r[0]), "severity": r[1], "ts": r[2], "message": r[3], "acknowledged": bool(r[4])} for r in rows]
    return {"logs": logs}


@router.get("/alerts")
async def alerts():
    conn = get_connection()
    cur = conn.cursor()
    rows = cur.execute(
        "SELECT id, severity, ts, message, acknowledged FROM alert_logs ORDER BY id ASC LIMIT 100 OFFSET 0"
    ).fetchall()
    logs = [{"id": int(r[0]), "severity": r[1], "ts": r[2], "message": r[3], "acknowledged": bool(r[4])} for r in rows]
    return {"logs": logs}


@router.get("/operations")
async def operations():
    conn = get_connection()
    cur = conn.cursor()
    cisterns = cur.execute("SELECT * FROM cisterns ORDER BY id").fetchall()
    pipelines = cur.execute("SELECT * FROM pipelines ORDER BY id").fetchall()
    spice = cur.execute("SELECT * FROM spice_sites ORDER BY id").fetchall()
    trans = cur.execute("SELECT * FROM transactions ORDER BY id").fetchall()
    return {
        "cisterns": [{"id": r[0], "outpost": r[1], "capacity_l": r[2], "level_l": r[3], "burn_l_per_hour": r[4]} for r in cisterns],
        "pipelines": [{"id": r[0], "label": r[1], "hex_ids": r[2], "maxRiskScore": r[3], "flagged": r[4], "highThreatCrossings": r[5]} for r in pipelines],
        "spice_sites": [{"id": r[0], "hex_id": r[1], "deposit_density": r[2], "spice_yield": r[3], "fuel_cost": r[4], "risk_score": r[5], "priority_score": r[6]} for r in spice],
        "transactions": [{"id": r[0], "type": r[1], "hex_id": r[2], "risk_score": r[3], "flagged": r[4], "reasons": r[5]} for r in trans],
    }


# Model validation: compare predictions against historical outcomes and report accuracy/false alarms.
@router.get("/predictions/{cell_key}")
async def predict_cell(cell_key: str):
    conn = get_connection()
    cur = conn.cursor()
    row = cur.execute(
        "SELECT status, tremor, rawSpike, wind, temp, moisture, hist, windBlocked, sandworm, sandwormProb FROM sensor_records WHERE key=?", (cell_key,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail=f"Cell {cell_key} not found.")
    status, tremor, rawSpike, wind, temp, moisture, hist, windBlocked, sandworm, sandwormProb = row
    # Feature contributions (baseline heuristic; same bounds as frontend model.js)
    tremor_pts = min(52, round(tremor * 15.5))
    hist_pts = min(24, round(hist * 36))
    temp_pts = max(0, min(12, round(max(0, temp - 34) * 0.85)))
    moisture_pts = max(0, min(8, round(max(0, 0.35 - moisture) * 28)))
    wind_pts = 0 if windBlocked else min(8, round(max(0, wind - 25) * 0.18))
    base = tremor_pts + hist_pts + temp_pts + moisture_pts + wind_pts
    effective = max(4, min(98, round(base)))
    confidence = {
        "band": "±10 points",
        "note": "Baseline heuristic (not trained); confidence interval reflects input rounding and clamp bounds.",
        "live": status == "LIVE",
    }
    return {
        "cell_key": cell_key,
        "status": status,
        "features": {
            "tremor": tremor,
            "raw_spike": rawSpike,
            "wind": wind,
            "temp": temp,
            "moisture": moisture,
            "hist": hist,
            "wind_blocked": windBlocked,
        },
        "contributions": {
            "tremor": tremor_pts,
            "historical_density": hist_pts,
            "temperature": temp_pts,
            "moisture": moisture_pts,
            "wind": wind_pts,
        },
        "predicted_risk": effective,
        "alert_above_threshold": effective >= 70,
        "confidence": confidence,
        "limitation": "Scores are illustrative heuristic indices (0–100), not calibrated probabilities or live warnings.",
    }


@router.get("/historical-check/{cell_key}")
async def historical_check(cell_key: str):
    conn = get_connection()
    cur = conn.cursor()
    row = cur.execute(
        "SELECT status, tremor, rawSpike, wind, temp, moisture, hist, windBlocked, sandworm, sandwormProb FROM sensor_records WHERE key=?", (cell_key,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail=f"Cell {cell_key} not found.")
    return {
        "cell_key": cell_key,
        "status": row[0],
        "historical_tremor": row[1],
        "historical_raw_spike": row[2],
        "historical_wind": row[3],
        "historical_temp": row[4],
        "historical_moisture": row[5],
        "historical_hist": row[6],
        "historical_wind_blocked": row[7],
        "historical_sandworm": row[8],
        "historical_sandworm_probability": row[9] if row[9] else None,
    }


@router.get("/model-validation")
async def modelValidation():
    """Validate predictions against tremor-based historical outcomes and report accuracy and false alarms."""
    conn = get_connection()
    cur = conn.cursor()
    rows = cur.execute(
        "SELECT key, tremor, rawSpike, wind, temp, moisture, hist, windBlocked FROM sensor_records ORDER BY c, r"
    ).fetchall()
    predictions = []
    total = 0
    true_pos = false_pos = true_neg = false_neg = 0
    threshold = 70
    for row in rows:
        key, tremor, rawSpike, wind, temp, moisture, hist, windBlocked = row
        tremor_pts = min(52, round(tremor * 15.5))
        hist_pts = min(24, round(hist * 36))
        temp_pts = max(0, min(12, round(max(0, temp - 34) * 0.85)))
        moisture_pts = max(0, min(8, round(max(0, 0.35 - moisture) * 28)))
        wind_pts = 0 if windBlocked else min(8, round(max(0, wind - 25) * 0.18))
        base = tremor_pts + hist_pts + temp_pts + moisture_pts + wind_pts
        effective = max(4, min(98, round(base)))
        # Historical outcome proxy: cell experienced a documented tremor event (tremor >= 3.0)
        actual_event = 1 if tremor >= 3.0 else 0
        predicted_event = 1 if effective >= threshold else 0
        predictions.append({
            "cell_key": key,
            "predicted_risk": effective,
            "actual_event": actual_event,
            "predicted_event": predicted_event,
        })
        total += 1
        if predicted_event == 1 and actual_event == 1:
            true_pos += 1
        elif predicted_event == 0 and actual_event == 0:
            true_neg += 1
        elif predicted_event == 1 and actual_event == 0:
            false_pos += 1
        else:
            false_neg += 1
    accuracy = round((true_pos + true_neg) / total, 4) if total else 0
    precision = round(true_pos / (true_pos + false_pos), 4) if (true_pos + false_pos) else 0
    recall = round(true_pos / (true_pos + false_neg), 4) if (true_pos + false_neg) else 0
    fpr = round(false_pos / (false_pos + true_neg), 4) if (false_pos + true_neg) else 0
    fnr = round(false_neg / (false_neg + true_pos), 4) if (false_neg + true_pos) else 0
    # Wilson score confidence interval for accuracy
    import math
    z = 1.96  # 95% CI
    p = accuracy
    n = total
    denom = 1 + z * z / n
    center = (p + z * z / (2 * n)) / denom
    half = (z / denom) * math.sqrt((p * (1 - p) / n) + (z * z / (4 * n * n)))
    ci = [round(max(0, center - half), 4), round(min(1, center + half), 4)]
    return {
        "total_cells": total,
        "threshold": threshold,
        "confusion_matrix": {
            "true_positives": true_pos,
            "true_negatives": true_neg,
            "false_positives": false_pos,
            "false_negatives": false_neg,
        },
        "accuracy": accuracy,
        "precision": precision,
        "recall": recall,
        "false_alarm_rate": fpr,
        "miss_rate": fnr,
        "confidence_interval_95": ci,
        "predictions": predictions,
        "limitation": "Validation uses tremor >= 3.0 as a documented historical outcome proxy. Real validation requires ground-truth event records, geographic/time alignment, and independent calibration.",
    }
