# DUNEWATCH

**Explore environmental risk signals, compare safer routes, and review simulated alerts.**

**PROTOTYPE: https://dunesday-1jh9.vercel.app/**

DUNEWATCH is a browser-based environmental monitoring demo. It combines a grid of sensor readings with transparent heuristic scores, an interactive risk map, scenario simulations, and route planning.

![Illustration of the DUNEWATCH Sector 4 terrain grid, sensor points, and route](./dunewatch-analytics-landscape.svg)

> **Demo notice:** The default dataset and scenarios are synthetic. Scores are heuristic indices from 0–100, not calibrated probabilities, live forecasts, or operational warnings.

## What you can do

- Inspect a 7 × 6 environmental risk grid and switch between risk, activity, tremor, and sensor coverage layers.
- Compare the direct path with a risk-weighted A* route, then adjust convoy safety priority and score thresholds.
- Scrub the forecast timeline to explore simulated threat drift.
- Run tremor, wind-filter, dust-outage, and sandworm scenarios; review the resulting signals and route changes.
- Import a local sensor CSV, inspect risk analytics, and review or export session alerts.
- Export the current risk grid and an analytics snapshot.

## Run locally

No package installation or build step is required. From the repository directory, start a static web server:

```sh
python3 -m http.server 8000
```

On Windows, use `py -m http.server 8000`. Then open:

<http://localhost:8000/dunewatch_environmental_threat_prediction_mvp.html>

The page loads Tailwind CSS, Chart.js, and fonts from CDNs, so an internet connection is needed for the complete presentation. The signal and analytics charts include basic fallbacks if Chart.js is unavailable.

## Import sensor data

Select **Choose File** or **Import Sensor CSV** on the Command Map. Required headers:

```csv
column,row,tremor_sigma,wind_kmh,temp_c,moisture,historical_density
3,2,3.8,24,43,0.26,0.52
```

Coordinates use columns `0–6` and rows `0–5`. Each coordinate may appear only once. Values must be within these ranges:

| Field | Valid values |
| --- | --- |
| `column` | Integer, 0–6 |
| `row` | Integer, 0–5 |
| `tremor_sigma` | 0–10 |
| `wind_kmh` | 0–200 |
| `temp_c` | -100–100 |
| `moisture` | 0–1 |
| `historical_density` | 0–1 |

Optional columns are `cell_id` and `sensor_status` (`LIVE` or `INTERPOLATED`). At least one row must be `LIVE`; missing grid cells are estimated from neighboring readings. CSV files are limited to 1 MB and are processed in the browser, not uploaded.

## How scores work

The preview uses deterministic, hand-weighted rules rather than a trained machine-learning model. The activity index is displayed as:

```text
0.58 × risk score
+ 0.27 × normalized tremor
+ 0.15 × historical density
```

The map’s risk score also factors in tremor, historical density, temperature, moisture, and filtered wind signals. See **Model & Method** in the app for the routing cost and a visual breakdown of the demo weights. Field use would require calibrated local data, independent validation, and human review.

## Project files

| File | Purpose |
| --- | --- |
| `dunewatch_environmental_threat_prediction_mvp.html` | App structure, navigation, and page content |
| `dunewatch.app.js` | Grid model, scenarios, routing, analytics, and exports |
| `dunewatch.styles.css` | Shared theme, layout, and responsive styling |
| `dunewatch-logo.png` | DUNEWATCH brand mark |
| `dunewatch-analytics-landscape.svg` | Analytics page illustration |
| `dunewatch-alert-radar.svg` | Alerts page illustration |
