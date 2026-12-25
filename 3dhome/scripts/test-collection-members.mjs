import assert from 'node:assert/strict';
import test from 'node:test';
import { applyCollectionMembers, planCollectionMembers } from '../js/collection-members.js';
import { captureDeviceOrganization, restoreDeviceOrganization } from '../js/device-organization.js';

const layerId = 'lighting';
const group = (id, name) => ({ id, name, layerId, x: 5, y: 0, z: -3, useAnchorHeight: true });
const lamp = (id, collectionId = null, props = {}) => ({
  id, name: id, entityId: 'light.' + id, type: 'light', x: 0, y: 2, z: 3,
  layerId, collectionId, on: false, ...props,
});
function fixture() {
  return {
    activeFloorId: 'first',
    devices: [
      lamp('a', 'living'), lamp('b', 'living', { label: { visible: false } }),
      lamp('c', null, { x: 4, y: 0, z: 1 }), lamp('d', 'desk'), lamp('e', 'desk'),
      lamp('f', 'bed'), lamp('g', 'bed'), lamp('h', 'bed'),
      lamp('i', null, { type: 'cover', layerId: 'curtains' }),
    ],
    deviceCollections: [group('living', '客厅'), group('desk', '书桌'), group('bed', '卧室')],
  };
}
const edit = (...ids) => ({ id: 'living', floorId: 'first', layerId, selected: new Set(ids) });
const members = (state, id) => state.devices.filter(device => device.collectionId === id).map(device => device.id);

test('replace one of two members in either order without losing the original anchor', () => {
  for (const removeFirst of [true, false]) {
    const state = fixture(), before = structuredClone(state), draft = edit('a', 'b');
    const remove = () => draft.selected.delete('a'), add = () => draft.selected.add('c');
    (removeFirst ? remove : add)();
    assert.equal(!!planCollectionMembers(state, draft).error, removeFirst);
    (removeFirst ? add : remove)();
    assert.deepEqual(planCollectionMembers(state, draft), {
      error: '', changed: true, added: ['c'], removed: ['a'], transfers: [],
    });
    assert.deepEqual(state, before, 'inspecting a draft is non-mutating');
    const live = state.devices[2];
    live.on = true;
    assert.ok(applyCollectionMembers(state, draft));
    assert.equal(state.devices[2], live);
    assert.deepEqual(state.deviceCollections, before.deviceCollections);
    assert.deepEqual(members(state, 'living'), ['b', 'c']);
    assert.equal(state.devices[0].collectionId, null);
    assert.deepEqual(state.devices[1], before.devices[1], 'a hidden label is still a member');
    assert.deepEqual(live, { ...before.devices[2], collectionId: 'living', on: true });
    assert.equal(applyCollectionMembers(state, draft), false, 'unchanged membership is a no-op');
  }
});

test('transfers report each affected group and dissolve only affected undersized groups', () => {
  const state = fixture(), draft = edit('b', 'd', 'f');
  state.deviceCollections.push(group('unrelated', '其他'));
  const before = captureDeviceOrganization(state);
  assert.deepEqual(planCollectionMembers(state, draft).transfers, [
    { id: 'desk', name: '书桌', moved: ['d'], remaining: ['e'], dissolves: true },
    { id: 'bed', name: '卧室', moved: ['f'], remaining: ['g', 'h'], dissolves: false },
  ]);
  assert.ok(applyCollectionMembers(state, draft));
  assert.deepEqual(members(state, 'living'), ['b', 'd', 'f']);
  assert.deepEqual(members(state, 'bed'), ['g', 'h']);
  assert.deepEqual(state.deviceCollections.map(g => g.id), ['living', 'bed', 'unrelated']);
  assert.deepEqual(state.devices[4], lamp('e'), 'the last source member remains independent');
  const after = captureDeviceOrganization(state);
  state.devices[3].brightness = 81;
  restoreDeviceOrganization(state, before);
  assert.deepEqual(captureDeviceOrganization(state), before);
  assert.equal(state.devices[3].brightness, 81);
  restoreDeviceOrganization(state, after);
  assert.deepEqual(captureDeviceOrganization(state), after);
  assert.equal(state.devices[3].brightness, 81);
});

test('creation uses final member positions and checks the ID before disbanding source groups', () => {
  const state = fixture(), before = structuredClone(state);
  const draft = { layerId, name: '  灯组  ', selected: new Set(['c', 'd', 'e']) };
  assert.deepEqual(planCollectionMembers(state, draft).transfers, [
    { id: 'desk', name: '书桌', moved: ['d', 'e'], remaining: [], dissolves: true },
  ]);
  for (const newId of [undefined, '', 'a', 'desk']) {
    assert.equal(applyCollectionMembers(state, { ...draft, newId }), false);
    assert.deepEqual(state, before);
  }
  assert.ok(applyCollectionMembers(state, { ...draft, newId: 'lights' }));
  assert.deepEqual(state.deviceCollections.at(-1), { id: 'lights', name: '灯组', layerId, x: 4 / 3, y: 4 / 3, z: 7 / 3 });
  assert.deepEqual(members(state, 'lights'), ['c', 'd', 'e']);
  assert.ok(!state.deviceCollections.some(item => item.id === 'desk'));
});

test('missing devices, stale floors/groups, invalid categories and too few members fail without writes', () => {
  const state = fixture(), draft = edit('a', 'c'), before = structuredClone(state);
  for (const options of [
    edit('a', 'a'), edit('a', 'i'), edit('a', 'gone'), { ...draft, id: 'gone' },
    { ...draft, floorId: 'second' }, { ...draft, layerId: 'env' }, { ...draft, name: '  ' },
  ]) {
    assert.ok(planCollectionMembers(state, options).error);
    assert.equal(applyCollectionMembers(state, options), false);
    assert.deepEqual(state, before);
  }
  assert.equal(planCollectionMembers(state, draft).error, '');
  state.activeFloorId = 'second';
  assert.equal(applyCollectionMembers(state, draft), false, 'recheck at commit even if the device IDs still exist');
  assert.deepEqual(state, { ...before, activeFloorId: 'second' });
});
