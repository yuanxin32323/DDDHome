/**
 * Snap / ortho math for model transforms (no DOM / WebGL).
 */

export const MOVE_OBJECT_SNAP = 0.14;
export const ROT_SNAP_DEG = 15;
export const ROT_ORTHO_DEG = 90;
export const ROT_SHIFT_DEG = 45;
export const SCALE_SNAP = 0.05;

export function snapValue(v, grid) {
  if (!grid) return v;
  return Math.round(v / grid) * grid;
}

/** Keep the larger delta; zero the other so motion stays axis-aligned from start. */
export function orthoFromStart(x, z, startX, startZ) {
  const dx = Math.abs(x - startX);
  const dz = Math.abs(z - startZ);
  if (dx === 0 && dz === 0) return { x: startX, z: startZ, axis: null };
  if (dx >= dz) return { x, z: startZ, axis: "x" };
  return { x: startX, z, axis: "z" };
}

export function lockAxisFromStart(x, z, startX, startZ, axis) {
  if (axis === "x") return { x, z: startZ };
  if (axis === "z") return { x: startX, z };
  return { x, z };
}

export function snapAngleDeg(deg, step) {
  if (!step) return deg;
  return Math.round(deg / step) * step;
}

export function snapToNearest(value, candidates, maxDist) {
  let best = value;
  let bestD = maxDist;
  if (!Array.isArray(candidates) || !(maxDist > 0)) return best;
  for (const c of candidates) {
    if (!Number.isFinite(c)) continue;
    const d = Math.abs(value - c);
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return best;
}

/**
 * Rotation increment in degrees.
 * ortho → 90° (Shift → 45°); snap → 15° (Shift → 5°); Shift alone → 15°.
 */
export function rotationStepDeg({ snapEnabled = false, ortho = false, shift = false } = {}) {
  if (ortho) return shift ? ROT_SHIFT_DEG : ROT_ORTHO_DEG;
  if (snapEnabled) return shift ? 5 : ROT_SNAP_DEG;
  if (shift) return ROT_SNAP_DEG;
  return 0;
}

export function applyMoveSnap(x, z, opts = {}) {
  const {
    startX = x,
    startZ = z,
    snapEnabled = false,
    ortho = false,
    axisLock = null,
    grid = 0.1,
    xs = [],
    zs = [],
    objectSnap = MOVE_OBJECT_SNAP,
  } = opts;

  let nx = x;
  let nz = z;
  let locked = null;
  if (axisLock === "x" || axisLock === "z") {
    ({ x: nx, z: nz } = lockAxisFromStart(nx, nz, startX, startZ, axisLock));
    locked = axisLock;
  } else if (ortho) {
    const o = orthoFromStart(nx, nz, startX, startZ);
    nx = o.x;
    nz = o.z;
    locked = o.axis;
  }
  if (snapEnabled) {
    if (locked !== "z") {
      const ox = snapToNearest(nx, xs, objectSnap);
      nx = ox !== nx ? ox : snapValue(nx, grid);
    }
    if (locked !== "x") {
      const oz = snapToNearest(nz, zs, objectSnap);
      nz = oz !== nz ? oz : snapValue(nz, grid);
    }
  }
  return { x: nx, z: nz };
}

export function applyRotateSnap(deg, opts = {}) {
  const step = rotationStepDeg(opts);
  return snapAngleDeg(deg, step);
}

export function applyScaleSnap(v, enabled, step = SCALE_SNAP) {
  if (!enabled) return v;
  return Math.max(0.1, snapValue(v, step));
}
