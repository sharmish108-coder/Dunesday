# Data sources — DUNEWATCH

The prototype previously used synthetic (hand-weighted) environmental, historical, water, spice, and transaction data. The backend (`backend/`) now provides shared storage (SQLite at `data/dunewatch.db`) and a REST API under `/api`. Real data should be loaded through the API rather than hardcoded synthetic values.

## Intended real sources

| Domain | Source | Access | How to map to Sector 4 grid |
|--------|--------|--------|-----------------------------|
| Water levels / tides | NOAA CO-OPS Data API (`api.tidesandcurrents.noaa.gov/api/prod`) | Public | Query `product=water_level` for a nearby tide station; map station water level to cistern draw-down / pipeline crossing risk. |
| Wind / temperature | OpenWeatherMap Current Weather API (`api.openweathermap.org/data/2.5/weather`) | Free key, 1,000 calls/day | Query by lat/lon of each hex center; `wind.speed` → wind_kmh, `main.temp` → temp_c. |
| Soil moisture / historical density | NOAA NCEI / USGS / EPA regional downloads | CSV download | Interpolate to the 7 columns × 6 rows grid; flag missing cells as `INTERPOLATED`. |
| Spice / extraction ledger | Internal operational records | CSV import or `/api/cells/{key}/update` | Not a public domain; enter via CSV import or API. |

## Seeding the shared database
Create tables and load representative readings:

```sh
python3 - <<'PY'
import sqlite3
conn = sqlite3.connect("data/dunewatch.db")
cur = conn.cursor()
cur.execute("""CREATE TABLE IF NOT EXISTS sensor_records (
    key TEXT PRIMARY KEY, c INTEGER, r INTEGER, status TEXT, tremor REAL, rawSpike REAL,
    wind INTEGER, temp REAL, moisture REAL, hist REAL, windBlocked INTEGER, sandworm TEXT, sandwormProb REAL)""")
... # insert rows keyed "c,r" for c in 0..6, r in 0..5
conn.commit()
PY
```

## Limitations
- Scores are heuristic indices (0–100), not calibrated probabilities or live warnings.
- Model validation (`GET /api/model-validation`) uses tremor ≥ 3.0 as a documented outcome proxy; replace with ground-truth event records before operational use.
- Browser `localStorage` remains for demo device state; shared records require writes through the backend API.
- No authentication in MVP — add auth before production exposure.
