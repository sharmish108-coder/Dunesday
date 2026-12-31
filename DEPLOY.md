# DUNEWATCH Deployment

## Hosting choice
Run the backend as a Python FastAPI service behind a reverse proxy.

Recommended: a single container image on **Render/Railway/Heroku** (free/low tier) or a small VM with **systemd + nginx**. Static frontend assets (`dunewatch_environmental_threat_prediction_mvp.html`, `js/`, `dunewatch.styles.css`, `dunewatch.utilities.css`) can be served from the same host or fronted by **Vercel/Netlify/GitHub Pages** if kept client-only.

Example container command:

```dockerfile
FROM python:3.13-slim
WORKDIR /app
COPY backend /app/backend
RUN pip install fastapi uvicorn
EXPOSE 8001
CMD ["python", "-m", "uvicorn", "backend.main:app", "--host", "0.0.0.0", "--port", "8001"]
```

Serve static HTML assets separately (they are build-free static files). Keep `npm run build:css`/`npm test` available for the UI and test suite.

## Production monitoring & error reporting
- **Error reporting:** Sentry (free tier) or Logtail/Honeybadger. Initialize at app startup and on uncaught exceptions; capture HTTP 500s, import failures, and persistence errors.
- **Uptime/latency:** Health check `GET /api/health` polled by an uptime monitor (UptimeRobot/Pingdom). Alert on non-200 or >2s latency.
- **Logs:** Structured stdout logs shipped to CloudWatch/Datadog/Logtail. Retain 30 days.
- **Browser-side:** window.onerror + unhandledrejection forwarded to `/api/alerts` (severity WARN) so client errors surface in the shared alert log.

## Shared storage
SQLite database at `/Users/skmishra19/Dunesday/data/dunewatch.db` (tables: `sensor_records`, `alert_logs`, `cisterns`, `pipelines`, `spice_sites`, `transactions`). Backed up nightly; do not rely on ephemeral container storage.

## Data sources (intended real data)
Replace seeded demo readings with these public/trustworthy sources:

| Domain | Source | Notes |
|--------|--------|-------|
| Water levels / tides | NOAA CO-OPS Data API (`api.tidesandcurrents.noaa.gov`) | Water level station IDs, e.g. station-level hourly heights; requires no key for public endpoints. |
| Wind / temperature | OpenWeatherMap Current Weather API (`api.openweathermap.org/data/2.5/weather`) | Requires free API key; 1,000 calls/day free. |
| Soil moisture / historical density | NOAA NCEI / USGS / EPA regional datasets | Downloadable CSVs; align to the 7×6 Sector 4 grid by lat/lon. |
| Spice / extraction ledger | Not a public domain — treat `spice_sites`/`transactions` as internal operational records entered via CSV import or the API. |

## Operational limitations
- Scores are heuristic indices (0–100), not calibrated probabilities or live warnings.
- Prediction model: hand-weighted rules (tremor × 15.5, historical density × 36, etc.) clamped to 4–98; accuracy/false alarms reported by `GET /api/model-validation` use tremor ≥ 3.0 as an outcome proxy — replace with ground-truth events before operational use.
- Browser `localStorage` still holds demo device state; shared records live only when written through the backend API.
- No authentication in MVP — add auth before exposing to production users.
- Chart.js/Google Fonts are CDN-loaded; offline fallbacks exist locally.

## Validation results (seeded baseline)
`GET /api/model-validation` returns accuracy, precision, recall, false-alarm rate, miss rate, and a 95% Wilson confidence interval computed across the current cells.
