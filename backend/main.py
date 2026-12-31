import sqlite3
from fastapi import FastAPI

from backend.database import get_connection
from backend.routes import router


app = FastAPI(title="DUNEWATCH Backend API", version="1.0.0")
app.include_router(router)


@app.get("/health")
async def health():
    return {"status": "ok"}


@app.on_event("startup")
def startup():
    conn = get_connection()
    cur = conn.cursor()
    cur.execute("""CREATE TABLE IF NOT EXISTS sensor_records (
        key TEXT PRIMARY KEY,
        c INTEGER,
        r INTEGER,
        status TEXT NOT NULL DEFAULT 'LIVE',
        tremor REAL,
        rawSpike REAL,
        wind INTEGER,
        temp REAL,
        moisture REAL,
        hist REAL,
        windBlocked INTEGER,
        sandworm TEXT,
        sandwormProb REAL)""")
    cur.execute("CREATE INDEX IF NOT EXISTS idx_key ON sensor_records(key)")
    cur.execute("""CREATE TABLE IF NOT EXISTS alert_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, severity TEXT, ts TEXT, message TEXT, acknowledged BOOLEAN DEFAULT 0)""")
    cur.execute("""CREATE TABLE IF NOT EXISTS cisterns (id TEXT PRIMARY KEY, outpost TEXT, capacity_l INTEGER, level_l INTEGER, burn_l_per_hour INTEGER)""")
    cur.execute("""CREATE TABLE IF NOT EXISTS pipelines (id TEXT PRIMARY KEY, label TEXT, hex_ids TEXT, maxRiskScore INTEGER, flagged INTEGER, highThreatCrossings TEXT)""")
    cur.execute("""CREATE TABLE IF NOT EXISTS spice_sites (id TEXT PRIMARY KEY, hex_id TEXT, deposit_density REAL, spice_yield INTEGER, fuel_cost INTEGER, risk_score REAL, priority_score REAL)""")
    cur.execute("""CREATE TABLE IF NOT EXISTS transactions (id TEXT PRIMARY KEY, type TEXT, hex_id TEXT, risk_score REAL, flagged INTEGER, reasons TEXT)""")
    conn.commit()
