/**
 * Transform snap / ortho helpers.
 * Run: node scripts/test-xform-snap.mjs
 */
import {
  snapValue,
  orthoFromStart,
  lockAxisFromStart,
  snapAngleDeg,
  snapToNearest,
  rotationStepDeg,
  applyMoveSnap,
  applyRotateSnap,
  applyScaleSnap,
} from "../js/xform-snap.js";
import { BoxGeometry, Group, Mesh } from 'three';
import { furnitureSnapTargets, snapFurniture } from '../js/furniture-snap.js';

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

console.log("=== snap / ortho primitives ===");
assert(snapValue(0.14, 0.1) === 0.1, "grid 0.14 → 0.1");
assert(snapValue(0.16, 0.1) === 0.2, "grid 0.16 → 0.2");
assert(orthoFromStart(2, 0.2, 0, 0).z === 0, "ortho locks Z when |dx| larger");
assert(orthoFromStart(0.2, 2, 0, 0).x === 0, "ortho locks X when |dz| larger");
assert(lockAxisFromStart(3, 4, 1, 2, "x").z === 2, "X lock keeps start Z");
assert(lockAxisFromStart(3, 4, 1, 2, "z").x === 1, "Z lock keeps start X");
assert(snapAngleDeg(22, 15) === 15, "22° → 15°");
assert(snapAngleDeg(38, 15) === 45, "38° → 45°");
assert(snapAngleDeg(40, 90) === 0, "40° with 90° step → 0");
assert(snapToNearest(1.02, [0, 1, 2], 0.14) === 1, "object snap to 1");
assert(snapToNearest(1.2, [0, 1, 2], 0.14) === 1.2, "too far, keep value");

console.log("=== rotation step ===");
assert(rotationStepDeg({ ortho: true }) === 90, "ortho 90°");
assert(rotationStepDeg({ ortho: true, shift: true }) === 45, "ortho+shift 45°");
assert(rotationStepDeg({ snapEnabled: true }) === 15, "snap 15°");
assert(rotationStepDeg({ snapEnabled: true, shift: true }) === 5, "snap+shift 5°");
assert(rotationStepDeg({}) === 0, "no snap, free rotate");

console.log("=== applyMoveSnap ===");
{
  const m = applyMoveSnap(1.14, 0.03, { startX: 0, startZ: 0, snapEnabled: true, ortho: true, grid: 0.1 });
  assert(m.z === 0, "move ortho keeps start Z");
  assert(Math.abs(m.x - 1.1) < 1e-9, "move snap X to grid after ortho");
}
{
  const m = applyMoveSnap(0.5, 0.8, { startX: 0, startZ: 0, axisLock: "z", snapEnabled: false });
  assert(m.x === 0, "axis lock Z zeros X");
  assert(m.z === 0.8, "axis lock Z keeps Z");
}
{
  const m = applyMoveSnap(1.02, 2.4, {
    startX: 0,
    startZ: 2.4,
    snapEnabled: true,
    ortho: true,
    grid: 0.1,
    xs: [1],
    zs: [2.4],
    objectSnap: 0.14,
  });
  assert(Math.abs(m.x - 1) < 1e-9, "object snap X to neighbor");
  assert(m.z === 2.4, "ortho still locks Z");
}

console.log("=== furniture edge magnets ===");
{
  const model = (width, depth, offset = 0) => {
    const group = new Group(), box = new Mesh(new BoxGeometry(width, 1, depth));
    group.userData.kind = 'furniture';
    box.position.x = offset;
    group.add(box);
    return group;
  };
  const chair = model(1, 1);
  const corner = furnitureSnapTargets(chair, [
    { x1: 0, z1: 0, x2: 3, z2: 0, thickness: .2 },
    { x1: 0, z1: 3, x2: 0, z2: 0, thickness: .1 },
  ], []);
  const hit = snapFurniture(.62, .52, corner);
  assert(Math.abs(hit.x - .55) < 1e-6 && Math.abs(hit.z - .6) < 1e-6, "two wall faces meet the footprint, including thickness");
  assert(!snapFurniture(5, .56, corner), "no attraction beyond wall ends");
  assert(!snapFurniture(.95, 1.2, corner), "free movement away from walls");
  const table = model(2, 1);
  table.position.set(3, 0, 2);
  const adjacent = furnitureSnapTargets(chair, [], [chair, table]);
  const pair = snapFurniture(1.57, 2.04, adjacent);
  assert(pair.x === 1.5 && pair.z === 2, "side by side and aligned at the front edge");
  assert(!snapFurniture(1.57, 7, adjacent), "no alignment to distant furniture");
  table.visible = false;
  assert(!furnitureSnapTargets(chair, [], [chair, table]).length, "ignore hidden models and self");
  const offset = model(1, 1, .25);
  offset.scale.x = 2;
  offset.rotation.y = Math.PI / 2;
  const rotated = furnitureSnapTargets(offset, [{ x1: -2, z1: 0, x2: 2, z2: 0, thickness: .2 }], []);
  assert(Math.abs(snapFurniture(.37, 1.65, rotated).z - 1.6) < 1e-6, "rotation, scale and offset origin are respected");
  const diagonal = furnitureSnapTargets(chair, [{ x1: -2, z1: -2, x2: 2, z2: 2, thickness: .1 }], []);
  const slide = snapFurniture(1.1, 0, diagonal);
  assert(Math.abs(slide.x - slide.z - 1 - Math.SQRT2 * .05) < 1e-6 && Math.abs(slide.x + slide.z - 1.1) < 1e-6,
    "diagonal wall affects only the normal direction");
}

console.log("=== rotate / scale ===");
assert(applyRotateSnap(22, { snapEnabled: true }) === 15, "rotate snap 15°");
assert(applyRotateSnap(40, { ortho: true }) === 0, "rotate ortho 90°");
assert(applyRotateSnap(50, { ortho: true, shift: true }) === 45, "rotate ortho+shift 45°");
assert(applyScaleSnap(1.12, true, 0.05) === 1.1, "scale snap 0.05");
assert(applyScaleSnap(1.12, false, 0.05) === 1.12, "scale free when snap off");

console.log(`\nResult: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
