import sqlite3

DB_PATH = "/Users/skmishra19/Dunesday/data/dunewatch.db"


class SensorRecord:
    def __init__(self, key, status="LIVE", tremor=0.0, wind=0, temp=37, moisture=0.18, hist=0.5):
        self.key = key
        self.status = status
        self.tremor = tremor
        self.wind = wind
        self.temp = temp
        self.moisture = moisture
        self.hist = hist


class AlertLog:
    def __init__(self, id, severity, ts, message, acknowledged=False):
        self.id = id
        self.severity = severity
        self.ts = ts
        self.message = message
        self.acknowledged = acknowledged


class Cistern:
    def __init__(self, id, outpost, capacity_l, level_l, burn_l_per_hour):
        self.id = id
        self.outpost = outpost
        self.capacity_l = capacity_l
        self.level_l = level_l
        self.burn_l_per_hour = burn_l_per_hour


class Pipeline:
    def __init__(self, id, label, hex_ids, maxRiskScore, flagged, highThreatCrossings):
        self.id = id
        self.label = label
        self.hex_ids = hex_ids
        self.maxRiskScore = maxRiskScore
        self.flagged = flagged
        self.highThreatCrossings = highThreatCrossings


class SpiceSite:
    def __init__(self, id, hex_id, deposit_density, spice_yield, fuel_cost, risk_score, priority_score):
        self.id = id
        self.hex_id = hex_id
        self.deposit_density = deposit_density
        self.spice_yield = spice_yield
        self.fuel_cost = fuel_cost
        self.risk_score = risk_score
        self.priority_score = priority_score


class Transaction:
    def __init__(self, id, type, hex_id, risk_score, flagged, reasons):
        self.id = id
        self.type = type
        self.hex_id = hex_id
        self.risk_score = risk_score
        self.flagged = flagged
        self.reasons = reasons


class SensorUpdate:
    def __init__(self):
        pass
