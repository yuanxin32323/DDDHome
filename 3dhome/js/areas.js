/** Floor-local areas. A device's installation height never changes its area. */
import { findClosedLoops, pointInPolygon, polygonArea, polygonCentroid } from './draw-geom.js';

const EPS = 1e-6;

// Default styles stay implicit so an untouched area round-trips as before.
export const AREA_FILL_COLOR = '#3A4A5C';
export const AREA_FILL_TRANSPARENCY = 84;

export function areaFillOverrides({ fillColor, fillTransparency }) {
  const result = {};
  if (typeof fillColor === 'string' && /^#[0-9a-f]{6}$/i.test(fillColor) && fillColor.toUpperCase() !== AREA_FILL_COLOR) {
    result.fillColor = fillColor.toUpperCase();
  }
  if (Number.isInteger(fillTransparency) && fillTransparency >= 0 && fillTransparency <= 100 && fillTransparency !== AREA_FILL_TRANSPARENCY) {
    result.fillTransparency = fillTransparency;
  }
  return result;
}

export function containsPoint(points, { x, z }) {
  if (!points || points.length < 3 || !Number.isFinite(x) || !Number.isFinite(z)) return false;
  return pointInPolygon(x, z, points) || onBoundary(points, { x, z });
}

function onBoundary(points, { x, z }) {
  // Include a device mounted exactly on the perimeter, on every side.
  return points.some((a, i) => {
    const b = points[(i + 1) % points.length];
    if (x < Math.min(a.x, b.x) - EPS || x > Math.max(a.x, b.x) + EPS ||
        z < Math.min(a.z, b.z) - EPS || z > Math.max(a.z, b.z) + EPS) return false;
    return Math.abs((b.x - a.x) * (z - a.z) - (b.z - a.z) * (x - a.x)) <= EPS * Math.hypot(b.x - a.x, b.z - a.z);
  });
}

const turn = (a, b, p) => (b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x);

export function validAreaBoundary(points) {
  if (points.length < 3 || !points.every(p => Number.isFinite(p.x) && Number.isFinite(p.z)) ||
      Math.abs(polygonArea(points)) < 1e-4) return false;
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const a = points[i], b = points[(i + 1) % n];
    if (Math.hypot(b.x - a.x, b.z - a.z) < EPS) return false;
    for (let j = i + 2; j < n; j++) {
      if (!i && j === n - 1) continue;
      const c = points[j], d = points[(j + 1) % n];
      if (Math.max(a.x, b.x) < Math.min(c.x, d.x) || Math.max(c.x, d.x) < Math.min(a.x, b.x) ||
          Math.max(a.z, b.z) < Math.min(c.z, d.z) || Math.max(c.z, d.z) < Math.min(a.z, b.z)) continue;
      if (turn(a,b,c) * turn(a,b,d) <= 0 && turn(c,d,a) * turn(c,d,b) <= 0) return false;
    }
  }
  return true;
}


// Walk the last stroke from its start, not backwards from the pointer. The
// first edge reached closes the loop; discard both the lead-in and overshoot.
export function closingAreaLoop(points, end, radius = 0) {
  if (points.length < 3) return null;
  const start = points.at(-1), dx = end.x - start.x, dz = end.z - start.z;
  const length = Math.hypot(dx, dz);
  if (length < EPS) return null;
  let best = null;
  for (let i = 0; i < points.length - 2; i++) {
    const a = points[i], b = points[i + 1];
    const ux = b.x - a.x, uz = b.z - a.z, det = dx * uz - dz * ux;
    if (Math.abs(det) < EPS * EPS) continue;
    const ax = a.x - start.x, az = a.z - start.z;
    const t = (ax * uz - az * ux) / det;
    const u = (ax * dz - az * dx) / det;
    if (t * length <= EPS || (t - 1) * length > radius + EPS || u < -EPS || u > 1 + EPS || (best && t >= best.t)) continue;
    const point = u <= EPS ? a : u >= 1 - EPS ? b : { x: start.x + dx * t, z: start.z + dz * t };
    const boundary = [point, ...points.slice(point === b ? i + 2 : i + 1)];
    if (validAreaBoundary(boundary)) best = { t, boundary };
  }
  return best?.boundary || null;
}

export function areaAt(zones, position) {
  let best = null, smallest = Infinity;
  for (const zone of zones || []) {
    if (!containsPoint(zone.points, position)) continue;
    const area = Math.abs(polygonArea(zone.points));
    // A smaller sub-area wins. On a shared edge between equal-sized
    // neighbours, the most recently drawn area wins deterministically.
    if (area > EPS && area <= smallest + EPS) { best = zone; smallest = area; }
  }
  return best;
}

export function followsPosition(device) {
  return device.roomAuto === true || !device.zoneId;
}

// Names are display data, never identifiers. A manual binding follows the
// selected zone even when another area has the same name or overlaps it.
export function deviceArea(device, zones = []) {
  return followsPosition(device) ? areaAt(zones, device)
    : zones.find(zone => zone.id === device.zoneId && hasBoundary(zone)) || null;
}

export function deviceAreaName(device, zones) {
  return deviceArea(device, zones)?.name || '';
}

export function assignDeviceArea(device, zones) {
  if (followsPosition(device)) {
    delete device.zoneId;
    device.roomAuto = true;
  }
  device.room = deviceAreaName(device, zones);
}

// Concave polygons can have a centroid outside their perimeter. In that
// case put the label halfway along the longest interior scanline interval.
export function areaCenter(points) {
  const center = polygonCentroid(points);
  if (pointInPolygon(center.x, center.z, points) && !onBoundary(points, center)) return center;
  const levels = [...new Set(points.map(p => p.z))].sort((a, b) => a - b);
  let longest = 0, best = points[0] || center;
  for (let k = 1; k < levels.length; k++) {
    const z = (levels[k - 1] + levels[k]) / 2;
    const xs = [];
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length];
      if ((a.z > z) !== (b.z > z)) xs.push(a.x + (b.x - a.x) * (z - a.z) / (b.z - a.z));
    }
    xs.sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i += 2) {
      if (xs[i] - xs[i - 1] > longest) {
        longest = xs[i] - xs[i - 1];
        best = { x: (xs[i] + xs[i - 1]) / 2, z };
      }
    }
  }
  return { x: best.x, z: best.z };
}

// Measure the nearest edge in text-aspect coordinates. The square inscribed
// in that circle becomes a safe text rectangle, including at concave corners.
export function areaNameBox(points, aspect, maxHeight) {
  const { x, z } = areaCenter(points);
  let height = maxHeight;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    const ax = (a.x - x) / aspect, az = a.z - z;
    const dx = (b.x - a.x) / aspect, dz = b.z - a.z;
    const t = Math.max(0, Math.min(1, -(ax * dx + az * dz) / (dx * dx + dz * dz || 1)));
    height = Math.min(height, 1.3 * Math.hypot(ax + t * dx, az + t * dz));
  }
  return { x, z, width: height * aspect, height };
}

export function nextAreaName(zones) {
  const names = new Set(zones.map(item => item.name));
  let i = 1;
  while (names.has('区域 ' + i)) i++;
  return '区域 ' + i;
}

export const hasBoundary = zone => zone.points?.length >= 3;

// Always start at the original boundary. Sliding along an edge should not
// move it lengthwise or distort the neighbouring corners.
export function dragAreaBoundary(points, { kind, index }, dx, dz) {
  const next = (index + 1) % points.length;
  const a = points[index], b = points[next];
  if (kind === 'edge') {
    const nx = a.z - b.z, nz = b.x - a.x;
    const offset = (dx * nx + dz * nz) / (nx * nx + nz * nz);
    dx = nx * offset;
    dz = nz * offset;
  }
  return points.map((p, i) => i === index || (kind === 'edge' && i === next)
    ? { x: p.x + dx, z: p.z + dz } : p);
}

export function setBoundary(zone, points) {
  zone.points = points.map(({ x, z }) => ({ x, z }));
  if (!containsPoint(points, zone)) Object.assign(zone, areaCenter(points));
  return zone;
}

// An unfinished area is an ordinary zone with no perimeter. Completing it
// keeps its identity, label, styles and bindings in one undoable operation.
export function addArea(floor, points, id, targetId) {
  const pending = floor.zones.filter(zone => !hasBoundary(zone));
  if (targetId) {
    const target = pending.find(zone => zone.id === targetId);
    return target ? setBoundary(target, points) : null;
  }
  const inside = pending.filter(zone => containsPoint(points, zone));
  if (inside.length === 1) return setBoundary(inside[0], points);
  const zone = setBoundary({ id, name: nextAreaName(floor.zones), entityId: null }, points);
  floor.zones.push(zone);
  return zone;
}

// AI recognition provides name pins, not saved zones. Build polygons only
// from validated, split wall segments. Ambiguous labels remain unbounded.
export function buildRecognizedZones(floor, pins) {
  const used = new Set(['walls', 'doors', 'windows', 'furniture']
    .flatMap(key => (floor[key] || []).map(item => item.id)));
  const reserved = new Set(pins.map(pin => pin.id));
  let seq = 0;
  function newId(preferred) {
    let id = preferred;
    if (!id || used.has(id)) {
      do { id = 'zone-import-' + (++seq); } while (used.has(id) || reserved.has(id));
    }
    used.add(id);
    return id;
  }

  const pending = pins.map(({ id, name, x, z }) =>
    ({ id: newId(id), name: name.trim(), x, z, entityId: null, points: [] }));
  for (const zone of pending) if (!zone.name) zone.name = nextAreaName(pending);
  const zones = [];
  const loops = findClosedLoops(floor.walls, { quantize: .001, minArea: .1 })
    .filter(loop => validAreaBoundary(loop.points));
  const matches = new Map(pending.map(zone => [zone, loops.filter(loop => containsPoint(loop.points, zone))]));
  for (const loop of loops) {
    const candidates = pending.filter(zone => matches.get(zone).includes(loop));
    if (candidates.length === 1 && matches.get(candidates[0]).length === 1) {
      setBoundary(candidates[0], loop.points);
    } else if (!candidates.length) {
      zones.push(setBoundary({ id: newId(), name: nextAreaName([...zones, ...pending]), entityId: null }, loop.points));
    }
  }
  return [...zones, ...pending];
}

export function captureAreas(floor) {
  return {
    zones: structuredClone(floor.zones),
    assignments: (floor.devices || []).map(({ id, room, roomAuto, zoneId }) => ({ id, room, roomAuto, zoneId })),
    sceneAssignments: (floor.sceneTags || []).map(({ id, zoneId }) => ({ id, zoneId })),
  };
}

export function restoreAreas(floor, snapshot) {
  floor.zones = structuredClone(snapshot.zones);
  const scenes = new Map((snapshot.sceneAssignments || []).map(({ id, zoneId }) => [id, zoneId]));
  for (const tag of floor.sceneTags || []) {
    if (!scenes.has(tag.id)) continue;
    if (scenes.get(tag.id)) tag.zoneId = scenes.get(tag.id);
    else delete tag.zoneId;
  }
  const assignments = new Map(snapshot.assignments.map(item => [item.id, item]));
  for (const device of floor.devices || []) {
    const saved = assignments.get(device.id);
    if (!saved || (followsPosition(saved) && followsPosition(device))) continue;
    for (const key of ['room', 'roomAuto', 'zoneId']) {
      if (saved[key] === undefined) delete device[key];
      else device[key] = saved[key];
    }
  }
}
