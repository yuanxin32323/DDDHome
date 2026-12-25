import { seedSQLite } from './sqlite-browser-fixture.mjs';
import { clickEditor, fillEditor } from './editor-ui-helpers.mjs';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export async function furnitureControlsFlow(browser, baseUrl) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  assert.ok((await context.request.put('/api/preferences', { data: { labelStyle: 'pill' } })).ok());
  seedSQLite(context, {
    version: 5, revision: 1, activeFloorId: 'controls', idSeq: 100,
    floors: [{ id: 'controls', name: 'Controls', walls: [], furniture: [
      { id: 'curtain-test', type: 'curtain', x: 0, z: 0, rotY: 0, openness: 0,
        label: { useModelHeight: true, offsetY: .3 } },
    ], doors: [], windows: [], devices: [], zones: [], floorBounds: { minX: -3, maxX: 3, minZ: -3, maxZ: 3 } }],
  });
  const page = await context.newPage();
  const modelLabel = id => page.locator(`.furniture-device-label[data-model-id="${id}"]`);
  const curtain = modelLabel('curtain-test');
  const expectLocal = async () => {
    await curtain.locator('.value').filter({ hasText: '本地模拟' }).waitFor({ state: 'visible' });
    assert.doesNotMatch(await curtain.innerText(), /Test curtain/);
  };
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const output = await mkdtemp(path.join(tmpdir(), '3dhome-furniture-controls-'));
  console.log('Screenshots:', output);
  const open = id => page.evaluate(async id => {
    const { entities } = await import('/js/scene.js');
    (await import('/js/furniture-controls.js')).openFurnitureControls(entities.get(id));
  }, id);
  const position = () => page.evaluate(async () => (await import('/js/scene.js')).entities.get('curtain-test').userData.openness);
  const number = async amount => {
    await page.locator('#furniture-cover-percent').fill(String(amount));
    await page.locator('#furniture-cover-percent').press('Tab');
  };
  const installMock = () => page.evaluate(async () => {
    const { ha } = await import('/js/devices-panel.js');
    window.furnitureWrites = [];
    ha.callService = async (domain, service, data, target) => { window.furnitureWrites.push({ domain, service, data, target }); };
    ha.status = 'connected'; ha.ready = true;
    for (const entity of [
      { entity_id: 'cover.fixture', state: 'closed', attributes: { friendly_name: 'Test curtain', supported_features: 15, current_position: 0 } },
      { entity_id: 'fan.fixture', state: 'off', attributes: { supported_features: 1, percentage: 0 } },
      { entity_id: 'climate.fixture', state: 'off', attributes: { supported_features: 1, hvac_modes: ['off', 'cool', 'heat'], temperature: 24, min_temp: 16, max_temp: 30 } },
    ]) ha.states.set(entity.entity_id, entity);
    for (const fn of ha.listeners) fn(null, null, null, { full: true });
  });
  const emit = (entityId, state, attributes) => page.evaluate(async ({ entityId, state, attributes }) => {
    const { ha } = await import('/js/devices-panel.js');
    const previous = ha.states.get(entityId);
    const next = { entity_id: entityId, state, attributes: { ...previous?.attributes, ...attributes } };
    ha.states.set(entityId, next);
    for (const fn of ha.listeners) fn(entityId, next, previous);
  }, { entityId, state, attributes });
  try {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    await installMock();
    await page.locator('#btn-edit-toggle').click();
    await page.evaluate(async () => {
      const { entities } = await import('/js/scene.js');
      (await import('/js/editor.js')).setEditorLayer('curtains');
      (await import('/js/editor.js')).selectEntity(entities.get('curtain-test'));
    });
    await page.locator('#editor-layers-toggle').click();
    // Furniture placement auto-hides captions. Inspect the user's full label layer.
    await page.locator('#editor-task-focus[aria-pressed=true]').click();
    await page.locator('#editor-label-toggle').click();
    await page.locator('#editor-layer-menu [data-layer="labels"][data-setting="locked"]').uncheck();
    await page.locator('#editor-layers-toggle').click();
    await expectLocal();
    // Clear the furniture name so the HA friendly-name fallback is exercised.
    await fillEditor(page, '#ep-name', '');
    await page.locator('#ep-name').blur();
    await page.locator('#ep-entity-picker-button').click();
    await page.locator('.entity-picker-option[data-entity-id="cover.fixture"]').click();
    await page.locator('.entity-picker-dialog [data-action="confirm"]').click();
    assert.equal(await page.locator('#ep-entity').inputValue(), 'cover.fixture');
    await curtain.locator('.name').filter({ hasText: 'Test curtain' }).waitFor();
    assert.doesNotMatch(await curtain.innerText(), /本地模拟/, 'binding switches the editor from simulation to HA');
    assert.equal(await curtain.locator('.editor-label-face svg').evaluate(el => getComputedStyle(el).backgroundColor),
      'rgb(41, 60, 71)', 'closed model has a dark status icon');
    await emit('cover.fixture', 'open', { current_position: 37 });
    await curtain.locator('.value').filter({ hasText: '37%' }).waitFor();
    assert.equal(await curtain.locator('.editor-label-face svg').evaluate(el => getComputedStyle(el).backgroundColor),
      'rgb(139, 247, 211)', 'open model has a bright status icon');
    await emit('cover.fixture', 'closed', { current_position: 0 });
    await curtain.locator('.value').filter({ hasText: '0%' }).waitFor();
    // The selected object's floating toolbar is an obstacle for labels.
    await page.evaluate(async () => (await import('/js/editor.js')).deselect());
    const anchor = await page.evaluate(async () => {
      await document.fonts.ready;
      for (let i = 0; i < 6; i++) await new Promise(requestAnimationFrame);
      const THREE = await import('three');
      const { entities, camera, wrap } = await import('/js/scene.js');
      const model = entities.get('curtain-test');
      const bounds = new THREE.Box3().setFromObject(model);
      const top = new THREE.Vector3((bounds.min.x + bounds.max.x) / 2, bounds.max.y + .3, (bounds.min.z + bounds.max.z) / 2).project(camera);
      const canvas = wrap.getBoundingClientRect();
      const label = document.querySelector('.furniture-device-label[data-model-id="curtain-test"]').getBoundingClientRect();
      return { labelX: label.x + label.width / 2, labelY: label.y + label.height / 2,
        topX: canvas.x + (top.x + 1) * canvas.width / 2, topY: canvas.y + (1 - top.y) * canvas.height / 2 };
    });
    assert.ok(Math.abs(anchor.labelX - anchor.topX) < 1 && anchor.labelY < anchor.topY,
      'explicit model-height label is centered above the model bounding box: ' + JSON.stringify(anchor));
    await modelLabel('curtain-test').click();
    const frame = page.locator('#selection-frame[data-entity-id="curtain-test"] .selection-frame-box');
    await frame.hover();
    assert.equal(await page.locator('#ep-x, #ep-y, #ep-z, #ep-sx, #ep-sy, #ep-sz').count(), 0);
    const bounds = await frame.boundingBox();
    await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width / 2 + 60, bounds.y + bounds.height / 2, { steps: 8 });
    await page.mouse.up();
    await page.waitForFunction(originalX => {
      const rect = document.querySelector('.furniture-device-label[data-model-id="curtain-test"]').getBoundingClientRect();
      return Math.abs(rect.x + rect.width / 2 - originalX) > 5;
    }, anchor.labelX);
    assert.ok(await page.evaluate(async () => Math.abs((await import('/js/scene.js')).entities.get('curtain-test').position.x) > .1),
      'the edit label selects its model for dragging on the canvas');
    await page.waitForFunction(() => {
      const a = document.querySelector('.furniture-device-label').getBoundingClientRect();
      const b = document.querySelector('#selection-actions').getBoundingClientRect();
      return b.width > 0 && (a.bottom <= b.top || a.top >= b.bottom || a.right <= b.left || a.left >= b.right);
    }, null, { timeout: 3000 });
    const tagBox = await modelLabel('curtain-test').boundingBox();
    const toolbarBox = await page.locator('#selection-actions').boundingBox();
    assert.ok(tagBox.y + tagBox.height <= toolbarBox.y || tagBox.y >= toolbarBox.y + toolbarBox.height
      || tagBox.x + tagBox.width <= toolbarBox.x || tagBox.x >= toolbarBox.x + toolbarBox.width,
    'model label does not overlap the editing transform toolbar');
    await page.screenshot({ path: path.join(output, 'bound-model-edit.png') });
    await page.locator('#btn-undo').click();
    await page.evaluate(async () => {
      const { entities } = await import('/js/scene.js');
      if (Math.abs(entities.get('curtain-test').position.x) > 1e-5) throw Error('undo did not restore the curtain');
      (await import('/js/editor.js')).deselect();
    });
    await page.waitForFunction(originalX => {
      const rect = document.querySelector('.furniture-device-label[data-model-id="curtain-test"]').getBoundingClientRect();
      return Math.abs(rect.x + rect.width / 2 - originalX) < 1;
    }, anchor.labelX);
    await page.locator('#btn-undo').click();
    assert.equal(await page.evaluate(async () => (await import('/js/scene.js')).entities.get('curtain-test').userData.entityId || ''), '');
    await expectLocal();
    await page.locator('#btn-redo').click();
    await curtain.locator('.name').filter({ hasText: 'Test curtain' }).waitFor();
    await curtain.click();
    await page.locator('#ep-entity-picker-button').click();
    await page.locator('.entity-picker-dialog [data-action="unbind"]').click();
    await expectLocal();
    await page.locator('#btn-undo').click();
    await curtain.locator('.name').filter({ hasText: 'Test curtain' }).waitFor();
    await page.locator('#btn-save').click();
    await page.locator('#btn-edit-toggle').click();
    await page.locator('#mode-tabs [data-mode="devices"][aria-pressed=true]').waitFor();
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    assert.equal(await page.evaluate(async () => (await import('/js/scene.js')).entities.get('curtain-test').userData.entityId), 'cover.fixture');
    await installMock();
    await clickEditor(page, '[data-mode="devices"]');
    await modelLabel('curtain-test').waitFor({ state: 'visible' });
    await emit('cover.fixture', 'open', { friendly_name: 'Updated curtain', current_position: 37 });
    await curtain.locator('.label-face[data-style="pill"][data-lit] .value').filter({ hasText: '37%' }).waitFor();
    assert.equal(await curtain.locator('.face-surface').evaluate(el => getComputedStyle(el, '::before').backgroundColor),
      'rgb(141, 232, 195)', 'preview pill has a lit status dot');
    await modelLabel('curtain-test').click();
    await page.locator('#device-card-dialog[open] #furniture-control-panel .device-card-visual').waitFor({ state: 'visible' });
    assert.match(await page.locator('#furniture-control-entity').innerText(), /Updated curtain/, 'device card follows HA name changes');
    await page.locator('#furniture-control-close').click();
    await emit('cover.fixture', 'closed', { current_position: 0 });
    await page.waitForTimeout(500);
    const target = await page.evaluate(async () => {
      const THREE = await import('three');
      const { entities, camera, canvas, scene } = await import('/js/scene.js');
      const object = entities.get('curtain-test');
      scene.updateMatrixWorld(true);
      const rect = canvas.getBoundingClientRect();
      const ray = new THREE.Raycaster();
      for (let y = rect.y + 20; y < rect.bottom - 20; y += 8) for (let x = rect.x + 20; x < rect.right - 20; x += 8) {
        if (document.elementFromPoint(x, y) !== canvas) continue;
        ray.setFromCamera(new THREE.Vector2((x - rect.x) / rect.width * 2 - 1, 1 - (y - rect.y) / rect.height * 2), camera);
        if (ray.intersectObject(object, true).length) return { x, y };
      }
      throw new Error('No unobstructed raycast point for curtain');
    });
    assert.equal(await page.evaluate(p => document.elementFromPoint(p.x, p.y)?.tagName, target), 'CANVAS');
    await page.mouse.click(target.x, target.y);
    await page.locator('#furniture-control-panel').waitFor({ state: 'visible' });
    await page.locator('#furniture-cover-open').click();
    await page.waitForTimeout(850);
    assert.equal(await position(), 1);
    await page.locator('#furniture-cover-close').click();
    await page.waitForTimeout(850);
    assert.equal(await position(), 0);
    for (const amount of [37, 100, 0]) {
      await number(amount);
      await page.waitForTimeout(850);
      assert.equal(await position(), amount / 100, `curtain reaches exact ${amount}%`);
    }
    await page.locator('#furniture-cover-stop').click();
    const calls = await page.evaluate(() => window.furnitureWrites);
    assert.ok(calls.some(c => c.service === 'open_cover') && calls.some(c => c.service === 'close_cover') && calls.some(c => c.service === 'stop_cover'));
    assert.deepEqual(calls.filter(c => c.service === 'set_cover_position').map(c => c.data.position), [37, 100, 0]);
    assert.ok(calls.every(c => c.domain === 'cover' && c.target.entity_id === 'cover.fixture'));
    await number('');
    assert.equal(await page.locator('#furniture-cover-percent').getAttribute('aria-invalid'), 'true');
    assert.equal((await page.evaluate(() => window.furnitureWrites)).length, calls.length);
    await page.evaluate(() => {
      window.furnitureWrites = [];
      const slider = document.getElementById('furniture-cover-position');
      for (const value of [15, 25, 35]) { slider.value = value; slider.dispatchEvent(new Event('input', { bubbles: true })); }
      slider.value = 47; slider.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForTimeout(260);
    assert.deepEqual(await page.evaluate(() => window.furnitureWrites.map(c => c.data.position)), [47], 'release flushes final slider value once');
    await page.evaluate(() => {
      window.furnitureWrites = [];
      const slider = document.getElementById('furniture-cover-position');
      for (const value of [10, 20, 30]) { slider.value = value; slider.dispatchEvent(new Event('input', { bubbles: true })); }
    });
    assert.equal((await page.evaluate(() => window.furnitureWrites)).length, 0, 'input does not immediately write');
    await page.waitForTimeout(250);
    assert.deepEqual(await page.evaluate(() => window.furnitureWrites.map(c => c.data.position)), [30], '200ms debounce coalesces repeated inputs');
    await page.evaluate(async () => {
      const { ha } = await import('/js/devices-panel.js');
      ha.callService = () => new Promise((_, reject) => { window.rejectFurnitureRequest = reject; });
    });
    await number(20);
    await emit('cover.fixture', 'open', { current_position: 73 });
    await page.evaluate(() => window.rejectFurnitureRequest(new Error('late timeout')));
    await page.waitForTimeout(850);
    assert.equal(await position(), 0.73, 'old failure cannot overwrite newer authoritative state');
    await page.evaluate(async () => {
      const { createFurniture } = await import('/js/entities.js');
      createFurniture('curtain', 2, 0, 0, { id: 'curtain-second', entityId: 'cover.fixture' });
    });
    await emit('cover.fixture', 'open', { current_position: 62 });
    await page.waitForTimeout(850);
    assert.equal(await page.evaluate(async () => (await import('/js/scene.js')).entities.get('curtain-second').userData.openness), 0.62);
    await page.evaluate(async () => (await import('/js/devices-panel.js')).ha._setStatus('disconnected'));
    await page.waitForFunction(() => document.querySelector('.furniture-device-label[data-model-id="curtain-test"]')?.textContent.includes('离线'));
    assert.match(await modelLabel('curtain-test').innerText(), /离线/, 'bound model label communicates offline state');
    assert.equal(await page.locator('#furniture-cover-open').isDisabled(), true);
    assert.equal(await position(), 0.62);
    await page.evaluate(async () => { const { ha } = await import('/js/devices-panel.js'); ha._setStatus('connected'); });
    assert.equal(await page.locator('#furniture-cover-open').isDisabled(), true, 'connected but not synchronized stays disabled');
    await installMock();
    assert.equal(await page.locator('#furniture-cover-open').isDisabled(), false);
    await emit('cover.fixture', 'closed', { supported_features: 3, current_position: 0 });
    assert.equal(await page.locator('#furniture-position-row').isVisible(), false);
    assert.equal(await page.locator('#furniture-cover-stop').isVisible(), false);
    await emit('cover.fixture', 'closed', { supported_features: 15 });
    await page.evaluate(async () => {
      const { createFurniture } = await import('/js/entities.js');
      createFurniture('fan', -2, 0, 0, { id: 'fan-test', entityId: 'fan.fixture' });
      createFurniture('wallAc', 0, 2, 0, { id: 'climate-test', entityId: 'climate.fixture' });
      createFurniture('curtain', 0, -2, 0, { id: 'local-curtain' });
      (await import('/js/overlays.js')).rebuildDeviceLabels();
    });
    assert.match(await modelLabel('local-curtain').innerText(), /本地模拟/, 'unbound model is explicitly marked as local');
    await page.locator('#furniture-control-close').click();
    await modelLabel('fan-test').waitFor({ state: 'visible' });
    assert.equal(await modelLabel('climate-test').count(), 0, 'air conditioner is absent from device layer');
    assert.equal(await modelLabel('curtain-test').count(), 1, 'devices shows curtains alongside fans');
    await modelLabel('fan-test').click();
    await page.locator('#furniture-fan-power').waitFor({ state: 'visible' });
    await open('fan-test');
    await page.locator('#furniture-fan-power').check();
    assert.ok((await page.evaluate(() => window.furnitureWrites)).some(c => c.domain === 'fan' && c.service === 'turn_on'));
    await page.locator('#furniture-fan-speed').fill('42');
    await page.locator('#furniture-fan-speed').dispatchEvent('change');
    assert.ok((await page.evaluate(() => window.furnitureWrites)).some(c => c.domain === 'fan' && c.data.percentage === 42));
    await page.locator('#furniture-control-close').click();
    await clickEditor(page, '[data-mode="env"]');
    await modelLabel('climate-test').waitFor({ state: 'visible' });
    assert.equal(await modelLabel('fan-test').count(), 0, 'fan is absent from environment layer');
    assert.equal(await modelLabel('curtain-test').count(), 0, 'curtain is absent from environment layer');
    await open('climate-test');
    await page.locator('#furniture-climate-mode').selectOption('cool');
    await page.locator('#furniture-climate-temperature').fill('22');
    await page.locator('#furniture-climate-temperature').press('Tab');
    assert.ok((await page.evaluate(() => window.furnitureWrites)).some(c => c.service === 'set_hvac_mode' && c.data.hvac_mode === 'cool'));
    assert.ok((await page.evaluate(() => window.furnitureWrites)).some(c => c.service === 'set_temperature' && c.data.temperature === 22));

    // Reuse the bound models, changing capabilities without reopening the app.
    const card = page.locator('#furniture-control-panel');
    const field = key => card.locator(`[data-card-field="${key}"]`);
    const checkWrites = async (domain, expected) => {
      const writes = await page.evaluate(() => window.furnitureWrites.splice(0));
      assert.deepEqual(writes, expected.map(([service, data]) => ({ domain, service, data, target: { entity_id: domain + '.fixture' } })));
    };
    await page.evaluate(() => { window.furnitureWrites = []; });
    await emit('climate.fixture', 'heat_cool', {
      supported_features: 1 | 2 | 4 | 8, hvac_modes: ['off', 'cool', 'heat_cool'], temperature: null,
      target_temp_low: 18, target_temp_high: 24, target_temp_step: .5, humidity: 40, target_humidity_step: 5,
      fan_modes: ['auto', 'quiet'], fan_mode: 'auto',
    });
    assert.equal(await page.locator('#furniture-temperature-row').isVisible(), false);
    await field('low').press('ArrowRight');
    await card.locator('.card-extra summary').click();
    await field('humidity').press('ArrowRight');
    await field('fanMode').selectOption('quiet');
    await checkWrites('climate', [
      ['set_temperature', { target_temp_low: 18.5, target_temp_high: 24 }],
      ['set_humidity', { humidity: 45 }], ['set_fan_mode', { fan_mode: 'quiet' }],
    ]);
    await emit('fan.fixture', 'on', { supported_features: 63, percentage_step: 100 / 3, percentage: 33,
      preset_mode: 'normal', preset_modes: ['normal', 'boost'], direction: 'forward', oscillating: false });
    await open('fan-test');
    await page.locator('#furniture-fan-speed').press('ArrowRight');
    await page.locator('#furniture-fan-speed').press('End');
    await field('presetMode').selectOption('boost');
    await field('oscillate').check();
    await card.locator('.card-extra summary').click();
    await field('direction').selectOption('reverse');
    await page.evaluate(async () => {
      const { ha } = await import('/js/devices-panel.js');
      const slider = document.getElementById('furniture-fan-speed');
      slider.value = 33;
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      // A capability refresh between input and debounce must block this stale write.
      ha.getState('fan.fixture').attributes.supported_features = 48;
    });
    await page.waitForTimeout(260);
    await checkWrites('fan', [
      ['set_percentage', { percentage: 66 }], ['set_percentage', { percentage: 100 }],
      ['set_preset_mode', { preset_mode: 'boost' }], ['oscillate', { oscillating: true }], ['set_direction', { direction: 'reverse' }],
    ]);
    await emit('cover.fixture', 'open', { supported_features: 511, current_position: 45, current_tilt_position: 12,
      supported_speeds: ['slow', 'fast'] });
    await open('curtain-test');
    await field('tiltPosition').press('ArrowRight');
    await card.locator('.card-extra summary').click();
    await field('coverSpeed').selectOption('fast');
    await page.locator('#furniture-cover-close').click();
    await checkWrites('cover', [['set_cover_tilt_position', { tilt_position: 13 }], ['close_cover', { speed: 'fast' }]]);
    await open('local-curtain');
    const beforeLocal = (await page.evaluate(() => window.furnitureWrites)).length;
    await number(37);
    await page.waitForTimeout(850);
    assert.equal(await page.evaluate(async () => (await import('/js/scene.js')).entities.get('local-curtain').userData.openness), 0.37);
    assert.equal((await page.evaluate(() => window.furnitureWrites)).length, beforeLocal);
    await page.locator('#furniture-cover-open').click();
    await page.waitForTimeout(80);
    await page.locator('#furniture-cover-stop').click();
    const stopped = await page.evaluate(async () => (await import('/js/scene.js')).entities.get('local-curtain').userData.openness);
    await page.waitForTimeout(850);
    assert.equal(await page.evaluate(async () => (await import('/js/scene.js')).entities.get('local-curtain').userData.openness), stopped, 'stop freezes intermediate curtain geometry');
    for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(viewport);
      await page.waitForTimeout(400);
      const box = await page.locator('#furniture-control-panel').boundingBox();
      const canvas = await page.locator('#scene').boundingBox();
      assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width + 1 && box.y + box.height <= viewport.height + 1);
      assert.ok(canvas.width > 100 && canvas.height > 100);
      assert.ok(await page.locator('#device-card-dialog[open] #panel-dock.device-card-open #furniture-control-panel').isVisible(),
        'furniture details use the modal device dock');
      await page.locator('#furniture-cover-percent').scrollIntoViewIfNeeded();
      const numericBox = await page.locator('#furniture-cover-percent').boundingBox();
      assert.equal(await page.evaluate(p => document.elementFromPoint(p.x + p.width / 2, p.y + p.height / 2)?.id, numericBox), 'furniture-cover-percent', 'exact percentage input remains reachable without navbar overlap');
      await page.locator('#furniture-cover-open').scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(output, `controls-${viewport.width}x${viewport.height}.png`) });
    }
    await page.locator('#furniture-control-close').click();
    const canvas = await page.locator('#scene').boundingBox();
    await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
    await page.mouse.down();
    await page.mouse.move(canvas.x + canvas.width / 2 + 50, canvas.y + canvas.height / 2, { steps: 6 });
    await page.mouse.up();
    assert.equal(await page.locator('#furniture-control-panel').isVisible(), false, 'camera drag never opens model controls');
    await page.setViewportSize({ width: 1280, height: 720 });
    await clickEditor(page, '[data-mode="devices"]');
    await page.evaluate(async () => {
      const { state } = await import('/js/state.js');
      state.deviceCollections.push({ id: 'model-label-group', name: 'Test collection', layerId: 'devices', x: 0, y: 1, z: 0 });
      for (let i = 0; i < 2; i++) state.devices.push({ id: `model-label-member-${i}`, name: `Switch ${i}`, type: 'switch',
        layerId: 'devices', collectionId: 'model-label-group', x: i * 0.1, y: 1, z: 0, on: false });
      (await import('/js/overlays.js')).rebuildDeviceLabels();
    });
    await page.locator('.device-label[data-id="model-label-group"]').click();
    await modelLabel('fan-test').waitFor({ state: 'detached' });
    assert.equal(await modelLabel('fan-test').isVisible(), false, 'expanded collection hides model labels too');
    await page.locator('.device-label[data-id="model-label-group"]').click();
    await modelLabel('fan-test').waitFor({ state: 'visible' });
    await page.evaluate(async () => (await import('/js/floors.js')).showAllFloorsView());
    await page.evaluate(async () => { window.modelLabelScene = await import('/js/scene.js'); });
    await page.waitForFunction(() => window.modelLabelScene.orbit.enabled && !document.querySelector('.furniture-device-label'));
    assert.equal(await page.locator('.furniture-device-label').count(), 0, 'All preview hides bound furniture labels');
    await page.evaluate(async () => (await import('/js/floors.js')).switchToFloor('controls'));
    await modelLabel('fan-test').waitFor({ state: 'visible' });
    assert.deepEqual(errors, []);
    console.log('Furniture controls: bound model labels in edit/preview, binding removal/history/save, HA name/status/offline, layer filters, label/model clicks, cover 0/37/100, local/HA, capabilities, reconnect, race, duplicate sync, fan/climate and responsive panels passed');
  } finally { await context.close(); }
}
