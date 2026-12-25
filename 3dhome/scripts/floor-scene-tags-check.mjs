import { seedSQLite } from './sqlite-browser-fixture.mjs';
import { clickEditor } from './editor-ui-helpers.mjs';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

export async function floorSceneTagsFlow(browser, baseUrl) {
  const output = process.env.UI_REGRESSION_SCREENSHOTS || 'tmp/interaction-plan';
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  seedSQLite(context, {
    version: 5, revision: 9999, activeFloorId: 'scene-a', idSeq: 100,
    floors: ['scene-a', 'scene-b'].map((id, index) => ({ id, name: `${index + 1}F`,
      walls: [], furniture: [{ id: `${id}-box`, type: 'box', x: 0, z: 0 }], doors: [], windows: [], devices: [],
      zones: [{ id: id + '-room', name: index ? '书房' : '客厅', points: [{ x: -2, z: -2 }, { x: 2, z: -2 }, { x: 2, z: 2 }, { x: -2, z: 2 }] }],
      floorBounds: { minX: -3, maxX: 3, minZ: -3, maxZ: 3 }, sceneTags: [],
    })),
  });
  const page = await context.newPage(); const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const assertPreviewClosed = async () => {
    assert.equal(await page.locator('#btn-scenes-toggle, #home-panel-group, #scene-selector, #floor-scenes-empty, #btn-device-list').count(), 0);
    assert.equal(await page.locator('#floor-scene-manager:visible, #device-list-panel:visible, #scene-deck:visible').count(), 0);
    assert.deepEqual(await page.evaluate(() => window.sceneCalls), [], 'configuring or browsing scenes never executes HA services');
  };
  const checkPreviewScenes = async (floor, names) => {
    await page.locator('#scene-deck-toggle').click();
    const panel = page.locator(`#scene-deck[data-floor="${floor}"]:not([inert])`);
    await panel.waitFor({ state: 'visible' });
    assert.deepEqual(await panel.locator('section h2 span').allTextContents(), names.length ? ['本层场景', '客厅'] : []);
    const tiles = await panel.locator('.scene-tile').allTextContents();
    assert.equal(tiles.length, names.length, 'only scenes configured on this floor are listed');
    names.forEach((name, i) => assert.ok(tiles[i].includes(name), 'scene order and display name: ' + name));
    await panel.locator('#scene-deck-close').click();
    await page.locator('#scene-deck').waitFor({ state: 'hidden' });
    await assertPreviewClosed();
  };
  const switchFloor = async id => {
    await page.evaluate(async id => {
      const { switchToFloor, isFloorSceneReady } = await import('/js/floors.js');
      const { state } = await import('/js/state.js');
      window.sceneFloorReady = () => state.activeFloorId === id && isFloorSceneReady();
      switchToFloor(id);
    }, id);
    await page.waitForFunction(() => window.sceneFloorReady());
  };
  const bindScene = async (row, entityId) => {
    await row.locator('.entity-picker-trigger').click();
    const dialog = page.locator('.entity-picker-dialog');
    await dialog.locator('.entity-picker-search').fill(entityId);
    await dialog.locator(`[data-entity-id="${entityId}"]`).click();
    await dialog.locator('[data-action="confirm"]').click();
  };
  const installMock = () => page.evaluate(async () => {
    const { ha } = await import('/js/devices-panel.js');
    window.sceneCalls = [];
    ha.status = 'connected'; ha.ready = true;
    ha.states.set('scene.evening', { entity_id: 'scene.evening', state: 'unknown', attributes: { friendly_name: '晚上' } });
    ha.states.set('script.sleep', { entity_id: 'script.sleep', state: 'off', attributes: { friendly_name: '睡眠' } });
    ha.callService = async (...args) => { window.sceneCalls.push(args); };
    for (const fn of ha.listeners) fn(null, null, null, { full: true });
  });
  try {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    await installMock();
    await page.locator('#btn-edit-toggle').click();
    await clickEditor(page, '#btn-floor-scenes');
    const manager = page.locator('#floor-scene-manager');
    const fields = manager.locator('.floor-scene-fields');
    const input = fields.locator('.floor-scene-name');
    const area = fields.getByLabel('归属区域');
    const tiles = manager.locator('.floor-scene-tile');
    const names = () => tiles.locator('strong').allTextContents();
    const binding = fields.locator('.floor-scene-binding select');
    const add = manager.locator('#floor-scene-add');
    const undo = () => page.locator('#btn-undo').click();
    const redo = () => page.locator('#btn-redo').click();
    await add.click();
    await input.fill('晚间模式');
    await bindScene(fields, 'scene.evening');
    assert.deepEqual(await area.locator('option').allTextContents(), ['本层场景', '客厅']);
    assert.equal(await area.inputValue(), '');
    await area.selectOption('scene-a-room');
    await undo();
    assert.equal(await area.inputValue(), '');
    await redo();
    assert.equal(await area.inputValue(), 'scene-a-room');
    await input.fill(''); await input.press('Tab');
    assert.equal(await input.inputValue(), '晚上', 'clearing a custom name restores HA name');
    await input.fill('晚间模式'); await input.press('Tab');
    await add.click();
    await bindScene(fields, 'script.sleep');
    assert.equal(await input.inputValue(), '睡眠', 'binding defaults to HA friendly name');
    await page.evaluate(async () => {
      const { ha } = await import('/js/devices-panel.js');
      const entity = ha.states.get('script.sleep'); entity.attributes.friendly_name = '睡前准备';
      for (const fn of ha.listeners) fn('script.sleep', entity, null);
    });
    assert.deepEqual(await names(), ['睡前准备','晚间模式'], 'floor group first, manual name retained');
    await area.selectOption('scene-a-room');
    assert.deepEqual(await names(), ['晚间模式','睡前准备']);
    await manager.locator('.floor-scene-drag').last().press('ArrowUp');
    assert.deepEqual(await names(), ['睡前准备','晚间模式']);
    await undo();
    assert.deepEqual(await names(), ['晚间模式','睡前准备']);
    await redo();
    assert.equal(await binding.inputValue(), 'script.sleep');
    await area.selectOption('');
    await manager.locator('.floor-scene-done').click();
    assert.equal(await fields.count(), 0);
    const room = manager.locator('.floor-scene-group[data-zone="scene-a-room"]');
    await room.locator('.floor-scene-toggle').click();
    assert.equal(await room.locator('.floor-scene-tile').count(), 0);
    await room.locator('.floor-scene-add-here').click();
    assert.equal(await area.inputValue(), 'scene-a-room');
    await input.fill('客厅临时场景');
    await fields.locator('.floor-scene-delete').click();
    await page.locator('#modal-confirm').click();
    assert.deepEqual(await names(), ['睡前准备','晚间模式']);
    await tiles.last().click();
    await mkdir(output, { recursive: true });
    await page.screenshot({ path: `${output}/scenes-editor-glass.png` });
    for (const viewport of [{ width: 768, height: 1024 }, { width: 1024, height: 768 }]) {
      await page.setViewportSize(viewport);
      await page.locator('.floor-scene-name').first().scrollIntoViewIfNeeded();
      assert.equal(await page.locator('.floor-scene-name').first().evaluate(el => {
        const r = el.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el;
      }), true, 'tablet scene name input remains reachable');
      await page.screenshot({ path: `${output}/scenes-editor-glass-${viewport.width}.png` });
      for (const selector of ['#floor-scene-add', '#floor-scene-control-points']) {
        const action = page.locator(selector);
        await action.scrollIntoViewIfNeeded();
        assert.equal(await action.evaluate(el => {
          const r = el.getBoundingClientRect();
          return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('button') === el;
        }), true, `tablet manager scrolls to a reachable ${selector} action`);
      }
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.locator('#editor-properties-toggle').click();
    await page.locator('#btn-edit-toggle').click();
    await assertPreviewClosed();
    await page.evaluate(async () => (await import('/js/device-list.js')).openDeviceList());
    await assertPreviewClosed();
    await switchFloor('scene-b');
    assert.deepEqual(await page.evaluate(async () => (await import('/js/state.js')).state.sceneTags), [], 'other floor has independent scene data');
    await checkPreviewScenes('scene-b', []);
    await switchFloor('scene-a');
    assert.deepEqual(await page.evaluate(async () => (await import('/js/state.js')).state.sceneTags.map(tag => tag.entityId)),
      ['script.sleep', 'scene.evening'], 'scene bindings retain their order across floor changes');
    await checkPreviewScenes('scene-a', ['睡前准备', '晚间模式']);
    for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(viewport);
      await assertPreviewClosed();
      await page.screenshot({ path: `${output}/scenes-${viewport.width}.png` });
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.evaluate(async () => (await import('/js/floors.js')).showAllFloorsView());
    await assertPreviewClosed();
    await switchFloor('scene-a');
    await page.evaluate(async () => (await import('/js/floors.js')).saveLayout());
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    await installMock();
    await assertPreviewClosed();
    await checkPreviewScenes('scene-a', ['睡眠', '晚间模式']);
    await page.locator('#btn-edit-toggle').click();
    await clickEditor(page, '#btn-floor-scenes');
    await tiles.first().waitFor();
    assert.deepEqual(await names(), ['睡眠','晚间模式'], 'both manual and HA names survive reload');
    await tiles.first().click();
    assert.equal(await binding.inputValue(), 'script.sleep');
    assert.equal(await area.inputValue(), '');
    await tiles.last().click();
    assert.equal(await area.inputValue(), 'scene-a-room');
    await bindScene(fields, 'script.sleep');
    assert.equal(await binding.inputValue(), 'script.sleep', 'the editor can still rebind a scene');
    assert.equal(await area.inputValue(), 'scene-a-room');
    await page.evaluate(async () => (await import('/js/overlays.js')).openZonePanel('scene-a-room'));
    await page.locator('#zone-name').fill('会客厅');
    await page.locator('#zone-name').press('Tab');
    await clickEditor(page, '#btn-floor-scenes');
    const bound = area;
    assert.equal(await bound.locator('option:checked').innerText(), '会客厅');
    await page.locator('#editor-properties-toggle').click();
    await page.locator('#btn-delete-zone').click();
    await page.locator('#modal-confirm').click();
    await clickEditor(page, '#btn-floor-scenes');
    assert.equal(await bound.inputValue(), '');
    await page.locator('#btn-undo').click();
    assert.equal(await bound.inputValue(), 'scene-a-room');
    await page.locator('#btn-redo').click();
    assert.equal(await bound.inputValue(), '');
    await page.locator('#btn-edit-toggle').click();
    await assertPreviewClosed();
    assert.deepEqual(errors, []);
    console.log('Floor scenes: editor creation/binding/order/history, floor isolation, persistence and preview names passed');
  } finally { await context.close(); }
}
