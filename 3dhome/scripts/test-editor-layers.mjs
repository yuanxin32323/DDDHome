import assert from 'node:assert/strict';
import { entityEditorLayer, canSelectEditorEntity, isDeviceLayer, historyTouchesFrozen, snapshotTouchesFrozen } from '../js/editor-layers.js';
import { state } from '../js/state.js';
import { canvasLayers, floorHeightEditHint } from '../js/canvas-layers.js';

state.editMode = true;
state.activeFloorId = 'selection-fixture';

for (const kind of ['wall', 'door', 'window', 'zone']) {
  assert.equal(entityEditorLayer({ kind }), 'layout');
  assert.equal(canSelectEditorEntity({ kind }, 'lighting'), true);
  assert.equal(canSelectEditorEntity({ kind }, 'layout'), true);
}
for (const [type, layer] of [['curtain', 'curtains'], ['fan', 'devices'], ['fanWhite', 'devices'],
  ['wallAc', 'env'], ['wallAcOak', 'env'], ['wallAcWhite', 'env'], ['sofa', 'layout']]) {
  assert.equal(entityEditorLayer({ userData: { kind: 'furniture', type, entityId: 'light.any' } }), layer);
  for (const mode of ['layout', 'lighting', 'curtains', 'env', 'security', 'devices']) {
    assert.equal(canSelectEditorEntity({ userData: { kind: 'furniture', type } }, mode), true, `${type} is selectable in ${mode}`);
    assert.equal(canSelectEditorEntity({ userData: { kind: 'wall' } }, mode), true, `catalog ${mode} does not change picking`);
  }
}
assert.equal(canSelectEditorEntity({ kind: 'zone' }, 'security'), true);
const blocked = (...assignments) => historyTouchesFrozen({ type: 'areaTransaction', value: { zones: [], assignments } });
state.devices = [{ id: 'd', zoneId: 'living', room: '客厅' }, { id: 'auto', room: '卧室', roomAuto: true }];
canvasLayers().frozen.device = true;
assert.equal(blocked({ id: 'd', zoneId: 'living', room: '客厅' }, { id: 'auto', room: '厨房', roomAuto: true }), false);
assert.equal(blocked({ id: 'd', zoneId: 'living', room: '大厅' }), true);
assert.equal(blocked({ id: 'd', room: '客厅', roomAuto: true }), true);
assert.equal(blocked({ id: 'auto', zoneId: 'bedroom', room: '卧室', roomAuto: false }), true);
canvasLayers().frozen.device = false;
assert.equal(blocked({ id: 'd', zoneId: 'living', room: '大厅' }), false);
canvasLayers().frozen.zone = true;
assert.equal(blocked(), true);
canvasLayers().frozen.zone = false;
canvasLayers().frozen.wall = true;
assert.equal(floorHeightEditHint(), '');
assert.equal(canSelectEditorEntity({ kind: 'wall' }, 'layout'), false);
const before = { walls: [{ id: 'w', height: 2.4, x1: 0 }] };
const after = { floorHeight: 3, walls: [{ id: 'w', height: 3, x1: 0 }] };
const heightAction = { type: 'floorTransaction', scope: 'floorHeight' };
assert.equal(snapshotTouchesFrozen(before, after), true);
assert.equal(snapshotTouchesFrozen(before, after, heightAction), false);
assert.equal(snapshotTouchesFrozen(before, { ...after, walls: [] }, heightAction), true);
assert.equal(snapshotTouchesFrozen(before, { walls: [{ ...after.walls[0], x1: 2 }] }, heightAction), true);
canvasLayers().hidden.wall = true;
assert.match(floorHeightEditHint(), /显示墙体/);
canvasLayers().hidden.wall = false;
canvasLayers().frozen.wall = false;
assert.equal(entityEditorLayer({ kind: 'device', type: 'light', layerId: 'security' }), 'security');
assert.equal(entityEditorLayer({ kind: 'device', type: 'cover' }), 'curtains');
assert.equal(isDeviceLayer('layout'), false);
assert.equal(canSelectEditorEntity(null, 'layout'), false);
canvasLayers().structure.locked = true;
assert.match(floorHeightEditHint(), /解锁/);
assert.equal(canSelectEditorEntity({ kind: 'wall' }, 'layout'), false);
assert.equal(canSelectEditorEntity({ kind: 'furniture' }, 'layout'), true);
canvasLayers().models.visible = false;
assert.equal(canSelectEditorEntity({ kind: 'furniture' }, 'layout'), false);
canvasLayers().structure.locked = false;
state.showAllFloors = true;
assert.equal(canSelectEditorEntity({ kind: 'wall' }, 'layout'), false);
state.showAllFloors = false;
state.editMode = false;
assert.equal(canSelectEditorEntity({ kind: 'wall' }, 'layout'), false);
console.log('Editor selection: catalogs are independent, hidden/locked layers and preview are protected');
