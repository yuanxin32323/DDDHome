import { seedSQLite } from './sqlite-browser-fixture.mjs';
import { selectEditor, clickEditor, fillEditor } from './editor-ui-helpers.mjs';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

function seed(context) {
  const floor = { id: 'organization', name: 'Organization', walls: [], doors: [], windows: [], furniture: [],
    zones: [{ id: 'study', name: '书房', points: [{x:2,z:1},{x:3,z:1},{x:3,z:2},{x:2,z:2}] }],
    floorBounds: { minX: -4, maxX: 4, minZ: -3, maxZ: 3 },
    devices: [
      { id: 'a', name: 'A', type: 'light', entityId: 'light.fixture_a', layerId: 'lighting', collectionId: 'mixed', x: -1, y: 1.2, z: 0, on: true, brightness: 50 },
      { id: 'b', name: 'B', type: 'cover', layerId: 'lighting', collectionId: 'mixed', x: 1, y: 1.2, z: 0, on: false, brightness: 0 },
      { id: 'c', name: 'C', type: 'light', entityId: 'light.existing', layerId: 'lighting', collectionId: null, x: 0, y: 1.2, z: 2, on: false, brightness: 0 },
    ], deviceCollections: [{ id: 'mixed', name: 'Mixed', layerId: 'lighting', x: -1, y: 1.2, z: 0 }] };
  seedSQLite(context, { version: 5, revision: 1, idSeq: 50, activeFloorId: floor.id,
    floors: [floor, { ...floor, id: 'other', name: 'Other', zones: [], devices: [], deviceCollections: [] }] });
}

const read = page => page.evaluate(async () => {
  const { state } = await import('/js/state.js');
  const { captureDeviceOrganization } = await import('/js/device-organization.js');
  const { historyState } = await import('/js/undo.js');
  const { deviceLights, orbit } = await import('/js/scene.js');
  return { organization: captureDeviceOrganization(state), devices: state.devices,
    history: historyState(), mode: state.currentMode, orbit: orbit.enabled,
    lights: [...deviceLights].map(([id, light]) => [id, light.position.toArray()]) };
});
const undo = page => page.evaluate(async () => (await import('/js/undo.js')).performUndo());
const redo = page => page.evaluate(async () => (await import('/js/undo.js')).performRedo());

export async function organizationHistoryFlow(browser, baseUrl) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, reducedMotion: 'reduce' });
  seed(context);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    await page.locator('#btn-edit-toggle').click();
    await page.locator('#editor-layers-toggle').click();
    await page.locator('#editor-layer-menu input[data-layer="labels"][data-setting="locked"]').uncheck();
    await page.locator('#editor-layer-menu .canvas-layer-heading button').click();
    await page.evaluate(async () => {
      const { ha } = await import('/js/devices-panel.js');
      ha.status = 'connected'; ha.ready = true;
      window.organizationWrites = [];
      ha.callService = async (...args) => window.organizationWrites.push(args);
      for (const id of ['light.fixture_a', 'light.existing', 'light.replacement']) ha.states.set(id,
        { entity_id: id, state: id === 'light.fixture_a' ? 'on' : 'off', attributes: { friendly_name: id, brightness: id === 'light.fixture_a' ? 128 : 0, supported_color_modes: ['brightness'] } });
      (await import('/js/undo.js')).clearUndo();
    });
    const start = await read(page);
    const group = page.locator('.device-label[data-id="mixed"]');
    await group.click();
    await page.locator('#collection-name').fill('Renamed');
    await page.locator('#collection-name').press('Tab');
    await clickEditor(page, '#collection-use-anchor-height');
    const height = page.locator('#collection-y');
    await height.fill('1.5');
    await height.press('Tab');
    const moved = await read(page);
    assert.equal(moved.history.undo, 3, 'name, height mode and label height each create one transaction');
    assert.deepEqual(moved.organization.deviceCollections[0], { ...start.organization.deviceCollections[0], name: 'Renamed', useAnchorHeight: true, y: 1.5 });
    assert.deepEqual(moved.organization.devices, start.organization.devices, 'label height never moves members');
    assert.deepEqual(moved.lights, start.lights, 'label height never moves actual point lights');
    await height.fill('');
    await height.press('Tab');
    assert.equal(await height.getAttribute('aria-invalid'), 'true');
    assert.equal((await read(page)).history.undo, moved.history.undo, 'invalid input does not create history');
    await page.evaluate(async () => {
      const { ha } = await import('/js/devices-panel.js');
      ha._handleMessage({ type: 'event', event: { event_type: 'state_changed', data: { entity_id: 'light.fixture_a',
        new_state: { entity_id: 'light.fixture_a', state: 'on', attributes: { brightness: 204, supported_color_modes: ['brightness'] } } } } });
    });
    assert.equal(await height.inputValue(), '', 'HA updates preserve an invalid collection draft');
    assert.equal(await page.locator('#collection-y-error').isVisible(), true);
    await page.locator('#collection-y-error button').click();
    assert.equal(await height.inputValue(), '1.5', 'restore uses the last committed label height without a history entry');
    await undo(page);
    assert.equal(await height.inputValue(), '1.2', 'undo updates the open label height input');
    assert.equal((await read(page)).devices.find(device => device.id === 'a').brightness, 80, 'height undo keeps the latest HA state');
    await redo(page);
    assert.equal(await height.inputValue(), '1.5');
    const beforeCategory = (await read(page)).organization;
    await selectEditor(page, '#collection-layer', 'devices');
    const recategorized = await read(page);
    assert.equal(recategorized.mode, start.mode, 'preview categorization never navigates the editor');
    assert.deepEqual(recategorized.organization.deviceCollections, [{ ...beforeCategory.deviceCollections[0], layerId: 'devices' }]);
    assert.deepEqual(recategorized.organization.devices, beforeCategory.devices.map(device =>
      device.collectionId === 'mixed' ? { ...device, layerId: 'devices' } : device), 'only the two group members change category');
    assert.deepEqual(recategorized.devices.map(device => device.type), ['light', 'cover', 'light']);
    assert.deepEqual(recategorized.lights, start.lights, 'layer changes preserve all lights regardless of label filtering');
    await undo(page);
    assert.equal(await page.locator('#collection-layer').inputValue(), 'lighting');
    assert.deepEqual((await read(page)).organization, beforeCategory, 'undo restores the collection and both members together');
    assert.equal((await read(page)).mode, start.mode);
    await redo(page);
    assert.equal(await page.locator('#collection-layer').inputValue(), 'devices');
    assert.deepEqual((await read(page)).organization, recategorized.organization);
    assert.equal((await read(page)).mode, start.mode);
    await page.locator('#collection-disband').click();
    const disbanded = await read(page);
    assert.equal(disbanded.organization.deviceCollections.length, 0);
    assert.equal(disbanded.devices.length, 3, 'disband preserves every device');
    await undo(page);
    assert.equal((await read(page)).organization.deviceCollections[0].name, 'Renamed');
    await group.click();
    await page.locator('.device-label[data-id="a"]').click();
    const beforeArea = await read(page);
    assert.equal(await page.inputValue('#device-room'), '', 'the member starts on automatic assignment');
    await page.selectOption('#device-room', 'study');
    const assigned = await read(page);
    assert.equal(assigned.history.undo, beforeArea.history.undo + 1, 'manual assignment is one transaction');
    assert.deepEqual(assigned.organization, { ...beforeArea.organization,
      devices: beforeArea.organization.devices.map(device => device.id === 'a'
        ? { ...device, zoneId: 'study', roomAuto: false, room: '书房' } : device),
    }, 'manual assignment only changes area fields, preserving collection, members, positions and bindings');
    assert.equal(await page.textContent('#device-area-mode'), '手动指定');
    await undo(page);
    assert.deepEqual((await read(page)).organization, beforeArea.organization);
    assert.equal(await page.inputValue('#device-room'), '');
    await redo(page);
    assert.deepEqual((await read(page)).organization, assigned.organization);
    assert.equal(await page.inputValue('#device-room'), 'study');
    // The inspector now locks model types. Keep the legacy change handler's
    // incompatible-binding guard covered separately from real picker clicks.
    assert.equal(await page.locator('#device-type').isDisabled(), true);
    const legacyTypeChange = value => page.locator('#device-type').evaluate((input, value) => {
      input.value = value;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }, value);
    await legacyTypeChange('switch');
    assert.equal((await read(page)).devices.find(device => device.id === 'a').type, 'switch');
    assert.equal((await read(page)).devices.find(device => device.id === 'a').layerId, 'devices', 'changing type does not change layer');
    assert.equal((await read(page)).devices.find(device => device.id === 'a').collectionId, 'mixed', 'changing type and area does not regroup the device');
    assert.equal((await read(page)).devices.find(device => device.id === 'a').entityId, null, 'changing to an incompatible type removes the old light binding');
    await legacyTypeChange('light');
    assert.equal(await page.locator('#entity-select').inputValue(), '', 'changing back does not silently restore a removed binding');
    await page.locator('#entity-select-picker-button').click();
    await page.locator('.entity-picker-search').fill('light.fixture_a');
    await page.locator('[data-entity-id="light.fixture_a"]').click();
    await page.locator('.entity-picker-dialog [data-action="confirm"]').click();
    assert.equal(await page.locator('#entity-select').inputValue(), 'light.fixture_a', 'the compatible baseline can be explicitly rebound');
    const beforeDuplicate = await read(page);
    await page.locator('#entity-select-picker-button').click();
    await page.locator('.entity-picker-search').fill('light.existing');
    assert.equal(await page.locator('.entity-picker-option').count(), 1, 'shared entities remain searchable across categories');
    await page.locator('[data-entity-id="light.existing"]').click();
    assert.equal(await page.locator('.entity-picker-dialog [data-action="confirm"]').isVisible(), false);
    assert.equal(await page.locator('.entity-picker-dialog [data-action="share"]').isVisible(), true);
    assert.equal(await page.locator('.entity-picker-dialog [data-action="transfer"]').isVisible(), true);
    await page.locator('.entity-picker-dialog [data-action="cancel"]').click();
    assert.equal(await page.locator('#entity-select').inputValue(), 'light.fixture_a', 'cancel preserves the original binding');
    assert.deepEqual((await read(page)).organization, beforeDuplicate.organization);
    assert.deepEqual((await read(page)).history, beforeDuplicate.history);
    await page.locator('#entity-select-picker-button').click();
    await page.locator('.entity-picker-search').fill('light.replacement');
    await page.locator('[data-entity-id="light.replacement"]').click();
    await page.locator('.entity-picker-dialog [data-action="confirm"]').click();
    assert.equal((await read(page)).devices.find(device => device.id === 'a').layerId, 'devices', 'rebinding never changes layer');
    assert.equal((await read(page)).devices.find(device => device.id === 'a').collectionId, 'mixed', 'rebinding never changes collection');
    await page.evaluate(async () => {
      const { ha } = await import('/js/devices-panel.js');
      ha._handleMessage({ type: 'event', event: { event_type: 'state_changed', data: { entity_id: 'light.replacement',
        new_state: { entity_id: 'light.replacement', state: 'on', attributes: { brightness: 102, supported_color_modes: ['brightness'] } } } } });
    });
    await undo(page);
    assert.equal(await page.locator('#entity-select').inputValue(), 'light.fixture_a');
    assert.equal((await read(page)).devices.find(device => device.id === 'a').brightness, 80);
    await redo(page);
    assert.equal(await page.locator('#entity-select').inputValue(), 'light.replacement');
    assert.equal((await read(page)).devices.find(device => device.id === 'a').brightness, 40, 'rebind redo uses the latest state for the restored binding');
    await selectEditor(page, '#device-collection', '');
    assert.equal((await read(page)).organization.deviceCollections.length, 0, 'property split dissolves a singleton collection');
    await undo(page);
    assert.equal(await page.locator('#device-collection').inputValue(), 'mixed');
    await selectEditor(page, '#device-layer', 'env');
    assert.equal((await read(page)).organization.deviceCollections.length, 0, 'member layer change leaves the original collection');
    assert.equal(await page.locator('#device-layer').inputValue(), 'env');
    await undo(page);
    assert.equal((await read(page)).mode, start.mode, 'undo changes the selected device category without navigating the editor');
    assert.equal(await page.locator('#device-layer').inputValue(), 'devices');
    assert.equal(await page.inputValue('#device-room'), 'study');
    assert.equal(await page.locator('#device-collection').inputValue(), 'mixed');
    await page.locator('.device-label[data-id="c"]').click();
    assert.equal(await page.inputValue('#entity-select'), 'light.existing');
    await selectEditor(page, '#device-layer', 'devices');
    const beforeJoin = await read(page);
    const collection = page.locator('#device-collection');
    assert.deepEqual(await collection.evaluate(el => Array.from(el.options, option => option.value)), ['', 'mixed']);
    await collection.waitFor({ state: 'visible' });
    await collection.press('Space');
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    assert.equal((await read(page)).devices.find(device => device.id === 'c').collectionId, 'mixed', 'native keyboard collection selector joins an existing group');
    assert.deepEqual((await read(page)).devices.map(({ x, y, z }) => [x, y, z]), beforeJoin.devices.map(({ x, y, z }) => [x, y, z]));
    await undo(page);
    assert.equal(await page.locator('#device-collection').inputValue(), '');
    await redo(page);
    assert.equal(await page.locator('#device-collection').inputValue(), 'mixed');
    const beforeDelete = await read(page);
    await page.locator('#btn-delete-device').click();
    await page.locator('#modal-confirm').click();
    assert.equal((await read(page)).devices.length, 2, 'member deletion removes only the chosen device');
    assert.equal((await read(page)).organization.deviceCollections.length, 1, 'two remaining members keep their collection');
    await page.evaluate(async () => {
      const { ha } = await import('/js/devices-panel.js');
      ha._handleMessage({ type: 'event', event: { event_type: 'state_changed', data: { entity_id: 'light.existing',
        new_state: { entity_id: 'light.existing', state: 'on', attributes: { brightness: 51, supported_color_modes: ['brightness'] } } } } });
    });
    await undo(page);
    assert.deepEqual((await read(page)).organization, beforeDelete.organization);
    assert.equal((await read(page)).devices.find(device => device.id === 'c').brightness, 20, 'undo deletion synchronizes HA events received while the device was absent');
    await group.click();
    await page.keyboard.press('Delete');
    assert.equal((await read(page)).organization.deviceCollections.length, 0, 'Delete on a selected collection disbands it');
    assert.equal((await read(page)).devices.length, 3, 'collection Delete preserves all members');
    await undo(page);
    assert.deepEqual((await read(page)).organization, beforeDelete.organization);
    assert.deepEqual(await page.evaluate(() => window.organizationWrites), [], 'editing and history send no HA controls');
    const saved = (await read(page)).organization;
    await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/api/layout') && r.request().method() === 'PUT' && r.ok()),
      page.locator('#btn-save').click(),
    ]);
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    const restored = (await read(page)).organization;
    assert.deepEqual(restored, saved, 'reloaded organization matches the last undone/redone state');
    const member = restored.devices.find(device => device.id === 'a');
    assert.deepEqual([member.zoneId, member.roomAuto, member.room, member.collectionId], ['study', false, '书房', 'mixed'],
      'manual area assignment persists independently of the device collection');
    assert.deepEqual(errors, []);
    console.log('Organization history: manual area assignment, property inputs, group/member layers, disband/split, duplicate binding, HA event-safe undo/redo and reload passed');
  } finally { await context.close(); }
}

export async function organizationCancelFlow(browser, baseUrl) {
  for (const viewport of [{ width: 1280, height: 720 }, { width: 1024, height: 768 }]) {
    const touch = viewport.width === 1024;
    const context = await browser.newContext({ viewport, hasTouch: touch, reducedMotion: 'reduce' });
    seed(context);
    const page = await context.newPage();
    const cdp = touch ? await context.newCDPSession(page) : null;
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const blank = () => page.evaluate(() => {
      const canvas = document.getElementById('scene'), rect = canvas.getBoundingClientRect();
      for (let y = rect.top + 90; y < rect.bottom - 80; y += 35) for (let x = rect.left + 80; x < rect.right - 60; x += 60)
        if (document.elementFromPoint(x, y) === canvas) return { x, y };
      throw new Error('No unobstructed canvas drop target');
    });
    const move = async point => {
      if (touch) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...point, id: 1 }] });
      else await page.mouse.move(point.x, point.y, { steps: 6 });
    };
    const release = async () => {
      if (touch) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      else await page.mouse.up();
    };
    const sensor = '#device-catalog-list [data-standalone] .device-drag-handle';
    const openSensors = async () => {
      if (!(await page.locator(sensor).first().isVisible())) await page.click('#editor-workspaces [data-workspace=sensors]');
      await page.locator(sensor).first().waitFor();
    };
    const start = async (selector = sensor, delta = null) => {
      const source = page.locator(selector).first();
      await source.waitFor({ state: 'visible' });
      await source.scrollIntoViewIfNeeded();
      await source.click({ trial: true });
      const box = await source.boundingBox();
      const origin = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      if (touch) await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...origin, id: 1 }] });
      else { await page.mouse.move(origin.x, origin.y); await page.mouse.down(); }
      await move(delta === null ? await blank() : { x: origin.x + delta, y: origin.y });
    };
    const unchanged = async (before, label) => {
      const after = await read(page);
      assert.deepEqual(after.organization, before.organization, `${label}: no structural mutation`);
      assert.deepEqual(after.history, before.history, `${label}: no history entry`);
      assert.equal(await page.locator('.device-drag-ghost').count(), 0, `${label}: preview removed`);
      assert.equal(await page.locator('.device-drop-target').count(), 0, `${label}: target highlight removed`);
      assert.equal(after.orbit, true, `${label}: navigation restored`);
    };
    try {
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      await page.locator('#btn-edit-toggle').click();
      await openSensors();
      await page.evaluate(() => document.addEventListener('pointerdown', event => { window.testPointerId = event.pointerId; }, true));
      await page.evaluate(async () => {
        const { state } = await import('/js/state.js');
        const { home, orbit } = await import('/js/scene.js');
        window.organizationTestState = state;
        window.isOrganizationFloorSettled = (id, count) => state.activeFloorId === id && state.devices.length === count
          && orbit.enabled && !home.children.some(child => child.userData.isStackedFloor);
      });
      let before = await read(page);
      await start(undefined, 5);
      assert.equal(await page.locator('.device-drag-ghost').count(), 0, '5px movement remains a click');
      await release();
      await page.waitForFunction(count => window.organizationTestState.devices.length === count, before.devices.length + 1);
      assert.equal((await read(page)).history.undo, before.history.undo + 1, 'below-threshold click adds exactly once');
      await undo(page);
      assert.deepEqual((await read(page)).organization, before.organization, 'click addition can be undone independently');
      await page.evaluate(async () => (await import('/js/undo.js')).clearUndo());
      for (const action of ['escape', 'pointercancel', 'blur', 'panel', 'layer', 'edit', 'floor']) {
        await openSensors();
        before = await read(page);
        await start();
        assert.equal(await page.locator('.device-drag-ghost').count(), 1, `${action}: drag really started`);
        assert.equal((await read(page)).orbit, false, `${action}: navigation paused during drag`);
        if (action === 'escape') await page.keyboard.press('Escape');
        if (action === 'pointercancel') {
          if (touch) await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
          else await page.evaluate(() => document.dispatchEvent(new PointerEvent('pointercancel', { pointerId: window.testPointerId })));
        }
        if (action === 'blur') await page.evaluate(() => window.dispatchEvent(new Event('blur')));
        if (action === 'panel') {
          const box = await page.locator('#editor-workspaces').boundingBox();
          await move({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
        }
        if (action === 'layer') {
          await page.evaluate(async () => (await import('/js/canvas-layers.js')).setKindFrozen('device', true));
        }
        if (action === 'edit') {
          await page.locator('#btn-edit-toggle').focus();
          await page.keyboard.press('Enter');
        }
        if (action === 'floor') {
          await page.locator('#editor-floor-menu summary').focus();
          await page.keyboard.press('Enter');
          await page.locator('#floor-switcher [data-floor-id="other"]').focus();
          await page.keyboard.press('Enter');
        }
        if (!(action === 'pointercancel' && touch)) await release();
        if (action === 'layer') await page.evaluate(async () => (await import('/js/canvas-layers.js')).setKindFrozen('device', false));
        if (action === 'edit') await page.locator('#btn-edit-toggle').click();
        if (action === 'floor') {
          await page.waitForFunction(() => window.isOrganizationFloorSettled('other', 0));
          await clickEditor(page, '#floor-switcher [data-floor-id="organization"]');
          await page.waitForFunction(() => window.isOrganizationFloorSettled('organization', 3));
        }
        await unchanged(before, action);
      }
      await openSensors();
      // Catalog templates are now unbound. Occupied HA entities are chosen
      // explicitly in the picker, never by dragging an already-bound template.
      const handle = await page.locator(sensor).first().boundingBox();
      if (touch) assert.ok(handle.width >= 44 && handle.height >= 44, 'touch drag handles have 44px hit areas');
      before = await read(page);
      await page.evaluate(async () => {
        const { createDeviceFromTemplate } = await import('/js/editor.js');
        createDeviceFromTemplate({ type: 'light', name: 'Duplicate', entityId: 'light.fixture_a' }, { x: 0, z: 0 });
      });
      await unchanged(before, 'duplicate appearing during drag');
      assert.deepEqual(errors, []);
      console.log(`Organization cancel ${viewport.width}x${viewport.height}: threshold, Escape, pointercancel, blur, panel/layer/edit/floor interruption, duplicate guard${touch ? ', touch handle bounds' : ''} passed`);
    } finally { await context.close(); }
  }
}

export async function organizationTransferFlow(browser, baseUrl) {
  const output = process.env.UI_REGRESSION_SCREENSHOTS;
  if (output) await mkdir(output, { recursive: true });
  for (const viewport of [{ width: 1280, height: 720 }, { width: 1024, height: 768 }]) {
  const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
  seed(context);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const openTransferMenu = async () => {
    if (!await page.locator('#editor-more-menu').evaluate(menu => menu.open)) {
      await page.locator('#editor-more-menu summary').click();
    }
  };
  const exportFile = async () => {
    await openTransferMenu();
    const pending = page.waitForEvent('download');
    await page.locator('#btn-layout-export').click();
    const download = await pending;
    assert.match(download.suggestedFilename(), /^dddhome-layout-\d{4}-\d{2}-\d{2}\.json$/);
    const stream = await download.createReadStream();
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  };
  const selectFile = data => page.locator('#layout-file').setInputFiles({ name: 'fixture.json', mimeType: 'application/json', buffer: Buffer.from(typeof data === 'string' ? data : JSON.stringify(data)) });
  const complete = () => page.waitForFunction(() => !document.getElementById('btn-layout-import').disabled);
  try {
    const settings = await context.request.put('/api/settings', { data: { token: 'fixture-private-not-exported', autoConnect: false } });
    assert.ok(settings.ok());
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    await page.locator('#btn-edit-toggle').click();
    const original = await exportFile();
    assert.equal(original.version, 5);
    assert.equal(original.floors.length, 2, 'export includes every floor');
    assert.equal(JSON.stringify(original).includes('fixture-private-not-exported'), false, 'export excludes connection credentials');
    assert.equal(original.floors[0].deviceCollections[0].id, 'mixed');
    assert.equal('selectedCollectionId' in original, false);
    const before = await read(page);
    const modified = structuredClone(original);
    modified.floors[0].deviceCollections[0].name = 'Imported group';
    modified.floors[0].deviceCollections[0].layerId = 'security';
    for (const device of modified.floors[0].devices) if (device.collectionId === 'mixed') device.layerId = 'security';
    await selectFile(modified);
    await page.locator('#modal-cancel').click();
    await complete();
    assert.deepEqual((await read(page)).organization, before.organization, 'cancelled import preserves the current layout');
    await selectFile('{ invalid json');
    await complete();
    assert.deepEqual((await read(page)).organization, before.organization, 'invalid JSON does not change the layout');
    const bad = structuredClone(modified);
    bad.floors[0].devices[0].x = 'invalid coordinate';
    await selectFile(bad);
    await complete();
    assert.deepEqual((await read(page)).organization, before.organization, 'invalid geometry is rejected before replacement');
    const missingId = structuredClone(modified);
    delete missingId.floors[0].devices[0].id;
    await selectFile(missingId);
    await complete();
    assert.deepEqual((await read(page)).organization, before.organization, 'missing device identity cannot create an unreachable label');
    await selectFile(modified);
    await page.locator('#modal-confirm').click();
    await complete();
    const imported = await read(page);
    assert.equal(imported.organization.deviceCollections[0].name, 'Imported group');
    assert.ok(imported.devices.filter(device => device.collectionId === 'mixed').every(device => device.layerId === 'security'));
    assert.equal(imported.history.undo, 0, 'file replacement starts clean history');
    const backup = await context.request.get('/api/layout/import-backup');
    assert.ok(backup.ok());
    assert.deepEqual((await backup.json()).layout, original, 'SQLite preserves the exact previous multi-floor layout');
    assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('3dhome-layout'))), []);
    assert.equal((await exportFile()).floors[0].deviceCollections[0].name, 'Imported group');
    await openTransferMenu();
    await page.locator('#btn-layout-restore').click();
    await page.locator('#modal-confirm').click();
    await complete();
    assert.deepEqual((await read(page)).organization, before.organization, 'restore brings back the original organization');
    const fixture = { version: 5, activeFloorId: 'home', floors: [{ id: 'home', name: 'Home',
      deviceCollections: [{ id: 'living', name: 'Living', layerId: 'lighting', x: 2, y: 1.2, z: 0 }],
      devices: [{ id: 'old-a', type: 'light', collectionId: 'living', name: 'Old A', room: 'Living', x: 0, y: 1.2, z: 0 },
        { id: 'old-b', type: 'light', collectionId: 'living', name: 'Old B', room: 'Living', x: 4, y: 1.2, z: 0 },
        { id: 'old-cover', type: 'cover', name: 'Old cover', x: 1, y: 1.2, z: 1 }],
      walls: [], furniture: [], floorBounds: { minX: -4, maxX: 5, minZ: -3, maxZ: 3 } }] };
    await selectFile(fixture);
    await page.locator('#modal-confirm').click();
    await complete();
    const roundTrip = await exportFile();
    assert.equal(roundTrip.version, 5);
    assert.equal(roundTrip.floors[0].deviceCollections.length, 1);
    assert.equal(roundTrip.floors[0].deviceCollections[0].x, 2);
    assert.equal(roundTrip.floors[0].deviceCollections[0].name, 'Living');
    assert.equal(roundTrip.floors[0].devices.find(device => device.id === 'old-cover').layerId, 'curtains');
    await selectFile(roundTrip);
    await page.locator('#modal-confirm').click();
    await complete();
    assert.deepEqual((await exportFile()).floors, roundTrip.floors, 'reimporting exported v5 data is idempotent');
    await page.waitForFunction(() => !document.querySelector('.toast-item'));
    await openTransferMenu();
    await page.locator('#btn-layout-restore').scrollIntoViewIfNeeded();
    if (output) await page.screenshot({ path: path.join(output, `transfer-${viewport.width}x${viewport.height}.png`) });
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    assert.equal((await read(page)).organization.deviceCollections[0].id, roundTrip.floors[0].deviceCollections[0].id, 'import survives reload');
    assert.deepEqual(errors, []);
    console.log(`Organization transfer ${viewport.width}x${viewport.height}: JSON upload/download, multi-floor collections, cancellation, validation, backup restore, credential exclusion, v5 import and reload passed`);
  } finally { await context.close(); }
  }
}
