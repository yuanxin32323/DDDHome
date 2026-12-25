import test from 'node:test';
import assert from 'node:assert/strict';
import { Box3 } from 'three';
import { createDemoHome } from '../js/demo-home.js';
import { getTemplate } from '../js/templates.js';
import { buildFurnitureParts } from '../js/furniture-geometry.js';
import { containsPoint, deviceArea } from '../js/areas.js';
import { deviceInstallationRange } from '../js/device-presentation.js';
import { validateLayout } from '../server/database.mjs';
import { resolveSavedLayout } from '../js/storage.js';
import { demoSamplesByArea, zoneReadings } from '../js/zone-environment.js';

test('南风里 is self-contained and an added copy gets its own references', () => {
  const floor = createDemoHome('first');
  const copy = getTemplate('demo-home').floorData(() => 'example-2');
  const layout = { version: 5, activeFloorId: floor.id, floors: [floor, copy] };
  validateLayout(layout);
  const items = layout.floors.flatMap(f => Object.values(f).filter(Array.isArray).flat());
  assert.equal(new Set(items.map(o => o.id)).size, items.length);
  assert.ok(items.every(o => !o.entityId && !o.environment));
  for (const f of resolveSavedLayout(layout).floors) {
    assert.equal(f.zones.length, 10);
    assert.equal(f.sceneTags.length, 4);
    assert.equal(f.deviceCollections.length, 6);
    const targets = [...f.devices, ...f.furniture];
    for (const item of targets) {
      const areas = f.zones.filter(area => containsPoint(area.points, item));
      assert.equal(areas.length, 1, item.name);
      if (item.room) assert.equal(item.room, areas[0].name);
      if (item.feedbackDeviceId) assert.ok(f.devices.some(d => d.id === item.feedbackDeviceId && d.type === 'switch'));
    }
    for (const d of f.devices) {
      assert.equal(deviceArea(d, f.zones).name, d.room);
      const { min, max } = deviceInstallationRange(d, f.floorHeight);
      assert.ok(d.y >= min && d.y <= max, d.name);
      if (d.collectionId) assert.ok(f.deviceCollections.some(c => c.id === d.collectionId && c.name === d.room));
    }
    for (const o of [...f.doors, ...f.windows]) {
      const w = f.walls.find(w => w.id === o.wallId);
      const a = Math.hypot(o.x - w.x1, o.z - w.z1), b = Math.hypot(o.x - w.x2, o.z - w.z2);
      assert.ok(Math.abs(a + b - Math.hypot(w.x2 - w.x1, w.z2 - w.z1)) < 1e-6, o.name);
      assert.ok(Math.min(a, b) >= o.width / 2 && (o.sillHeight || 0) + o.height <= w.height, o.name);
    }
  }
});

test('simulated readings never replace or blend with real sensors, even when offline', () => {
  const { devices, zones } = createDemoHome('first');
  const areaId = d => deviceArea(d, zones)?.id;
  const living = zones.find(zone => zone.name === '客厅');
  const samples = demoSamplesByArea(devices, areaId).get(living.id);
  const offline = { ready: false };
  assert.deepEqual(zoneReadings(living, offline, samples).map(entry => entry.text), ['23.5℃', '48%', '12µg/m³']);
  const bound = { ...living, environment: { temperature: 'sensor.room' } };
  assert.deepEqual(zoneReadings(bound, offline, samples).map(entry => entry.text), ['离线']);
  const sensor = { ...devices.find(d => d.id === 'temp-lr'), entityId: 'sensor.room' };
  for (const list of [[sensor, ...devices], [...devices, sensor]]) {
    const byArea = demoSamplesByArea(list, areaId);
    assert.ok(!byArea.has(living.id));
    assert.ok(byArea.has('area-master'));
  }
});

test('furniture clears walls and other solid furniture, including fully closed blinds', () => {
  const floor = createDemoHome('first');
  const obstacles = floor.walls.map(w => ({ name: w.name,
    box: new Box3().setFromArray([w.x1, 0, w.z1, w.x2, w.height, w.z2]).expandByScalar(w.thickness / 2) }));
  for (const f of floor.furniture) {
    const model = buildFurnitureParts(f.type);
    model.position.set(f.x, f.y, f.z);
    model.rotation.y = f.rotY;
    model.scale.copy(f.scale);
    const box = new Box3().setFromObject(model, true);
    assert.ok(box.min.y >= -.001 && box.max.y <= floor.floorHeight, f.name);
    for (const other of obstacles) {
      if (f.type === 'rugWhite' && other.furniture) continue;
      assert.ok(!box.intersectsBox(other.box), f.name + ' / ' + other.name);
    }
    if (f.type !== 'rugWhite') obstacles.push({ name: f.name, box, furniture: true });
  }
});
