import { CONFIG } from "./config.js";
import { cellKey, makeH3Id } from "./model.js";

function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  let quoteClosed = false;
  text = text.replace(/^\uFEFF/, "");

  const finishField = () => {
    row.push(field);
    field = "";
    quoteClosed = false;
  };
  const finishRow = () => {
    finishField();
    if (row.some(value => value.trim() !== "")) rows.push(row);
    row = [];
  };

  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (inQuotes) {
      if (character === '"' && text[index + 1] === '"') {
        field += '"';
        index++;
      } else if (character === '"') {
        inQuotes = false;
        quoteClosed = true;
      } else {
        field += character;
      }
      continue;
    }

    if (character === ",") {
      finishField();
    } else if (character === "\n" || character === "\r") {
      if (character === "\r" && text[index + 1] === "\n") index++;
      finishRow();
    } else if (quoteClosed) {
      if (!/\s/.test(character)) throw new Error("Unexpected text after a quoted CSV value.");
    } else if (character === '"') {
      if (field.trim() !== "") throw new Error("A quoted CSV value must start at the beginning of its field.");
      field = "";
      inQuotes = true;
    } else {
      field += character;
    }
  }

  if (inQuotes) throw new Error("CSV contains an unclosed quoted field.");
  if (field !== "" || row.length > 0) finishRow();
  return rows;
}

export function parseSensorCsv(text) {
  if (typeof text !== "string") throw new TypeError("CSV content must be text.");
  if (new TextEncoder().encode(text).byteLength > CONFIG.csv.maxBytes) {
    throw new Error("CSV files must be 1 MB or smaller.");
  }

  const rows = parseCsvRows(text);
  if (rows.length < 2) throw new Error("CSV needs a header row and at least one sensor row.");

  const headers = rows[0].map(value => value.trim().toLowerCase());
  if (new Set(headers).size !== headers.length) throw new Error("CSV header names must be unique.");
  const required = ["column", "row", "tremor_sigma", "wind_kmh", "temp_c", "moisture", "historical_density"];
  const missingHeaders = required.filter(header => !headers.includes(header));
  if (missingHeaders.length) throw new Error(`Missing required columns: ${missingHeaders.join(", ")}.`);
  const indexes = Object.fromEntries(headers.map((header, index) => [header, index]));
  const seen = new Set();
  const records = [];

  const readNumber = (values, name, min, max, integer, rowNumber) => {
    const raw = values[indexes[name]]?.trim();
    const value = Number(raw);
    if (raw === "" || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
      throw new Error(`CSV row ${rowNumber}: ${name} must be ${integer ? "an integer" : "a number"} from ${min} to ${max}.`);
    }
    return value;
  };

  for (let index = 1; index < rows.length; index++) {
    const values = rows[index];
    const rowNumber = index + 1;
    if (values.length !== headers.length) {
      throw new Error(`CSV row ${rowNumber}: expected ${headers.length} columns, found ${values.length}.`);
    }
    const column = readNumber(values, "column", 0, CONFIG.grid.cols - 1, true, rowNumber);
    const row = readNumber(values, "row", 0, CONFIG.grid.rows - 1, true, rowNumber);
    const key = cellKey(column, row);
    if (seen.has(key)) throw new Error(`CSV row ${rowNumber}: duplicate grid coordinate (${column}, ${row}).`);
    seen.add(key);

    const status = indexes.sensor_status === undefined
      ? "LIVE"
      : values[indexes.sensor_status].trim().toUpperCase();
    if (status !== "LIVE" && status !== "INTERPOLATED") {
      throw new Error(`CSV row ${rowNumber}: sensor_status must be LIVE or INTERPOLATED.`);
    }
    const id = indexes.cell_id === undefined ? "" : values[indexes.cell_id].trim();
    if (id && id !== makeH3Id(column, row)) {
      throw new Error(`CSV row ${rowNumber}: cell_id does not match column and row.`);
    }

    records.push({
      key,
      status,
      tremor: readNumber(values, "tremor_sigma", 0, 10, false, rowNumber),
      wind: readNumber(values, "wind_kmh", 0, 200, false, rowNumber),
      temp: readNumber(values, "temp_c", -100, 100, false, rowNumber),
      moisture: readNumber(values, "moisture", 0, 1, false, rowNumber),
      hist: readNumber(values, "historical_density", 0, 1, false, rowNumber),
    });
    if (records.length > CONFIG.grid.cols * CONFIG.grid.rows) {
      throw new Error(`CSV cannot contain more than ${CONFIG.grid.cols * CONFIG.grid.rows} sensor rows.`);
    }
  }

  if (!records.some(record => record.status === "LIVE")) {
    throw new Error("CSV needs at least one LIVE sensor row so missing zones can be estimated.");
  }
  return records;
}

export function sanitizeCsvCell(value) {
  const raw = String(value);
  const safe = typeof value === "string" && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}
