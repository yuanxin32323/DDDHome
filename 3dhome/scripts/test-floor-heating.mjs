import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, Raycaster, Vector3 } from 'three';
import { createFloorHeating } from '../js/floor-heating.js';
import { zoneHeatingState } from '../js/zone-heating.js';
import { floorShapeGeometry } from '../js/floor-geometry.js';
import { state } from '../js/state.js';

function fixture(t, devices, zones = []) {
  const previous = { devices: state.devices, zones: state.zones, currentMode: state.currentMode, floorBounds: state.floorBounds };
  Object.assign(state, { devices, zones, currentMode: 'env', floorBounds: { minX: -4, minZ: -3, maxX: 4, maxZ: 3 } });
  const root = new Group();
  const heating = createFloorHeating();
  t.after(() => { heating.dispose(); Object.assign(state, previous); });
  return { root, heating };
}

test('区域地暖按实体动作判定，区分待机、关闭与不可用', () => {
  const climate = (state, hvac_action) => zoneHeatingState('climate.controller', { state, attributes: { hvac_action } });
  assert.equal(climate('auto', 'heating'), 'heating');
  assert.equal(climate('heat'), 'heating');
  assert.equal(climate('heat', 'idle'), 'idle');
  assert.equal(climate('heat_cool', 'cooling'), 'idle');
  assert.equal(climate('off', 'heating'), 'off');
  assert.equal(climate('heat', 'unknown'), 'unavailable');
  for (const id of ['climate.controller', 'switch.valve', 'input_boolean.heating']) {
    assert.equal(zoneHeatingState(id), 'unavailable');
    for (const state of ['unknown', 'unavailable']) {
      assert.equal(zoneHeatingState(id, { state, attributes: { hvac_action: 'heating' } }), 'unavailable');
    }
  }
  for (const id of ['switch.valve', 'input_boolean.heating']) {
    assert.equal(zoneHeatingState(id, { state: 'on' }), 'heating');
    assert.equal(zoneHeatingState(id, { state: 'off' }), 'off');
    assert.equal(zoneHeatingState(id, { state: 'heat' }), 'unavailable');
  }
  assert.equal(zoneHeatingState('binary_sensor.motion', { state: 'on' }), 'unavailable');
});

function heatingZone(id, x, floorHeating) {
  return { id, name: id, environment: { floorHeating },
    points: [{ x, z: 0 }, { x: x + 2, z: 0 }, { x: x + 2, z: 2 }, { x, z: 2 }] };
}

test('无需放置设备即可绑定地暖，保留安防优先、断线淡出和重连', t => {
  const zone = heatingZone('客厅', -1, 'switch.valve');
  zone.entityId = 'binary_sensor.motion';
  const { root, heating } = fixture(t, [], [zone]);
  const ha = { ready: true, status: 'connected', getState(id) {
    assert.equal(id, 'switch.valve');
    return { state: 'on' };
  } };
  heating.update(root, .3, false, ha);
  const [mesh] = root.children;
  const { overlay, strength, localOnly } = mesh.material.uniforms;
  assert.equal(localOnly.value, false);
  assert.equal(overlay.value, false);
  assert.equal(strength.value, .5);
  state.currentMode = 'security';
  heating.update(root, .3, false, ha);
  assert.equal(overlay.value, true);
  assert.equal(strength.value, 1);
  ha.status = 'disconnected';
  heating.update(root, .3, false, ha);
  assert.equal(strength.value, .5);
  heating.update(root, .3, false, ha);
  assert.equal(root.children.length, 0);
  ha.status = 'connected';
  ha.ready = false;
  heating.update(root, .016, true, ha);
  assert.equal(root.children.length, 0);
  ha.ready = true;
  heating.update(root, .016, true, ha);
  assert.equal(root.children.length, 1);
});

test('显式绑定可共享回路，排除安装区域和局部重复暖光，解除后恢复自动归属', t => {
  const id = 'climate.circuit';
  const source = heatingZone('控制器位置', -3), a = heatingZone('甲', -1, id), b = heatingZone('乙', 1, id);
  const controller = { type: 'climate', entityId: id, name: '地暖', x: -2, z: 1 };
  const local = { type: 'climate', name: '本地地暖', x: 0, z: 1, on: true };
  const { root, heating } = fixture(t, [controller, { ...controller, z: -2 }, local], [source, a, b]);
  const entity = { state: 'auto', attributes: { hvac_modes: ['off', 'heat', 'cool'], hvac_action: 'heating' } };
  const ha = { ready: true, status: 'connected', getState: key => key === id ? entity : undefined };
  const centers = () => {
    heating.update(root, .016, true, ha);
    return root.children.map(mesh => mesh.material.uniforms.origin.value.toArray())
      .sort(([x, z], [u, v]) => x - u || z - v);
  };
  assert.deepEqual(centers(), [[0, 1], [2, 1]]);
  entity.attributes.hvac_action = 'idle';
  assert.deepEqual(centers(), [], 'an unrelated local heater cannot override the explicit source');
  entity.state = 'unavailable';
  assert.deepEqual(centers(), []);
  entity.state = 'heat';
  entity.attributes.hvac_action = 'heating';
  delete a.environment;
  assert.deepEqual(centers(), [[0, 1], [2, 1]], 'the second explicit binding still reserves this controller');
  delete b.environment;
  assert.deepEqual(centers(), [[-2, -2], [-2, 1], [0, 1]]);
});

test('同一区域的地暖合并，环境预览保留暖光、不阻挡拾取并可淡出清理', t => {
  const zone = { id: 'z', name: '客厅', points: [{ x: 0, z: 0 }, { x: 3, z: 0 }, { x: 3, z: 2 }, { x: 0, z: 2 }] };
  const first = { type: 'climate', name: '客厅地暖', x: 1, z: 1, on: true };
  const second = { ...first, zoneId: zone.id, x: -2, z: -2 };
  const { root, heating } = fixture(t, [first, second], [zone]);
  assert.equal(heating.update(root, .3, false), true);
  assert.equal(root.children.length, 1);
  const [mesh] = root.children;
  const { strength, phase, overlay: muted } = mesh.material.uniforms;
  assert.equal(muted.value, false);
  assert.ok(mesh.position.y > 0 && mesh.position.y < .025);
  assert.equal(mesh.material.depthWrite, false);
  assert.equal(strength.value, .5);
  const start = phase.value;
  assert.deepEqual(new Raycaster(new Vector3(1, 2, 1), new Vector3(0, -1, 0)).intersectObject(root), []);
  first.on = false;
  heating.update(root, .3, false);
  assert.equal(strength.value, 1);
  assert.notEqual(phase.value, start);
  second.on = false;
  let disposed = 0;
  for (const resource of [mesh.geometry, mesh.material]) resource.addEventListener('dispose', () => disposed++);
  assert.equal(heating.update(root, .3, false), true);
  assert.equal(strength.value, .5);
  assert.equal(heating.update(root, .3, false), false);
  assert.equal(disposed, 2);
  assert.equal(root.children.length, 0);
});

test('仅制热 HA 恒温器按实际动作显示，离线、制热空调、待机不显示；减少动效不请求帧', t => {
  const device = { type: 'climate', name: '恒温器', x: 3.7, z: 0, entityId: 'climate.living', on: true };
  const { root, heating } = fixture(t, [device]);
  const entity = { state: 'heat', attributes: { hvac_modes: ['off', 'heat'], hvac_action: 'heating' } };
  const ha = { ready: true, status: 'connected', getState: () => entity };
  const check = count => {
    assert.equal(heating.update(root, .016, true, ha), false);
    assert.equal(root.children.length, count);
  };
  check(1);
  assert.ok(root.children[0].geometry.boundingBox.max.x <= state.floorBounds.maxX);
  entity.attributes.hvac_action = 'idle';
  check(0);
  entity.attributes.hvac_action = 'heating';
  entity.state = 'off';
  check(0);
  entity.state = 'heat';
  ha.ready = false;
  check(0);
  ha.ready = true;
  device.name = '客厅空调';
  check(0);
  device.name = '恒温器';
  entity.attributes.hvac_modes.push('cool');
  check(0);
  device.name = '地板采暖';
  check(1);
  heating.dispose();
  assert.equal(root.children.length, 0);
});

test('无分区时使用独立的户型轮廓，清理暖光不释放真实楼板', t => {
  const { root, heating } = fixture(t, [{ type: 'climate', name: '地热', x: 1, z: 1, on: true }]);
  const points = [[0, 0], [4, 0], [4, 2], [2, 2], [2, 4], [0, 4]];
  const walls = points.map(([x1, z1], i) => {
    const [x2, z2] = points[(i + 1) % points.length];
    return { x1, z1, x2, z2 };
  });
  const previous = state.floorsStore;
  state.floorsStore = [{ id: state.activeFloorId, walls }];
  const plate = floorShapeGeometry(walls);
  t.after(() => { state.floorsStore = previous; plate.geometry.dispose(); });
  let disposed = false;
  plate.geometry.addEventListener('dispose', () => { disposed = true; });
  heating.update(root, 0, true);
  const [surface] = root.children;
  assert.notEqual(surface.geometry, plate.geometry);
  assert.deepEqual(surface.geometry.attributes.position.array, plate.geometry.attributes.position.array);
  heating.dispose();
  assert.equal(disposed, false);
});
