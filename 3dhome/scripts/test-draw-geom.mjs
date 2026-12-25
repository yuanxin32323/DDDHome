/**
 * Wall-draw geometry: snap, close, loops.
 * Run: node scripts/test-draw-geom.mjs
 */
import {
  projectPointToSegment,
  resolveDrawingPoint,
  alignParallelEndpoint,
  snapWallLength,
  canCloseChain,
  findOpeningOnSegments,
  polygonArea,
  polygonCentroid,
  findClosedLoops,
  findOuterLoop,
  wallSolidBoxes,
  offsetPolygon,
  pointInPolygon,
} from "../js/draw-geom.js";
import { closingAreaLoop } from '../js/areas.js';

let passed = 0;
let failed = 0;

function assert(cond, msg) {
  if (cond) {
    passed++;
    console.log(`  PASS ${msg}`);
  } else {
    failed++;
    console.log(`  FAIL ${msg}`);
  }
}

{
  console.log("area wall magnets and parallel guides");
  const walls = [{ x1: -1.37, z1: .033, x2: 1.33, z2: .033 }];
  const opts = { snap: true, zoneRadius: .06, segments: walls };
  const near = resolveDrawingPoint({ x: .217, z: .083 }, opts);
  assert(near.magnet === '墙体' && Math.abs(near.x - .217) < 1e-8 && near.z === .033, 'first area point projects from the unrounded pointer');
  const far = resolveDrawingPoint({ x: .217, z: -.03 }, opts);
  assert(!far.magnet && far.z === 0, 'grid rounding cannot pull an out-of-range pointer onto a wall');
  const end = resolveDrawingPoint({ x: 1.29, z: .033 }, opts);
  assert(end.magnet === '端点' && end.x === 1.33, 'nearby wall corner');
  const edge = resolveDrawingPoint({ x: 1.23, z: .05 }, opts);
  assert(edge.magnet === '墙体' && Math.abs(edge.x - 1.23) < 1e-8, 'no wide endpoint capture or gap alongside the endpoint');
  const locked = resolveDrawingPoint({ x: .22, z: .05 }, { ...opts, start: { x: .23, z: 2 } });
  assert(locked.x === .23 && locked.z === .033, 'orthogonal area edge meets a non-grid wall');
  const crossing = resolveDrawingPoint({ x: .5, z: .05 }, { ...opts, start: { x: .23, z: 2 } });
  assert(Math.abs(crossing.x - .5) < 1e-6 && crossing.z === .033, 'diagonal approach reaches the real wall without axis lock');
  const from = { x: -.75, z: .033 }, raw = { x: .8, z: .05 };
  const onWall = resolveDrawingPoint(raw, { ...opts, start: from });
  const along = alignParallelEndpoint(from, raw, onWall, [{ x1: .83, z1: 1, x2: -1, z2: 1 }], .06, true);
  assert(along.guide && Math.abs(along.x - .83) < 1e-6 && along.z === .033, 'guide slides along a contacted wall without leaving its face');
  const free = resolveDrawingPoint({ x: .217, z: .083 }, { ...opts, snap: false });
  assert(!free.magnet && free.z === .083, 'area wall magnets switch off');

  const start = { x: 0, z: 0 }, point = { x: 2, z: 0 };
  const horizontal = [{ x1: 2.037, z1: -2, x2: -1, z2: -2 }, { x1: -1, z1: 1, x2: 2.037, z2: 1 }];
  const guide = alignParallelEndpoint(start, { x: 2.01, z: .18 }, point, horizontal, .06, true);
  assert(guide.guide?.z === 1 && guide.guide.x === guide.x && guide.z === 0, 'perpendicular to the nearer parallel edge, regardless of direction');
  assert(!alignParallelEndpoint(start, { x: 2.11, z: 0 }, point, horizontal, .06, true).guide, 'release beyond threshold');
  assert(!alignParallelEndpoint(start, point, point, [{ x1: 2, z1: 0, x2: 4, z2: 0 }], .06, true).guide, 'ignore a collinear wall');
  assert(!alignParallelEndpoint(start, point, point, [{ x1: 2, z1: 1, x2: 2, z2: 2 }], .06, true).guide, 'do not guide to a non-parallel edge');
  assert(!alignParallelEndpoint(start, point, { ...point, magnet: '端点' }, horizontal, .06, true).guide, 'real wall contact wins over near alignment');
  const diagonal = alignParallelEndpoint(start, { x: 2, z: 2.03 }, { x: 2, z: 2 },
    [{ x1: 1, z1: 3, x2: -1, z2: 1 }], .06, false);
  assert(diagonal.guide && Math.abs(diagonal.x - 2) < 1e-8 && Math.abs(diagonal.z - 2) < 1e-8, 'diagonal perpendicular projection');
}

{
  console.log("project / close");
  const p = projectPointToSegment(0.5, 0.2, 0, 0, 1, 0);
  assert(Math.abs(p.x - 0.5) < 1e-9 && Math.abs(p.z) < 1e-9, "projects onto segment");
  assert(Math.abs(p.dist - 0.2) < 1e-9, "distance to segment");
  assert(canCloseChain(0.1, 0.05, { x: 0, z: 0 }, 2, 0.38), "close when near origin after 2 segs");
  assert(!canCloseChain(0.1, 0, { x: 0, z: 0 }, 1, 0.38), "need at least 2 segments");
  assert(!canCloseChain(2, 0, { x: 0, z: 0 }, 3, 0.38), "too far to close");
}

{
  const start = { x: 0, z: 0 }, along = { x: 1, z: 0 };
  const host = { id: 'host', x1: 1, z1: -1, x2: 3, z2: 1 };
  const hit = snapWallLength(start, along, 1.91, [host]);
  assert(hit?.interior && hit.length === 2, "extend exactly to diagonal T junction");
  assert(!snapWallLength(start, along, 1.7, [host]), "release past the magnet radius");
  const end = snapWallLength(start, along, 1.96, [{ ...host, x1: 2, z1: 0 }]);
  assert(end && !end.interior && end.length === 2, "corner meets endpoint without splitting");
  assert(!snapWallLength(start, along, 1.98, [{ ...host, z1: .4 }]), "ignore infinite extensions of a segment");
  const opts = { start, snap: true, wallRadius: .14, segments: [host] };
  const thick = { ...host, thickness: .48 };
  const startOpts = { snap: true, wallRadius: .08, segments: [thick] };
  const raw = { x: 2.263, z: -.037 };
  const onWall = resolveDrawingPoint(raw, startOpts);
  assert(onWall.magnet === '墙中心' && Math.abs(onWall.x - 2.113) < 1e-6 && Math.abs(onWall.z - .113) < 1e-6,
    'an off-grid point inside a thick oblique wall starts exactly on its centreline');
  const disabled = resolveDrawingPoint(raw, { ...startOpts, snap: false });
  assert(disabled.x === raw.x && disabled.z === raw.z && !disabled.host, 'disabled snapping preserves a point inside a wall');
  assert(!resolveDrawingPoint({ x: 2.5, z: 0 }, startOpts).host, 'outside the wall footprint and magnet range');
  const drawn = resolveDrawingPoint({ x: 1.93, z: .13 }, opts);
  assert(drawn.x === 2 && drawn.z === 0 && drawn.magnet === 'T 形', "orthogonal line meets oblique wall");
  const right = resolveDrawingPoint({ x: 2.96, z: -.96 }, { ...opts, start: { x: 2, z: 0 } });
  assert(right.magnet === '直角' && Math.abs(right.x + right.z - 2) < 1e-6, "free-angle drawing recognizes a perpendicular to an oblique wall");
  const free = resolveDrawingPoint({ x: 1.98, z: .03 }, { ...opts, snap: false });
  assert(free.x === 1.98 && free.z === .03, "disabled magnets leave free points untouched");
}

{
  console.log("proximity direction snap");
  for (const options of [{ wallRadius: .13 }, { zoneRadius: .06 }]) {
    const start = { x: .023, z: -.037 };
    const draw = (x, z, snap = true) => resolveDrawingPoint({ x, z }, { start, snap, ...options });
    assert(draw(2, .12).z === start.z && draw(-2, -.19).z === start.z, 'within 5 degrees of horizontal');
    assert(draw(.17, -2).x === start.x && draw(-.12, 2).x === start.x, 'within 5 degrees of vertical');
    assert(!draw(2, .16).axis && !draw(.24, -2).axis, 'release outside 5 degrees');
    assert(draw(2, 1).z === 1 && draw(1, -2).x === 1, 'diagonal is not locked');
    assert(draw(2, .123, false).z === .123, 'snap off disables direction and grid');
  }
}

{
  console.log("area intersections");
  const path = [{ x: -4, z: 0 }, { x: 3, z: 0 }, { x: 3, z: 2 }, { x: -1, z: 2 }];
  for (const z of [0, -2, .03]) {
    const loop = closingAreaLoop(path, { x: -1, z }, .04);
    assert(loop?.length === 4 && Math.abs(polygonArea(loop) - 8) < 1e-6, 'end on, beyond or just short of old edge: ' + z);
  }
  assert(!closingAreaLoop(path, { x: -1, z: .03 }), 'no proximity closure with snapping disabled');
  const turn = closingAreaLoop(path, { x: 4, z: 1 });
  assert(turn?.length === 3 && turn[0].x === 3 && turn[0].z === 1.2, 'crossing a later side omits the lead-in');
  const vertex = closingAreaLoop(path, path[0]);
  assert(vertex?.length === 4 && vertex[0].x === -4, 'original corner closes without repeating it');
  assert(!closingAreaLoop(path, path[2]), 'backtracking cannot close a zero-area loop');
  const multi = closingAreaLoop([...path, { x: -1, z: 4 }, { x: 1, z: 4 }], { x: 1, z: -1 });
  assert(multi?.length === 4 && multi[0].z === 2, 'first valid crossing wins over a farther one');
}

{
  console.log("opening snap");
  const segs = [{ id: "w", x1: -2, z1: 0, x2: 2, z2: 0 }];
  const hit = findOpeningOnSegments(0.2, 0.4, segs, 0.85, 0.9);
  assert(!!hit, "snaps to nearby wall");
  assert(Math.abs(hit.z) < 1e-9, "opening sits on wall line");
  assert(Math.abs(hit.x - 0.2) < 0.05, "keeps along-wall position");
  const miss = findOpeningOnSegments(0, 3, segs, 0.85, 0.9);
  assert(miss === null, "too far from wall → no snap");
  const short = findOpeningOnSegments(0, 0, [{ x1: 0, z1: 0, x2: 0.4, z2: 0 }], 0.85, 0.9);
  assert(short === null, "wall shorter than opening is skipped");
}

{
  console.log("polygon / loops");
  const sq = [
    { x: 0, z: 0 },
    { x: 2, z: 0 },
    { x: 2, z: 2 },
    { x: 0, z: 2 },
  ];
  assert(Math.abs(Math.abs(polygonArea(sq)) - 4) < 1e-6, "square area 4");
  const c = polygonCentroid(sq);
  assert(Math.abs(c.x - 1) < 1e-6 && Math.abs(c.z - 1) < 1e-6, "square centroid");
  assert(pointInPolygon(1, 1, sq) && !pointInPolygon(3, 1, sq), "point in polygon");

  const loops = findClosedLoops([
    { x1: 0, z1: 0, x2: 3, z2: 0 },
    { x1: 3, z1: 0, x2: 3, z2: 2 },
    { x1: 3, z1: 2, x2: 0, z2: 2 },
    { x1: 0, z1: 2, x2: 0, z2: 0 },
  ]);
  assert(loops.length === 1, "one bounded loop");
  assert(Math.abs(loops[0].area - 6) < 0.15, "loop area ~ 6");
  assert(Math.abs(loops[0].x - 1.5) < 0.2 && Math.abs(loops[0].z - 1) < 0.2, "loop centroid inside");

  const open = findClosedLoops([
    { x1: 0, z1: 0, x2: 2, z2: 0 },
    { x1: 2, z1: 0, x2: 2, z2: 2 },
  ]);
  assert(open.length === 0, "open polyline is not a room");

  const outer = findOuterLoop([
    { x1: 0, z1: 0, x2: 3, z2: 0 },
    { x1: 3, z1: 0, x2: 3, z2: 2 },
    { x1: 3, z1: 2, x2: 0, z2: 2 },
    { x1: 0, z1: 2, x2: 0, z2: 0 },
    { x1: 1.5, z1: 0, x2: 1.5, z2: 2 },
  ]);
  assert(!!outer && outer.area > 5.5, "outer loop is the full rectangle");
}

{
  console.log("wall openings / inset");
  const solid = wallSolidBoxes(4, 1.35, 0.08, []);
  assert(solid.length === 1 && Math.abs(solid[0].w - 4) < 1e-6, "no opening → one slab");
  const withDoor = wallSolidBoxes(4, 1.35, 0.08, [{ along: 2, width: 1, sill: 0, holeHeight: 1.35 }]);
  assert(withDoor.length === 2, "full-height door splits wall into two slabs");
  assert(withDoor.every((b) => Math.abs(b.h - 1.35) < 1e-6), "door slabs keep full height");
  const withWin = wallSolidBoxes(4, 1.35, 0.08, [{ along: 2, width: 1, sill: 0.9, holeHeight: 1 }]);
  assert(withWin.some((b) => b.h < 1 && b.y < 0.5), "window leaves a sill slab");
  const inset = offsetPolygon(
    [
      { x: 0, z: 0 },
      { x: 4, z: 0 },
      { x: 4, z: 4 },
      { x: 0, z: 4 },
    ],
    0.5
  );
  const inner = polygonArea(inset);
  assert(Math.abs(Math.abs(inner) - 9) < 0.6, "inset square shrinks");
}

console.log(`\nDraw geom: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
