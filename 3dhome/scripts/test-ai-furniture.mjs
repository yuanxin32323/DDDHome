import assert from 'node:assert/strict';
import { compileFloorDraft } from '../js/ai-floor-plan.js';
import { changeFurnitureType, turnFurniture } from '../js/furniture-orientation.js';
import { frontAngle } from '../js/furniture-facing.js';
import { planFacingEdit } from '../js/furniture-facing-edit.js';
import { buildFurnitureParts } from '../js/furniture-geometry.js';
import { furnitureMetrics } from '../js/ai-preview.js';
import { validateFloor } from '../server/ai-geometry.mjs';
import { calibrationFixture, recognitionFixture } from './ai-fixtures.mjs';

// 2 cm/px with a 10 × 6 m room, door in centre of the top wall.
const options = { calibration: calibrationFixture(), furnitureMetrics };
const piece = (type, x, y, width, depth, rotation = 0, name = type) =>
  ({ id: name, type, x, y, width, depth, rotation, name });
function run(furniture, walls = [], overrides = {}) {
  const plan = recognitionFixture();
  plan.furniture = furniture;
  plan.walls.push(...walls);
  const copy = structuredClone(plan);
  const result = compileFloorDraft(plan, { ...options, ...overrides });
  assert.deepEqual(plan, copy, 'the original AI data is not rewritten');
  assert.ok(result.canApply, JSON.stringify(result.issues));
  validateFloor(result.floor);
  return result;
}
const warnings = result => result.issues.filter(v => v.kind === 'furniture' && v.level === 'warning');
const first = result => result.displayRecognition.furniture[0];
const facing = result => frontAngle(first(result));

// Measure all corners from the final Three.js local bounds + stored world
// transform, including models whose origin is not the footprint centre.
function corners(item) {
  const m = furnitureMetrics(item.type);
  const c = Math.cos(item.rotY), s = Math.sin(item.rotY);
  const points = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = (m.centerX + sx * m.width / 2) * item.scale.x;
    const z = (m.centerZ + sz * m.depth / 2) * item.scale.z;
    points.push([item.x + c * x + s * z, item.z - s * x + c * z]);
  }
  return points;
}
const south = piece('wardrobe', 480, 330, 100, 30);
for (const [raw, angle] of [
  [south, 270], [piece('wardrobe', 480, 70, 100, 30), 90],
  [piece('wardrobe', 530, 210, 150, 30, 90), 180],
  [piece('sideboard', 530, 210, 30, 115), 180],
  [piece('counter', 230, 330, 110, 30), 270],
  [piece('counter', 70, 170, 110, 30, 90), 0],
  [piece('fridge', 72, 95, 45, 34, 90), 0],
  [piece('sink', 72, 200, 45, 34, 90), 0],
  [piece('toilet', 200, 328, 22, 34), 270],
  [piece('bed', 390, 295, 90, 100), 270],
  [piece('sofa', 200, 320, 140, 50), 270],
  [piece('desk', 70, 150, 100, 30, 90), 0],
  [piece('tv', 540, 190, 100, 10, 270), 180],
]) {
  const draft = run([raw]), off = run([raw], [], { autoOrient: false });
  assert.equal(facing(draft), angle, JSON.stringify(raw));
  assert.deepEqual(first(off), raw);
  assert.equal(draft.repairs.filter(v => v.kind === 'furniture').length, 1);
  assert.equal(warnings(draft).length, 0);
  assert.equal(draft.floor.furniture[0].rotY, -first(draft).rotation * Math.PI / 180);
  const after = corners(draft.floor.furniture[0]);
  for (const [x, z] of corners(off.floor.furniture[0])) {
    assert.ok(after.some(([a, b]) => Math.hypot(x - a, z - b) < .0015), raw.type + ' footprint moved');
  }
  assert.deepEqual(first(run([first(draft)])), first(draft), 'a second pass is stable');
}
assert.deepEqual([first(run([south])).width, first(run([south])).depth], [30, 100]);
const locked = { ...turnFurniture(first(run([south])), 180), facingLocked: true };
const explicit = run([locked]);
assert.equal(facing(explicit), 90);
assert.ok(warnings(explicit).some(w => w.message.includes('正面紧邻墙体')));
assert.ok(!Object.hasOwn(explicit.floor.furniture[0], 'facingLocked'));
assert.equal(facing(run([{ ...locked, facingLocked: false }])), 270);
const retyped = changeFurnitureType(locked, 'counter');
assert.deepEqual([retyped.width, retyped.depth, retyped.rotation], [100, 30, 0]);
assert.equal(frontAngle(retyped), frontAngle(locked));
assert.equal(retyped.facingLocked, true);

// Apply the same decision to an old, already imported white model, where
// rotating around the root would otherwise move its off-centre mesh.
const oldFloor = run([south], [], { autoOrient: false }).floor;
const previous = oldFloor.furniture[0];
const oldObject = buildFurnitureParts('wardrobeWhite');
oldObject.userData = { kind: 'furniture', id: previous.id, type: 'wardrobeWhite', name: '旧衣柜', entityId: 'synthetic' };
oldObject.scale.copy(previous.scale);
oldObject.position.set(previous.x, previous.y, previous.z);
oldObject.rotation.y = previous.rotY;
const objects = [oldObject, ...oldFloor.walls.map(w => ({ userData: { ...w, kind: 'wall' } }))];
const plan = flip => planFacingEdit(oldObject, objects, o => o.userData, flip);
const rect = () => corners({ type: 'wardrobe', ...oldObject.position, rotY: oldObject.rotation.y, scale: oldObject.scale });
const baseline = rect();
const action = plan(false);
assert.equal(oldObject.rotation.y, previous.rotY, 'planning alone does not edit the object');
action.apply(oldObject);
assert.equal(oldObject.rotation.y, -Math.PI * 1.5);
assert.equal(plan(false).apply, undefined, 'no second edit if the current direction is already good');
for (const flip of [true, false]) {
  plan(flip).apply(oldObject);
  assert.equal(oldObject.rotation.y, flip ? -Math.PI / 2 : -Math.PI * 1.5);
  for (const [x, z] of baseline) assert.ok(rect().some(([a, b]) => Math.hypot(x - a, z - b) < 1e-6));
  assert.equal(oldObject.userData.entityId, 'synthetic');
  assert.equal(oldObject.position.y, previous.y);
  assert.equal(oldObject.scale.y, previous.scale.y);
}

// A corner, door or double-sided island is not evidence for a new back.
const door = piece('sideboard', 300, 65, 25, 20, 270);
const island = piece('counter', 230, 330, 110, 30, 0, '中岛台');
const isolated = piece('wardrobe', 300, 170, 90, 28);
for (const f of [island, door, isolated, piece('rug', 250, 302, 100, 82, 180)]) {
  assert.deepEqual(first(run([f])), f);
}
assert.ok(warnings(run([isolated])).some(v => v.message.includes('宽深比例')));
const wall = (x1, y1, x2, y2) => ({ id: 'partition', x1, y1, x2, y2 });
const trapped = piece('counter', 230, 330, 110, 30);
const blocked = run([trapped], [wall(120, 306, 307, 306)]);
assert.deepEqual(first(blocked), trapped);
assert.ok(warnings(blocked).some(w => w.message.includes('正面')));
const crossing = piece('counter', 250, 307, 160, 25, 35);
assert.ok(warnings(run([crossing])).some(w => w.message.includes('重叠')), 'a far corner penetrates the wall');
assert.equal(warnings(run([piece('counter', 250, 276, 160, 25, 35)])).length, 0);
const diagonal = piece('counter', 270, 200, 110, 30, 45);
assert.equal(facing(run([diagonal], [wall(187, 145, 325, 283)])), 315, 'a diagonal stays diagonal');

const sofa = piece('sofa', 250, 255, 120, 45);
const tv = piece('tv', 255, 100, 80, 12, 180);
assert.deepEqual(run([sofa, tv]).displayRecognition.furniture.map(frontAngle), [270, 90]);
assert.deepEqual(run([sofa, tv], [wall(120, 170, 450, 170)]).displayRecognition.furniture,
  [sofa, tv], 'a wall separates furniture in different rooms');
const desk = piece('desk', 210, 185, 155, 28, 90);
const seats = [piece('officeChair', 238, 135, 23, 22, 270, 'a'), piece('officeChair', 238, 235, 23, 22, 90, 'b')];
assert.deepEqual(run([desk, ...seats]).displayRecognition.furniture.map(frontAngle), [0, 180, 180],
  'chairs face their own place at a long shared desk');
assert.deepEqual(run([south], [], { includeFurniture: false }).repairs, []);
assert.deepEqual(compileFloorDraft({ ...recognitionFixture(), furniture: [south] }, { furnitureMetrics })
  .displayRecognition.furniture, [south], 'do not infer clearances at an unconfirmed scale');
console.log('AI furniture: orientation, wall/door clearance, real 3D footprints, chair/TV pairing, locks and reversibility passed');
