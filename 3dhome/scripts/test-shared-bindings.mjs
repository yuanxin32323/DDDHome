import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';
import { sampleCounts, EXTRA_LIGHT_BUDGET } from '../js/light-distribution.js';
import { uniqueByEntity, executeSceneWrites, applySceneToDevices } from '../js/home-logic.js';

test('logical lights preserve local models, one scene write, bounded strip samples', async () => {
  const lights = ['light.a', null, 'light.a', null].map((entityId, id) => ({
    id, entityId, type: 'light', name: id ? '卧室' : '书桌灯', room: id ? '卧室' : '书房',
  }));
  assert.deepEqual(uniqueByEntity(lights).map(d => d.id), [0, 1, 3]);
  applySceneToDevices(lights, 'reading');
  assert.equal(lights[0].on, lights[2].on);
  const calls = [];
  const result = await executeSceneWrites(lights, dev => calls.push(dev.entityId));
  assert.deepEqual(calls, ['light.a']);
  assert.equal(result.local.length, 2);
  assert.deepEqual(sampleCounts([1, 2, 5, 12]), [1, 3, 5, 7]);
  const counts = sampleCounts(Array(80).fill(10));
  assert.ok(counts.every(n => n === 1 || n === 3));
  assert.equal(counts.reduce((n, value) => n + value - 1, 0), EXTRA_LIGHT_BUDGET);
});

const track = 'light.track';
const light = { type: 'light', y: 2.3, modelId: 'light-strip-white', layerId: 'lighting', nameLocked: true };
const fixture = {
  id: 'main', name: '一层', floorBounds: { minX: -5, maxX: 5, minZ: -4, maxZ: 4 },
  devices: [
    { ...light, id: 'a', name: '客厅轨道灯', entityId: track, x: 0, z: -1.6, scale: { x: 5, y: 1, z: 1 } },
    { ...light, id: 'b', name: '第二段', x: 2.5, z: -.1, rotY: Math.PI / 2, scale: { x: 3, y: 1, z: 1 } },
    { id: 'shade', name: '窗帘控制器', type: 'cover', x: -3, y: 1, z: 2, entityId: 'cover.shade' },
  ],
  furniture: [{ id: 'curtain', type: 'curtainWhite', x: -3, z: -1, name: '左帘' }],
};

async function boot(page) {
  await page.goto('/');
  await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 25000 });
  await page.evaluate(async () => {
    const { state } = await import('/js/state.js');
    const scene = await import('/js/scene.js');
    const panel = await import('/js/devices-panel.js');
    const { ha } = panel;
    const calls = [];
    const emit = (entity_id, attributes, status = 'on') => {
      const event = { entity_id, attributes, state: status };
      ha.states.set(entity_id, event);
      for (const listener of ha.listeners) listener(entity_id, event);
    };
    const remote = { brightness: 204, color_mode: 'color_temp', color_temp_kelvin: 3300,
      supported_color_modes: ['color_temp', 'rgb'], friendly_name: '客厅磁吸轨道灯' };
    window.qa = { scene, state, panel, ha, emit, calls, remote,
      undo: await import('/js/undo.js'), editor: await import('/js/editor.js'), floors: await import('/js/floors.js'),
      layers: await import('/js/canvas-layers.js'), models: await import('/js/device-models.js'),
      dev: id => state.devices.find(d => d.id === id),
      points: id => scene.home.children.filter(item => item.isPointLight && (!id || item.userData.sourceId === id)),
      bound: () => state.devices.filter(d => d.entityId === 'light.track').map(d => d.id),
    };
    ha.callService = async (domain, service, data, target) => {
      calls.push({ domain, service, data, target });
      if (qa.reject) throw new Error('mock rejection');
    };
    ha.ready = true;
    ha._setStatus('connected');
    emit('light.track', remote);
    emit('cover.shade', { current_position: 40, friendly_name: '窗帘' }, 'open');
  });
  await page.waitForFunction(() => qa.floors.isFloorSceneReady());
}

test('shared lights and smart furniture on an isolated floor', async t => {
  const browser = await chromium.launch({ args: process.platform === 'win32'
    ? ['--enable-gpu', '--use-gl=angle', '--use-angle=d3d11'] : ['--enable-gpu'] });
  t.after(() => browser.close());
  const context = await newSQLiteContext(browser, { viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  t.after(() => context.close());
  seedSQLite(context, { version: 5, activeFloorId: 'main', floors: [fixture] });
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(7500);
  page.on('pageerror', error => { errors.push(error.message); console.error(error); });
  page.on('console', msg => { if (/Shader Error|VALIDATE_STATUS false/.test(msg.text())) errors.push(msg.text()); });
  await boot(page);
  const bound = () => page.evaluate(() => qa.bound());
  const history = action => page.evaluate(key => qa.undo[key](), action);
  const choose = async (id, entity, furniture = false) => {
    await page.evaluate(({ id, furniture }) => {
      if (furniture) qa.editor.selectEntity(qa.scene.entities.get(id));
      else qa.panel.openPanel(id);
    }, { id, furniture });
    await page.click(furniture ? '#ep-entity-picker-button' : '#entity-select-picker-button');
    await page.click('.entity-picker-option[data-entity-id="' + entity + '"]');
  };
  const action = id => page.locator('.entity-picker-dialog [data-action=' + id + ']');
  await page.click('#btn-edit-toggle');
  await choose('b', track);
  assert.ok(await action('share').isVisible());
  if (process.argv.includes('--screenshots')) await page.screenshot({ path: 'tmp/shared-lights/picker.png' });
  await action('cancel').click();
  assert.deepEqual(await bound(), ['a']);
  await choose('b', track);
  await action('share').click();
  assert.deepEqual(await bound(), ['a', 'b']);
  await history('performUndo');
  assert.deepEqual(await bound(), ['a']);
  await history('performRedo');
  assert.deepEqual(await bound(), ['a', 'b']);
  await page.click('#selection-action-more');
  await page.click('#selection-action-duplicate-shared');
  const third = await page.evaluate(() => qa.state.selectedDeviceId);
  assert.deepEqual(await bound(), ['a', 'b', third]);
  await page.click('#selection-action-duplicate');
  const fourth = await page.evaluate(() => qa.state.selectedDeviceId);
  assert.ok(fourth && fourth !== third);
  assert.deepEqual(await bound(), ['a', 'b', third]);
  await choose(fourth, track);
  await action('transfer').click();
  assert.deepEqual(await bound(), [fourth]);
  await history('performUndo');
  assert.deepEqual(await bound(), ['a', 'b', third]);
  await history('performUndo');
  await history('performUndo');
  assert.deepEqual(await bound(), ['a', 'b']);
  const curtainBinding = () => page.evaluate(() => [qa.dev('shade').entityId, qa.scene.entities.get('curtain').userData.entityId || null]);
  await page.evaluate(() => qa.layers.setKindFrozen('device', true));
  await choose('curtain', 'cover.shade', true);
  assert.ok(await action('transfer').isDisabled());
  await action('share').click();
  assert.deepEqual(await curtainBinding(), ['cover.shade', 'cover.shade']);
  await history('performUndo');
  await page.evaluate(() => qa.layers.setKindFrozen('device', false));
  await choose('curtain', 'cover.shade', true);
  await action('transfer').click();
  assert.deepEqual(await curtainBinding(), [null, 'cover.shade']);
  await page.evaluate(() => qa.layers.setKindFrozen('device', true));
  await history('performUndo');
  assert.deepEqual(await curtainBinding(), [null, 'cover.shade']);
  await page.evaluate(() => qa.layers.setKindFrozen('device', false));
  await history('performUndo');
  assert.deepEqual(await curtainBinding(), ['cover.shade', null]);
  await history('performRedo');
  assert.deepEqual(await curtainBinding(), [null, 'cover.shade']);
  await history('performUndo');
  await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/api/layout') && r.request().method() === 'PUT' && r.ok()),
    page.click('#btn-save'),
  ]);
  assert.deepEqual(await page.evaluate(() => qa.calls), []);
  await boot(page);
  assert.deepEqual(await bound(), ['a', 'b']);
  await page.click('#mode-tabs [data-mode=lighting]');
  await page.waitForFunction(() => qa.points().length === 8 && qa.points().every(p => p.visible && p.intensity === p.userData.targetIntensity));
  const layout = await page.evaluate(async () => {
    const { currentLabelItems } = await import('/js/overlays.js');
    const coords = (id, axis) => qa.points(id).map(p => +p.position[axis].toFixed(3)).sort((a, b) => a - b);
    return { x: coords('a', 'x'), z: coords('b', 'z'),
      labels: currentLabelItems().filter(i => i.entityId === 'light.track').length,
      total: qa.points('a').reduce((s, p) => s + p.intensity, 0) };
  });
  assert.deepEqual(layout.x, [-2, -1, 0, 1, 2]);
  assert.deepEqual(layout.z, [-1.1, -.1, .9]);
  assert.equal(layout.labels, 1);
  assert.ok(Math.abs(layout.total - 4.8) < .001);
  if (process.argv.includes('--screenshots')) await page.screenshot({ path: 'tmp/shared-lights/preview.png' });
  assert.equal(await page.locator('#room-deck [data-device]').count(), 1);
  for (const id of ['b', 'a']) {
    const hit = await page.evaluate(async id => {
      const { Vector3 } = await import('three');
      const p = qa.scene.entities.get(id).localToWorld(new Vector3(.21, -.03, 0)).project(qa.scene.camera);
      const box = qa.scene.canvas.getBoundingClientRect();
      return [box.x + (1 + p.x) * box.width / 2, box.y + (1 - p.y) * box.height / 2];
    }, id);
    await page.mouse.click(...hit);
    await page.locator('#device-card-dialog[open] #control-panel').waitFor();
    assert.equal(await page.evaluate(() => qa.state.selectedDeviceId), id);
    await page.evaluate(() => qa.panel.closePanel());
  }
  const controls = await page.evaluate(async () => {
    const { controlDevice, controlCollectionPower, collectionControlStatus } = qa.panel;
    const values = () => qa.state.devices.filter(d => d.type === 'light').map(d => d.brightness);
    controlDevice('a', { brightness: 31 }, { delay: 150, command: 'brightness' });
    controlDevice('b', { brightness: 44 }, { command: 'brightness' });
    const optimistic = values();
    qa.reject = true;
    await new Promise(onSettled => controlDevice('b', { brightness: 71 }, { command: 'brightness', onSettled }));
    const rollback = values();
    qa.reject = false;
    qa.emit('light.track', { ...qa.remote, color_mode: 'rgb', rgb_color: [0, 128, 255] });
    await new Promise(requestAnimationFrame);
    const color = qa.points().every(p => p.color.r === 0 && p.color.b === 1);
    qa.state.deviceCollections.push({ id: 'pair', name: '轨道灯组', layerId: 'lighting', x: 0, y: 2, z: 0 });
    qa.dev('a').collectionId = qa.dev('b').collectionId = 'pair';
    const { offCount } = collectionControlStatus('pair');
    const success = await controlCollectionPower('pair', false);
    return { optimistic, rollback, color, offCount, success, off: values() };
  });
  assert.deepEqual(controls, { optimistic: [44, 44], rollback: [44, 44], color: true, offCount: 1, success: true, off: [0, 0] });
  await page.waitForFunction(() => qa.points().every(p => !p.visible));
  assert.deepEqual(await page.evaluate(() => qa.calls.map(c => [c.service, c.target.entity_id])),
    [['turn_on', track], ['turn_on', track], ['turn_off', track]]);
  await page.evaluate(() => qa.emit('light.track', qa.remote));
  await page.waitForFunction(() => qa.points().length === 8 && qa.points().every(p => p.visible));
  await page.click('#btn-edit-toggle');
  await page.evaluate(() => {
    const root = qa.scene.entities.get('a');
    root.rotation.y = Math.PI / 2;
    root.position.x = -1;
    root.scale.x = 3;
    qa.models.modelToDevice(root);
  });
  await page.waitForFunction(() => qa.points('a').length === 3 && qa.points('a').every(p => Math.abs(p.position.x + 1) < .001));
  await page.evaluate(async () => (await import('/js/device-state.js')).removeDevice('a'));
  assert.equal(await page.evaluate(() => qa.points('a').length), 0);
  await page.evaluate(() => qa.floors.clearDeviceLights());
  assert.equal(await page.evaluate(() => qa.points().length), 0);
  assert.deepEqual(errors, []);
});
