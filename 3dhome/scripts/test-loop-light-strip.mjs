import assert from 'node:assert/strict';
import test from 'node:test';
import { Box3, Group, PointLight, Vector3 } from 'three';
import { cachedModel } from '../js/model-parts.js';
import { whiteDevices, updateLoopStrip } from '../js/white-devices.js';
import { DEVICE_MODEL_Y_BOUNDS, deviceBindingDomains, templateHeight, compatibleDeviceModels } from '../js/device-presentation.js';
import { deviceCapabilities, extraService, isDeviceBindingCompatible } from '../js/device-capabilities.js';
import { applySelectionResize, captureSelectionResize } from '../js/selection-resize.js';
import { distributeDeviceLights, sampleCounts } from '../js/light-distribution.js';

const MODEL = 'loop-light-strip-white';
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, `${msg}: ${a} ≈ ${b}`);
const build = (sx = 1, sz = 1) => {
  const root = cachedModel(whiteDevices.get(MODEL), { unbatched: true });
  root.userData = { kind: 'device', modelId: MODEL };
  root.scale.set(sx, 1, sz);
  updateLoopStrip(root);
  root.updateMatrixWorld(true);
  return root;
};
const emittersOf = root => {
  const emitters = [];
  root.traverse(part => { if (part.userData.deviceEmitter) emitters.push(part); });
  return emitters;
};

// Horizontal footprint of a mesh: every triangle projected on XZ, summed. The
// extruded ring has identical top and bottom caps, so half the total equals the
// area of the continuous band (outer rectangle minus the inner opening).
const footprintArea = part => {
  const geometry = part.geometry;
  const pos = geometry.attributes.position;
  const index = geometry.index;
  const point = i => new Vector3().fromBufferAttribute(pos, i).applyMatrix4(part.matrixWorld);
  const count = index ? index.count : pos.count;
  let area = 0;
  for (let i = 0; i < count; i += 3) {
    const a = point(index ? index.getX(i) : i);
    const b = point(index ? index.getX(i + 1) : i + 1);
    const c = point(index ? index.getX(i + 2) : i + 2);
    area += Math.abs((b.x - a.x) * (c.z - a.z) - (c.x - a.x) * (b.z - a.z)) / 2;
  }
  return area / 2;
};

test('loop strip is one continuous mitred ribbon, not four separate rails', () => {
  const root = build();
  assert.equal(root.children.length, 2);
  const emitters = emittersOf(root);
  assert.equal(emitters.length, 1);
  const box = new Box3().setFromObject(root);
  near(box.min.y, DEVICE_MODEL_Y_BOUNDS[MODEL][0], 'bottom');
  near(box.max.y, DEVICE_MODEL_Y_BOUNDS[MODEL][1], 'top');
  const size = box.getSize(new Vector3());
  near(size.x, 1, 'base width'); near(size.y, .053, 'base height'); near(size.z, 1, 'base depth');
  const glow = emitters[0];
  const glowBox = new Box3().setFromObject(glow);
  near(glowBox.min.y, -.053, 'glow bottom');
  near(glowBox.max.y, -.032, 'glow top');
  near(glowBox.min.x, -.5, 'glow outer left');
  near(glowBox.max.z, .5, 'glow outer back');
  // One ring with a 6 cm opening keeps .12 × (1 + 1) - .0144 = .2256 m² of band.
  near(footprintArea(glow), .12 * 2 - .0144, 'continuous 1×1 glow band area');
});

test('outer frame resizes on X/Z while the band stays 6 cm wide and 2.1 cm thick', () => {
  for (const [sx, sz] of [[1, 1], [2.4, .6], [.5, 3], [1.8, 1.8]]) {
    const root = build(sx, sz);
    const box = new Box3().setFromObject(root);
    near(box.min.y, -.053, `${sx}×${sz} bottom`);
    near(box.max.y, 0, `${sx}×${sz} top`);
    near(box.max.x - box.min.x, sx, `${sx}×${sz} width`);
    near(box.max.z - box.min.z, sz, `${sx}×${sz} depth`);
    const glow = emittersOf(root)[0];
    const glowBox = new Box3().setFromObject(glow);
    near(glowBox.min.y, -.053, `${sx}×${sz} glow bottom`);
    near(glowBox.max.y, -.032, `${sx}×${sz} glow top`);
    near(glowBox.max.x - glowBox.min.x, sx, `${sx}×${sz} glow outer width`);
    near(glowBox.max.z - glowBox.min.z, sz, `${sx}×${sz} glow outer depth`);
    // Same 6 cm band on all sides at any frame size: the ring area is
    // .12 × (sx + sz) - .0144 no matter how far the frame is stretched.
    near(footprintArea(glow), .12 * (sx + sz) - .0144, `${sx}×${sz} glow band area`);
  }
});

test('live selection resize matches the committed model transform', () => {
  for (const gesture of [{ plan: false, axis: 'x', distance: .8 }, { plan: true, factor: 1.35 }]) {
    const root = build();
    root.position.y = 2.4;
    root.updateMatrixWorld(true);
    const start = captureSelectionResize(root, { plan: gesture.plan, floorHeight: 2.4 });
    assert.equal(applySelectionResize(start, gesture), true);
    const live = new Box3().setFromObject(root);
    const sx = root.scale.x, sz = root.scale.z;
    const committedRoot = build(sx, sz);
    committedRoot.position.y = 2.4;
    committedRoot.updateMatrixWorld(true);
    const committed = new Box3().setFromObject(committedRoot);
    for (const axis of ['x', 'y', 'z']) {
      near(live.min[axis], committed.min[axis], `${JSON.stringify(gesture)} min.${axis}`);
      near(live.max[axis], committed.max[axis], `${JSON.stringify(gesture)} max.${axis}`);
    }
  }
});

test('loop light samples walk the four rails without collecting at the centre', () => {
  const sx = 2.4, sz = .6, yaw = .4;
  const parent = new Group();
  const light = new PointLight(0xffffff, 1, 10);
  parent.add(light);
  light.position.set(1.2, 2.3, -.5);
  light.userData = {
    stripLength: 2 * (sx + sz), loopSize: { w: sx, d: sz }, stripYaw: yaw,
    rawIntensity: 8, floorId: 'main', sourceId: 'loop',
  };
  const points = distributeDeviceLights([light]);
  assert.equal(points.length, sampleCounts([2 * (sx + sz)])[0]);
  const hw = sx / 2 - .03, hd = sz / 2 - .03;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  for (const point of points) {
    const dx = point.position.x - 1.2, dz = point.position.z + .5;
    const lx = c * dx - s * dz, lz = s * dx + c * dz;
    assert.ok(Math.abs(Math.abs(lx) - hw) < 1e-6 || Math.abs(Math.abs(lz) - hd) < 1e-6,
      `sample off frame: local (${lx}, ${lz})`);
    near(point.position.y, light.position.y, 'sample height');
  }
});

test('loop strip exposes the same HA light binding and capabilities as the linear strip', () => {
  const loop = { type: 'light', modelId: MODEL, layerId: 'lighting', y: 2.35 };
  const linear = { type: 'light', modelId: 'light-strip-white', layerId: 'lighting', y: 2.35 };
  assert.deepEqual(deviceBindingDomains(loop), deviceBindingDomains(linear));
  assert.deepEqual(compatibleDeviceModels(loop), compatibleDeviceModels(linear));
  assert.equal(templateHeight(loop, 2.4), 2.35);
  assert.equal(isDeviceBindingCompatible(loop, 'light.lemesh_cn_1081648840_wy0c09_s_2'), true);
  const entity = { entity_id: 'light.lemesh_cn_1081648840_wy0c09_s_2', state: 'on',
    attributes: { brightness: 200, color_temp_kelvin: 4000, supported_color_modes: ['color_temp'] } };
  assert.deepEqual(deviceCapabilities(loop, entity), deviceCapabilities(linear, entity));
  assert.deepEqual(extraService(loop, entity, 'brightness', 128),
    extraService(linear, entity, 'brightness', 128));
});
