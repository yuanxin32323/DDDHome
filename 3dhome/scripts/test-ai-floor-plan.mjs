import assert from 'node:assert/strict';
import { compileFloorDraft, normalizeWalls } from '../js/ai-floor-plan.js';
import { furnitureMetrics } from '../js/ai-preview.js';
import { openingCutsForWall } from '../js/floor-geometry.js';
import { polygonArea } from '../js/draw-geom.js';
import { recognitionFixture, calibrationFixture } from './ai-fixtures.mjs';
import { validateFloor } from '../server/ai-geometry.mjs';
import { FURNITURE_CATALOG } from '../js/defaults.js';

for (const item of FURNITURE_CATALOG) {
  const bounds = furnitureMetrics(item.type);
  assert.ok([bounds.width, bounds.height, bounds.depth].every(v => Number.isFinite(v) && v > 0), `${item.type} builds independently of the application`);
}

const source = recognitionFixture();
const options = { calibration: calibrationFixture(), furnitureMetrics };
const blind = { ...source, furniture: [{ ...source.furniture[0], type: 'rollerBlind', width: 6.5, depth: 82 }] };
assert.equal(compileFloorDraft(blind, options).floor.furniture[0].y, 0, 'preserve the roller blind sill clearance');
assert.equal(compileFloorDraft(blind, { ...options, floorHeight: 2.1 }).floor.furniture[0].y, -.1, 'lower the cassette in a short room');
const untouched = JSON.stringify(source);
const compiled = compileFloorDraft(source, options);
assert.equal(compiled.canApply, true, JSON.stringify(compiled.issues));
assert.equal(compiled.validGeometry, true);
assert.equal(compiled.floor.walls.length, 4);
assert.equal(compiled.floor.doors[0].width, 1);
assert.equal(compiled.floor.windows[0].width, 1.4);
assert.ok(!Object.hasOwn(compiled.floor, 'rooms'));
assert.equal(compiled.floor.zones.length, 1);
const [living] = compiled.floor.zones;
assert.equal(living.name, '测试客厅');
assert.equal(living.entityId, null);
assert.equal(living.points.length, 4);
assert.equal(Math.abs(polygonArea(living.points)), 60);
assert.deepEqual([living.x, living.z], [0, 0]);
assert.equal(compiled.floor.furniture[0].entityId, null);
assert.equal(JSON.stringify(source), untouched, 'compiler does not mutate recognition');
assert.equal(compileFloorDraft(source, { furnitureMetrics }).canApply, false);

const unnamed = structuredClone(source);
unnamed.rooms = [];
unnamed.furniture[0].id = 'zone-import-1';
const [automatic] = compileFloorDraft(unnamed, options).floor.zones;
assert.notEqual(automatic.id, unnamed.furniture[0].id);
assert.equal(automatic.name, '区域 1');
assert.deepEqual(automatic.points, living.points, 'unnamed closed walls receive a real polygon');
assert.equal(automatic.fromWalls, true);
const colliding = structuredClone(source);
colliding.rooms[0].id = 'north-s1';
const collisionDraft = compileFloorDraft(colliding, options);
assert.equal(collisionDraft.floor.zones[0].id, 'north-s1', 'label ID survives a wall split suffix collision');
assert.ok(!collisionDraft.floor.zones[0].fromWalls);
assert.notEqual(collisionDraft.floor.walls[0].id, 'north-s1');
assert.equal(collisionDraft.floor.doors[0].wallId, collisionDraft.floor.walls[0].id);

const ambiguous = structuredClone(source);
ambiguous.rooms.push({ id: 'kitchen', name: '厨房', x: 125, y: 150 });
const pending = compileFloorDraft(ambiguous, options);
assert.equal(pending.canApply, true);
assert.deepEqual(pending.floor.zones.map(zone => zone.points), [[], []]);
assert.deepEqual(pending.floor.zones[1], { id: 'kitchen', name: '厨房', x: -3.5, z: -1, entityId: null, points: [] });
assert.deepEqual(pending.issues.filter(issue => issue.message.includes('待确认区域')).map(issue => issue.id), ['room-1', 'kitchen']);
const outside = structuredClone(source);
outside.rooms[0].x = 25;
const outsideDraft = compileFloorDraft(outside, options);
assert.deepEqual(outsideDraft.floor.zones.find(zone => zone.name === '测试客厅').points, []);
assert.ok(outsideDraft.issues.some(item => item.id === 'room-1' && item.message.includes('户型之外')));

const tall = recognitionFixture(1200, 400);
const tallResult = compileFloorDraft(tall, { calibration: calibrationFixture(1200, 400), furnitureMetrics });
assert.equal(tallResult.floor.walls[1].z2 - tallResult.floor.walls[1].z1, 3, 'non-square image pixels retain aspect ratio');
const duplicate = structuredClone(source); duplicate.walls.push({ ...duplicate.walls[0], id: 'same-wall' });
assert.equal(compileFloorDraft(duplicate, options).floor.walls.length, 4, 'duplicate segments collapse');
const crossed = normalizeWalls([
  { id: 'h', x1: 0, z1: 0, x2: 4, z2: 0, height: 2.4, thickness: .1 },
  { id: 'v', x1: 2, z1: -2, x2: 2, z2: 2, height: 2.4, thickness: .1 }]);
assert.equal(crossed.length, 4, 'crossings split into shared endpoints');
assert.equal(crossed.filter(w => w.x1 === 2 && w.z1 === 0 || w.x2 === 2 && w.z2 === 0).length, 4);
for (const mutate of [
  r => { r.walls[0].x1 = NaN; },
  r => { r.walls[1].id = r.walls[0].id; },
  r => { r.walls.pop(); },
  r => { r.openings[0].wallId = 'missing'; },
  r => { r.openings[0].width = 2000; },
  r => { r.openings[1].height = 4; },
  r => { r.furniture[0].width = -1; },
  r => { r.openings.push({ ...r.openings[0], id: 'overlap' }); },
]) {
  const broken = structuredClone(source); mutate(broken);
  const draft = compileFloorDraft(broken, options);
  assert.equal(draft.canApply, true, 'geometry issues do not block application');
  assert.equal(draft.validGeometry, false, 'permission to apply must not inflate quality scores');
  assert.ok(draft.issues.some(issue => issue.level === 'error'));
  validateFloor(draft.floor, { editable: true });
}
for (const mutate of [
  r => { r.walls = []; },
  r => { r.walls = [{ ...r.walls[0], x2: 50 }]; },
  r => {
    r.walls = Array.from({ length: 50 }, (_, i) => {
      const k = 20 + (i % 25) * 12;
      return i < 25 ? { id: 'h' + i, x1: 10, y1: k, x2: 400, y2: k } : { id: 'v' + i, x1: k, y1: 10, x2: k, y2: 380 };
    });
  },
]) {
  const broken = structuredClone(source); mutate(broken);
  const draft = compileFloorDraft(broken, options);
  assert.equal(draft.canApply, true);
  assert.equal(draft.validGeometry, false);
  assert.equal(draft.floor.walls.length, broken.walls.length === 1 ? 0 : broken.walls.length);
  validateFloor(draft.floor, { editable: true });
}
const outOfBounds = compileFloorDraft(source, { ...options,
  calibration: { a: { x: 0, y: 0 }, b: { x: 10, y: 0 }, confirmed: true, metres: 100 } });
assert.equal(outOfBounds.canApply, true);
assert.equal(outOfBounds.validGeometry, false);
validateFloor(outOfBounds.floor, { editable: true });
const unmatched = structuredClone(source);
unmatched.furniture[0].type = 'unrecognized';
const partial = compileFloorDraft(unmatched, options);
assert.equal(partial.canApply, true, 'an unmatched furniture model must not block the structure');
assert.deepEqual(partial.skippedFurniture, unmatched.furniture);
assert.equal(partial.floor.furniture.length, 0);
assert.ok(partial.issues.some(issue => issue.kind === 'furniture' && issue.level === 'warning'));
const a = { id: 'a', x1: 0, z1: 0, x2: 4, z2: 0, thickness: .12 };
const b = { ...a, id: 'b', z1: .15, z2: .15 };
const opening = { kind: 'door', wallId: 'a', x: 2, z: 0, width: .9, height: 2 };
assert.equal(openingCutsForWall(a, [opening]).length, 1);
assert.equal(openingCutsForWall(b, [opening]).length, 0, 'nearby unrelated wall must not acquire the opening');
assert.equal(openingCutsForWall(b, [{ ...opening, wallId: null }]).length, 1, 'legacy unbound openings retain distance fallback');
console.log('AI geometry: calibration, aspect ratio, wall topology, area boundaries, pending labels, furniture and opening ownership passed');
