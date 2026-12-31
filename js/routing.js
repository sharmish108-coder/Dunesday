import { CONFIG } from "./config.js";

export function getNeighbors(column, row) {
  const { cols, rows } = CONFIG.grid;
  const oddRow = row & 1;
  const directions = oddRow
    ? [[1, 0], [0, -1], [1, -1], [-1, 0], [0, 1], [1, 1]]
    : [[1, 0], [-1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
  return directions
    .map(([dc, dr]) => [column + dc, row + dr])
    .filter(([c, r]) => c >= 0 && c < cols && r >= 0 && r < rows)
    .map(([c, r]) => `${c},${r}`);
}

export function hexDistance(first, second) {
  const firstQ = first.c - (first.r - (first.r & 1)) / 2;
  const secondQ = second.c - (second.r - (second.r & 1)) / 2;
  const dq = firstQ - secondQ;
  const dr = first.r - second.r;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
}

export function runAStar({
  cells,
  startKey,
  goalKey,
  weightLambda = 0,
  getRisk = cell => cell.risk,
}) {
  if (!cells?.[startKey] || !cells?.[goalKey]) {
    throw new RangeError("A* start and goal must refer to existing grid cells.");
  }
  if (!Number.isFinite(weightLambda) || weightLambda < 0) {
    throw new RangeError("A* risk weight must be a non-negative number.");
  }

  const open = [startKey];
  const cameFrom = {};
  const gScore = Object.fromEntries(Object.keys(cells).map(key => [key, Infinity]));
  const fScore = { ...gScore };
  const goal = cells[goalKey];
  gScore[startKey] = 0;
  fScore[startKey] = hexDistance(cells[startKey], goal);
  const closed = new Set();

  while (open.length > 0) {
    open.sort((left, right) => fScore[left] - fScore[right]);
    const current = open.shift();
    if (current === goalKey) {
      const path = [current];
      let cursor = current;
      while (cameFrom[cursor]) {
        cursor = cameFrom[cursor];
        path.unshift(cursor);
      }
      return path;
    }

    closed.add(current);
    const cell = cells[current];
    for (const neighbor of getNeighbors(cell.c, cell.r)) {
      if (closed.has(neighbor) || !cells[neighbor]) continue;
      const risk = getRisk(cells[neighbor]);
      if (!Number.isFinite(risk)) throw new TypeError(`Invalid risk score for grid cell ${neighbor}.`);
      const nextCost = gScore[current] + 1 + weightLambda * risk / 100;
      if (nextCost < gScore[neighbor]) {
        cameFrom[neighbor] = current;
        gScore[neighbor] = nextCost;
        fScore[neighbor] = nextCost + hexDistance(cells[neighbor], goal);
        if (!open.includes(neighbor)) open.push(neighbor);
      }
    }
  }
  return [];
}
