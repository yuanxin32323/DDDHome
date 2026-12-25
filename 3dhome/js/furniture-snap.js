import { localModelBounds } from './anchored-transform.js';
import { MOVE_OBJECT_SNAP } from './xform-snap.js';

// Bounds relative to the model origin. Projecting the two scaled local axes
// keeps an offset or rotated model flush with the face of an oblique wall.
function footprint(object) {
  const box = localModelBounds(object);
  if (box.isEmpty()) return null;
  const x = Math.cos(object.rotation.y), z = -Math.sin(object.rotation.y);
  const sx = object.scale.x / 2, sz = object.scale.z / 2;
  const dx = (box.min.x + box.max.x) * sx, dz = (box.min.z + box.max.z) * sz;
  const w = (box.max.x - box.min.x) * sx, d = (box.max.z - box.min.z) * sz;
  return {
    x, z,
    project(nx, nz) {
      const u = nx * x + nz * z, v = nz * x - nx * z;
      const center = u * dx + v * dz, half = Math.abs(u * w) + Math.abs(v * d);
      return { min: center - half, max: center + half };
    },
  };
}

/** Cache the fixed faces and the moving footprint once per gesture. */
export function furnitureSnapTargets(object, walls, neighbors) {
  const moving = footprint(object), targets = [];
  if (!moving) return targets;
  function add(nx, nz, x, z, face, span, wall) {
    const normal = moving.project(nx, nz), along = moving.project(-nz, nx);
    // Intervals for the moving origin, not its geometric center.
    targets.push({ nx, nz, x, z, wall,
      low: face.min - normal.max, high: face.max - normal.min,
      alignLow: face.min - normal.min, alignHigh: face.max - normal.max,
      from: span.min - along.max, to: span.max - along.min });
  }
  for (const { x1, z1, x2, z2, thickness } of walls) {
    const length = Math.hypot(x2 - x1, z2 - z1);
    if (length < 1e-6) continue;
    add((z2 - z1) / length, (x1 - x2) / length, x1, z1,
      { min: -thickness / 2, max: thickness / 2 }, { min: 0, max: length }, true);
  }
  for (const other of neighbors) {
    if (other === object || !other.visible || other.userData.kind !== 'furniture' || other.userData.modelHidden) continue;
    const shape = footprint(other);
    if (!shape) continue;
    for (const [nx, nz] of [[shape.x, shape.z], [-shape.z, shape.x]]) {
      add(nx, nz, other.position.x, other.position.z,
        shape.project(nx, nz), shape.project(-nz, nx), false);
    }
  }
  return targets;
}

/** Resolve from the raw pointer on every move: leaving the radius releases
 * immediately. Only combine perpendicular contacts, so one never undoes another. */
export function snapFurniture(x, z, targets, radius = MOVE_OBJECT_SNAP) {
  const hits = [];
  for (const target of targets) {
    const { nx, nz, low, high, from, to, wall } = target;
    const dx = x - target.x, dz = z - target.z;
    const across = nx * dx + nz * dz, along = nx * dz - nz * dx;
    const gap = Math.max(from - along, along - to);
    if (gap > (wall ? 0 : radius)) continue;
    const consider = (at, priority) => {
      const delta = at - across;
      if (Math.abs(delta) <= radius) hits.push({ nx, nz, delta, priority });
    };
    consider(low, wall ? 0 : 1);
    consider(high, wall ? 0 : 1);
    // Align front/back edges only alongside another model, not when stacked.
    if (!wall && gap >= -radius) {
      consider(target.alignLow, 2);
      consider(target.alignHigh, 2);
    }
  }
  if (!hits.length) return null;
  hits.sort((a, b) => a.priority - b.priority || Math.abs(a.delta) - Math.abs(b.delta));
  const first = hits[0];
  const second = hits.find(h => Math.abs(first.nx * h.nx + first.nz * h.nz) < 1e-6);
  return {
    x: x + first.nx * first.delta + (second ? second.nx * second.delta : 0),
    z: z + first.nz * first.delta + (second ? second.nz * second.delta : 0),
    label: first.priority === 0 ? (second?.priority === 0 ? '墙角' : '贴墙') : '家具对齐',
  };
}
