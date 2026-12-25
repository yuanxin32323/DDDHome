/** Optional, draft-only corrections. Never write them back to the AI result. */
import { findOuterLoop, projectPointToSegment } from './draw-geom.js';
import { normalizeWalls } from './wall-topology.js';

// Match complete fixture labels only: “岛台厨房”, “飘窗区” etc. can be real areas.
export function isFixtureLabel(name) {
  return /^(?:中?岛台|飘窗(?:台)?|(?:西厨)?吧台|(?:自砌|成品)?浴缸|洗手盆|洗手台|洗脸盆|洗漱台|马桶|坐便器|电视柜|衣柜|鞋柜|餐边柜|橱柜|沙发|餐桌|书桌|床头柜|洗衣机|冰箱)$/.test(
    String(name || '').replace(/\s/g, ''));
}

const length = w => Math.hypot(w.x2 - w.x1, w.z2 - w.z1);
const smallStep = w => length(w) > 0 && length(w) <= .1001 && (w.x1 === w.x2 || w.z1 === w.z2);
const ends = [1, 2];
const between = (v, lo, hi) => v >= lo && v <= hi;

// A small step is only a candidate when two *opposing* runs continue on
// either side. A free stub, a corner, a return or a diagonal isn't one.
function continuation(walls, step, end, axis, along) {
  const at = step[axis + end], start = step[along + end];
  const neighbors = walls.filter(w => w[axis + 1] === at && w[axis + 2] === at
    && (w[along + 1] === start || w[along + 2] === start) && length(w) >= .15);
  if (neighbors.length !== 1) return null;
  const wall = neighbors[0];
  const delta = wall[along + 1] + wall[along + 2] - 2 * start;
  return { wall, at, direction: Math.sign(delta) };
}

function moveRun(walls, step, side, target, axis, along, onOutline, openings) {
  // Move a contiguous straight run as a unit, not the one endpoint that
  // touched the step. Otherwise an orthogonal partition becomes diagonal.
  const { at, wall } = side;
  let lo = Math.min(wall[along + 1], wall[along + 2]), hi = Math.max(wall[along + 1], wall[along + 2]);
  const aligned = walls.filter(w => w[axis + 1] === at && w[axis + 2] === at);
  let changed;
  do {
    changed = false;
    for (const w of aligned) {
      const a = Math.min(w[along + 1], w[along + 2]), b = Math.max(w[along + 1], w[along + 2]);
      if (a > hi || b < lo || (a >= lo && b <= hi)) continue;
      lo = Math.min(lo, a); hi = Math.max(hi, b); changed = true;
    }
  } while (changed);

  const edits = new Map();
  for (const w of walls) {
    if (w === step) continue;
    // Moving a partition across an otherwise unchanged cross-wall can put
    // a new junction inside an opening. Neither host has to be shortened.
    if (w[along + 1] === w[along + 2] && between(w[along + 1], lo, hi) &&
        between(target, Math.min(w[axis + 1], w[axis + 2]), Math.max(w[axis + 1], w[axis + 2])) &&
        openings.some(op => op.wallId === w.id && Math.abs(op[axis] - target) < op.width / 2 - .001)) return null;
    for (const n of ends) {
      if (w[axis + n] !== at || !between(w[along + n], lo, hi)) continue;
      if (onOutline(w['x' + n], w['z' + n]) || (w.x1 !== w.x2 && w.z1 !== w.z2)) return null;
      if (!edits.has(w)) edits.set(w, { ...w });
      edits.get(w)[axis + n] = target;
    }
  }
  for (const [before, after] of edits) {
    if (length(after) < Math.min(.15, length(before)) - 1e-6 && !smallStep(before)) return null;
    if (length(after) === 0 || (before[axis + 1] - before[axis + 2]) * (after[axis + 1] - after[axis + 2]) < 0) return null;
    for (const op of openings) {
      if (op.wallId !== before.id) continue;
      const hit = projectPointToSegment(op.x, op.z, after.x1, after.z1, after.x2, after.z2);
      if (hit.dist > Math.max(.12, after.thickness) || Math.min(hit.t, 1 - hit.t) * hit.length < op.width / 2 - .001) return null;
    }
  }
  return { edits, wall, span: hi - lo };
}

/**
 * Work on the compiler's temporary metre coordinates only, before splitting.
 * Lock the actual exterior, including concave corners. Keep any unresolved
 * short segments for the normal validator; never erase arbitrary short walls.
 */
export function repairWallSteps(walls, openings, repairs) {
  const steps = walls.filter(smallStep).sort((a, b) => length(a) - length(b));
  if (!steps.length) return;
  const outer = findOuterLoop(normalizeWalls(walls, 0, 900), { quantize: .001, minArea: .1 });
  if (!outer) return;
  const onOutline = (x, z) => outer.points.some((a, i) => {
    const b = outer.points[(i + 1) % outer.points.length];
    return projectPointToSegment(x, z, a.x, a.z, b.x, b.z).dist < .001;
  });
  for (const step of steps) {
    if (!smallStep(step) || openings.some(o => o.wallId === step.id) ||
        onOutline((step.x1 + step.x2) / 2, (step.z1 + step.z2) / 2)) continue;
    const [axis, along] = step.x1 !== step.x2 ? ['x', 'z'] : ['z', 'x'];
    const a = continuation(walls, step, 1, axis, along), b = continuation(walls, step, 2, axis, along);
    if (!a || !b || a.direction === b.direction) continue;
    const [choice] = [moveRun(walls, step, a, b.at, axis, along, onOutline, openings),
      moveRun(walls, step, b, a.at, axis, along, onOutline, openings)]
      .filter(Boolean).sort((x, y) => x.edits.size - y.edits.size || x.span - y.span);
    if (!choice) continue;
    for (const [wall, edit] of choice.edits) Object.assign(wall, edit);
    walls.splice(walls.indexOf(step), 1);
    repairs.push({ kind: 'walls', id: choice.wall.id, message: `对齐连续墙线，合并 ${(length(step) * 100).toFixed(1)} 厘米错位短段` });
  }
}
