import { createFloorTransaction, swapFloorTransaction } from "../js/edit-history.js";
import assert from 'node:assert/strict';
import { findClosedLoops } from "../js/draw-geom.js";
import { clearUndo, historyState, performRedo, performUndo, pushUndo, setUndoApplier } from "../js/undo.js";

const before = {
  walls: [{ id: "existing", x1: 0, z1: -2, x2: 0, z2: 2 }],
  furniture: [], doors: [], windows: [], devices: [], zones: [],
  floorBounds: { minX: 0, maxX: 0, minZ: -2, maxZ: 2 },
};
const wallsAfterGesture = [
  { id: "split-a", x1: 0, z1: -2, x2: 0, z2: 0 },
  { id: "split-b", x1: 0, z1: 0, x2: 0, z2: 2 },
  { id: "new-a", x1: 0, z1: 0, x2: -2, z2: 0 },
  { id: "new-b", x1: -2, z1: 0, x2: -2, z2: -2 },
  { id: "new-c", x1: -2, z1: -2, x2: 0, z2: -2 },
];
const loops = findClosedLoops(wallsAfterGesture);
if (loops.length !== 1) throw new Error("cross-wall gesture must produce one automatic area loop");
const after = {
  walls: wallsAfterGesture,
  furniture: [], doors: [], windows: [], devices: [],
  zones: [{ id: 'zone-1', name: '区域 1', points: loops[0].points, x: loops[0].x, z: loops[0].z }],
  floorBounds: { minX: -2, maxX: 0, minZ: -2, maxZ: 2 },
};

const action = createFloorTransaction(before, after);
if (!action) throw new Error("changed wall gesture must create one transaction");
let current = structuredClone(after);
setUndoApplier((entry) => {
  const swapped = swapFloorTransaction(entry, current);
  current = swapped.next;
  return swapped.inverse;
});
clearUndo();
pushUndo(action);
if (historyState().undo !== 1) throw new Error("one wall gesture must create exactly one undo action");
performUndo();
if (JSON.stringify(current) !== JSON.stringify(before)) throw new Error("one undo must restore unsplit wall and remove automatic area");
performRedo();
if (JSON.stringify(current) !== JSON.stringify(after)) throw new Error("one redo must restore split walls, drawn walls, and automatic area");
if (createFloorTransaction(before, structuredClone(before)) !== null) throw new Error("no-op gesture must not enter history");
const structuralBefore = { sceneTags: [], floorHeight: 3, devices: [
  { id: 'bound', type: 'light', entityId: 'light.room', on: false, brightness: 0, x: 1 },
  { id: 'local', type: 'light', on: false, brightness: 0 },
  { id: 'rebound', type: 'light', entityId: 'light.old', on: false },
], furniture: [{ id: 'curtain', type: 'curtain', entityId: null, openness: 0, x: 2 }] };
const structuralAfter = structuredClone(structuralBefore);
structuralAfter.sceneTags = [{ id: 'tag', name: 'New scene' }];
structuralAfter.floorHeight = 4;
const transaction = createFloorTransaction(structuralBefore, structuralAfter);
const live = structuredClone(structuralAfter);
Object.assign(live.devices[0], { on: true, brightness: 80, x: 9 });
Object.assign(live.devices[1], { on: true, brightness: 37 });
Object.assign(live.devices[2], { entityId: 'light.new', on: true });
live.furniture[0].openness = .63;
const undone = swapFloorTransaction(transaction, live);
assert.deepEqual(undone.next.sceneTags, []);
assert.equal(undone.next.floorHeight, 3);
assert.equal(undone.next.devices[0].on, true);
assert.equal(undone.next.devices[0].brightness, 80);
assert.equal(undone.next.devices[0].x, 1, 'position still follows structural history');
assert.equal(undone.next.devices[1].brightness, 37, 'unbound simulated state survives structural undo');
assert.equal(undone.next.devices[2].on, false, 'different binding does not inherit another device state');
assert.equal(undone.next.furniture[0].openness, .63);
undone.next.devices[0].brightness = 63;
const redone = swapFloorTransaction(undone.inverse, undone.next);
assert.equal(redone.next.floorHeight, 4);
assert.equal(redone.next.devices[0].brightness, 63, 'redo also retains state changes after undo');
assert.equal(structuralBefore.devices[0].on, false, 'stored history is not mutated');
console.log("Floor transaction: wall gesture and live device/furniture state preservation passed");
