import assert from 'node:assert/strict';
import { fillEditor } from './editor-ui-helpers.mjs';

export async function checkDeviceControls(page) {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(async () => {
    const { state } = await import('/js/state.js');
    const { setEditMode } = await import('/js/editor.js');
    const { refreshDeviceViews } = await import('/js/device-state.js');
    setEditMode(true);
    state.devices = ['light', 'switch', 'cover', 'fan', 'sensor', 'binary_sensor'].map(type => ({ id: `control-${type}`, name: type, type, layerId: 'lighting', collectionId: null, x: 2, z: 2, on: false, brightness: 0 }));
    state.deviceCollections = [];
    state.expandedCollectionId = null;
    refreshDeviceViews({ rebuildLabels: true });
  });
  for (const type of ['light', 'switch', 'cover', 'fan', 'sensor', 'binary_sensor']) {
    await page.evaluate(async type => (await import('/js/devices-panel.js')).openPanel(`control-${type}`), type);
    for (const selector of ['#toggle-power', '#brightness', '#kelvin', '#cover-open', '#cover-close', '#cover-stop']) {
      const control = page.locator(selector);
      if (await control.isVisible()) assert.equal(await control.isDisabled(), true, `${type} edit control must be disabled: ${selector}`);
    }
  }
  const editGuard = await page.evaluate(async () => {
    const { state } = await import('/js/state.js');
    const { ha, controlDevice } = await import('/js/devices-panel.js');
    const previous = { status: ha.status, ready: ha.ready, setLight: ha.setLight };
    const light = state.devices[0];
    light.entityId = 'light.edit_guard';
    ha.states.set(light.entityId, { entity_id: light.entityId, state: 'off', attributes: { supported_color_modes: ['brightness'] } });
    ha.status = 'connected';
    ha.ready = true;
    let writes = 0;
    ha.setLight = async () => { writes += 1; };
    try {
      const before = JSON.stringify(state.devices);
      const rejected = state.devices.every(dev => controlDevice(dev.id, { on: true, brightness: 80 }) === false);
      await new Promise(resolve => setTimeout(resolve, 30));
      return { rejected, unchanged: JSON.stringify(state.devices) === before, writes };
    } finally {
      ha.states.delete(light.entityId);
      delete light.entityId;
      Object.assign(ha, previous);
    }
  });
  assert.deepEqual(editGuard, { rejected: true, unchanged: true, writes: 0 });
  await page.evaluate(async () => (await import('/js/editor.js')).setEditMode(false));
  for (const type of ['light', 'switch', 'cover', 'fan', 'sensor', 'binary_sensor']) {
    await page.evaluate(async type => (await import('/js/devices-panel.js')).openPanel(`control-${type}`), type);
    await page.locator('#control-panel').waitFor({ state: 'visible' });
    const power = ['light', 'switch', 'fan'].includes(type);
    assert.equal(await page.locator('#power-row').isVisible(), power);
    assert.equal(await page.locator('#brightness-row').isVisible(), ['light', 'cover', 'fan'].includes(type));
    if (power) {
      if (!await page.locator('#toggle-power').isChecked()) await page.locator('#power-row .switch').click();
      assert.equal(await page.evaluate(async type => (await import('/js/state.js')).state.devices.find(dev => dev.type === type).on, type), true);
    }
    if (type === 'cover') {
      await page.locator('#cover-open').click();
      assert.equal(await page.locator('#brightness').inputValue(), '100');
      await page.locator('#cover-close').click();
      assert.equal(await page.locator('#brightness').inputValue(), '0');
      await page.locator('#cover-stop').click();
    }
  }
  await page.evaluate(async () => {
    (await import('/js/editor.js')).setEditMode(true);
    (await import('/js/editor.js')).setEditorLayer('layout');
    (await import('/js/devices-panel.js')).openPanel('control-light');
  });
  await fillEditor(page, '#dev-y', '1.5');
  await page.locator('#dev-y').press('Tab');
  assert.deepEqual(await page.evaluate(async () => {
    const { x, y, z } = (await import('/js/state.js')).state.devices[0];
    return [x, y, z];
  }), [2, 1.5, 2], 'installation height does not move the device horizontally');
  await page.evaluate(async () => (await import('/js/editor.js')).setEditMode(false));
  const race = await page.evaluate(async () => {
    const { state } = await import('/js/state.js');
    const { ha, controlDevice, openPanel } = await import('/js/devices-panel.js');
    const { applySceneMode } = await import('/js/scenes.js');
    const dev = state.devices[0];
    dev.entityId = 'light.fixture';
    ha.states.set(dev.entityId, { entity_id: dev.entityId, state: 'on', attributes: { supported_color_modes: ['brightness'] } });
    ha.status = 'disconnected'; ha.ready = false;
    const previous = dev.on;
    const blocked = controlDevice(dev.id, { on: !previous }) === false && dev.on === previous;
    await applySceneMode('away');
    const sceneBlocked = dev.on === previous;
    ha.status = 'connected'; ha.ready = true;
    let rejectOld;
    const original = ha.setLight;
    ha.setLight = () => new Promise((_, reject) => { rejectOld = reject; });
    controlDevice(dev.id, { brightness: 24 });
    ha._handleMessage({ type: 'event', event: { event_type: 'state_changed', data: { entity_id: dev.entityId, new_state: { entity_id: dev.entityId, state: 'on', attributes: { brightness: 204, supported_color_modes: ['brightness'] } } } } });
    rejectOld(new Error('simulated timeout'));
    await new Promise(resolve => setTimeout(resolve, 30));
    const retained = dev.brightness === 80;
    const writes = [];
    ha.setLight = async (id, payload) => { writes.push(payload); };
    controlDevice(dev.id, { brightness: 30 }, { delay: 200 });
    controlDevice(dev.id, { brightness: 40 }, { delay: 200 });
    controlDevice(dev.id, { brightness: 50 }, { delay: 0 });
    await new Promise(resolve => setTimeout(resolve, 230));
    const merged = writes.length === 1 && writes[0].brightness === 50 && writes[0].kelvin === undefined;
    ha.setLight = original;
    ha._setStatus('disconnected');
    openPanel(dev.id);
    return { blocked, sceneBlocked, retained, merged };
  });
  assert.deepEqual(race, { blocked: true, sceneBlocked: true, retained: true, merged: true });
  assert.equal(await page.locator('#toggle-power').isDisabled(), true);
  const transaction = await page.evaluate(async () => {
    const THREE = await import('three');
    const { createFurniture, createWall, createDoor } = await import('/js/entities.js');
    const { selectEntity, rotateSelectedQuarterTurn, snapToNearestWall, editEntity } = await import('/js/editor.js');
    (await import('/js/editor.js')).setEditMode(true);
    const { clearUndo, historyState, performUndo, performRedo } = await import('/js/undo.js');
    const furniture = createFurniture('box', 40, 40.05, 0, { id: 'transaction-box' });
    createWall(38, 40, 42, 40, { id: 'transaction-wall', recordUndo: false, skipJoin: true });
    selectEntity(furniture);
    clearUndo();
    rotateSelectedQuarterTurn(furniture);
    const once = historyState().undo === 1;
    performUndo(); const restored = Math.abs(furniture.rotation.y) < 1e-8;
    performRedo(); const replayed = Math.abs(furniture.rotation.y - Math.PI / 2) < 1e-8;
    editEntity(furniture, () => {});
    const unchanged = historyState().undo === 1;
    snapToNearestWall(furniture);
    furniture.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(furniture);
    const clearance = box.min.z - 40;
    const door = createDoor(40, 40, 0, { id: 'transaction-door', wallId: 'transaction-wall' });
    const prohibited = rotateSelectedQuarterTurn(door) === false;
    return { once, restored, replayed, unchanged, clearance, prohibited };
  });
  assert.ok(transaction.once && transaction.restored && transaction.replayed && transaction.unchanged && transaction.prohibited);
  assert.ok(transaction.clearance >= 0.09, `furniture edge must clear wall: ${transaction.clearance}`);
  console.log('Device controls: edit-mode write guard, six preview types, zero input, offline scenes, event/write race and slider coalescing passed');
  console.log('Entity transactions: rotate undo/redo, no-op exclusion, opening constraints and furniture edge clearance passed');
}
