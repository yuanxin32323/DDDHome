import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { Box3, Vector3 } from 'three';
import { FURNITURE_CATALOG, FURNITURE_GROUPS, FURNITURE_DEVICE_DOMAINS, WHITE_FURNITURE,
  furnitureBaseType, furnitureName, furnitureModel } from '../js/defaults.js';
import { DEVICE_MODELS, DEVICE_MODEL_Y_BOUNDS, compatibleDeviceModels, deviceModel, templateHeight } from '../js/device-presentation.js';
import { modelWorkspace } from '../js/editor-categories.js';
import { furnitureEditorLayer } from '../js/editor-layers.js';
import { buildFurnitureParts, setCurtainGeometry } from '../js/furniture-geometry.js';
import { cachedModel } from '../js/model-parts.js';
import { whiteDevices } from '../js/white-devices.js';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';

const near = (a, b, id) => assert.ok(Math.abs(a - b) < .001, id + ': ' + a + ' ≈ ' + b);

function checkGeometry(id, build, light = false) {
  const first = build(), second = build();
  assert.notEqual(first, second, id);
  const a = first.getObjectsByProperty('isMesh', true), b = second.getObjectsByProperty('isMesh', true);
  assert.ok(a.length >= 2 && a.length <= 8, id);
  assert.equal(a.length, b.length);
  assert.equal(a.some(p => p.userData.deviceEmitter), light, id);
  const panes = ['showerScreenWhite', 'octagonalShowerWhite', 'aquariumWhite', 'steamOvenWhite'].includes(id);
  assert.equal(a.filter(p => p.material.transparent).length, panes ? 1 : 0, id);
  for (const [i, part] of a.entries()) {
    assert.notEqual(part, b[i], id);
    assert.equal(part.geometry, b[i].geometry, id);
    assert.equal(part.geometry.userData.shared, true, id);
    if (part.material.transparent) {
      assert.ok(part.material.opacity > 0 && part.material.opacity < 1, id);
      assert.equal(part.material.depthWrite, false);
      assert.equal(part.castShadow, false);
    }
    if (part.userData.deviceEmitter) assert.notEqual(part.material, b[i].material, id);
    for (const attr of Object.values(part.geometry.attributes)) assert.ok(attr.array.every(Number.isFinite), id);
  }
  const bounds = new Box3().setFromObject(first, true);
  assert.ok(bounds.getSize(new Vector3()).toArray().every(v => v > .01 && v < 3), id);
  return bounds;
}

test('white furniture covers all groups, layers and installation heights', () => {
  assert.equal(WHITE_FURNITURE.length, 58);
  assert.equal(new Set(WHITE_FURNITURE.map(v => v.type)).size, WHITE_FURNITURE.length);
  for (const item of FURNITURE_CATALOG) assert.equal(furnitureModel(item.type)?.key, item.type);
  const geometry = new Set();
  for (const { type, group, key, name } of WHITE_FURNITURE) {
    assert.equal(type, key + 'White');
    assert.equal(furnitureBaseType(type), group);
    assert.equal(furnitureName(type), name);
    assert.match(name, /^基础白模/);
    assert.equal(modelWorkspace(type), modelWorkspace(group));
    assert.equal(furnitureEditorLayer(type), furnitureEditorLayer(group));
    assert.deepEqual(FURNITURE_DEVICE_DOMAINS[type], FURNITURE_DEVICE_DOMAINS[group]);
    const box = checkGeometry(type, () => buildFurnitureParts(type));
    near(box.min.y, ({ wallAc: 1.89, curtain: .026, rollerBlind: .6, shower: .62 })[group] ?? 0, type);
    if (['showerScreen', 'octagonalShower'].includes(key)) near(box.max.y, 2, type);
    if (['washer', 'dryer', 'washerDryer'].includes(key)) {
      assert.equal(modelWorkspace(type), 'appliances');
      near(box.max.y, key === 'washerDryer' ? 1.745 : .85, type);
    }
    const first = buildFurnitureParts(type).getObjectsByProperty('isMesh', true)[0].geometry;
    assert.ok(!geometry.has(first), type + ' should have its own geometry');
    geometry.add(first);
  }
});

test('white curtains meet when closed and gather at fixed outer edges', () => {
  const curtain = buildFurnitureParts('curtainWhite');
  const other = buildFurnitureParts('curtainWhite');
  for (const openness of [0, .37, 1]) {
    setCurtainGeometry(curtain, openness);
    const left = new Box3().setFromObject(curtain.getObjectByName('curtainLeft'));
    const right = new Box3().setFromObject(curtain.getObjectByName('curtainRight'));
    near(left.min.z, -.9, 'left edge');
    near(right.max.z, .9, 'right edge');
    near(right.min.z - left.max.z, openness * 1.404, 'gap');
    assert.equal(other.getObjectByName('curtainLeft').scale.z, 1);
  }
});

test('roller blind retracts vertically without moving the cassette or a second instance', () => {
  const blind = buildFurnitureParts('rollerBlindWhite'), other = buildFurnitureParts('rollerBlindWhite');
  assert.deepEqual(FURNITURE_DEVICE_DOMAINS.rollerBlindWhite, ['cover']);
  assert.equal(modelWorkspace('rollerBlindWhite'), 'furnish');
  assert.equal(furnitureEditorLayer('rollerBlindWhite'), 'curtains');
  for (const openness of [0, .37, 1, 0]) {
    setCurtainGeometry(blind, openness);
    const fabric = new Box3().setFromObject(blind.getObjectByName('rollerFabric'));
    const hem = new Box3().setFromObject(blind.getObjectByName('rollerHem'));
    near(new Box3().setFromObject(blind).max.y, 2.2, 'fixed cassette');
    near(fabric.max.y, 2.1, 'fixed fabric top');
    near(fabric.min.y, hem.max.y, 'no gap at the hem');
    near(hem.min.y, .6 + 1.4 * openness, 'bottom edge');
    near(other.getObjectByName('rollerHem').position.y, .62, 'independent second instance');
  }
});

const appliances = {
  'bath-heater': { type: 'switch', mount: 'ceiling', height: 2.35 },
  'air-purifier': { type: 'fan', mount: 'floor', height: 0 },
  'exhaust-fan': { type: 'fan', mount: 'ceiling', height: 2.35 },
  'smart-plug': { type: 'switch', mount: 'wall', height: .3 },
  'water-purifier': { type: 'switch', mount: 'floor', height: 0 },
  'camera': { type: 'camera', mount: 'wall', height: 1.9 },
  // Wall heaters rest on y=0 at their bottom edge; default heights keep the
  // tank and flue clear of floor and ceiling in a standard room.
  'gas-water-heater': { type: 'switch', mount: 'wall', height: 1.6 },
  'electric-water-heater': { type: 'switch', mount: 'wall', height: 1.75 },
  'vertical-water-heater': { type: 'switch', mount: 'wall', height: 1.5 },
  // Countertop and floor appliances; the speaker defaults to desk level while
  // the monitor/TV keeps a tabletop default but allows any custom height.
  'smart-speaker': { type: 'media_player', mount: 'floor', height: .75 },
  'coffee-machine': { type: 'switch', mount: 'floor', height: 0 },
  'monitor-tv': { type: 'media_player', mount: 'floor', height: .75 },
  'robot-vacuum': { type: 'vacuum', mount: 'floor', height: 0 },
};
// Multi-metric wall sensors share the temperature sensor's installation.
const metricModels = { 'electricity-meter': 1.5, 'gas-meter': 1.5, 'air-quality-monitor': 1.5,
  'gas-safety-sensor': 1.5, 'climate-sensor': 1.5 };

test('white devices match real mount bounds and have isolated light emitters', () => {
  assert.equal(DEVICE_MODELS.length, 29);
  assert.deepEqual(new Set(DEVICE_MODELS.map(v => v.id)), new Set(whiteDevices.keys()));
  for (const model of DEVICE_MODELS) {
    const { id, groupId, groupName, name, type, mount, category, lightDrop, lightY } = model;
    assert.equal(deviceModel(groupId), model, 'legacy device IDs resolve to white models');
    assert.equal(id, groupId + '-white');
    assert.equal(name, '基础白模' + groupName);
    const wallHeight = { 'temperature-sensor': 1.5, 'motion-sensor': 2.2, 'contact-sensor': 2, 'water-leak-sensor': 0, 'table-lamp': .75, ...metricModels }[groupId];
    const appliance = appliances[groupId];
    if (appliance) {
      assert.equal(category, 'appliances');
      assert.equal(type, appliance.type);
      assert.equal(mount ?? 'wall', appliance.mount);
      assert.deepEqual(compatibleDeviceModels({ type }).map(m => m.groupId).sort(),
        Object.keys(appliances).filter(key => appliances[key].type === type).sort());
    } else {
      const sensor = groupId.endsWith('-sensor') || metricModels[groupId];
      assert.equal(category, sensor ? 'sensors' : 'lighting');
      assert.equal(type, !sensor ? 'light' : groupId === 'temperature-sensor' || metricModels[groupId] ? 'sensor' : 'binary_sensor');
      assert.equal(mount === 'ceiling', wallHeight === undefined);
    }
    const unbatched = id === 'loop-light-strip-white';
    const box = checkGeometry(id, () => cachedModel(whiteDevices.get(id), { unbatched }), type === 'light');
    const [min, max] = DEVICE_MODEL_Y_BOUNDS[id];
    near(box.min.y, min, id);
    near(box.max.y, max, id);
    if (mount === 'ceiling') near(box.max.y, 0, id);
    if (type === 'light') near(lightDrop, lightY != null ? -lightY : mount === 'ceiling' ? .025 - min : .025 - max, id);
    near(templateHeight({ modelId: id }, 2.4), appliance?.height ?? wallHeight ?? 2.35, id);
  }
});

test('white collection: catalog search, thumbnails, placement, undo/redo and SQLite reload', async t => {
  const output = await mkdtemp(join(tmpdir(), '3dhome-white-'));
  console.log('Screenshots:', output);
  const browser = await chromium.launch({ args: ['--enable-gpu'] });
  t.after(() => browser.close());
  const models = [
    ...FURNITURE_GROUPS.flatMap(({ id: group, models }) => models.map(({ type, name }) =>
      ({ workspace: modelWorkspace(type), group, id: type, name }))),
    ...DEVICE_MODELS.map(({ category, groupId, id, name }) => ({ workspace: category, group: groupId, id, name, device: true })),
  ];
  const sample = ['sofaWhite', 'cornerSofaWhite', 'teaSetWhite', 'bunkBedWhite', 'octagonalShowerWhite',
    'ergonomicChairWhite', 'sinkCabinetWhite', 'barCounterWhite', 'washerDryerWhite', 'curtainWhite',
    'wallCabinetWhite', 'steamOvenWhite', 'dishwasherWhite',
    'rollerBlindWhite', 'fanWhite', ...Object.keys(appliances).map(id => id + '-white'),
    'pendant-light-white', 'loop-light-strip-white', 'table-lamp-white', 'temperature-sensor-white'];
  for (const [width, height, hasTouch] of [[1440, 900, false], [768, 1024, true]]) {
    await t.test(width + 'x' + height, async t => {
      const context = await newSQLiteContext(browser, { viewport: { width, height }, hasTouch, reducedMotion: 'reduce' });
      t.after(() => context.close());
      seedSQLite(context, { version: 5, activeFloorId: 'white', idSeq: 1, floors: [{
        id: 'white', name: '样板间', walls: [], doors: [], windows: [], zones: [],
        devices: [], deviceCollections: [], floorBounds: { minX: -5, maxX: 5, minZ: -4, maxZ: 4 },
        furniture: [{ id: 'original', type: 'sofa', name: '旧沙发', x: -3, z: 2, rotY: 0 },
          { id: 'oak', type: 'sofaOak', name: '原木沙发', x: 3, z: 2, rotY: 0 }],
      }] });
      const page = await context.newPage(), errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.setDefaultTimeout(15000);
      const ready = () => page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 30000 });
      const click = selector => hasTouch ? page.tap(selector) : page.click(selector);
      const snapshot = () => page.evaluate(async () => {
        const floor = (await import('/js/floors.js')).captureCurrentFloorData();
        // The center placement can produce -0 on either axis; normalize it.
        const axis = value => value + 0 || 0;
        return [...floor.furniture, ...floor.devices].map(({ id, name, type, modelId, x, y, z }) =>
          ({ id, name, model: modelId || type, x: axis(x), y: axis(y), z: axis(z) }));
      });
      await page.goto('/');
      await ready();
      await click('#btn-edit-toggle');
      const original = await snapshot(), expected = [];
      assert.deepEqual(original.map(item => item.model), ['sofa', 'sofaOak']);
      const capture = await page.evaluateHandle(async () => (await import('/js/floors.js')).captureCurrentFloorData);
      for (const [workspace, count] of Object.entries({ furnish: 15, appliances: 23, lighting: 6, sensors: 10 })) {
        const available = models.filter(m => m.workspace === workspace);
        const choices = available.filter(m => !hasTouch || sample.includes(m.id));
        // The appliance catalog contains both furniture and device-model rows.
        const devicePanel = workspace === 'lighting' || workspace === 'sensors';
        const panel = devicePanel ? '#device-catalog-panel' : '#catalog-panel';
        const search = page.locator(devicePanel ? '#device-catalog-search' : '#furniture-search');
        for (const { group, id, device, name } of choices) {
          await click('#editor-workspaces [data-workspace=' + workspace + ']');
          if (id === choices[0].id) {
            const list = page.locator(devicePanel ? '#device-catalog-list' : '#catalog-grid');
            const counts = Object.groupBy(available, m => m.group);
            const groups = await list.locator('[data-catalog-group]').evaluateAll(sections => sections.map(group => [
              group.dataset.catalogGroup,
              [...group.querySelectorAll('.catalog-tiles > *')].map(({ dataset }) => dataset.furnitureType ?? dataset.modelId)
            ]));
            assert.deepEqual(groups, Object.entries(counts).map(([key, entries]) => {
              const ids = entries.map(m => m.id);
              if (['curtain', 'fan', 'wallAc'].includes(key)) ids.push('none');
              return [key, ids];
            }));
            if (workspace !== 'furnish') assert.equal(await list.locator('[data-standalone] [data-model-id=none]').count(), 1);
            await search.fill('奶油原木');
            assert.equal(await list.locator('[data-catalog-group]').count(), 0, workspace);
            assert.equal(await list.locator('.catalog-empty').count(), 1, workspace);
          }
          await search.fill('白模');
          assert.equal(await page.locator(panel + ' [data-catalog-group]').count(), count);
          await search.fill(name);
          const row = panel + ' [data-catalog-group=' + group + '] [data-' + (device ? 'model-id' : 'furniture-type') + '=' + id + ']';
          await page.locator(row).scrollIntoViewIfNeeded();
          assert.ok((await page.locator(row).getAttribute('aria-label')).includes(name), id);
          if (device) assert.ok(await page.locator(row + ' .device-model-thumbnail svg').isVisible(), id);
          else await page.locator(row + ' img[src]').evaluate(img => img.decode());
          if (['sofaWhite', 'teaSetWhite', 'bunkBedWhite', 'octagonalShowerWhite', 'washerDryerWhite',
            'rollerBlindWhite', 'bath-heater-white', 'pendant-light-white'].includes(id)) {
            if (!device) await page.waitForFunction(() =>
              [...document.querySelectorAll('#catalog-panel img')].every(img => img.complete && img.naturalWidth));
            await page.screenshot({ path: join(output, width + '-' + group + '.png') });
          }
          await click(row + (device ? ' .device-keyboard-place' : ''));
          await page.waitForFunction(({ capture, id }) => {
            const { furniture, devices } = capture();
            return furniture.some(item => item.type === id) || devices.some(item => item.modelId === id);
          }, { capture, id });
          expected.push(id);
          if (device) {
            const select = page.locator('#device-model');
            await select.waitFor({ state: 'visible' });
            assert.equal(await select.inputValue(), id);
            const placedDevice = await page.evaluate(({ capture, id }) =>
              capture().devices.find(item => item.modelId === id), { capture, id });
            assert.equal(placedDevice.type, deviceModel(id).type, id);
            near(placedDevice.y, templateHeight({ modelId: id }, 2.4), id);
            const available = compatibleDeviceModels(placedDevice).map(m => [m.id, m.name]);
            assert.deepEqual(await select.locator('option').evaluateAll(list => list.map(opt => [opt.value, opt.text])),
              [...available, ['', '无模型']], id);
            if (group === 'smart-plug' || group === 'air-purifier') {
              const alternate = group === 'smart-plug' ? 'bath-heater-white' : 'exhaust-fan-white';
              for (const target of [alternate, id]) {
                await select.selectOption(target);
                await page.waitForFunction(({ capture, source, target }) =>
                  capture().devices.find(item => item.id === source)?.modelId === target,
                { capture, source: placedDevice.id, target });
                const y = await page.evaluate(({ capture, source }) =>
                  capture().devices.find(item => item.id === source).y, { capture, source: placedDevice.id });
                near(y, templateHeight({ modelId: target }, 2.4), 'switch installation height: ' + target);
              }
            }
          }
          if (id === 'curtainWhite' || id === 'rollerBlindWhite') {
            const slider = page.locator('#ep-open');
            await slider.waitFor({ state: 'visible' });
            const rect = await slider.boundingBox();
            const position = { x: rect.width - 4, y: rect.height / 2 };
            if (hasTouch) await slider.tap({ position });
            else await slider.click({ position });
            assert.equal(await slider.inputValue(), '100');
            assert.equal(await page.evaluate(({ capture, id }) =>
              capture().furniture.find(item => item.type === id).openness, { capture, id }), 1);
          }
        }
      }
      assert.equal(expected.length, hasTouch ? sample.length : 87);
      const placed = await snapshot();
      assert.deepEqual(placed.slice(0, original.length), original);
      assert.deepEqual(placed.slice(original.length).map(item => item.model), expected);
      await click('#btn-undo');
      assert.deepEqual(await snapshot(), placed.slice(0, -1));
      await click('#btn-redo');
      assert.deepEqual(await snapshot(), placed);
      await Promise.all([
        page.waitForResponse(r => r.url().endsWith('/api/layout') && r.request().method() === 'PUT' && r.ok()),
        click('#btn-save'),
      ]);
      await page.reload();
      await ready();
      assert.deepEqual(await snapshot(), placed);
      const mounted = await page.evaluate(async () => {
        const { getDeviceModel } = await import('/js/device-models.js');
        const { devices } = (await import('/js/floors.js')).captureCurrentFloorData();
        return devices.map(d => {
          const root = getDeviceModel(d.id);
          return root?.children.length && root.userData.modelId;
        });
      });
      assert.deepEqual(mounted, expected.filter(id => whiteDevices.has(id)));
      const openModel = type => page.evaluate(async type => {
        const { entities } = await import('/js/scene.js');
        const { openFurnitureControls } = await import('/js/furniture-controls.js');
        const model = [...entities.values()].find(item => item.userData.type === type);
        openFurnitureControls(model);
      }, type);
      const curtainPose = () => page.evaluate(async () => {
        const { entities } = await import('/js/scene.js');
        const model = [...entities.values()].find(item => item.userData.type === 'curtainWhite');
        const half = model.getObjectByName('curtainRight');
        return [model.userData.openness, half.position.z, half.scale.z];
      });
      assert.deepEqual(await curtainPose(), [1, .702, 1 - .78]);
      await openModel('curtainWhite');
      await click('#furniture-cover-close');
      assert.deepEqual(await curtainPose(), [0, 0, 1]);
      await click('#furniture-control-close');
      const blindHem = () => page.evaluate(async () => {
        const { entities } = await import('/js/scene.js');
        const blind = [...entities.values()].find(item => item.userData.type === 'rollerBlindWhite');
        return blind.getObjectByName('rollerHem').position.y;
      });
      near(await blindHem(), 2.02, 'roller blind reopens after SQLite reload');
      await openModel('rollerBlindWhite');
      await click('#furniture-cover-close');
      near(await blindHem(), .62, 'closed roller blind');
      await click('#furniture-cover-open');
      near(await blindHem(), 2.02, 'open roller blind');
      await click('#furniture-control-close');
      await openModel('fanWhite');
      const readFan = await page.evaluateHandle(async () => {
        const { animatedFurniture } = await import('/js/furniture.js');
        const { home } = await import('/js/scene.js');
        const fan = [...animatedFurniture].find(obj => obj.userData.type === 'fanWhite');
        return () => ({
          angle: fan.getObjectByName('fanBlades').rotation.z,
          lit: home.getObjectByName('appliance-effects')?.children.some(obj => obj.userData.applianceId === fan.userData.id),
        });
      });
      const resting = await readFan.evaluate(read => read().angle);
      await click('#furniture-fan-power');
      await page.waitForFunction(read => read().lit, readFan);
      assert.equal(await readFan.evaluate(read => read().angle), resting, 'reduced motion lights the fan without spinning its blades');
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.waitForFunction(({ read, resting }) => read().angle < resting, { read: readFan, resting });
      assert.deepEqual(errors, []);
    });
  }
});
