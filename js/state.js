import { CONFIG } from "./config.js";

export function readPersistedState(storage) {
  const raw = storage.getItem(CONFIG.persistence.key);
  if (raw === null) return null;
  const value = JSON.parse(raw);
  if (!value || typeof value !== "object" || value.version !== CONFIG.persistence.version) {
    throw new Error("Saved DUNEWATCH session uses an unsupported format.");
  }
  return value;
}

export function writePersistedState(storage, snapshot) {
  storage.setItem(CONFIG.persistence.key, JSON.stringify({
    ...snapshot,
    version: CONFIG.persistence.version,
  }));
}

export function clearPersistedState(storage) {
  storage.removeItem(CONFIG.persistence.key);
}
