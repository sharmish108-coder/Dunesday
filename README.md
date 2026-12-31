# DUNEWATCH

**Explore environmental risk signals, compare safer routes, and review simulated alerts.**

**PROTOTYPE: https://dunesday-1jh9.vercel.app/**

DUNEWATCH is a browser-based environmental monitoring prototype. It combines sensor features with transparent heuristic scores, an interactive hex grid, scenario simulations, and risk-weighted A* route planning.

![Illustration of the DUNEWATCH Sector 4 terrain grid, sensor points, and route](./dunewatch-analytics-landscape.svg)

> **Prototype notice:** Default readings and scenarios are synthetic. Scores are illustrative indices from 0–100, not calibrated probabilities, live forecasts, or operational warnings.

## Run locally

The application runs as static files; no backend or build step is needed to use the checked-in assets:

```sh
python3 -m http.server 8000
```

On Windows, use `py -m http.server 8000`. Open <http://localhost:8000/index.html>.

Tailwind utilities are compiled into the local `dunewatch.utilities.css`, so the layout and theme work offline. Chart.js and Google Fonts are pinned/loaded from CDNs; if they are unavailable, the app uses local font fallbacks and chart fallbacks. A network connection is needed for those optional enhancements.

## Use the prototype

1. **Command Map:** Inspect a zone and switch between threat risk, sandworm activity, tremor, and sensor coverage layers.
2. **Scenarios:** Trigger tremor, wind-filter, dust-outage, or sandworm cases to see scores, alerts, and routes respond.
3. **Import data:** Download the CSV template, fill it with readings, and import it locally in the browser.
4. **Route planning:** Set start and destination zones, adjust convoy safety priority, and compare the direct and risk-weighted routes. Forecast controls model simulated threat drift.
5. **Operations:** Review cistern time-to-shortage, pipeline crossings, spice site priorities/A* harvester routes, and flagged synthetic ledger entries. Edit cistern levels and burn rates, then export an operations CSV report.
6. **Analytics and Alerts:** Review grid summaries, hotspots, event counts, search/filter alerts, acknowledge events, and export results.
7. **Reset:** **Reset to Demo Defaults** clears imported readings, saved settings, and alert history and restores synthetic operation inputs.

Imported data, thresholds, active scenarios, route settings, alerts, and edited cistern readings persist in the current browser's `localStorage`. This is device/browser-local state, not a shared database or server upload.

## Import sensor data

Required headers:

```csv
column,row,tremor_sigma,wind_kmh,temp_c,moisture,historical_density
3,2,3.8,24,43,0.26,0.52
```

Columns are integers `0–6`; rows are integers `0–5`; each coordinate may occur only once. Valid ranges are tremor `0–10`, wind `0–200 km/h`, temperature `-100–100 °C`, moisture `0–1`, and historical density `0–1`. Optional columns are `cell_id` and `sensor_status` (`LIVE` or `INTERPOLATED`). At least one row must be `LIVE`; missing zones are estimated from neighboring readings. Files are limited to 1 MB and are processed in the browser.

## Architecture

```text
.
├── index.html
├── dunewatch.app.js                 # ES-module browser entry point
├── dunewatch.utilities.css          # checked-in, compiled Tailwind utilities
├── dunewatch.styles.css             # authored design system and responsive rules
├── assets/                          # local JPEG page imagery
├── js/
│   ├── config.js                    # grid, scoring, threshold, and CSV settings
│   ├── csv.js                       # CSV parser and safe CSV cell serializer
│   ├── main.js                      # app orchestration and event handling
│   ├── map-renderer.js              # hex-grid canvas drawing and hit-test geometry
│   ├── model.js                     # feature scores and forecast risk
│   ├── track2/dashboard.js          # integrated water, extraction, and ledger view
│   ├── render.js                    # safe summaries and alert rendering
│   ├── routing.js                  # hex-grid neighbors and A*
│   ├── state.js                    # versioned localStorage operations
│   ├── ui.js                       # view navigation
│   └── track2/                     # independent Track 2 domain hooks
├── styles/tailwind.css              # Tailwind source directives
├── tailwind.config.cjs
└── tests/core.test.js
```

The Operations view composes Track 2 data-in/data-out hooks that use the same per-hex `risk_score` source:

- `water.js`: editable cistern burn-rate/time-to-shortage estimates and pipeline high-threat crossings.
- `extraction.js`: spice yield minus risk-weighted cost and fuel, with pause/reroute planning through a supplied A* route callback.
- `fraud.js`: synthetic transaction examples and low-risk loss-claim/emergency-draw flags.

The Operations dashboard runs on synthetic data in the browser; it is not connected to a backend or real water, extraction, or financial systems. The pure hooks can accept data from a future FastAPI service without changing their scoring interfaces.

## Build CSS and run tests

Node.js 20+ is only required to rebuild styles and run the test suite:

```sh
npm install
npm run build:css
npm test
```

Tests use Node's built-in `node:test` runner and cover CSV parsing/size validation, formula-safe CSV serialization, scoring and forecast decay, risk-weighted A*, persistence helpers, cistern state validation, and Track 2 water, extraction, and ledger rules.

## Scoring and operational limits

The preview uses deterministic, hand-weighted rules rather than a trained model. The risk score factors tremor, historical density, temperature, moisture, and filtered wind. The **activity index** is derived directly from the rounded risk-score components (tremor + historical density + temperature + moisture + wind), so the displayed activity score always equals the sum of its component contributions exactly.

The routing cost is `cost(u→v) = dist + λ · risk_score(v)`. `Model & Method` describes the demo routing cost. Real-world use requires representative data, geographic/time alignment, calibration, independent validation, uncertainty reporting, security review, and human oversight.

### Track 2 additions (Operations & Analytics)

- **Live Impact KPI strip:** Harvesters paused, pipelines flagged, lowest water buffer (hours), and direct-vs-safe route risk avoided.
- **Water transfer card:** redistribution suggestion derived from editable cistern level (L) and burn rate (L/h).
- **Fraud ledger:** 10 synthetic transactions with risk-based reasons, per-row Approve/Escalate/Dismiss dispositions, plus a log-test-transaction form.
- **Analytics charts:** compact water hours-to-depletion, spice yield (active vs. rerouted), and fraud flags by reason views.

## Security notes

- HTML uses a restrictive Content Security Policy; the pinned Chart.js CDN script has Subresource Integrity.
- Page images and the Tailwind utility build are local.
- CSV imports are size-limited and validated; exported text cells are protected against spreadsheet formula injection.
- Persisted state is validated before restoring and remains local to the browser profile.

## Backend & shared storage

A FastAPI backend (`backend/`) provides shared storage in `data/dunewatch.db` (SQLite) and a REST API under `/api`:

- `GET /api/health` — service health
- `GET /api/cells` — all grid sensor records
- `GET /api/cell/{key}` — single cell
- `POST /api/cells/{key}/update` — update a cell
- `GET /api/alerts` / `GET /api/alert-logs` — alert log
- `GET /api/operations` — cisterns, pipelines, spice sites, transactions
- `GET /api/predictions/{cell_key}` — predicted risk score with feature contributions and confidence band
- `GET /api/historical-check/{cell_key}` — stored historical values for comparison
- `GET /api/model-validation` — accuracy, precision, recall, false-alarm rate, miss rate, and 95% Wilson CI

Start it with:

```sh
python3 -m uvicorn backend.main:app --port 8001
```

Browser `localStorage` still holds demo device state; shared records live only when written through the backend API. See `DEPLOY.md` for hosting, monitoring, error reporting, and operational limitations.

## Real data sources

Demo readings were seeded from hand-weighted rules. Intended real sources are documented in `data/README.md` (NOAA CO-OPS water levels, OpenWeatherMap wind/temperature, NOAA/USGS soil moisture/historical density; spice/ledger as internal records). Replace seeded values through the API before operational use.

## Verification

Run `./verify.sh` to execute the unit tests, check backend health/model-validation metrics, inspect exported CSV header definitions, and review the accessibility/responsive checklist.

