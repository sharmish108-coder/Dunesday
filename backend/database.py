import sqlite3

DB_PATH = "/Users/skmishra19/Dunesday/data/dunewatch.db"


def get_connection():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    conn = get_connection()
    cur = conn.cursor()
    cur.execute("""
        CREATE TABLE IF NOT EXISTS sensor_records (
            key TEXT PRIMARY KEY,
            status TEXT NOT NULL DEFAULT 'LIVE',
            tremor REAL,
            wind INTEGER,
            temp REAL,
            moisture REAL,
            hist REAL,
            cell_id TEXT,
            sensor_status TEXT DEFAULT 'LIVE'
        )
    """)
    cur.execute("CREATE INDEX IF NOT EXISTS idx_key ON sensor_records(key)")
    cur.execute("CREATE TABLE IF NOT EXISTS alert_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, severity TEXT, ts TEXT, message TEXT, acknowledged BOOLEAN DEFAULT 0)")
    cur.execute("CREATE TABLE IF NOT EXISTS cisterns (id TEXT PRIMARY KEY, outpost TEXT, capacity_l INTEGER, level_l INTEGER, burn_l_per_hour INTEGER)")
    cur.execute("CREATE TABLE IF NOT EXISTS pipelines (id TEXT PRIMARY KEY, label TEXT, hex_ids TEXT, maxRiskScore INTEGER, flagged INTEGER, highThreatCrossings TEXT)")
    cur.execute("CREATE TABLE IF NOT EXISTS spice_sites (id TEXT PRIMARY KEY, hex_id TEXT, deposit_density REAL, spice_yield INTEGER, fuel_cost INTEGER, risk_score REAL, priority_score REAL)")
    cur.execute("CREATE TABLE IF NOT EXISTS transactions (id TEXT PRIMARY KEY, type TEXT, hex_id TEXT, risk_score REAL, flagged INTEGER, reasons TEXT)")
    conn.commit()
    print("Database initialized at", DB_PATH)


if __name__ == "__main__":
    init_db()
