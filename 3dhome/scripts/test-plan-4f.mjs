import assert from 'node:assert/strict';
import { createPlan4F } from '../js/plan-4f.js';
import { resolveSavedLayout } from '../js/storage.js';

const floor = createPlan4F('test');
const other = createPlan4F('other');
assert.equal(floor.floorBounds.maxX - floor.floorBounds.minX, 10.2);
assert.equal(floor.floorBounds.maxZ - floor.floorBounds.minZ, 8.2);
assert.ok(floor.furniture.every(item => !item.entityId));
assert.equal(floor.devices.length, 0);
const perimeter = floor.walls.slice(0, 4);
for (let i = 0; i < perimeter.length; i++) {
  const a = perimeter[i], b = perimeter[(i + 1) % perimeter.length];
  assert.equal(a.x2, b.x1);
  assert.equal(a.z2, b.z1);
}
for (const opening of [...floor.doors, ...floor.windows]) {
  const wall = floor.walls.find(w => w.id === opening.wallId);
  assert.ok(wall);
  const distance = Math.hypot(opening.x - wall.x1, opening.z - wall.z1);
  const length = Math.hypot(wall.x2 - wall.x1, wall.z2 - wall.z1);
  assert.ok(distance >= opening.width / 2 - 1e-8, opening.name);
  assert.ok(distance + opening.width / 2 <= length + 1e-8, opening.name);
  assert.ok(opening.height + (opening.sillHeight || 0) <= wall.height);
}
floor.furniture[0].scale.x = 99;
assert.notEqual(other.furniture[0].scale.x, 99);
assert.equal(resolveSavedLayout({ version: 5, floors: [floor] }).floors[0].walls[0].height, 2.7);
console.log('4F dimensions, closed perimeter, opening bounds, independent snapshots and height persistence passed');
