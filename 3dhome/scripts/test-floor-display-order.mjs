import assert from 'node:assert/strict';
import { floorsInDisplayOrder, cloneFloorSnapshot, commitFloorIntoStore } from '../js/floor-data.js';
import { resolveSavedLayout } from '../js/storage.js';

const floors = ['first', 'second', 'third'].map((id, index) => ({ id, name: id, floorBounds: { minX: 0, minZ: 0, maxX: 4, maxZ: 4 }, displayOrder: [1, 2, 0][index] }));
assert.deepEqual(floorsInDisplayOrder(floors).map(f => f.id), ['third', 'first', 'second']);
assert.deepEqual(floors.map(f => f.id), ['first', 'second', 'third'], 'display sorting does not change physical stack order');
assert.deepEqual(floorsInDisplayOrder([{ id: 'a' }, { id: 'b' }]).map(f => f.id), ['b', 'a'], 'old layouts retain high-to-low display');
assert.equal(cloneFloorSnapshot(floors[0]).displayOrder, 1);
assert.equal(commitFloorIntoStore(floors, 'first', { walls: [] })[0].displayOrder, 1);
assert.deepEqual(resolveSavedLayout({ version: 5, floors }).floors.map(f => f.displayOrder), [1, 2, 0]);
console.log('Floor display order: sorted navigation, physical order preservation, snapshots and layout reload passed');
