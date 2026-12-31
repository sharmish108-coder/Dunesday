#!/usr/bin/env bash
# DUNEWATCH MVP verification
set -euo pipefail

echo "== Run unit tests =="
npm test

echo
echo "== Backend health =="
if curl -sf http://localhost:8001/health >/dev/null 2>&1; then
  echo "OK /api/health up"
else
  echo "WARN backend not running; start: python3 -m uvicorn backend.main:app --port 8001"
fi

echo
echo "== Model validation metrics =="
if curl -sf http://localhost:8001/api/model-validation >/tmp/mv.json 2>/dev/null; then
  node -e '
  const d = JSON.parse(require("fs").readFileSync("/tmp/mv.json","utf8"));
  console.log("total_cells:", d.total_cells);
  console.log("accuracy:", d.accuracy);
  console.log("precision:", d.precision);
  console.log("recall:", d.recall);
  console.log("false_alarm_rate:", d.false_alarm_rate);
  console.log("miss_rate:", d.miss_rate);
  console.log("ci95:", JSON.stringify(d.confidence_interval_95));
  '
else
  echo "WARN /api/model-validation unavailable"
fi

echo
echo "== Exported CSV header definitions (source inspection) =="
grep -n 'risk_score_0_to_100\|severity,status,message\|record_type,id,hex_id' js/main.js js/track2/dashboard.js | sed 's/^/  /'

echo
echo "== Accessibility checklist (manual / automated with axe) =="
grep -q '<html lang="en"' dunewatch_environmental_threat_prediction_mvp.html && echo "OK html lang" || echo "MISS html lang"
grep -q 'viewport' dunewatch_environmental_threat_prediction_mvp.html && echo "OK viewport meta" || echo "MISS viewport meta"
grep -q 'aria-' dunewatch_environmental_threat_prediction_mvp.html && echo "OK ARIA attributes present" || echo "MISS ARIA attributes"
grep -q 'prefers-reduced-motion' js/main.js && echo "OK reduced-motion handling" || echo "MISS reduced-motion handling"

echo
echo "== Mobile layout check (media queries present) =="
grep -q '@media' dunewatch.styles.css dunewatch.utilities.css && echo "OK responsive media queries" || echo "MISS media queries"

echo
echo "Verification complete."
