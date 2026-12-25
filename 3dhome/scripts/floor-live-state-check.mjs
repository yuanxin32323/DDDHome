import assert from 'node:assert/strict';

export async function floorLiveStateFlow(browser, baseUrl) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    await page.evaluate(async () => {
      const { state } = await import('/js/state.js');
      const floors = await import('/js/floors.js');
      const editor = await import('/js/editor.js');
      const { ha } = await import('/js/devices-panel.js');
      const fixture = id => ({ id, name: id, walls: [], doors: [], windows: [], furniture: [],
        zones: [], sceneTags: [], deviceCollections: [],
        floorBounds: { minX: -3, maxX: 3, minZ: -3, maxZ: 3 },
        devices: [{ id: `${id}-light`, type: 'light', name: id, entityId: `light.${id}`,
          layerId: 'lighting', x: 0, y: 1, z: 0, on: false, brightness: 0 },
        { id: `${id}-local`, type: 'light', name: 'Local', layerId: 'lighting',
          x: 1, y: 1, z: 0, on: false, brightness: 0 }] });
      ha.status = 'connected'; ha.ready = true;
      for (const id of ['a', 'b']) ha.states.set(`light.${id}`, {
        entity_id: `light.${id}`, state: 'off', attributes: { brightness: 0 },
      });
      floors.applyLayout({ version: 5, activeFloorId: 'a', floors: [fixture('a'), fixture('b')] });
      editor.setEditMode(false);
      const event = (id, status, brightness = 204) => {
        const entity_id = `light.${id}`;
        const previous = ha.getState(entity_id);
        const next = status === null ? null : { entity_id, state: status, attributes: { brightness } };
        if (next) ha.states.set(entity_id, next); else ha.states.delete(entity_id);
        for (const fn of ha.listeners) fn(entity_id, next, previous);
      };
      window.floorLiveTest = { state, floors, editor, ha, event };
    });
    const settled = id => page.waitForFunction(id => {
      const { state } = window.floorLiveTest;
      return state.activeFloorId === id && !state.showAllFloors && state.devices[0]?.id === `${id}-light`;
    }, id);
    await page.locator('.floor-button.all-btn').click();
    await page.waitForTimeout(1050);
    await page.evaluate(() => window.floorLiveTest.event('a', 'on'));
    await page.locator('.floor-button[data-floor-id="a"]').click();
    await settled('a');
    assert.equal(await page.evaluate(() => window.floorLiveTest.state.devices[0].on), true,
      'HA event while All remains on after returning to the original floor');

    await page.locator('.floor-button[data-floor-id="b"]').click();
    await settled('b');
    await page.evaluate(() => {
      const { event } = window.floorLiveTest;
      event('a', 'on', 102); event('a', 'unavailable');
    });
    await page.locator('.floor-button[data-floor-id="a"]').click();
    await settled('a');
    const offline = await page.evaluate(() => ({ ...window.floorLiveTest.state.devices[0] }));
    assert.equal(offline.on, true);
    assert.equal(offline.brightness, 40, 'inactive floor retains last valid brightness before unavailable');
    assert.equal(offline.haUnavailable, true);

    await page.locator('#btn-edit-toggle').click();
    await page.evaluate(() => {
      const { floors, event, state } = window.floorLiveTest;
      event('a', 'off', 0);
      floors.setCurrentFloorSceneTags([{ id: 'test-tag', name: 'Scene', entityId: null }]);
      event('a', 'on', 204);
      Object.assign(state.devices[1], { on: true, brightness: 37 });
    });
    await page.locator('#btn-undo').click();
    let restored = await page.evaluate(() => {
      const { state } = window.floorLiveTest;
      return { tags: state.sceneTags.length, bound: state.devices[0], local: state.devices[1] };
    });
    assert.equal(restored.tags, 0);
    assert.equal(restored.bound.on, true);
    assert.equal(restored.bound.brightness, 80);
    assert.equal(restored.local.brightness, 37);
    await page.evaluate(() => window.floorLiveTest.event('a', 'on', 153));
    await page.locator('#btn-redo').click();
    restored = await page.evaluate(() => {
      const { state, floors } = window.floorLiveTest;
      const serialized = floors.serializeLayout().floors.find(floor => floor.id === 'a');
      return { tags: state.sceneTags.length, brightness: state.devices[0].brightness,
        savedBrightness: serialized.devices[0].brightness };
    });
    assert.equal(restored.tags, 1);
    assert.equal(restored.brightness, 60);
    assert.equal(restored.savedBrightness, 60);
    assert.deepEqual(errors, []);
    console.log('Floor live state: All/inactive HA handoff, unavailable last state, scene undo/redo and serialized cache passed');
  } finally { await context.close(); }
}
