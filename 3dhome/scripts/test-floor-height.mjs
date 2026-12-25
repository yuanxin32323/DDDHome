import assert from 'node:assert/strict';
import { FLOOR_STORY_H, WALL_H } from '../js/constants.js';
import { floorStackOffset, defaultWallHeight, prepareFloorHeightChange, floorFramingHeight, stackedFramingHeight, openingHeightConflicts } from '../js/floor-height.js';
import { cloneFloorSnapshot, commitFloorIntoStore } from '../js/floor-data.js';
import { resolveSavedLayout } from '../js/storage.js';
import { createFloorTransaction, swapFloorTransaction } from '../js/edit-history.js';
import { buildAllFloorDevices } from '../js/all-floor-devices.js';

const original = { id: 'a', name: 'A', walls: [{ id: 'w1', height: 2.7 }, { id: 'w2', height: 2.4 }],
  furniture: [{ id: 'f1', y: 0.4 }], doors: [{ id: 'd1', name: '房门', height: 2.1 }],
  windows: [{ id: 'window', name: '窗', sillHeight: 1, height: 1.4 }],
  sceneTags: [{ id: 's1', name: '晚安', entityId: 'scene.sleep' }] };
for (const height of [NaN, Infinity, 0.9, 10.1, '3']) assert.ok(prepareFloorHeightChange(original, height).error);
assert.deepEqual(prepareFloorHeightChange(original, 2).conflicts, original.doors);
const legacyDoor = { doors: [{ id: 'legacy' }] };
assert.deepEqual(prepareFloorHeightChange(legacyDoor, WALL_H - .1).conflicts, legacyDoor.doors);
const openings = {
  doors: [{ id: 'door', wallId: 'w1', height: 2.6 }, { id: 'other', wallId: 'w2', height: 3 }],
  windows: [{ id: 'window', wallId: 'w1', height: 1.5, sillHeight: 1.2 }],
};
assert.deepEqual(openingHeightConflicts(openings, 1, 'w1').map(item => item.id), ['door', 'window']);
assert.deepEqual(openingHeightConflicts(openings, 2.6, 'w1').map(item => item.id), ['window']);
assert.equal(openingHeightConflicts(openings, 2.7, 'w1').length, 0, 'other walls must not prevent a valid height');
assert.equal(openingHeightConflicts(openings, 1, 'empty-wall').length, 0);
const next = prepareFloorHeightChange(original, 3).floor;
assert.deepEqual(next.walls.map(wall => wall.height), [3, 3]);
assert.deepEqual(next.windows, original.windows, 'raising a floor never stretches the windows');
assert.deepEqual(prepareFloorHeightChange(next, 2.4).floor.windows, original.windows);
const tall = { ...next, windows: [
  ...next.windows, { id: 'tall', width: 1.9, height: 2.9, wallId: 'w1', sillHeight: 0 },
  { id: 'old', wallId: 'w2' }, { id: 'fitted', height: 1.2, sillHeight: 1 },
] };
const lowered = prepareFloorHeightChange(tall, 2.2);
assert.equal(lowered.adjustedWindows, 2);
const [moved, cropped, old, fitted] = lowered.floor.windows;
assert.equal(moved.height, 1.4, 'preserve window size if it can fit');
assert.ok(Math.abs(moved.sillHeight - .8) < 1e-6);
assert.deepEqual(cropped, { ...tall.windows[1], height: 2.2 }, 'only a window taller than the floor shrinks');
assert.deepEqual([old, fitted], tall.windows.slice(2), 'valid and default dimensions are untouched');
assert.equal(openingHeightConflicts(lowered.floor, 2.2).length, 0);
assert.deepEqual(prepareFloorHeightChange(lowered.floor, 3).floor.windows, lowered.floor.windows);
assert.equal(tall.windows[0].sillHeight, 1);
assert.equal(tall.windows[1].height, 2.9);
const legacyWindow = { ...lowered.floor, windows: [{ id: 'legacy', sillHeight: 3 }] };
assert.ok(prepareFloorHeightChange(legacyWindow, 2.2).floor.windows[0].sillHeight <= 1.2 + 1e-6,
  'reapplying a floor height repairs legacy oversized windows even when all wall heights match');
assert.ok(prepareFloorHeightChange({ ...tall, devices: [{ id: 'fixed', modelId: 'smart-plug', y: 2.8 }] }, 2.2).error);
assert.equal(original.walls[0].height, 2.7);
assert.equal(next.furniture[0].y, 0.4);
assert.deepEqual(next.sceneTags, original.sceneTags);
assert.ok(prepareFloorHeightChange(next, 3).unchanged);
assert.equal(prepareFloorHeightChange({ walls: [] }, 3.2).floor.floorHeight, 3.2);
assert.equal(defaultWallHeight(next), 3);
assert.equal(defaultWallHeight({}), WALL_H);
const action = createFloorTransaction(original, next, '楼层层高');
const undo = swapFloorTransaction(action, next);
assert.deepEqual(undo.next, original);
assert.deepEqual(swapFloorTransaction(undo.inverse, original).next, next);
const floors = [next, { id: 'b' }, { id: 'c', floorHeight: 4 }];
const copies = [{}, { floorHeight: WALL_H }, {}, {}, {}];
assert.deepEqual(copies.map((_, i) => floorStackOffset(copies, i)), copies.map((_, i) => i * FLOOR_STORY_H),
  'explicitly saving the default height on 2F must not squeeze 2F and its upper neighbour together');
assert.equal(floorStackOffset([{ floorHeight: 1 }, {}], 1), FLOOR_STORY_H);
assert.equal(floorStackOffset([{}, {}], 1, 4), 4, 'custom presentation spacing is respected');
assert.equal(floorStackOffset(floors, 0), 0);
assert.equal(floorStackOffset(floors, 1), 5.4);
assert.equal(floorStackOffset(floors, 2), 5.4 + FLOOR_STORY_H);
assert.equal(floorStackOffset([floors[2], floors[0], floors[1]], 2), 11.8);
assert.equal(floorFramingHeight({ floorHeight: 10 }), 10);
assert.equal(floorFramingHeight({ walls: [{ height: 7 }] }), 7);
assert.equal(stackedFramingHeight([{ floorHeight: 3 }, { floorHeight: 10 }]), 15.4,
  'All framing includes the full height of the upper floor');
const highWall = [{ floorHeight: 2.4, walls: [{ height: 10 }] }, { floorHeight: 1 }];
assert.equal(floorStackOffset(highWall, 1), 12.4, 'the next slab clears independent tall walls');
assert.equal(stackedFramingHeight(highWall), 14.8, 'All includes the raised upper floor');
assert.equal(stackedFramingHeight([{}, {}]), FLOOR_STORY_H + Math.max(2.4, WALL_H),
  'legacy floor framing keeps its existing extent');
const cloned = cloneFloorSnapshot(next);
cloned.sceneTags[0].name = '独立副本';
assert.equal(next.sceneTags[0].name, '晚安');
const store = commitFloorIntoStore([original, { id: 'b' }], 'a', next);
assert.equal(store[0].floorHeight, 3);
assert.equal(store[1].floorHeight, undefined);
const loaded = resolveSavedLayout({ version: 5, floors: [next], activeFloorId: 'a' }).floors[0];
assert.equal(loaded.floorHeight, 3);
assert.deepEqual(loaded.sceneTags, original.sceneTags);
assert.equal(loaded.furniture[0].y, 0.4);
const projected = buildAllFloorDevices([{ id: 'a', floorHeight: 3 }, { id: 'b', devices: [{ id: 'd', y: 1 }] }], FLOOR_STORY_H);
assert.equal(projected.devices[0].y, 6.4);
console.log('Floor height: validation, offsets, clone/load, projections and undo/redo passed');
