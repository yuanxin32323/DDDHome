import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';
import { matchesZoneEntity, zoneBindingText } from '../js/zone-environment.js';

test('环境指标不误用电池电量，区分异常浓度与有效零值', () => {
  const battery = { entity_id: 'sensor.humidity_sensor_battery', state: '79', attributes: { unit_of_measurement: '%' } };
  assert.equal(matchesZoneEntity('humidity', battery), false);
  assert.equal(matchesZoneEntity('humidity', { ...battery, entity_id: 'sensor.humidity' }), true);
  for (const [key, device_class, unit_of_measurement] of [['pm25', 'pm25', 'µg/m³'], ['co2', 'carbon_dioxide', 'ppm']]) {
    const read = state => zoneBindingText(key, { entity_id: 'sensor.' + key, state, attributes: { device_class, unit_of_measurement } });
    assert.equal(read('-1'), '无数据');
    assert.equal(read('0'), '0' + unit_of_measurement);
  }
});

test('区域环境与地暖：筛选、绑定、撤销、保存和离线解绑独立于安防', async t => {
  const browser = await chromium.launch();
  const context = await newSQLiteContext(browser, { viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  t.after(async () => { await context.close(); await browser.close(); });
  const zone = { id: 'living', name: '客厅', entityId: 'binary_sensor.motion',
    points: [{ x: -2, z: -2 }, { x: 2, z: -2 }, { x: 2, z: 2 }, { x: -2, z: 2 }] };
  seedSQLite(context, { version: 5, activeFloorId: 'f', floors: [{ id: 'f', name: '一楼', zones: [zone],
    floorBounds: { minX: -4, maxX: 4, minZ: -3, maxZ: 3 } }] });
  const page = await context.newPage(), errors = [], commands = [];
  page.setDefaultTimeout(6000);
  page.on('pageerror', error => errors.push(error.message));
  await page.exposeFunction('recordCommand', () => commands.push('HA'));
  const open = async online => {
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    await page.evaluate(async online => {
      const { ha } = await import('/js/devices-panel.js');
      ha.send = ha.callService = () => window.recordCommand();
      if (!online) return;
      const add = (entity_id, state, attributes = {}) => ha.states.set(entity_id, { entity_id, state, attributes });
      add('binary_sensor.motion', 'on', { device_class: 'motion' });
      add('binary_sensor.hall', 'off', { friendly_name: '入户感应' });
      add('switch.entrance', 'off', { friendly_name: '入户感应' });
      add('light.entrance', 'on', { friendly_name: '入户感应' });
      add('sensor.room', '24.5', { device_class: 'temperature', unit_of_measurement: '°C' });
      add('sensor.outside', '10', { device_class: 'temperature', unit_of_measurement: '°C' });
      add('sensor.humidity', '43', { device_class: 'humidity', unit_of_measurement: '%' });
      add('sensor.battery', '85', { device_class: 'battery', unit_of_measurement: '%' });
      add('sensor.pm25', '12', { device_class: 'pm25', unit_of_measurement: 'µg/m³' });
      add('sensor.co2', '620', { device_class: 'carbon_dioxide', unit_of_measurement: 'ppm' });
      add('climate.floor', 'heat', { hvac_modes: ['heat', 'off'], hvac_action: 'heating' });
      add('climate.cooler', 'cool', { hvac_modes: ['cool', 'off'] });
      add('switch.valve', 'on');
      add('input_boolean.heating', 'off');
      ha.ready = true;
      ha._setStatus('connected');
    }, online);
    await page.click('#btn-edit-toggle');
    await page.click('[data-workspace="layout"]');
    await page.click('#floor-area-list [data-area-id="living"]');
    assert.equal(await page.inputValue('#zone-entity'), zone.entityId);
  };
  const sensors = { temperature: 'sensor.room', humidity: 'sensor.humidity', pm25: 'sensor.pm25', co2: 'sensor.co2' };
  const bindings = { ...sensors, floorHeating: 'climate.floor' };
  const readings = { temperature: '24.5℃', humidity: '43%', pm25: '12µg/m³', co2: '620ppm', floorHeating: '供暖中' };
  const environment = () => page.evaluate(async () => (await import('/js/state.js')).state.zones[0].environment);
  const dialog = page.locator('.entity-picker-dialog[open]');
  const options = () => dialog.locator('.entity-picker-option').evaluateAll(rows => rows.map(row => row.dataset.entityId).sort());
  await page.goto('/');
  await open(true);
  const search = dialog.locator('.entity-picker-search');
  await page.click('#zone-entity-picker-button');
  await search.fill('入户感应');
  assert.deepEqual(await options(), ['binary_sensor.hall', 'switch.entrance']);
  await search.fill('SENSOR.HALL');
  assert.deepEqual(await options(), ['binary_sensor.hall']);
  await dialog.locator('.entity-picker-option').click();
  assert.equal(await page.inputValue('#zone-entity'), zone.entityId);
  await dialog.locator('[data-action="close"]').click();
  assert.equal(await page.inputValue('#zone-entity'), zone.entityId);
  await page.click('#zone-entity-picker-button');
  await search.fill('switch.entrance');
  await dialog.locator('.entity-picker-option').click();
  await dialog.locator('[data-action="confirm"]').click();
  assert.equal(await page.inputValue('#zone-entity'), 'switch.entrance');
  assert.equal(await page.textContent('#zone-entity-picker-button'), '入户感应');
  await page.click('#btn-undo');
  assert.equal(await page.inputValue('#zone-entity'), zone.entityId);
  await page.click('#btn-redo');
  assert.equal(await page.inputValue('#zone-entity'), 'switch.entrance');
  await page.click('#btn-undo');
  for (const [key, id] of Object.entries(bindings)) {
    await page.click(`#zone-${key}-picker-button`);
    assert.deepEqual(await options(), key === 'floorHeating' ? [id, 'input_boolean.heating', 'switch.entrance', 'switch.valve']
      : key === 'temperature' ? ['sensor.outside', id] : [id], key);
    await dialog.locator('.entity-picker-search').fill(id);
    assert.deepEqual(await options(), [id]);
    await dialog.locator('.entity-picker-option').click();
    assert.equal(await page.inputValue('#zone-' + key), '', '候选尚未确认');
    await dialog.locator('[data-action="confirm"]').click();
    assert.equal(await page.inputValue('#zone-' + key), id);
    assert.equal(await page.textContent(`#zone-${key}-reading`), readings[key]);
  }
  assert.equal(await page.inputValue('#zone-entity'), zone.entityId);
  await page.click('#btn-undo');
  assert.deepEqual(await environment(), sensors);
  await page.click('#btn-redo');
  assert.deepEqual(await environment(), bindings);
  await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/api/layout') && r.request().method() === 'PUT' && r.ok()),
    page.click('#btn-save'),
  ]);
  const saved = (await (await context.request.get('/api/layout')).json()).floors[0];
  assert.deepEqual(saved.zones[0].environment, bindings);
  assert.equal(saved.zones[0].entityId, zone.entityId);
  assert.deepEqual(saved.devices, []);
  await page.reload();
  await open(false);
  await page.click('#zone-entity-clear');
  assert.equal(await page.inputValue('#zone-entity'), '');
  assert.equal(await page.textContent('#zone-entity-picker-button'), '搜索安防传感器或开关');
  assert.deepEqual(await environment(), bindings);
  await page.click('#btn-undo');
  assert.equal(await page.inputValue('#zone-entity'), zone.entityId);
  const remaining = { ...bindings };
  for (const [key, id] of Object.entries(bindings)) {
    assert.equal(await page.inputValue('#zone-' + key), id);
    assert.equal(await page.textContent(`#zone-${key}-reading`), '离线');
    await page.click(`#zone-${key}-clear`);
    delete remaining[key];
    assert.deepEqual(await environment(), Object.keys(remaining).length ? remaining : undefined);
    assert.equal(await page.textContent(`#zone-${key}-reading`), '自动匹配');
    assert.equal(await page.inputValue('#zone-entity'), zone.entityId);
  }
  assert.deepEqual(commands, []);
  assert.deepEqual(errors, []);
});

test('区域读数实时更新但不着色，不影响地暖与安防报警', async t => {
  const browser = await chromium.launch();
  const context = await newSQLiteContext(browser, { viewport: { width: 1366, height: 850 }, reducedMotion: 'reduce', hasTouch: true });
  t.after(async () => { await context.close(); await browser.close(); });
  const output = await mkdtemp(path.join(tmpdir(), '3dhome-zone-'));
  t.diagnostic('Area environment screenshots: ' + output);
  const rectangle = (a, b) => [{ x: a, z: -3 }, { x: b, z: -3 }, { x: b, z: 3 }, { x: a, z: 3 }];
  const zones = [
    { id: 'a', name: '客厅', points: rectangle(-5, 0), entityId: 'binary_sensor.motion',
      environment: { temperature: 'sensor.temp', humidity: 'sensor.humidity', pm25: 'sensor.pm25', co2: 'sensor.co2', floorHeating: 'climate.valve' } },
    { id: 'b', name: '卧室', points: rectangle(0, 5), environment: { temperature: 'sensor.b', floorHeating: 'switch.radiant' } },
  ];
  const walls = [[-5,-3,5,-3], [5,-3,5,3], [5,3,-5,3], [-5,3,-5,-3], [0,-3,0,3]]
    .map(([x1,z1,x2,z2], i) => ({id: 'wall' + i, x1, z1, x2, z2, height: 2.4, thickness: .1}));
  seedSQLite(context, { version: 5, activeFloorId: 'f', floors: [{ id: 'f', name: '一楼', zones, walls,
    furniture: [{ id: 'sofa', type: 'sofa', x: -2.8, z: -1.8, rotY: 0 }, { id: 'bed', type: 'bed', x: 2, z: -1.4, rotY: 0 }],
    devices: [{ id: 'placed', type: 'sensor', entityId: 'sensor.other', name: '备用温度', x: 3, y: 1.2, z: 2 }],
  }] });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(6000);
  await page.goto('/');
  await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
  await page.evaluate(async () => {
    const { ha } = await import('/js/devices-panel.js');
    const { home, zonesGroup } = await import('/js/scene.js');
    window.updateZoneState = (entity_id, state, attributes = {}) => {
      const previous = ha.states.get(entity_id);
      const next = { entity_id, state, attributes: { ...previous?.attributes, ...attributes } };
      ha.states.set(entity_id, next);
      for (const fn of ha.listeners) fn(entity_id, next, previous, {});
    };
    for (const [entity_id, state, device_class, unit_of_measurement, friendly_name] of [
      ['sensor.temp', '68', 'temperature', '°F', '客厅温度'], ['sensor.b', '23', 'temperature', '℃', '卧室温度'],
      ['sensor.other', '31', 'temperature', '℃', '备用温度'], ['sensor.humidity', '48', 'humidity', '%', '客厅湿度'],
      ['sensor.pm25', '12', 'pm25', 'ug/m3', '客厅颗粒物'], ['sensor.co2', '725', 'carbon_dioxide', 'ppm', '客厅二氧化碳'],
    ]) ha.states.set(entity_id, { entity_id, state, attributes: { device_class, unit_of_measurement, friendly_name } });
    ha.ready = true;
    ha._setStatus('connected');
    window.updateZoneState('binary_sensor.motion', 'on', { device_class: 'motion', friendly_name: '客厅人体感应' });
    window.updateZoneState('climate.valve', 'heat', { hvac_action: 'heating', friendly_name: '客厅地暖' });
    window.updateZoneState('switch.radiant', 'off', { friendly_name: '卧室地暖' });
    for (const fn of ha.listeners) fn(null, null, null, { full: true });
    window.surface = id => zonesGroup.children.find(mesh => mesh.userData.zoneId === id && mesh.userData.kind === 'zone');
    window.visibleZones = () => zonesGroup.children.filter(mesh => mesh.visible).map(mesh => mesh.userData.zoneId);
    window.heater = () => home.getObjectByName('floor-heating');
  });
  const shot = name => page.screenshot({ path: path.join(output, name + '.png') });
  const living = page.locator('#room-deck section[data-room="客厅"]');
  const bedroomTemp = page.locator('#room-deck section[data-room="卧室"] [data-reading=temperature] b');
  const update = (...args) => page.evaluate(args => window.updateZoneState(...args), args);
  await page.click('#mode-tabs [data-mode=env]');
  await living.waitFor();
  assert.equal(await living.locator('.room-tile').count(), 0);
  assert.equal(await living.locator('[data-reading=temperature] b').textContent(), '20℃');
  await page.waitForFunction(() => window.heater()?.material.uniforms.overlay.value === false);
  assert.deepEqual(await page.evaluate(() => window.visibleZones()), []);
  assert.equal(await bedroomTemp.textContent(), '23℃');
  assert.equal(await living.locator('.zone-readings button, .zone-readings [role=button]').count(), 0);
  await shot('environment');
  for (const [metric, text] of [['humidity', '48%'], ['pm25', '12µg/m³'], ['co2', '725ppm']]) {
    assert.equal(await living.locator('span[data-reading=' + metric + '] b').textContent(), text);
  }
  await update('sensor.co2', '803');
  await living.locator('[data-reading=co2] b').filter({ hasText: '803ppm' }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.visibleZones()), []);
  await living.locator('h2').click();
  await page.locator('#room-power[open] h2').filter({ hasText: '客厅 · 环境' }).waitFor();
  assert.match(await living.locator('h2 small').textContent(), /℃ · 48%/);
  await page.keyboard.press('Escape');
  await update('sensor.b', 'unavailable');
  await bedroomTemp.filter({ hasText: '离线' }).waitFor(); // 不回退到备用温度。
  await page.click('#mode-tabs [data-mode=security]');
  await page.waitForFunction(() => window.surface('a').userData.occupied && window.heater()?.material.uniforms.overlay.value);
  await update('climate.valve', 'heat', { hvac_action: 'idle' });
  await page.waitForFunction(() => !window.heater());
  assert.ok(await page.evaluate(() => window.surface('a').userData.occupied));
  await page.click('#mode-tabs [data-mode=env]');
  await living.locator('[data-reading=floorHeating]').filter({ hasText: '待机' }).waitFor();
  await page.click('#btn-edit-toggle');
  await page.click('[data-workspace=layout]');
  await page.click('#floor-area-list [data-area-id=a]');
  await page.locator('#zone-floorHeating-reading').scrollIntoViewIfNeeded();
  await shot('bindings');
  for (const [width, height] of [[1024, 768], [768, 1024]]) {
    await page.setViewportSize({ width, height });
    await page.locator('#zone-floorHeating-picker-button').tap();
    const picker = page.locator('.entity-picker-dialog[open]');
    await picker.locator('[data-action=close]').tap();
    await page.locator('#zone-humidity-clear').tap();
    assert.equal(await page.inputValue('#zone-humidity'), '');
    await page.locator('#zone-humidity-picker-button').tap();
    await picker.locator('[data-entity-id="sensor.humidity"].entity-picker-option').tap();
    await picker.locator('[data-action=confirm]').tap();
    assert.equal(await page.textContent('#zone-humidity-reading'), '48%');
    assert.ok(await page.locator('#zone-environment').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    assert.ok(await page.locator('#zone-environment .entity-picker-trigger')
      .evaluateAll(buttons => buttons.every(button => button.scrollWidth <= button.clientWidth + 1)));
    await shot('bindings-' + width);
  }
  await page.click('#btn-edit-toggle');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#room-deck-handle[aria-haspopup=dialog]').tap();
  await living.waitFor();
  await shot('compact-preview');
  await living.locator('[data-reading=humidity]').tap();
  assert.ok(await page.locator('#room-deck-dialog[open]').isVisible());
  assert.equal(await living.locator('[data-reading=humidity] b').textContent(), '48%');
  assert.deepEqual(await page.evaluate(() => window.visibleZones()), []);
  assert.deepEqual(errors, []);
});
