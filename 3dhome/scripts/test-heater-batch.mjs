import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { isWaterHeater } from '../js/device-presentation.js';
import { applySceneToDevices, batchControlFilter, executeSceneWrites } from '../js/home-logic.js';
import { collectionFields } from '../js/collection-controls.js';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';

const relay = 'switch.shared_heater';
const devices = [
  // Put aliases before the heater and in another room / collection / layer.
  ['alias', relay, 'mixed'],
  ['lamp-alias', relay, 'lamps'],
  ['lamp-copy', relay, 'lamps'],
  ['gas', relay, 'heaters', 'gas-water-heater'],
  ['local-heater', null, 'heaters', 'electric-water-heater-white'],
  ['electric', 'input_boolean.tank', 'mixed', 'electric-water-heater'],
  ['native', 'water_heater.tank', 'mixed', 'gas-water-heater-white'],
  ['plug', 'switch.plug', 'mixed', 'smart-plug-white'],
  ['plug-copy', 'switch.plug', 'mixed'],
  ['rejected', 'switch.rejected', 'mixed'],
  ['local', null, 'mixed'],
  ['desk', 'light.desk', 'lamps'],
  ['local-lamp', null, 'lamps'],
].map(([id, entityId, collectionId, modelId], index) => {
  const lamp = collectionId === 'lamps';
  return { id, entityId, collectionId, modelId, name: lamp ? '阅读灯' + index : id, nameLocked: true,
    type: lamp ? 'light' : 'switch', layerId: lamp ? 'lighting' : 'devices',
    x: isWaterHeater({ modelId }) ? -2 : 2, y: 1.6, z: index * .4 - 2.4, on: false, brightness: 0, kelvin: 4000 };
});
const zone = (id, x) => ({ id, name: id, points: [
  { x, z: -3 }, { x: x + 4, z: -3 }, { x: x + 4, z: 3 }, { x, z: 3 },
] });
const bounds = { minX: -4, maxX: 4, minZ: -3, maxZ: 3 };
const fixture = { version: 5, activeFloorId: 'home', floors: [
  { id: 'home', name: '本层', floorBounds: bounds, devices, zones: [zone('bath', -4), zone('study', 0)],
    deviceCollections: ['heaters', 'mixed', 'lamps'].map((id, index) => ({
      id, name: id, layerId: id === 'lamps' ? 'lighting' : 'devices', x: index * 2 - 2, y: 1.5, z: 0,
    })) },
  // This switch is safe to batch on the active floor; do not scan all saved floors.
  { id: 'other', name: '另一层', floorBounds: bounds, devices: [
    { id: 'elsewhere', type: 'switch', modelId: 'gas-water-heater', entityId: 'switch.plug', x: 0, y: 1.6, z: 0 },
  ] },
] };
const heaterAttrs = { supported_features: 9, temperature: 45, min_temp: 35, max_temp: 60, temperature_unit: '°C' };

test('water heater models and their aliases are manual-only, including raw light preset writes', async () => {
  assert.deepEqual(devices.filter(isWaterHeater).map(d => d.id), ['gas', 'local-heater', 'electric', 'native']);
  assert.equal(isWaterHeater({ name: '燃气热水器', modelId: 'bath-heater-white' }), false);
  const floor = structuredClone(devices);
  assert.deepEqual(floor.filter(batchControlFilter(floor)).map(d => d.id),
    ['plug', 'plug-copy', 'rejected', 'local', 'desk', 'local-lamp']);
  applySceneToDevices(floor, 'reading');
  const calls = [];
  const result = await executeSceneWrites(floor, d => calls.push(d.entityId));
  assert.deepEqual(calls, ['light.desk']);
  assert.deepEqual(result.local.map(d => d.id), ['local-lamp']);
  assert.deepEqual(floor.filter(d => d.on).map(d => d.id), ['desk', 'local-lamp']);
  const ha = { status: 'connected', ready: true, getState: id => ({ entity_id: id, state: 'on', attributes: heaterAttrs }) };
  const thermostat = { type: 'climate', entityId: 'climate.test', temperature: 42 };
  const fields = collectionFields([...floor.filter(isWaterHeater), thermostat], ha, floor);
  assert.deepEqual(fields.get('temperature').targets.map(t => t.dev.entityId), ['climate.test']);
});

test('mock HA: room and collection power, presets, manual controls and edit isolation', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await newSQLiteContext(browser, { viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  t.after(() => context.close());
  seedSQLite(context, fixture);
  const page = await context.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(8000);
  await page.goto('/');
  await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 30000 });
  await page.evaluate(async attrs => {
    const { state } = await import('/js/state.js');
    const panel = await import('/js/devices-panel.js');
    const { ha } = panel;
    const dev = id => state.devices.find(d => d.id === id);
    window.qa = { state, panel, dev, calls: [], scenes: await import('/js/scenes.js'), floors: await import('/js/floors.js') };
    ha.send = async msg => {
      if (msg.type !== 'call_service') return [];
      const id = msg.target.entity_id;
      qa.calls.push([msg.domain, msg.service, id]);
      if (id === 'switch.rejected') throw new Error('mock denial');
    };
    for (const { entityId: id } of state.devices) {
      if (!id) continue;
      const attributes = id.startsWith('water_heater.') ? attrs : { supported_color_modes: ['color_temp'] };
      ha.states.set(id, { entity_id: id, state: 'off', attributes });
    }
    ha.ready = true;
    ha._setStatus('connected');
    for (const listen of ha.listeners) listen(null, null, null, { full: true });
  }, heaterAttrs);
  await page.waitForFunction(() => qa.floors.isFloorSceneReady());
  const detail = await page.evaluate(async () => (await import('/js/device-catalog.js'))
    .deviceCatalogGroups('appliances').find(group => group.id === 'electric-water-heater').models[0].detail);
  assert.match(detail, /宽 80 × 高 45 × 厚 29 cm/);
  const calls = () => page.evaluate(() => qa.calls.splice(0));
  const on = () => page.evaluate(() => qa.state.devices.filter(d => d.on).map(d => d.id));
  const command = (id, state) => [id.split('.')[0], 'turn_' + state, id];
  const mode = id => page.click('#mode-tabs [data-mode=' + id + ']');
  const room = id => page.click('#room-deck [data-room=' + id + '] h2');
  const buttons = page.locator('#room-power[open] footer button');
  const roomPower = async enabled => {
    await buttons.nth(enabled ? 0 : 1).click();
    await page.waitForFunction(prefix => document.querySelector('#room-power p').textContent.startsWith(prefix),
      enabled ? '开启' : '关闭');
    return page.innerText('#room-power p');
  };
  const closeRoom = () => page.click('#room-power header button');
  await mode('devices');
  await room('bath');
  assert.ok(await buttons.first().isDisabled() && await buttons.last().isDisabled());
  await closeRoom();
  await room('study');
  assert.match(await roomPower(true), /开启 2 台 · 失败 1 · 跳过 2/);
  assert.deepEqual(await calls(), [command('switch.plug', 'on'), command('switch.rejected', 'on')]);
  assert.deepEqual(await on(), ['plug', 'plug-copy', 'local']);
  await roomPower(false);
  assert.deepEqual(await calls(), [command('switch.plug', 'off')]);
  await closeRoom();

  const status = id => page.evaluate(id => qa.panel.collectionControlStatus(id), id);
  const bulk = (id, enabled) => page.evaluate(([id, enabled]) => qa.panel.controlCollectionPower(id, enabled), [id, enabled]);
  assert.deepEqual(await status('heaters'), { onCount: 0, offCount: 0 });
  assert.equal(await bulk('heaters', true), false);
  assert.equal(await page.evaluate(() => qa.panel.controlCollection('mixed', 'temperature', 45)), false);
  assert.deepEqual(await calls(), []);
  assert.deepEqual(await status('mixed'), { onCount: 3, offCount: 3 });
  assert.ok(await bulk('mixed', true));
  assert.match((await status('mixed')).text, /开启 2 台 · 失败 1 · 跳过 3/);
  assert.deepEqual(await calls(), [command('switch.plug', 'on'), command('switch.rejected', 'on')]);
  assert.deepEqual(await on(), ['plug', 'plug-copy', 'local']);
  assert.ok(await bulk('mixed', false));
  assert.deepEqual(await calls(), [command('switch.plug', 'off')]);

  await mode('lighting');
  await room('study');
  await roomPower(true);
  assert.deepEqual(await calls(), [command('light.desk', 'on')]);
  await closeRoom();
  assert.deepEqual(await status('lamps'), { onCount: 2, offCount: 2 });
  await bulk('lamps', false);
  assert.deepEqual(await calls(), [command('light.desk', 'off')]);
  for (const [preset, expected] of [['reading', 'on'], ['away', 'off']]) {
    const result = await page.evaluate(mode => qa.scenes.applySceneMode(mode), preset);
    assert.equal(result.skipped, 1, 'two lamp aliases share one protected switch');
    assert.deepEqual(await calls(), [command('light.desk', expected)]);
    assert.deepEqual(await on(), expected === 'on' ? ['desk', 'local-lamp'] : []);
  }

  await mode('devices');
  for (const [id, entity] of [['gas', relay], ['electric', 'input_boolean.tank']]) {
    for (const expected of ['on', 'off']) {
      await page.evaluate(id => qa.panel.openPanel(id), id);
      await page.click('#power-row .switch');
      await page.waitForFunction(() => qa.calls.length);
      assert.deepEqual(await calls(), [command(entity, expected)]);
      await page.click('#panel-close');
      if (expected === 'on') {
        await bulk('mixed', false);
        await room('study');
        await roomPower(false);
        await closeRoom();
        assert.deepEqual(await calls(), [], 'all-off cannot stop a heater or its shared relay');
        await page.evaluate(() => qa.scenes.applySceneMode('away'));
        assert.deepEqual(await calls(), [command('light.desk', 'off')]);
        assert.ok((await on()).includes(id));
      }
    }
  }
  await page.click('#btn-edit-toggle');
  await page.waitForFunction(() => qa.state.editMode);
  assert.equal(await bulk('mixed', true), false);
  assert.deepEqual(await page.evaluate(async () => [
    qa.panel.toggleDevicePower('gas'), qa.panel.devicePowerTask(qa.dev('plug'), true),
    (await qa.scenes.applySceneMode('reading')).mode,
  ]), [false, null, 'edit']);
  assert.deepEqual(await calls(), []);
  assert.deepEqual(errors, []);
});
