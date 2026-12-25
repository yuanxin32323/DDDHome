/** Plan-space corrections. A quarter turn exchanges the two model axes, so
 * the footprint and the anchor in the source image stay exactly where drawn. */
import { furnitureName } from './defaults.js';
import { frontOffset, frontAngle, describeFront } from './furniture-facing.js';

export function turnFurniture(item, degrees) {
  const rotation = (((item.rotation ?? 0) + degrees) % 360 + 360) % 360;
  return degrees % 180 === 0 ? { ...item, rotation }
    : { ...item, width: item.depth, depth: item.width, rotation };
}

export function changeFurnitureType(item, type) {
  const from = frontOffset(item.type), to = frontOffset(type);
  if (from !== null && to !== null) return { ...turnFurniture(item, from - to), type };
  return { ...item, type, facingLocked: false };
}

const broadFront = new Set(['wardrobe', 'sideboard', 'rack', 'counter', 'desk', 'tv', 'sofa', 'sink', 'wallAc']);
const wallFurniture = new Set([...broadFront, 'bed', 'fridge', 'toilet']);
const partners = { sofa: 'tv', tv: 'sofa', desk: 'officeChair', officeChair: 'desk', loungeChair: 'tv' };
export const canOrient = type => wallFurniture.has(type) || Object.hasOwn(partners, type);
const dot = (x, z, axis) => x * axis.x + z * axis.z;
const across = v => ({ x: -v.z, z: v.x });
const axisAt = degrees => ({ x: Math.cos(degrees * Math.PI / 180), z: Math.sin(degrees * Math.PI / 180) });

// Boxes in metres, axis a along their length and b across their thickness.
// A doorway isn't a wall to lean on. Windows keep the wall below their sill.
function wallBoxes(floor) {
  const boxes = [];
  for (const wall of floor.walls) {
    const dx = wall.x2 - wall.x1, dz = wall.z2 - wall.z1, length = Math.hypot(dx, dz);
    if (!length || !(wall.thickness > 0)) continue;
    const a = { x: dx / length, z: dz / length }, b = across(a);
    const append = (lo, hi) => {
      if (hi <= lo) return;
      const t = (lo + hi) / 2;
      boxes.push({ a, b, x: wall.x1 + a.x * t, z: wall.z1 + a.z * t, half: (hi - lo) / 2, thick: wall.thickness / 2 });
    };
    const doors = floor.doors.filter(d => d.wallId === wall.id).map(d => {
      const t = dot(d.x - wall.x1, d.z - wall.z1, a);
      return { start: t - d.width / 2, end: t + d.width / 2 };
    }).sort((u, v) => u.start - v.start);
    let start = 0;
    for (const door of doors) { append(start, door.start); start = Math.max(start, door.end); }
    append(start, length);
  }
  return boxes;
}

// Separating-axis test against the complete rotated footprint, not just the
// distance from its centre. Allow 1 cm for rounding and line thickness noise.
function overlaps(pos, f, side, halfDepth, halfWidth, wall) {
  const dx = wall.x - pos.x, dz = wall.z - pos.z;
  const c = Math.abs(dot(f.x, f.z, wall.a)), s = Math.abs(dot(f.x, f.z, wall.b));
  const d = halfDepth - .01, w = halfWidth - .01;
  return Math.abs(dot(dx, dz, f)) < d + c * wall.half + s * wall.thick &&
    Math.abs(dot(dx, dz, side)) < w + s * wall.half + c * wall.thick &&
    Math.abs(dot(dx, dz, wall.a)) < wall.half + c * d + s * w &&
    Math.abs(dot(dx, dz, wall.b)) < wall.thick + s * d + c * w;
}

// Five samples prevent a short return at one end from reversing a whole run.
// Only walls roughly parallel to the face can provide evidence of a back.
function clearance(pos, face, side, halfDepth, halfWidth, walls) {
  const gaps = [Infinity, Infinity, Infinity, Infinity, Infinity];
  for (const wall of walls) {
    const parallel = dot(wall.a.x, wall.a.z, side);
    if (Math.abs(parallel) < .966) continue;
    const dx = wall.x - pos.x, dz = wall.z - pos.z;
    const along = dot(dx, dz, side), distance = dot(dx, dz, face);
    const slope = dot(wall.a.x, wall.a.z, face);
    for (let i = 0; i < 5; i++) {
      const t = ((i - 2) * .4 * halfWidth - along) / parallel;
      if (Math.abs(t) > wall.half + .001) continue;
      const hit = distance + t * slope;
      if (hit > 0) gaps[i] = Math.min(gaps[i], hit - halfDepth - wall.thick / Math.abs(parallel));
    }
  }
  gaps.sort((a, b) => a - b);
  return { gap: gaps[2], open: gaps[1] >= .45, close: gaps[2] <= .32 && gaps[2] >= -.16 };
}

// Don't pair a TV or chair with a sofa or desk in the next room, even when
// the symbol happens to be closer through a wall than its actual partner.
function partnerVector(item, pos, positions, walls) {
  const type = partners[item.type];
  if (!type) return null;
  const office = type === 'desk' || type === 'officeChair';
  const limit = office ? 1.85 : 6;
  const candidates = [];
  for (const other of positions) {
    if (other.type !== type) continue;
    let x = other.x - pos.x, z = other.z - pos.z;
    // Aim each chair at its own place on a shared desk, not at the middle
    // of a long table. Its long edge is unchanged by a width/depth repair.
    const desk = pos.edge ? pos : other;
    if (desk.edge) {
      const t = Math.max(-desk.extent, Math.min(desk.extent, dot(x, z, desk.edge)));
      x -= t * desk.edge.x; z -= t * desk.edge.z;
    }
    const dist = Math.hypot(x, z);
    if (dist > limit || dist < (office ? .25 : .7)) continue;
    candidates.push({ x, z, dist, start: pos.edge ? { x: other.x - x, z: other.z - z } : pos });
  }
  candidates.sort((a, b) => a.dist - b.dist);
  let nearest;
  for (const candidate of candidates.slice(0, 6)) {
    const { x, z, dist, start } = candidate;
    if (nearest && dist > nearest.dist + .25) break;
    const blocked = walls.some(w => {
      const dx = w.x2 - w.x1, dz = w.z2 - w.z1, den = x * dz - z * dx;
      if (Math.abs(den) < 1e-8) return false;
      const ax = w.x1 - start.x, az = w.z1 - start.z;
      const t = (ax * dz - az * dx) / den, u = (ax * z - az * x) / den;
      return t > 0 && t < 1 && u >= 0 && u <= 1;
    });
    if (blocked) continue;
    if (!nearest) nearest = { x: x / dist, z: z / dist, dist };
    else if (dot(x, z, nearest) < 0) return null;
  }
  return nearest;
}

function dimensions(item, scale) {
  const wideZ = frontOffset(item.type) === 0;
  return { halfDepth: (wideZ ? item.width : item.depth) * scale / 2,
    halfWidth: (wideZ ? item.depth : item.width) * scale / 2 };
}

function aspectReversed(type, depth, width) {
  if (broadFront.has(type)) return depth > width * 1.4;
  if (type === 'toilet' || type === 'bed') return width > depth * 1.4;
  return false;
}

function wallIndependent(item) {
  return /中岛|岛台|吧台$|独立|双面|中置|\b(?:island|freestanding|double.sided)\b/i.test(item.name || '');
}

function readPose(item, pos, scale, walls, partner) {
  const f = axisAt(frontAngle(item) ?? ((item.rotation ?? 0) + 90)), side = across(f);
  const { halfDepth: d, halfWidth: w } = dimensions(item, scale);
  const front = clearance(pos, f, side, d, w, walls);
  const back = clearance(pos, { x: -f.x, z: -f.z }, side, d, w, walls);
  const toward = partner ? dot(f.x, f.z, partner) : 0;
  const support = wallFurniture.has(item.type) && back.close;
  const paired = toward > .72;
  return { item, front, back, support, paired, reversed: aspectReversed(item.type, d, w) };
}

function choosePose(raw, pos, scale, walls, partner) {
  const read = item => readPose(item, pos, scale, walls, partner);
  const original = read(raw);
  if (!original.reversed && original.front.open && (original.support || original.paired)) return original;
  const opposite = read(turnFurniture(raw, 180));
  // Only consider swapping axes for an implausibly long depth (or a near
  // square object with a clear side reference). Never snap a diagonal to 90°.
  const { halfDepth: d, halfWidth: w } = dimensions(raw, scale);
  const square = Math.max(d, w) <= Math.min(d, w) * 1.24;
  const candidates = original.reversed ? [] : [opposite];
  if (original.reversed || (square && !original.support && !opposite.support)) {
    candidates.push(read(turnFurniture(raw, 90)), read(turnFurniture(raw, -90)));
  }
  const supported = candidates.filter(pose => pose.front.open && pose.support);
  if (supported.length === 1) return supported[0];
  const pairs = candidates.filter(pose => pose.front.open && pose.paired);
  if (pairs.length === 1 && !original.support) return pairs[0];
  return original;
}

// Called after structural repair, before conversion into model-local scales.
// The source recognition, including any manual lock, is never mutated here.
export function createFurnitureReview({ floor, items, scale, world, autoOrient, repairs, issue }) {
  if (!scale || !items.length) return item => item;
  const walls = wallBoxes(floor);
  const positions = new Map(items.map(item => {
    const position = { type: item.type, ...world(item.x, item.y) };
    if (item.type === 'desk' && item.width > 0 && item.depth > 0) {
      position.edge = axisAt((item.rotation ?? 0) + (item.width >= item.depth ? 0 : 90));
      position.extent = Math.max(item.width, item.depth) * scale / 2;
    }
    return [item.id, position];
  }));
  return item => {
    const pos = positions.get(item.id);
    const { halfDepth, halfWidth } = dimensions(item, scale);
    const radius = Math.hypot(halfDepth, halfWidth) + .5;
    const nearby = walls.filter(w => {
      const x = pos.x - w.x, z = pos.z - w.z;
      return Math.abs(dot(x, z, w.a)) <= radius + w.half && Math.abs(dot(x, z, w.b)) <= radius + w.thick;
    });
    const name = item.name || furnitureName(item.type);
    const warn = message => issue('warning', name + ' · ' + message, 'furniture', item.id);
    const direction = frontAngle(item);
    const axis = axisAt(direction ?? ((item.rotation ?? 0) + 90));
    const collision = nearby.some(w => overlaps(pos, axis, across(axis), halfDepth, halfWidth, w));
    if (collision) warn('占地与墙体重叠，请调整位置或尺寸');
    if (direction === null || !canOrient(item.type)) return item;

    const independent = wallIndependent(item);
    const partner = partnerVector(item, pos, positions.values(), floor.walls);
    const pose = autoOrient && !item.facingLocked && !independent
      ? choosePose(item, pos, scale, nearby, partner)
      : readPose(item, pos, scale, nearby, partner);
    if (pose.item !== item) {
      const swapped = pose.item.width !== item.width;
      repairs.push({ kind: 'furniture', id: item.id,
        message: name + ' · ' + (swapped ? '对调宽深，' : '') + describeFront(pose.item) +
          (pose.support ? '（按靠墙侧）' : '（按相邻家具）') });
    }
    if (pose.front.gap < .35 && !collision) warn('正面紧邻墙体，请核对朝向');
    else if (pose.reversed && !independent) warn('宽深比例异常，请核对正面和尺寸');
    return pose.item;
  };
}
