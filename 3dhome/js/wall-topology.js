/** Shared, data-only wall splitting for imported layouts and AI drafts. */
import { projectPointToSegment } from './draw-geom.js';

const round = value => Math.round(value * 1000) / 1000;
const cross = (ax, az, bx, bz) => ax * bz - az * bx;
const key = point => `${round(point.x)},${round(point.z)}`;
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

/** Split crossings/T-junctions, snap close endpoints, remove duplicate segments. */
export function normalizeWalls(input, epsilon = .05, maxSegments = Infinity) {
  const walls = input.map(wall => ({ ...wall, sources: new Set([wall.id]) }));
  const endpoints = walls.flatMap(w => [{ wall: w, x: 'x1', z: 'z1' }, { wall: w, x: 'x2', z: 'z2' }]);
  const anchors = [];
  for (const p of endpoints) {
    const value = { x: p.wall[p.x], z: p.wall[p.z] };
    const close = anchors.find(other => dist(value, other) <= epsilon);
    if (close) { p.wall[p.x] = close.x; p.wall[p.z] = close.z; }
    else anchors.push(value);
  }
  for (const p of endpoints) {
    let best;
    for (const other of walls) {
      if (other === p.wall) continue;
      const hit = projectPointToSegment(p.wall[p.x], p.wall[p.z], other.x1, other.z1, other.x2, other.z2);
      if (hit.dist <= epsilon && hit.t > .001 && hit.t < .999 && (!best || hit.dist < best.dist)) best = hit;
    }
    if (best) { p.wall[p.x] = best.x; p.wall[p.z] = best.z; }
  }
  const cuts = walls.map(() => [0, 1]);
  for (let i = 0; i < walls.length; i++) for (let j = i + 1; j < walls.length; j++) {
    const a = walls[i], b = walls[j];
    const ax = a.x2 - a.x1, az = a.z2 - a.z1, bx = b.x2 - b.x1, bz = b.z2 - b.z1;
    const denominator = cross(ax, az, bx, bz);
    if (Math.abs(denominator) > 1e-9) {
      const cx = b.x1 - a.x1, cz = b.z1 - a.z1;
      const t = cross(cx, cz, bx, bz) / denominator, u = cross(cx, cz, ax, az) / denominator;
      if (t >= -1e-6 && t <= 1 + 1e-6 && u >= -1e-6 && u <= 1 + 1e-6) {
        cuts[i].push(Math.max(0, Math.min(1, t))); cuts[j].push(Math.max(0, Math.min(1, u)));
      }
    } else {
      for (const [source, target, index] of [[a, b, j], [b, a, i]]) for (const end of [1, 2]) {
        const hit = projectPointToSegment(source[`x${end}`], source[`z${end}`], target.x1, target.z1, target.x2, target.z2);
        if (hit.dist < .001) cuts[index].push(hit.t);
      }
    }
  }
  const unique = new Map();
  for (const [index, wall] of walls.entries()) {
    const values = [...new Set(cuts[index].map(t => Math.round(t * 1e8) / 1e8))].sort((a, b) => a - b);
    for (let part = 1; part < values.length; part++) {
      const at = t => ({ x: round(wall.x1 + (wall.x2 - wall.x1) * t), z: round(wall.z1 + (wall.z2 - wall.z1) * t) });
      const a = at(values[part - 1]), b = at(values[part]);
      if (dist(a, b) < .001) continue;
      const edge = [key(a), key(b)].sort().join('|');
      if (unique.has(edge)) unique.get(edge).sources.add(wall.id);
      else unique.set(edge, { ...wall, id: `${wall.id}-s${part}`, x1: a.x, z1: a.z, x2: b.x, z2: b.z, sources: new Set(wall.sources) });
      if (unique.size > maxSegments) return [];
    }
  }
  return [...unique.values()];
}
