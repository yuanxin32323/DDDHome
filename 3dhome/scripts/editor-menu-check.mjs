import { clickEditor } from './editor-ui-helpers.mjs';
import assert from 'node:assert/strict';

export async function editorMenuFlow(browser, baseUrl) {
  for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    try {
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.locator('#boot-loader').waitFor({ state: 'hidden' });
      await page.evaluate(async () => { window.menuState = (await import('/js/state.js')).state; });
      await page.locator('#btn-edit-toggle').click();
      assert.deepEqual(await page.locator('[data-group="draw"] [data-tool]').evaluateAll(items => items.map(item => item.dataset.tool)), ['wall', 'door', 'window', 'zone']);
      assert.deepEqual(await page.locator('#entity-placement-tools [data-placement] span').allTextContents(), ['全部模型', '窗帘', '空调', '风扇']);
      assert.deepEqual(await page.locator('#device-workspace-tools [data-placement] span').allTextContents(), ['灯具', '开关', '传感器', '窗帘控制', '风扇控制', '场景控制']);
      assert.deepEqual(await page.locator('[data-workspace]').allTextContents(), ['户型', '布置', '设备']);
      assert.equal(await page.locator('#edit-toolbar > [data-tool="select"]').count(), 1);
      for (const [entry, types] of [['light', ['light']], ['switch', ['switch']], ['sensors', ['sensor', 'binary_sensor']], ['scene', ['scene']]]) {
        await clickEditor(page, `[data-placement="${entry}"]`);
        assert.deepEqual(await page.locator('.device-catalog-item').evaluateAll(items => items.map(item => item.dataset.deviceType)), types);
        await page.locator('#device-catalog-close').click();
      }
      for (const type of ['curtain', 'wallAc', 'fan']) {
        const before = await page.evaluate(async () => (await import('/js/scene.js')).entities.size);
        await clickEditor(page, `[data-placement="${type}"]`);
        assert.equal(await page.evaluate(async () => (await import('/js/scene.js')).entities.size), before, 'category opens a catalog without adding');
        assert.equal(await page.evaluate(async () => (await import('/js/state.js')).state.currentTool), 'furniture');
        assert.equal(await page.locator('#catalog-grid .catalog-item:visible').count(), 1);
        await clickEditor(page, '[data-tool="select"]');
      }
      await clickEditor(page, '[data-placement="light"]');
      const devicesBefore = await page.evaluate(async () => (await import('/js/state.js')).state.devices.length);
      await page.locator('.device-keyboard-place').click();
      await page.waitForFunction(count => window.menuState.devices.length === count, devicesBefore + 1);
      assert.equal(await page.locator('.device-drag-ghost').count(), 0, 'click adds immediately without a keyboard placement preview');
      assert.equal(await page.evaluate(async () => (await import('/js/state.js')).state.currentTool), 'select');
      const result = await page.evaluate(async () => {
        const { state } = await import('/js/state.js');
        const { activateDeviceScene, ha } = await import('/js/devices-panel.js');
        const dev = { id: 'scene-check', type: 'scene', layerId: 'devices', name: 'Scene', x: 0, y: 1, z: 0 };
        state.devices.push(dev);
        const edit = await activateDeviceScene(dev.id);
        state.editMode = false;
        const local = await activateDeviceScene(dev.id);
        dev.entityId = 'scene.mock';
        const offline = await activateDeviceScene(dev.id);
        ha.status = 'connected'; ha.ready = true;
        ha.getState = () => ({ state: '2026-01-01T00:00:00Z', attributes: {} });
        const calls = [];
        ha.callService = async (...args) => calls.push(args);
        const remote = await activateDeviceScene(dev.id);
        return { edit, local, offline, remote, calls };
      });
      assert.deepEqual(result, { edit: false, local: true, offline: false, remote: true, calls: [['scene', 'turn_on', {}, { entity_id: 'scene.mock' }]] });
      console.log(`Editor menu ${viewport.width}x${viewport.height}: categories, filtered catalogues, models and guarded scene activation passed`);
    } finally { await context.close(); }
  }
}
