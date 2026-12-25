/**
 * Pure 2D helpers for wall drawing, opening snap, and closed areas.
 */
import { GRID, WALL_T, WALL_CLOSE_SNAP, WALL_ENDPOINT_SNAP, WALL_T_JUNCTION_SNAP } from './constants.js';

export function hypot2(ax, az, bx, bz) {
  return Math.hypot(ax - bx, az - bz);
}

export function quantize(v, q = 0.05) {
  return Math.round(v / q) * q;
}

export function nodeKey(x, z, q = 0.05) {
  return `${quantize(x, q)},${quantize(z, q)}`;
}

/** Project P onto segment AB. */
export function projectPointToSegment(px, pz, x1, z1, x2, z2) {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-12) {
    return { x: x1, z: z1, t: 0, dist: hypot2(px, pz, x1, z1), length: 0 };
  }
  let t = ((px - x1) * dx + (pz - z1) * dz) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const x = x1 + t * dx;
  const z = z1 + t * dz;
  return { x, z, t, dist: hypot2(px, pz, x, z), length: Math.sqrt(lenSq) };
}

export function findNearestEndpoint(px, pz, endpoints, maxDist) {
  let best = null;
  let bestD = maxDist;
  for (const p of endpoints) {
    const d = hypot2(px, pz, p.x, p.z);
    if (d <= bestD) {
      bestD = d;
      best = p;
    }
  }
  return best ? { x: best.x, z: best.z, dist: bestD, id: best.id } : null;
}

export function canCloseChain(px, pz, origin, segmentCount, maxDist = 0.38, minSegments = 2) {
  if (!origin || segmentCount < minSegments) return false;
  return hypot2(px, pz, origin.x, origin.z) <= maxDist;
}

/** Intersect the extension ray with actual wall segments, keeping the opposite end fixed. */
export function snapWallLength(fixed, direction, length, segments, radius = WALL_T_JUNCTION_SNAP) {
  let best = null, distance = radius;
  const along = (x, z) => (x - fixed.x) * direction.x + (z - fixed.z) * direction.z;
  const across = (x, z) => (z - fixed.z) * direction.x - (x - fixed.x) * direction.z;
  function consider(at, wall, interior) {
    const delta = Math.abs(at - length);
    if (at < .2 || delta > distance) return;
    best = { length: at, wallId: wall.id, interior };
    distance = delta;
  }
  for (const wall of segments) {
    const { x1, z1, x2, z2 } = wall;
    const a = across(x1, z1), b = across(x2, z2);
    if (Math.abs(a) < 1e-6) consider(along(x1, z1), wall, false);
    if (Math.abs(b) < 1e-6) consider(along(x2, z2), wall, false);
    if (a * b >= 0 || Math.min(Math.abs(a), Math.abs(b)) < 1e-6) continue;
    const t = a / (a - b);
    const span = hypot2(x1, z1, x2, z2);
    if (Math.min(t, 1 - t) * span < .15) continue;
    consider(along(x1 + t * (x2 - x1), z1 + t * (z2 - z1)), wall, true);
  }
  return best;
}

/** The first vertex follows the actual wall centreline under the pointer,
 * not a grid-rounded approximation. A held touch can stay on one host. */
export function wallStartOnSegment(hit, wall) {
  const { x1, z1, x2, z2 } = wall;
  const p = projectPointToSegment(hit.x, hit.z, x1, z1, x2, z2);
  const along = p.t * p.length;
  // Splitting off a fragment shorter than the wall minimum is not valid.
  const endpoint = Math.min(along, p.length - along) < .15;
  const t = endpoint ? (p.t < .5 ? 0 : 1) : p.t;
  return { x: x1 + (x2 - x1) * t, z: z1 + (z2 - z1) * t, y: 0, close: false,
    magnet: endpoint ? '端点' : '墙中心', host: { x1, z1, x2, z2 }, along: t * p.length };
}

function wallStartAt(hit, segments, radius) {
  let best = null, distance = Infinity, overWall = false;
  for (const wall of segments) {
    const { x1, z1, x2, z2, thickness } = wall;
    const p = projectPointToSegment(hit.x, hit.z, x1, z1, x2, z2);
    const inside = p.dist <= thickness / 2 + 1e-6;
    if (!p.length || (!inside && (overWall || p.dist > radius))) continue;
    if (inside === overWall && p.dist >= distance) continue;
    best = wall;
    distance = p.dist;
    overWall = inside;
  }
  return best && wallStartOnSegment(hit, best);
}

const AXIS_SLOPE = Math.tan(5 * Math.PI / 180);

// Test the raw direction before grid rounding. Only the almost horizontal
// or vertical strokes lock one coordinate to the exact (possibly off-grid) start.
function drawingAxis(start, hit) {
  const dx = Math.abs(hit.x - start.x), dz = Math.abs(hit.z - start.z);
  if (dx > 0 && dz <= dx * AXIS_SLOPE) return 'z';
  if (dz > 0 && dx <= dz * AXIS_SLOPE) return 'x';
  return null;
}

export function resolveDrawingPoint(hit, { start, origin, snap, segments = [], wallRadius, zoneRadius }) {
  const axis = snap && start && (wallRadius || zoneRadius) ? drawingAxis(start, hit) : null;
  const x = axis === 'x' ? start.x : snap ? quantize(hit.x, GRID) : hit.x;
  const z = axis === 'z' ? start.z : snap ? quantize(hit.z, GRID) : hit.z;
  const onAxis = p => !axis || Math.abs(p[axis] - start[axis]) < 1e-6;
  // Area magnets use the pointer before grid rounding, even on the first click.
  const px = zoneRadius ? hit.x : x, pz = zoneRadius ? hit.z : z;
  const closeRadius = zoneRadius ? zoneRadius * 1.5 : WALL_CLOSE_SNAP;
  if (origin && (zoneRadius || onAxis(origin)) && hypot2(px, pz, origin.x, origin.z) <= (snap ? closeRadius : 1e-6)) {
    return { x: origin.x, z: origin.z, y: 0, close: true };
  }
  if (!snap) return { x, z, y: 0, close: false };
  if (wallRadius && !start) {
    return wallStartAt(hit, segments, wallRadius) || { x, z, y: 0, close: false };
  }

  let end = null, junction = null, corner = null;
  let endDistance = zoneRadius ?? WALL_ENDPOINT_SNAP, junctionDistance = zoneRadius ?? wallRadius ?? WALL_T_JUNCTION_SNAP;
  let cornerDistance = wallRadius;
  for (const wall of segments) {
    const { x1, z1, x2, z2 } = wall;
    if (zoneRadius && axis && projectPointToSegment(px, pz, x1, z1, x2, z2).dist > zoneRadius) continue;
    for (const p of [{ x: x1, z: z1 }, { x: x2, z: z2 }]) {
      const dist = hypot2(px, pz, p.x, p.z);
      if (dist <= endDistance && onAxis(p)) {
        endDistance = dist;
        end = p;
      }
    }
    let p;
    if (axis) {
      // Intersect the locked line with a sloped wall instead of projecting
      // perpendicular to that wall, which would change both coordinates.
      const delta = axis === 'x' ? x2 - x1 : z2 - z1;
      if (Math.abs(delta) < 1e-9) {
        if (!zoneRadius || !onAxis({ x: x1, z: z1 })) continue;
        p = projectPointToSegment(px, pz, x1, z1, x2, z2);
      } else {
        const t = (axis === 'x' ? x - x1 : z - z1) / delta;
        if (t <= 0 || t >= 1) continue;
        p = { x: x1 + (x2 - x1) * t, z: z1 + (z2 - z1) * t };
      }
    } else {
      p = projectPointToSegment(px, pz, x1, z1, x2, z2);
      if (wallRadius && start && p.length > 0) {
        // In free-angle mode also recognize perpendiculars to a diagonal wall,
        // both when leaving that wall and when approaching it from elsewhere.
        const foot = projectPointToSegment(start.x, start.z, x1, z1, x2, z2);
        if (foot.dist < 1e-6) {
          const nx = (z1 - z2) / p.length, nz = (x2 - x1) / p.length;
          const along = (hit.x - start.x) * nx + (hit.z - start.z) * nz;
          const candidate = { x: start.x + along * nx, z: start.z + along * nz };
          const d = hypot2(hit.x, hit.z, candidate.x, candidate.z);
          if (d <= cornerDistance && Math.abs(along) >= .2) {
            cornerDistance = d;
            corner = candidate;
          }
        } else if (foot.t > 0 && foot.t < 1 && hypot2(hit.x, hit.z, foot.x, foot.z) <= wallRadius) {
          p = foot;
        }
      }
    }
    const dist = hypot2(axis === 'x' ? x : px, axis === 'z' ? z : pz, p.x, p.z);
    // Areas do not split the wall, so its last 15 cm are valid targets too.
    if (dist <= junctionDistance && (zoneRadius || (hypot2(p.x, p.z, x1, z1) >= .15 && hypot2(p.x, p.z, x2, z2) >= .15))) {
      junctionDistance = dist;
      junction = p;
      if (zoneRadius && start && projectPointToSegment(start.x, start.z, x1, z1, x2, z2).dist < 1e-6) {
        junction.slide = { x1, z1, x2, z2 };
      }
    }
  }
  const point = end || junction || corner || { x, z };
  return { x: axis === 'x' ? x : point.x, z: axis === 'z' ? z : point.z, y: 0, close: false,
    axis, slide: point.slide,
    magnet: end ? '端点' : junction ? (zoneRadius ? '墙体' : 'T 形') : corner ? '直角' : null };
}

/** Project a parallel edge's endpoint onto the line through start. The same
 * result drives both the dashed perpendicular and the committed vertex. */
export function alignParallelEndpoint(start, raw, point, segments, radius, ortho = !!point.axis) {
  const constrained = point.close || point.magnet;
  const fixed = constrained && !point.slide;
  const x = constrained || (ortho && point.x === start.x) ? point.x : raw.x;
  const z = constrained || (ortho && point.z === start.z) ? point.z : raw.z;
  const dx = x - start.x, dz = z - start.z, length = Math.hypot(dx, dz);
  if (length < Math.max(.05, radius)) return point;
  let best = null, bestError = fixed ? 1e-6 : radius, bestGap = Infinity;
  for (const { x1, z1, x2, z2 } of segments) {
    const span = hypot2(x1, z1, x2, z2);
    if (span < 1e-6) continue;
    const ux = (x2 - x1) / span, uz = (z2 - z1) / span;
    // Avoid tilting an orthogonal line or treating an arbitrary short stroke
    // as parallel. Reversed edges are equally valid.
    if (Math.abs(dx * uz - dz * ux) > (ortho || fixed ? 1e-6 : length * .05)) continue;
    const gap = Math.abs((x1 - start.x) * uz - (z1 - start.z) * ux);
    if (gap < radius) continue;
    for (const [ex, ez] of [[x1, z1], [x2, z2]]) {
      const along = (ex - start.x) * ux + (ez - start.z) * uz;
      if (Math.abs(along) < .05) continue;
      const tx = start.x + along * ux, tz = start.z + along * uz;
      const error = hypot2(tx, tz, x, z);
      if (error > bestError || (Math.abs(error - bestError) < 1e-8 && gap >= bestGap)) continue;
      if (point.slide) {
        const s = point.slide;
        if (projectPointToSegment(tx, tz, s.x1, s.z1, s.x2, s.z2).dist > 1e-6) continue;
      }
      best = { ...point, x: fixed ? point.x : tx, z: fixed ? point.z : tz, guide: { x: ex, z: ez } };
      bestError = error;
      bestGap = gap;
    }
  }
  return best || point;
}

/** Signed shoelace area (x/z plane). */
export function polygonArea(points) {
  let a = 0;
  const n = points.length;
  if (n < 3) return 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    a += points[i].x * points[j].z - points[j].x * points[i].z;
  }
  return a / 2;
}

export function polygonCentroid(points) {
  const n = points.length;
  if (!n) return { x: 0, z: 0 };
  const area = polygonArea(points);
  if (Math.abs(area) < 1e-8) {
    let x = 0;
    let z = 0;
    for (const p of points) {
      x += p.x;
      z += p.z;
    }
    return { x: x / n, z: z / n };
  }
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const cross = points[i].x * points[j].z - points[j].x * points[i].z;
    cx += (points[i].x + points[j].x) * cross;
    cz += (points[i].z + points[j].z) * cross;
  }
  const f = 1 / (6 * area);
  return { x: cx * f, z: cz * f };
}

export function pointInPolygon(x, z, points) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const xi = points[i].x;
    const zi = points[i].z;
    const xj = points[j].x;
    const zj = points[j].z;
    const hit = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-15) + xi;
    if (hit) inside = !inside;
  }
  return inside;
}

/**
 * Snap a door/window onto the nearest wall segment.
 * @param {{x1:number,z1:number,x2:number,z2:number,id?:string}[]} segments
 */
export function findOpeningOnSegments(px, pz, segments, width = 0.85, maxDist = 0.9, grid = 0) {
  let best = null;
  for (const s of segments) {
    const proj = projectPointToSegment(px, pz, s.x1, s.z1, s.x2, s.z2);
    if (proj.length < width + 0.08) continue;
    if (proj.dist > maxDist) continue;
    const margin = (width / 2) / proj.length;
    // Quantize distance along the wall, not world X/Z, so angled openings
    // stay on their host. The physical edge clearance always has priority.
    const along = grid ? quantize(proj.t * proj.length, grid) / proj.length : proj.t;
    const t = Math.max(margin, Math.min(1 - margin, along));
    const x = s.x1 + (s.x2 - s.x1) * t;
    const z = s.z1 + (s.z2 - s.z1) * t;
    const dx = s.x2 - s.x1;
    const dz = s.z2 - s.z1;
    let rotY = -Math.atan2(dz, dx);
    const len = proj.length || 1;
    const nx = -dz / len;
    const nz = dx / len;
    const side = (px - x) * nx + (pz - z) * nz;
    if (side < 0) rotY += Math.PI;
    const dist = hypot2(px, pz, x, z);
    if (!best || dist < best.dist) {
      best = { x, z, rotY, t, dist, id: s.id, length: proj.length };
    }
  }
  return best;
}

function pickClockwiseNext(node, fromKey) {
  if (!node.nbrs.length) return null;
  const sorted = node.nbrs
    .map((n) => ({ ...n, ang: Math.atan2(n.z - node.z, n.x - node.x) }))
    .sort((a, b) => a.ang - b.ang);
  const idx = sorted.findIndex((n) => n.key === fromKey);
  if (idx < 0) return sorted[0];
  return sorted[(idx - 1 + sorted.length) % sorted.length];
}

/**
 * Split a wall into solid boxes around door/window openings.
 * `along` is distance from the wall start (0 … length).
 * @param {{ along: number, width: number, sill?: number, holeHeight?: number }[]} openings
 * @returns {{ x: number, y: number, z: number, w: number, h: number, d: number }[]}
 */
export function wallSolidBoxes(length, height, thickness, openings = []) {
  const len = Math.max(0.15, Number(length) || 0.15);
  const h = Math.max(0.1, Number(height) || 0.1);
  const d = Math.max(0.02, Number(thickness) || WALL_T);
  const half = len / 2;
  const cuts = [];
  for (const o of openings || []) {
    const width = Math.max(0.2, Number(o.width) || 0.85);
    const along = Number(o.along);
    if (!Number.isFinite(along)) continue;
    const cx = -half + along;
    cuts.push({
      start: Math.max(-half, cx - width / 2),
      end: Math.min(half, cx + width / 2),
      sill: Math.max(0, Number(o.sill) || 0),
      holeH: Math.max(0.1, Number(o.holeHeight) || h),
    });
  }
  const xs = [-half, half];
  for (const c of cuts) {
    if (c.end - c.start < 0.02) continue;
    xs.push(c.start, c.end);
  }
  const uniq = [...new Set(xs.map((v) => Math.round(v * 1000) / 1000))].sort((a, b) => a - b);
  const boxes = [];
  for (let i = 0; i < uniq.length - 1; i++) {
    const x0 = uniq[i];
    const x1 = uniq[i + 1];
    const w = x1 - x0;
    if (w < 0.02) continue;
    const mid = (x0 + x1) / 2;
    const covering = cuts.filter((c) => c.start <= mid + 1e-6 && c.end >= mid - 1e-6);
    if (!covering.length) {
      boxes.push({ x: mid, y: h / 2, z: 0, w, h, d });
      continue;
    }
    const holeBottom = Math.min(...covering.map((c) => c.sill));
    const holeTop = Math.max(...covering.map((c) => Math.min(h, c.sill + c.holeH)));
    if (holeBottom > 0.04) {
      boxes.push({ x: mid, y: holeBottom / 2, z: 0, w, h: holeBottom, d });
    }
    if (holeTop < h - 0.04) {
      const topH = h - holeTop;
      boxes.push({ x: mid, y: holeTop + topH / 2, z: 0, w, h: topH, d });
    }
  }
  return boxes;
}

/** Inset polygon (positive dist = inward). */
export function offsetPolygon(points, dist) {
  const n = points?.length || 0;
  if (n < 3 || !dist) return (points || []).map((p) => ({ x: p.x, z: p.z }));
  const sign = polygonArea(points) >= 0 ? 1 : -1;
  const out = [];
  for (let i = 0; i < n; i++) {
    const prev = points[(i + n - 1) % n];
    const cur = points[i];
    const next = points[(i + 1) % n];
    const e1x = cur.x - prev.x;
    const e1z = cur.z - prev.z;
    const e2x = next.x - cur.x;
    const e2z = next.z - cur.z;
    const l1 = Math.hypot(e1x, e1z) || 1;
    const l2 = Math.hypot(e2x, e2z) || 1;
    const n1x = (-e1z / l1) * sign;
    const n1z = (e1x / l1) * sign;
    const n2x = (-e2z / l2) * sign;
    const n2z = (e2x / l2) * sign;
    let ix = n1x + n2x;
    let iz = n1z + n2z;
    const il = Math.hypot(ix, iz) || 1;
    ix /= il;
    iz /= il;
    const miter = Math.max(0.2, n1x * ix + n1z * iz);
    out.push({ x: cur.x + (ix * dist) / miter, z: cur.z + (iz * dist) / miter });
  }
  return out;
}

// Two outlines can meet at a single corner or be joined by a single
// wall. Their exterior walk revisits a vertex. Extract the individual
// rings so that an inset never has to follow a bridge out and back.
function exteriorRings(walk) {
  const path = [], positions = new Map(), rings = [];
  for (const node of walk) {
    if (!positions.has(node)) {
      positions.set(node, path.length);
      path.push(node);
      continue;
    }
    const start = positions.get(node);
    if (path.length - start >= 3) rings.push(path.slice(start));
    while (path.length > start + 1) positions.delete(path.pop());
  }
  return rings;
}

function collectLoopFaces(segments, opts = {}) {
  const q = opts.quantize ?? 0.05;
  const minArea = opts.minArea ?? 0.8;
  const graph = new Map();

  function addNode(x, z) {
    const k = nodeKey(x, z, q);
    if (!graph.has(k)) graph.set(k, { x: quantize(x, q), z: quantize(z, q), nbrs: [] });
    return graph.get(k);
  }
  function addEdge(x1, z1, x2, z2) {
    const a = addNode(x1, z1);
    const b = addNode(x2, z2);
    const ak = nodeKey(a.x, a.z, q);
    const bk = nodeKey(b.x, b.z, q);
    if (ak === bk) return;
    if (!a.nbrs.some((n) => n.key === bk)) a.nbrs.push({ key: bk, x: b.x, z: b.z });
    if (!b.nbrs.some((n) => n.key === ak)) b.nbrs.push({ key: ak, x: a.x, z: a.z });
  }

  for (const s of segments || []) addEdge(s.x1, s.z1, s.x2, s.z2);

  // Neither a floor nor an enclosed area should follow a free-ended
  // partition out and back. Peel the whole branch, not just its last edge.
  const leaves = [...graph.keys()].filter(key => graph.get(key).nbrs.length === 1);
  for (const key of leaves) {
    const leaf = graph.get(key);
    if (!leaf.nbrs.length) continue;
    const parentKey = leaf.nbrs.pop().key;
    const parent = graph.get(parentKey);
    parent.nbrs = parent.nbrs.filter(n => n.key !== key);
    if (parent.nbrs.length === 1) leaves.push(parentKey);
  }

  const used = new Set();
  const faces = [];
  for (const [fromKey, fromNode] of graph) {
    for (const nbr of fromNode.nbrs) {
      const startMark = `${fromKey}>${nbr.key}`;
      if (used.has(startMark)) continue;
      const walk = [fromNode];
      let aKey = fromKey;
      let bKey = nbr.key;
      let closed = false;
      for (let i = 0; i < segments.length * 2; i++) {
        const mark = `${aKey}>${bKey}`;
        if (i > 0 && used.has(mark)) break;
        used.add(mark);
        const bNode = graph.get(bKey);
        if (!bNode) break;
        walk.push(bNode);
        const next = pickClockwiseNext(bNode, aKey);
        if (!next) break;
        aKey = bKey;
        bKey = next.key;
        if (aKey === fromKey && bKey === nbr.key && i > 0) {
          closed = true;
          break;
        }
      }
      if (!closed || walk.length < 4) continue;
      // Bounded faces are positive, the exterior is negative. Magnitude
      // alone can tie and pick a different walk when wall order changes.
      const signed = polygonArea(walk);
      if (opts.bounded ? signed <= 0 : signed >= 0) continue;
      for (const ring of opts.bounded ? [walk.slice(0, -1)] : exteriorRings(walk)) {
        const area = opts.bounded ? signed : -polygonArea(ring);
        if (area < minArea) continue;
        const points = ring.map(({ x, z }) => ({ x, z }));
        const c = polygonCentroid(points);
        faces.push({ points, area, x: c.x, z: c.z });
      }
    }
  }

  const seen = new Map();
  for (const f of faces) {
    const k = f.points.map((p) => nodeKey(p.x, p.z, q)).sort().join("|");
    if (!seen.has(k)) seen.set(k, f);
  }
  const unique = [...seen.values()];
  unique.sort((a, b) => b.area - a.area);
  return unique;
}

/** Largest closed ring (outer wall loop). */
export function findOuterLoop(segments, opts = {}) {
  const faces = collectLoopFaces(segments, opts);
  return faces[0] || null;
}

/**
 * Find bounded wall loops, including disconnected outlines.
 * @param {{x1:number,z1:number,x2:number,z2:number}[]} segments
 */
export function findClosedLoops(segments, opts = {}) {
  return collectLoopFaces(segments, { ...opts, bounded: true });
}
