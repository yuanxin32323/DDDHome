import { WALL_H } from './constants.js';

export function defaultOpeningSize(kind, wallHeight = WALL_H) {
  const width = kind === 'window' ? 1.2 : .85;
  const height = kind === 'window' ? Math.min(1, wallHeight - .9) : Math.min(WALL_H, wallHeight);
  return height < .2 ? null : { width, height };
}

/** Project the wall midpoint into each free interval, keeping the closest fit.
 * Cuts use the same along-wall coordinates as the rendered holes. */
export function centeredWallOpening(wall, cuts, kind) {
  const { id, length, height: wallHeight } = wall.userData;
  const size = defaultOpeningSize(kind, wallHeight);
  if (!size) return null;
  const { width, height } = size;
  // The width editor requires 8 cm of free wall beyond the opening.
  const margin = width / 2 + .04;
  const occupied = cuts.map(cut => [cut.along - cut.width / 2, cut.along + cut.width / 2])
    .sort((a, b) => a[0] - b[0]);
  occupied.push([length, length]);
  let start = 0, offset = null;
  for (const [end, next] of occupied) {
    const low = start + margin, high = end - margin;
    if (low <= high + 1e-6) {
      const candidate = Math.max(low, Math.min(high, length / 2)) - length / 2;
      if (offset === null || Math.abs(candidate) < Math.abs(offset)) offset = candidate;
    }
    start = Math.max(start, next);
  }
  if (offset === null) return null;
  const rotY = wall.rotation.y || 0;
  return { id, width, height, rotY, x: wall.position.x + offset * Math.cos(rotY), z: wall.position.z - offset * Math.sin(rotY) };
}
