import assert from 'node:assert/strict';
import { buildDeviceLabelItems } from '../js/home-logic.js';
import { labelSettings, validateDevicePresentation } from '../js/device-presentation.js';
import { resolveSavedLayout } from '../js/storage.js';
import {
  DEVICE_LAYERS, defaultDeviceLayer, normalizeDeviceOrganization,
  captureDeviceOrganization, restoreDeviceOrganization, mergeDeviceOrganization,
  moveDeviceOrganization, changeDeviceOrganizationLayer, disbandDeviceCollection,
  removeDeviceOrganization,
} from '../js/device-organization.js';

const device = (id, type = 'light', extra = {}) => ({ id, type, name: id, room: 'Living', x: 0, y: 1, z: 0, on: false, ...extra });
const ref = (id, kind = 'device') => ({ id, kind });
assert.deepEqual(DEVICE_LAYERS.map(layer => layer.id), ['lighting', 'curtains', 'env', 'security', 'devices']);
assert.equal(defaultDeviceLayer('cover'), 'curtains');
assert.equal(defaultDeviceLayer('fan'), 'devices');
assert.equal(defaultDeviceLayer('climate'), 'env');

const covers = normalizeDeviceOrganization({
  devices: [device('left', 'cover', { collectionId: 'drapes' }), device('right', 'cover', { collectionId: 'drapes' }), device('fan', 'fan')],
  deviceCollections: [{ id: 'drapes', layerId: 'curtains', name: '窗帘' }],
});
const previewIds = expanded => buildDeviceLabelItems(covers.devices, covers.deviceCollections, 'devices', expanded).map(item => item.id);
assert.deepEqual(previewIds(null), ['drapes', 'fan'], 'the devices tab shows curtain collections beside other devices');
assert.deepEqual(previewIds('drapes'), ['drapes', 'left', 'right']);
assert.deepEqual(covers.devices.map(item => item.layerId), ['curtains', 'curtains', 'devices'], 'preview does not merge saved categories');

const thermostat = (id, collectionId) => device(id, 'climate', { layerId: 'devices', collectionId });
const savedClimate = {
  id: 'f', devices: [
    thermostat('heat'), thermostat('up', 'heating'), thermostat('down', 'heating'),
    thermostat('ac', 'mixed'), device('fan', 'fan', { collectionId: 'mixed' }),
    device('other', 'climate', { layerId: 'security' }),
  ],
  deviceCollections: ['heating', 'mixed'].map(id => ({ id, layerId: 'devices' })),
};
const reload = floor => resolveSavedLayout(JSON.parse(JSON.stringify({ version: 5, floors: [floor] }))).floors[0];
const climate = reload(savedClimate);
assert.deepEqual(climate.devices.map(d => d.layerId), ['devices', 'devices', 'devices', 'devices', 'devices', 'security']);
assert.deepEqual(climate.deviceCollections.map(c => c.layerId), ['devices', 'devices']);
assert.equal(normalizeDeviceOrganization({ devices: [device('fresh', 'climate')] }).devices[0].layerId, 'env');
assert.ok(changeDeviceOrganizationLayer(climate, ref('heat'), 'env'));
assert.ok(changeDeviceOrganizationLayer(climate, ref('heating', 'collection'), 'env'));
assert.equal(savedClimate.devices[0].layerId, 'devices', 'opening a layout does not mutate the source');
assert.deepEqual(climate.devices.map(d => d.layerId), ['env', 'env', 'env', 'devices', 'devices', 'security']);
assert.deepEqual(climate.deviceCollections.map(c => c.layerId), ['env', 'devices']);
assert.deepEqual(buildDeviceLabelItems(climate.devices, climate.deviceCollections, 'env').map(d => d.id).sort(), ['heat', 'heating']);
assert.equal(climate.devices[3].collectionId, 'mixed');
const disbanded = reload(climate);
assert.ok(disbandDeviceCollection(disbanded, 'mixed'));
assert.equal(reload(disbanded).devices[3].layerId, 'devices', 'disbanding a mixed group does not move its members');
const autoClimate = captureDeviceOrganization(climate);
assert.ok(changeDeviceOrganizationLayer(climate, ref('heat'), 'devices'));
assert.ok(changeDeviceOrganizationLayer(climate, ref('heating', 'collection'), 'devices'));
const manualClimate = captureDeviceOrganization(climate);
assert.deepEqual(reload(climate).devices.slice(0, 3).map(d => d.layerId), ['devices', 'devices', 'devices']);
restoreDeviceOrganization(climate, autoClimate);
assert.deepEqual(reload(climate).devices.slice(0, 3).map(d => d.layerId), ['env', 'env', 'env']);
restoreDeviceOrganization(climate, manualClimate);
assert.equal(reload(climate).devices[0].layerId, 'devices', 'manual preview category survives redo and reload');
assert.deepEqual(normalizeDeviceOrganization({ devices: {}, deviceCollections: 'bad' }), { devices: [], deviceCollections: [] });
const original = { id: 'floor-a', devices: [device('a'), device('b', 'light', { x: 4 }), device('c', 'cover')] };
const before = JSON.stringify(original);
assert.equal(normalizeDeviceOrganization(original).deviceCollections.length, 0);
const { demoDeviceOrganization } = await import('../js/device-organization.js');
const demo = demoDeviceOrganization(structuredClone(original.devices));
assert.equal(JSON.stringify(original), before, 'normalization is immutable');
assert.equal(demo.deviceCollections.length, 1);
assert.equal(demo.deviceCollections[0].x, 2);
assert.equal(demo.devices[0].collectionId, demo.devices[1].collectionId);
assert.equal(demo.devices[2].layerId, 'curtains');
assert.deepEqual(normalizeDeviceOrganization(demo), demo, 'normalization is idempotent');

// Existing v5 heights are data, not evidence that the user chose manual positioning.
assert.equal('useAnchorHeight' in demo.deviceCollections[0], false);
assert.deepEqual(labelSettings({ offsetY: 1.75 }), { visible: true, showName: true, showState: true, offsetY: 1.75 });
const manual = normalizeDeviceOrganization({ ...demo,
  deviceCollections: [{ ...demo.deviceCollections[0], y: 0, useAnchorHeight: true }],
  devices: demo.devices.map(item => ({ ...item, label: { useModelHeight: true, offsetY: 1.75 } })),
});
const savedManual = captureDeviceOrganization(manual);
assert.deepEqual(normalizeDeviceOrganization(manual), manual);
delete manual.deviceCollections[0].useAnchorHeight;
manual.devices[0].label = labelSettings({ ...manual.devices[0].label, useModelHeight: false });
assert.equal('useModelHeight' in manual.devices[0].label, false);
assert.equal(manual.devices[0].label.offsetY, 1.75);
restoreDeviceOrganization(manual, savedManual);
assert.equal(manual.deviceCollections[0].useAnchorHeight, true);
assert.equal(manual.deviceCollections[0].y, 0);
assert.equal(manual.devices[0].label.useModelHeight, true);
assert.equal(manual.devices[0].label.offsetY, 1.75);
assert.throws(() => validateDevicePresentation({ label: { useModelHeight: 'false' } }), /布尔值/);

const state = normalizeDeviceOrganization({ devices: [device('a'), device('b', 'cover', { layerId: 'lighting', x: 6 }), device('c', 'sensor', { layerId: 'lighting', z: 4 }), device('d', 'fan', { layerId: 'devices' })] });
assert.equal(mergeDeviceOrganization(state, ref('b'), ref('a'), { id: 'group' }), true);
assert.equal(state.devices[1].x, 6, 'grouping does not move members');
assert.equal(state.deviceCollections[0].x, 0, 'target is the anchor');
assert.equal(mergeDeviceOrganization(state, ref('d'), ref('a')), false, 'cross-layer merges rejected');
assert.equal(mergeDeviceOrganization(state, ref('c'), ref('b')), true, 'expanded target member resolves to its collection');
assert.equal(state.deviceCollections.length, 1);
assert.equal(state.devices[2].collectionId, 'group');
assert.equal(mergeDeviceOrganization(state, ref('b'), ref('a')), false, 'duplicate members do not change history');
const snapshot = captureDeviceOrganization(state);
assert.equal('on' in snapshot.devices[0], false);
state.devices[0].on = true;
state.devices[0].brightness = 83;
state.devices[0].available = false;
assert.equal(moveDeviceOrganization(state, ref('group', 'collection'), { x: 5, z: 5 }), true);
assert.equal(state.devices[0].x, 0, 'collection movement does not move light sources');
restoreDeviceOrganization(state, snapshot);
assert.equal(state.deviceCollections[0].x, 0);
assert.equal(state.devices[0].on, true);
assert.equal(state.devices[0].brightness, 83);
assert.equal(state.devices[0].available, false);
const beforeRemoval = captureDeviceOrganization(state);
assert.equal(removeDeviceOrganization(state, ref('a')), true);
restoreDeviceOrganization(state, beforeRemoval);
assert.equal(state.devices[0].on, true, 'undo deletion restores last runtime state outside history');
assert.equal(state.devices[0].brightness, 83);
assert.equal(changeDeviceOrganizationLayer(state, ref('group', 'collection'), 'env'), true);
assert.ok(state.devices.slice(0, 3).every(item => item.layerId === 'env'));
assert.equal(changeDeviceOrganizationLayer(state, ref('a'), 'security'), true);
assert.equal(state.devices[0].collectionId, null);
assert.equal(state.deviceCollections.length, 1);
assert.equal(moveDeviceOrganization(state, ref('b'), { x: 0, z: 0 }), true);
assert.equal(state.deviceCollections.length, 1, 'member movement preserves its collection');
assert.equal(state.devices[1].collectionId, 'group', 'position editing does not change membership');
assert.equal(moveDeviceOrganization(state, ref('b'), { x: 0, z: 0 }), false, 'unchanged position does not create history');
assert.equal(changeDeviceOrganizationLayer(state, ref('b'), 'lighting'), true);
assert.equal(state.deviceCollections.length, 0, 'explicitly moving a member to another layer dissolves a one-member collection');
assert.equal(state.devices[2].collectionId, null);
assert.equal(state.devices[2].z, 4, 'dissolving retains positions');
assert.equal(changeDeviceOrganizationLayer(state, ref('b'), 'invalid'), false);
assert.equal(removeDeviceOrganization(state, ref('missing')), false);

const flat = normalizeDeviceOrganization({ devices: ['a', 'b', 'c', 'd'].map(id => device(id)) });
mergeDeviceOrganization(flat, ref('b'), ref('a'), { id: 'first' });
mergeDeviceOrganization(flat, ref('d'), ref('c'), { id: 'second' });
mergeDeviceOrganization(flat, ref('first', 'collection'), ref('second', 'collection'));
assert.equal(flat.deviceCollections.length, 1);
assert.ok(flat.devices.every(item => item.collectionId === 'second'));
assert.equal(disbandDeviceCollection(flat, 'second'), true);
assert.equal(flat.devices.length, 4);
assert.ok(flat.devices.every(item => item.collectionId === null));

const damaged = normalizeDeviceOrganization({ devices: [device('a', 'light', { collectionId: 'bad' }), device('b', 'cover', { collectionId: 'bad' }), device('c', 'light', { collectionId: 'missing' })], deviceCollections: [{ id: 'bad', layerId: 'lighting' }, { id: 'bad', layerId: 'lighting' }, { id: 'empty', layerId: 'lighting' }] });
assert.equal(damaged.deviceCollections.length, 0);
assert.ok(damaged.devices.every(item => item.collectionId === null));

const labelDevices = [
  device('one', 'light', { layerId: 'lighting', collectionId: 'first' }),
  device('two', 'cover', { layerId: 'lighting', collectionId: 'first' }),
  device('three', 'light', { layerId: 'lighting', collectionId: 'second' }),
  device('four', 'light', { layerId: 'lighting', collectionId: 'second' }),
  device('single', 'light', { layerId: 'lighting' }),
];
const labelGroups = ['first', 'second'].map(id => ({ id, layerId: 'lighting', x: 0, y: 1, z: 0 }));
const ids = expanded => buildDeviceLabelItems(labelDevices, labelGroups, 'lighting', expanded).map(item => item.id);
assert.deepEqual(ids(null), ['first', 'second', 'single']);
assert.deepEqual(ids('first'), ['first', 'one', 'two'], 'expanded group hides every unrelated label');
assert.deepEqual(buildDeviceLabelItems(labelDevices, labelGroups, 'all', 'first').map(item => item.id),
  ['first', 'one', 'two'], 'the editor isolates the expanded collection and its members');
assert.deepEqual(buildDeviceLabelItems(labelDevices, labelGroups, 'all', 'missing').map(item => item.id),
  ids(null), 'a stale editor expansion restores the other anchors and standalone labels');
assert.deepEqual(ids('missing'), ids(null), 'stale expanded IDs cannot hide the layer');
assert.deepEqual(buildDeviceLabelItems(labelDevices.slice(1), labelGroups, 'lighting', 'first').map(item => item.id),
  ['second', 'two', 'single'], 'invalid one-member expansion falls back to ordinary labels');
assert.equal(buildDeviceLabelItems(labelDevices, labelGroups, 'lighting', 'first').filter(item => item.expandedMember).length, 2);
const countDevices = [
  { id: 'on', type: 'light', layerId: 'lighting', collectionId: 'first', on: true, brightness: 60 },
  { id: 'off', type: 'light', layerId: 'lighting', collectionId: 'first', on: false, brightness: 60 },
  { id: 'zero', type: 'light', layerId: 'lighting', collectionId: 'first', on: true, brightness: 0 },
  { id: 'cover', type: 'cover', layerId: 'lighting', collectionId: 'first', on: true, brightness: 100 },
];
const countLabel = (devices = countDevices, expanded = null) => buildDeviceLabelItems(devices, labelGroups, 'lighting', expanded).find(item => item.id === 'first');
assert.equal(countLabel().value, '开 1 · 关 2', 'collapsed collections count lights only and zero brightness is off');
assert.equal(countLabel().on, true, 'any lit lamp highlights its collection');
assert.equal(countLabel(countDevices, 'first').on, true, 'expanded collection retains its light highlight');
assert.equal(countLabel(countDevices.map(device => ({ ...device, on: false }))).on, false, 'all lamps off removes highlight');
assert.equal(countLabel(countDevices.map(device => ({ ...device, type: 'cover' }))).on, false, 'non-light devices do not trigger lamp highlight');
assert.equal(countLabel(countDevices, 'first').value, '4 个设备', 'expanded collections retain their total member count');
assert.equal(countLabel(countDevices.map(device => ({ ...device, on: false }))).value, '开 0 · 关 3');
assert.equal(countLabel(countDevices.map(device => ({ ...device, on: true, brightness: 100 }))).value, '开 3 · 关 0');
assert.equal(countLabel(countDevices.map(device => ({ ...device, type: 'cover' }))).value, '4 个设备', 'collections without lights retain device counts');
assert.equal(countLabel(countDevices.map(device => device.id === 'on' ? { ...device, haUnavailable: true } : device)).value, '开 1 · 关 2', 'offline lamps retain their last known state');
console.log('Device organization: explicit categories, layers, flat groups, movement, live-state-safe history, focused labels and light counts passed');
