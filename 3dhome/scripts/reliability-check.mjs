import assert from 'node:assert/strict';

/** Isolated browser regressions for save feedback and explicit history replay. */
export async function reliabilityFlow(browser, baseUrl) {
  const context = await browser.newContext({ viewport: { width: 1024, height: 768 }, hasTouch: true });
  await context.addInitScript(() => {
    window.storageAttempts = [];
    for (const key of ['localStorage', 'sessionStorage', 'indexedDB']) {
      Object.defineProperty(window, key, { get() {
        window.storageAttempts.push(key);
        throw new Error('Storage disabled by this test');
      } });
    }
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let failRead = true, failWrite = true, writes = 0;
  await page.route('**/api/layout', route => {
    const read = route.request().method() === 'GET';
    if (!read) writes++;
    return (read ? failRead : failWrite) ? route.fulfill({ status: 503, json: {} }) : route.continue();
  });
  const stored = async () => (await context.request.get('/api/layout')).json();
  const ready = () => page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
  const noStorage = async () => assert.deepEqual(await page.evaluate(() => window.storageAttempts), []);
  try {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.locator('#boot-retry').waitFor({ state: 'visible' });
    assert.match(await page.locator('#boot-progress-message').textContent(), /SQLite/);
    assert.equal(writes, 0);
    await noStorage();
    failRead = false;
    await page.locator('#boot-retry').click();
    await ready();
    assert.equal(writes, 0, 'reading the empty database does not save the demo scene');
    const save = () => page.evaluate(async () => (await import('/js/floors.js')).saveLayout());
    const saveState = () => page.locator('#autosave-indicator').getAttribute('data-save-state');
    await save();
    assert.equal(await saveState(), 'error');
    assert.match(await page.locator('#autosave-indicator').innerText(), /保存失败/);
    await page.locator('#toast-container .toast-msg').filter({ hasText: '未确认写入 SQLite' }).waitFor({ state: 'visible' });
    assert.equal((await stored()).revision, 0, 'a failed save does not create a layout');
    failWrite = false;
    await save();
    assert.equal(await saveState(), 'server');
    assert.match(await page.locator('#autosave-indicator').getAttribute('title'), /SQLite/);
    assert.equal((await stored()).revision, 1);

    failWrite = true;
    const passiveWrites = writes;
    await page.evaluate(async () => (await import('/js/floors.js')).silentSave());
    assert.equal(writes, passiveWrites, 'preview without edits skips writes even when the server is down');
    await page.locator('#btn-edit-toggle').tap();
    await page.evaluate(async () => {
      const floors = await import('/js/floors.js');
      floors.renameCurrentFloor('待重试修改');
      await floors.silentSave({ onlyChanges: true });
    });
    await page.waitForFunction(() => document.getElementById('autosave-indicator').dataset.saveState === 'error');
    assert.match(await page.locator('#autosave-indicator').innerText(), /保存失败/);
    failWrite = false;
    const other = await stored();
    other.floors[0].name = '另一页更新';
    delete other.revision;
    assert.ok((await context.request.put('/api/layout', { data: other, headers: { 'If-Match': '1' } })).ok());
    await save();
    assert.equal(await saveState(), 'error');
    assert.match(await page.locator('#autosave-indicator').getAttribute('title'), /导出.*刷新/);
    const before = writes;
    await save();
    assert.equal(writes, before, 'conflict prevents subsequent stale writes');
    assert.equal((await stored()).floors[0].name, '另一页更新');
    await noStorage();
    await page.reload();
    await ready();
    assert.equal(await page.evaluate(async () => (await import('/js/floors.js')).serializeLayout().floors[0].name), '另一页更新');
    await save();
    assert.equal(await saveState(), 'server', 'reloading acknowledges the current revision');
    await noStorage();

    const changePreference = async selector => {
      await Promise.all([
        page.waitForResponse(response => response.url().endsWith('/api/preferences') && response.request().method() === 'PUT' && response.ok()),
        page.locator(selector).tap(),
      ]);
    };
    await page.locator('#label-style-toggle').tap();
    await changePreference('[data-label-style="leader"]');
    await changePreference('#room-deck-handle');
    const preferences = (await context.request.get('/api/preferences')).json();
    assert.deepEqual(await preferences, { guided: true, deckExpanded: false, labelStyle: 'leader' });
    await noStorage();
    await page.reload();
    await ready();
    assert.equal(await page.locator('#room-deck-handle').getAttribute('aria-expanded'), 'false');
    assert.equal(await page.locator('[data-label-style="leader"]').getAttribute('aria-checked'), 'true');
    await noStorage();
    failWrite = true;
    await page.locator('#btn-edit-toggle').tap();
    await page.evaluate(async () => (await import('/js/floors.js')).renameCurrentFloor('退出时保存'));
    await page.locator('#btn-edit-toggle').tap();
    await page.locator('#toast-container .toast-msg').filter({ hasText: '未确认写入 SQLite' }).waitFor({ state: 'visible' });
    failWrite = false;
    console.log('SQLite only: failed startup, retry, save on editor exit, stale writer, preferences and disabled browser storage passed');

    await page.locator('#btn-edit-toggle').tap();
    await page.locator('[data-workspace="lighting"]').tap();
    await page.locator('#device-catalog-list [data-device-type=light][data-model-id=none] .device-keyboard-place:visible').tap();
    await page.locator('#control-panel').waitFor({ state: 'visible' });
    const originalName = await page.locator('#device-name').inputValue();
    const deviceId = await page.evaluate(async () => (await import('/js/state.js')).state.selectedDeviceId);
    await page.locator('#device-name').fill('已提交的设备名称');
    await page.locator('#device-name').press('Tab');
    await page.locator('#device-name').fill('');
    await page.locator('#device-name').press('Tab');
    assert.equal(await page.locator('#device-name-error').count(), 1);
    await page.locator('#btn-undo').tap();
    assert.equal(await page.evaluate(async id => (await import('/js/state.js')).state.devices.find(dev => dev.id === id).name, deviceId), originalName);
    assert.equal(await page.locator('#device-name').inputValue(), originalName, 'history replay resets invalid device drafts to the restored model');
    assert.equal(await page.locator('#device-name-error').count(), 0);
    assert.equal(await page.locator('#device-name').getAttribute('aria-invalid'), 'false');
    await page.locator('#btn-redo').tap();
    assert.equal(await page.locator('#device-name').inputValue(), '已提交的设备名称');

    await page.locator('#device-name').fill('HA 更新期间的草稿');
    const beforeCaret = await page.locator('#device-name').evaluate(input => input.selectionStart);
    await page.evaluate(async id => {
      const { ha } = await import('/js/devices-panel.js');
      const { state } = await import('/js/state.js');
      const device = state.devices.find(dev => dev.id === id);
      device.entityId = 'light.reliability_fixture';
      ha.ready = true;
      ha._setStatus('connected');
      const remote = { entity_id: device.entityId, state: 'on', attributes: { friendly_name: '测试实体', brightness: 128 } };
      ha.states.set(remote.entity_id, remote);
      for (const listener of ha.listeners) listener(remote.entity_id, remote);
    }, deviceId);
    assert.equal(await page.locator('#device-name').inputValue(), 'HA 更新期间的草稿', 'HA refresh preserves ongoing drafts');
    assert.equal(await page.locator('#device-name').evaluate(input => input.selectionStart), beforeCaret);
    assert.equal(await page.locator('#device-name').evaluate(input => document.activeElement === input), true);
    await page.locator('#device-name').press('Tab');
    // The inspector locks model types. Exercise the legacy type-change handler
    // with a synthetic edit to keep its incompatible-binding guard covered.
    await page.locator('#device-type').evaluate(el => {
      el.value = 'fan';
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    assert.deepEqual(await page.evaluate(async id => {
      const device = (await import('/js/state.js')).state.devices.find(dev => dev.id === id);
      return { type: device.type, binding: device.entityId };
    }, deviceId), { type: 'fan', binding: null }, 'incompatible type changes unbind in the same edit transaction');
    await page.evaluate(async () => {
      const { ha } = await import('/js/devices-panel.js');
      const remote = { entity_id: 'light.reliability_fixture', state: 'on', attributes: { brightness: 204 } };
      ha.states.set(remote.entity_id, remote);
      for (const listener of ha.listeners) listener(remote.entity_id, remote);
    });
    await page.locator('#btn-undo').tap();
    assert.deepEqual(await page.evaluate(async id => {
      const device = (await import('/js/state.js')).state.devices.find(dev => dev.id === id);
      return { type: device.type, binding: device.entityId, brightness: device.brightness };
    }, deviceId), { type: 'light', binding: 'light.reliability_fixture', brightness: 80 }, 'undo restores type/binding and reads the latest HA state');
    assert.equal(await page.locator('#device-type').inputValue(), 'light');
    await page.locator('#btn-redo').tap();
    assert.equal(await page.locator('#entity-select').inputValue(), '');

    const controls = await page.evaluate(async id => {
      const { ha, controlDevice } = await import('/js/devices-panel.js');
      const { state } = await import('/js/state.js');
      const { setEditMode } = await import('/js/editor.js');
      const device = state.devices.find(dev => dev.id === id);
      device.entityId = 'light.reliability_fixture'; // Simulate a legacy incompatible binding.
      const originalSend = ha.send;
      const calls = [];
      let failFirst;
      ha.send = payload => {
        calls.push({ edit: state.editMode, payload: structuredClone(payload) });
        return new Promise((_resolve, reject) => { failFirst = reject; });
      };
      try {
        setEditMode(false);
        const legacyAllowed = controlDevice(id, { on: false });
        const legacyCalls = calls.length;
        const pending = ha.setLight('light.reliability_fixture', { on: true, kelvin: 4000 }).then(() => false, () => true);
        setEditMode(true);
        failFirst(new Error('color_temp_kelvin not supported'));
        return { legacyAllowed, legacyCalls, rejected: await pending, calls: calls.map(call => call.edit) };
      } finally { ha.send = originalSend; }
    }, deviceId);
    assert.deepEqual(controls, { legacyAllowed: false, legacyCalls: 0, rejected: true, calls: [false] }, 'legacy incompatible bindings and an in-flight kelvin retry issue no edit-mode commands');
    assert.deepEqual(errors, []);
    console.log('Reliability: SQLite failure/retry/conflict, history drafts, HA draft protection, incompatible binding edits and edit-mode retry guard passed');
  } finally {
    await context.close();
  }
}
