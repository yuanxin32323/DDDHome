import assert from 'node:assert/strict';
import { createSceneTagRunner, reorderSceneTags, reorderSceneGroup, sceneAreaGroups, sceneTagUnavailable, sceneTagName } from '../js/floor-scene-logic.js';

const states = new Map([
  ['scene.evening', { state: 'unknown' }], ['script.sleep', { state: 'off' }],
  ['scene.offline', { state: 'unavailable' }],
]);
let complete; let failure; const calls = [];
const ha = { status: 'connected', ready: true, getState: id => states.get(id),
  callService(...args) { calls.push(args); return new Promise((resolve, reject) => { complete = resolve; failure = reject; }); },
};
const tag = { id: 'tag-1', name: '晚上', entityId: 'scene.evening' };
const namingHa = { getState: () => ({ attributes: { friendly_name: 'HA 晚间' } }) };
assert.equal(sceneTagName(namingHa, { ...tag, name: '新场景' }), 'HA 晚间');
assert.equal(sceneTagName(namingHa, { ...tag, nameCustomized: false }), 'HA 晚间');
assert.equal(sceneTagName(namingHa, { ...tag, nameCustomized: true }), '晚上');
assert.equal(sceneTagName(namingHa, tag), '晚上', 'preserve legacy custom names');
assert.equal(sceneTagName({ getState: () => null }, { ...tag, nameCustomized: false }), '晚上', 'offline uses saved fallback');
assert.equal(sceneTagUnavailable(ha, tag), '', 'never-run HA scene remains usable');
for (const entityId of ['light.living', '', 'scene.offline', 'scene.deleted']) assert.ok(sceneTagUnavailable(ha, { ...tag, entityId }));
ha.ready = false;
assert.ok(sceneTagUnavailable(ha, tag));
ha.ready = true;
const runner = createSceneTagRunner(ha);
const first = runner.run('floor-a', tag);
assert.equal(await runner.run('floor-a', tag), false);
assert.equal(calls.length, 1);
assert.deepEqual(calls[0], ['scene', 'turn_on', {}, { entity_id: 'scene.evening' }]);
complete(); assert.equal(await first, true);
assert.equal(runner.requests.get('floor-a:tag-1').text, '已执行');
const script = runner.run('floor-b', { ...tag, entityId: 'script.sleep' });
assert.equal(runner.requests.get('floor-a:tag-1').pending, false, 'other-floor request state remains independent');
assert.deepEqual(calls[1], ['script', 'turn_on', {}, { entity_id: 'script.sleep' }]);
failure(new Error('请求超时')); assert.equal(await script, false);
assert.equal(runner.requests.get('floor-b:tag-1').text, '请求超时');
ha.status = 'disconnected';
assert.equal(await runner.run('floor-a', tag), false);
assert.equal(calls.length, 2, 'offline never queues or calls HA');
ha.status = 'connected';
assert.equal(calls.length, 2, 'reconnect does not replay failed actions');
const tags = ['a', 'b', 'c'].map(id => ({ id, name: id, entityId: 'scene.evening' }));
assert.deepEqual(reorderSceneTags(tags, 'a', 'c').map(item => item.id), ['b', 'c', 'a']);
assert.deepEqual(tags.map(item => item.id), ['a', 'b', 'c'], 'sorting preserves input snapshot');
assert.deepEqual(reorderSceneTags(tags, 'missing', 'c'), tags);
const zones = ['first', 'second'].map(id => ({ id, name: '卧室', points: [{ x: 0, z: 0 }, { x: 1, z: 0 }, { x: 0, z: 1 }] }));
const scoped = [{ ...tags[0], zoneId: 'second' }, tags[1], { ...tags[2], zoneId: 'first' },
  { id: 'd', zoneId: 'missing' }, { id: 'e', zoneId: 'second' }];
assert.deepEqual(sceneAreaGroups(scoped, zones).map(({ zoneId, name, sceneTags }) => [zoneId, name, sceneTags.map(tag => tag.id)]),
  [['', '本层场景', ['b', 'd']], ['second', '卧室', ['a', 'e']], ['first', '卧室', ['c']]],
  'unassigned and missing areas fall back to the floor; distinct area IDs and scene order survive grouping');
assert.deepEqual(sceneAreaGroups([], zones), []);
assert.deepEqual(sceneAreaGroups([], zones, { includeEmpty: true }).map(g => g.zoneId), ['', 'first', 'second']);
assert.deepEqual(reorderSceneGroup(scoped, zones, 'e', 'a').map(tag => tag.id), ['e', 'b', 'c', 'd', 'a']);
assert.deepEqual(reorderSceneGroup(scoped, zones, 'a', 'c'), scoped, 'dragging between areas cannot change assignment');
assert.deepEqual(reorderSceneGroup(scoped, zones, 'b', 'd', true).map(tag => tag.id), ['a', 'd', 'c', 'b', 'e']);
assert.deepEqual(scoped.map(tag => tag.id), ['a', 'b', 'c', 'd', 'e']);
console.log('Floor scene tags: HA capability/availability, pending guard, floor isolation, timeout, reconnect and ordering passed');

const rebinding = createSceneTagRunner(ha);
const oldRun = rebinding.run('floor-a', tag);
const finishOld = complete;
const reboundTag = { ...tag, entityId: 'script.sleep' };
assert.equal(rebinding.status('floor-a', reboundTag), undefined, 'new binding must not inherit old pending state');
const newRun = rebinding.run('floor-a', reboundTag);
const finishNew = complete;
assert.equal(rebinding.status('floor-a', reboundTag).pending, true);
finishOld();
await oldRun;
assert.equal(rebinding.status('floor-a', reboundTag).pending, true, 'old success must not finish new binding request');
finishNew();
await newRun;
assert.equal(rebinding.status('floor-a', reboundTag).text, '已启动脚本');
assert.equal(rebinding.status('floor-a', tag), undefined, 'completed feedback belongs to its binding');
console.log('Scene tag rebinding: pending and completed feedback isolated by HA entity');
