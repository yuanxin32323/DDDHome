export const MARKER_GRID_SIZE = 48;
export const MARKER_GRID_HYSTERESIS = 8;

/** Keep a previous cell until its expanded boundary is crossed. */
export function clusterMarkers(points, previous = new Map(), excluded = new Set()) {
  const cells = new Map();
  const groups = new Map();
  const singles = [];
  for (const point of points) {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
    if (excluded.has(point.id)) {
      singles.push(point);
      continue;
    }
    let col = Math.floor(point.x / MARKER_GRID_SIZE);
    let row = Math.floor(point.y / MARKER_GRID_SIZE);
    const old = previous.get(point.id);
    if (old && point.x >= old.col * MARKER_GRID_SIZE - MARKER_GRID_HYSTERESIS
      && point.x < (old.col + 1) * MARKER_GRID_SIZE + MARKER_GRID_HYSTERESIS
      && point.y >= old.row * MARKER_GRID_SIZE - MARKER_GRID_HYSTERESIS
      && point.y < (old.row + 1) * MARKER_GRID_SIZE + MARKER_GRID_HYSTERESIS) {
      ({ col, row } = old);
    }
    cells.set(point.id, { col, row });
    const key = `${col}:${row}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(point);
  }
  const clusters = [];
  for (const [key, members] of groups) {
    if (members.length === 1) singles.push(members[0]);
    else clusters.push({
      id: `screen:${key}`,
      ids: members.map((point) => point.id).sort(),
      x: members.reduce((sum, point) => sum + point.x, 0) / members.length,
      y: members.reduce((sum, point) => sum + point.y, 0) / members.length,
    });
  }
  return { cells, singles, clusters };
}

/** Stable 44px hit areas on 48px slots; selected/dragged anchors stay fixed. */
export function placeMarkerGroups(points, fixedIds, width, height, previous = new Map()) {
  const placements = new Map();
  const occupied = [];
  const overflow = [];
  const intersects = (a, b) => Math.abs(a.x - b.x) < 46 && Math.abs(a.y - b.y) < 46;
  for (const point of points) {
    if (!fixedIds.has(point.id)) continue;
    placements.set(point.id, { x: point.x, y: point.y });
    occupied.push(point);
  }
  const slots = [];
  for (let y = 24; y <= height - 24; y += 48) {
    for (let x = 24; x <= width - 24; x += 48) slots.push({ x, y });
  }
  for (const point of points.filter((item) => !fixedIds.has(item.id)).sort((a, b) => a.id.localeCompare(b.id))) {
    const available = slots.filter((slot) => !occupied.some((other) => intersects(slot, other)));
    available.sort((a, b) => Math.hypot(a.x - point.x, a.y - point.y) - Math.hypot(b.x - point.x, b.y - point.y));
    let target = available[0];
    if (!target) { overflow.push(point.id); continue; }
    const old = previous.get(point.id);
    const retained = old && available.find((slot) => slot.x === old.x && slot.y === old.y);
    if (retained && Math.hypot(retained.x - point.x, retained.y - point.y)
      <= Math.hypot(target.x - point.x, target.y - point.y) + 8) target = retained;
    placements.set(point.id, target);
    occupied.push(target);
  }
  return { placements, overflow };
}
