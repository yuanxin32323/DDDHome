import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { captureDeviceOrganization, restoreDeviceOrganization, normalizeDeviceOrganization, mergeDeviceOrganization } from '../js/device-organization.js';

const source = (await fs.readFile(new URL('../js/device-organization-history.js', import.meta.url), 'utf8'))
  .replace(/import[\s\S]*?from\s+'[^']+';/g, '')
  .replace(/export\s+/g, '');
const state = normalizeDeviceOrganization({ devices: ['a', 'b'].map(id => ({ id, name: id, type: 'light', x: 0, y: 1.2, z: 0, on: false })) });
const history = [], refreshes = [];
const context = vm.createContext({ state, captureDeviceOrganization, restoreDeviceOrganization,
  pushUndo: action => history.push(action), refreshDeviceViews: options => refreshes.push(options) });
vm.runInContext(source, context);
assert.equal(context.transactDeviceOrganization('merge', draft => mergeDeviceOrganization(draft, { kind: 'device', id: 'a' }, { kind: 'device', id: 'b' })), true);
assert.equal(history.length, 1);
assert.equal(refreshes.length, 1);
assert.equal(refreshes[0].save, true);
assert.equal(state.deviceCollections.length, 1);
state.devices[0].on = true;
state.devices[0].brightness = 73;
const inverse = context.applyDeviceOrganizationHistory(history[0]);
assert.equal(state.deviceCollections.length, 0);
assert.equal(state.devices[0].brightness, 73, 'undo cannot roll back an incoming HA state');
context.applyDeviceOrganizationHistory(inverse);
assert.equal(state.deviceCollections.length, 1);
assert.equal(state.devices[0].brightness, 73);
assert.equal(context.transactDeviceOrganization('unchanged', () => {}), false);
assert.equal(history.length, 1);
const before = captureDeviceOrganization(state);
assert.throws(() => context.transactDeviceOrganization('cancelled', draft => { draft.devices[0].x = 44; throw new Error('cancel'); }));
assert.deepEqual(captureDeviceOrganization(state), before);
assert.equal(history.length, 1, 'failed edits add no history');
console.log('Device organization transaction: one undo/save, live-state preservation, no-op and rollback passed');
