import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { buildFurnitureParts } from '../js/furniture-geometry.js';
import { FURNITURE_CATALOG, furnitureBaseType } from '../js/defaults.js';
import { deviceModel, deviceInstallationRange, validateDevicePresentation } from '../js/device-presentation.js';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';

test('retired models use the corresponding white geometry and installation bounds', () => {
  const aliases = {
    ...Object.fromEntries(FURNITURE_CATALOG.map(({ type }) => [type, type])),
    sofaThree: 'sofa', sofaChaise: 'sofa', sofaOak: 'sofa',
    loungeChairHigh: 'loungeChair', loungeChairOak: 'loungeChair',
    coffeeTableRound: 'coffeeTable', coffeeTableOak: 'coffeeTable',
    tvOak: 'tv', wallAcOak: 'wallAc',
  };
  for (const [type, group] of Object.entries(aliases)) {
    assert.equal(furnitureBaseType(type), group);
    const parts = id => buildFurnitureParts(id).getObjectsByProperty('isMesh', true);
    const legacy = parts(type), white = parts(group + 'White');
    assert.equal(legacy.length, white.length);
    for (const [i, mesh] of legacy.entries()) {
      assert.notEqual(mesh, white[i]);
      assert.equal(mesh.geometry, white[i].geometry, type);
    }
  }
  for (const group of ['pendant-light', 'temperature-sensor']) {
    const white = group + '-white';
    for (const modelId of [group, group + '-oak']) {
      assert.equal(deviceModel(modelId).id, white);
      assert.deepEqual(deviceInstallationRange({ modelId }), deviceInstallationRange({ modelId: white }));
    }
  }
  assert.throws(() => validateDevicePresentation({ type: 'light', modelId: 'downlight-oak' }), /未知/);
  assert.throws(() => validateDevicePresentation({ type: 'light', modelId: 'temperature-sensor-oak' }), /不兼容/);
});

test('legacy layout: white inspector and scene, unchanged saved IDs, transforms and bindings', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await newSQLiteContext(browser, { viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  t.after(() => context.close());
  const scale = { x: .9, y: 1, z: 1.2 };
  const furniture = [
    { id: 'corner', type: 'sofaChaise', name: '客厅沙发', x: 2, z: 1, rotY: .3, scale },
    { id: 'ac', type: 'wallAcOak', name: '卧室空调', x: -2, z: -3, rotY: 0, entityId: 'climate.fixture' },
  ];
  const devices = [
    { id: 'lamp', type: 'light', modelId: 'pendant-light-oak', name: '餐灯', x: 2, y: 2.35, z: 0, scale, entityId: 'light.fixture' },
    { id: 'temp', type: 'sensor', modelId: 'temperature-sensor-oak', name: '室温', x: -2, y: 1.5, z: 0 },
    { id: 'switch', type: 'switch', modelId: null, name: '开关', x: 0, y: 1, z: 0 },
  ];
  seedSQLite(context, { version: 5, idSeq: 10, activeFloorId: 'old', floors: [
    { id: 'old', name: '旧户型', furniture, devices, floorBounds: { minX: -5, maxX: 5, minZ: -4, maxZ: 4 } },
  ] });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(15000);
  const ready = () => page.locator('#boot-loader').waitFor({ state: 'hidden' });
  const check = async () => {
    const snapshot = await page.evaluate(async () => {
      const { captureCurrentFloorData } = await import('/js/floors.js');
      const { getDeviceModel } = await import('/js/device-models.js');
      const { furniture, devices } = captureCurrentFloorData();
      return { furniture, devices, mounted: devices.map(d => getDeviceModel(d.id)?.userData.modelId ?? null) };
    });
    assert.partialDeepStrictEqual(snapshot.furniture, furniture);
    assert.partialDeepStrictEqual(snapshot.devices, devices);
    assert.deepEqual(snapshot.mounted, ['pendant-light-white', 'temperature-sensor-white', null]);
  };
  await page.goto('/');
  await ready();
  await check();
  await page.click('#btn-edit-toggle');
  await page.evaluate(async () => {
    const { entities } = await import('/js/scene.js');
    (await import('/js/editor.js')).selectEntity(entities.get('ac'));
  });
  assert.deepEqual(await page.locator('#ep-model-display option').allTextContents(), ['基础白模壁挂空调', '无模型']);
  await page.evaluate(async () => (await import('/js/devices-panel.js')).openPanel('lamp'));
  assert.equal(await page.inputValue('#device-model'), 'pendant-light-white');
  await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/api/layout') && r.request().method() === 'PUT' && r.ok()),
    page.click('#btn-save'),
  ]);
  await page.reload();
  await ready();
  await check();
  assert.deepEqual(errors, []);
});
