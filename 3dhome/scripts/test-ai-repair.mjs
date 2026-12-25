import assert from 'node:assert/strict';
import { compileFloorDraft } from '../js/ai-floor-plan.js';
import { furnitureMetrics } from '../js/ai-preview.js';
import { validateFloor } from '../server/ai-geometry.mjs';
import { calibrationFixture, recognitionFixture } from './ai-fixtures.mjs';

const compile = (input, options = {}) => compileFloorDraft(input, {
  calibration: calibrationFixture(), furnitureMetrics, ...options
});
const wall = (id, x1, y1, x2, y2) => ({ id, x1, y1, x2, y2 });
const valid = result => {
  assert.equal(result.canApply, true, JSON.stringify(result.issues));
  assert.equal(result.validGeometry, true, JSON.stringify(result.issues));
  assert.doesNotThrow(() => validateFloor(result.floor));
};

// Entirely synthetic: 2 cm / pixel, a partition coming off a fixed exterior
// wall and a duplicate 8 cm step along a crossing partition.
function offsetPlan() {
  const input = recognitionFixture();
  input.walls.push(wall('fixed', 170, 50, 170, 150), wall('step', 170, 150, 174, 150),
    wall('cross', 170, 150, 390, 150), wall('run', 174, 150, 174, 230),
    wall('tail', 174, 230, 174, 290), wall('return', 174, 230, 90, 230));
  input.openings.push({ id: 'inside', type: 'door', wallId: 'run', width: 40, x: 174, y: 190 });
  return input;
}

const input = offsetPlan(), original = structuredClone(input);
const repaired = compile(input);
valid(repaired);
assert.deepEqual(input, original, 'draft corrections are reversible and never mutate the recognition');
assert.deepEqual(repaired.repairs.map(v => v.kind), ['walls', 'openings']);
assert.equal(repaired.floor.windows.length, 1);
assert.equal(repaired.floor.doors.length, 2);
assert.equal(repaired.floor.doors.find(o => o.id === 'inside').width, .8);
assert.equal(repaired.floor.doors.find(o => o.id === 'inside').x, -2.6);
assert.equal(repaired.displayRecognition.openings.find(o => o.id === 'inside').x, 170);
assert.equal(repaired.displayRecognition.walls.find(w => w.id === 'step'), undefined);
for (const id of ['fixed', 'run', 'tail']) {
  const w = repaired.displayRecognition.walls.find(v => v.id === id);
  assert.deepEqual([w.x1, w.x2], [170, 170], 'keep collinear runs straight after repair');
}
assert.equal(repaired.displayRecognition.walls.find(w => w.id === 'return').x1, 170);
const manual = compile(input, { autoRepair: false });
assert.equal(manual.validGeometry, false);
assert.equal(manual.canApply, true);
assert.deepEqual(manual.repairs, []);
assert.ok(manual.issues.some(i => i.kind === 'walls' && i.message.includes('0.080')));
assert.ok(manual.displayRecognition.walls.some(w => w.id === 'step'));

const horizontal = offsetPlan();
horizontal.walls = horizontal.walls.slice(0, 4).concat(
  wall('left', 50, 150, 180, 150), wall('step', 180, 146, 180, 150), wall('free', 250, 146, 180, 146));
horizontal.openings = horizontal.openings.slice(0, 2);
const straight = compile(horizontal);
valid(straight);
assert.equal(straight.displayRecognition.walls.find(w => w.id === 'free').y1, 150);

// Even a plausible-looking jog must never remove a true outline corner,
// a diagonal, a free stub, a door host, or move an opening past a wall end.
for (const edge of [4, 2]) {
  const notch = recognitionFixture();
  notch.openings = [];
  notch.walls = [wall('a', 50, 50, 550, 50), wall('b', 550, 50, 550, 350), wall('c', 550, 350, 300, 350),
    wall('notch', 300, 350, 300, 350 - edge), wall('d', 300, 350 - edge, 50, 350 - edge), wall('e', 50, 350 - edge, 50, 50)];
  const result = compile(notch);
  assert.equal(result.validGeometry, false, 'an exterior step still needs review');
  assert.equal(result.canApply, true);
  assert.equal(result.floor.walls.length, 6);
  assert.deepEqual(result.repairs, []);
}
for (const change of [
  plan => { plan.walls.find(w => w.id === 'run').x2 = 235; },
  plan => { plan.walls.find(w => w.id === 'run').y1 += 10; },
  plan => { plan.openings.at(-1).wallId = 'step'; },
  plan => { plan.openings.push({ id: 'protected', type: 'window', wallId: 'return', width: 40, x: 153, y: 230 }); },
  plan => {
    plan.walls.push(wall('intersect', 90, 270, 250, 270));
    plan.openings.push({ id: 'protected', type: 'door', wallId: 'intersect', width: 40, x: 152, y: 270 });
  },
]) {
  const plan = offsetPlan();
  change(plan);
  const result = compile(plan);
  assert.equal(result.validGeometry, false);
  assert.equal(result.canApply, true);
  assert.equal(result.repairs.filter(i => i.kind === 'walls').length, 0);
  assert.ok(result.displayRecognition.walls.some(w => w.id === 'step'));
}
const thin = recognitionFixture();
thin.walls[0].thickness = .5;
const fixed = compile(thin);
assert.ok(fixed.floor.walls.length && fixed.floor.walls.every(w => w.thickness === .12));
assert.ok(!fixed.issues.some(i => i.message.includes('墙厚') && i.level === 'error'));

const furnished = recognitionFixture();
for (const [id, type] of [['custom', 'unknown'], ['custom2', 'not-in-catalog']]) {
  furnished.furniture.push({ ...furnished.furniture[0], id, type });
}
const partial = compile(furnished);
valid(partial);
assert.equal(partial.floor.furniture.length, 1);
assert.equal(partial.displayRecognition.furniture.length, 1);
assert.deepEqual(partial.skippedFurniture, furnished.furniture.slice(1));
assert.equal(partial.issues.filter(i => i.kind === 'furniture' && i.level === 'warning').length, 1);
furnished.furniture[0].width = -1;
const structure = compile(furnished, { includeFurniture: false, furnitureMetrics: null });
valid(structure);
assert.deepEqual(structure.skippedFurniture, []);
assert.deepEqual(structure.floor.furniture, []);
assert.deepEqual(structure.displayRecognition.furniture, []);
assert.equal(furnished.furniture.length, 3);

const labelled = recognitionFixture();
for (const [i, name] of ['岛台', ' 西厨 吧台 ', '飘窗', '自砌浴缸'].entries()) {
  labelled.rooms.push({ id: 'fixture' + i, name, x: 100 + i * 60, y: 80 });
}
const simple = compile(labelled);
valid(simple);
assert.equal(simple.floor.zones.length, 1);
assert.equal(simple.floor.zones[0].points.length, 4);
assert.equal(simple.repairs.filter(i => i.kind === 'rooms').length, 4);
assert.equal(compile(labelled, { autoRepair: false }).floor.zones.length, 5);
labelled.rooms.push({ id: 'open', name: '岛台厨房', x: 420, y: 130 });
const open = compile(labelled);
valid(open);
assert.deepEqual(open.floor.zones.map(zone => zone.name), ['测试客厅', '岛台厨房']);
assert.deepEqual(open.floor.zones.map(zone => zone.points), [[], []]);
assert.equal(open.floor.walls.length, 4, 'do not close off an open floor plan');
console.log('AI draft repair: protected walls and openings, optional furnishings, labels and server validation passed');
