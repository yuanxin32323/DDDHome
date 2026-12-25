import { seedSQLite } from './sqlite-browser-fixture.mjs';
import { clickEditor, editorLocator } from './editor-ui-helpers.mjs';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

export async function deviceLayersFlow(browser, baseUrl) {
  const output = path.resolve('docs/verification/device-layers-2026-09-06');
  await mkdir(output, { recursive: true });
  for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
    const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
    const devices = ['light', 'cover', 'sensor', 'binary_sensor', 'fan'].map((type, index) => ({ id: `layer-${index}`, type,
      layerId: ['lighting', 'lighting', 'env', 'security', 'devices'][index], collectionId: index < 2 ? 'mixed' : null,
      name: `Device ${index}`, x: index - 2, y: 1.2, z: 0, on: false, brightness: 0 }));
    seedSQLite(context, { version: 5, revision: 1, idSeq: 20, activeFloorId: 'layers',
      floors: [{ id: 'layers', name: 'Layers', devices, deviceCollections: [{ id: 'mixed', name: 'Mixed group', layerId: 'lighting', x: 0, y: 1.2, z: 0 }],
        walls: [], furniture: [], zones: [], doors: [], windows: [], floorBounds: { minX: -4, maxX: 4, minZ: -3, maxZ: 3 } }] });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      assert.deepEqual(await page.locator('.mode-btn[data-mode]:visible').evaluateAll(items => items.map(item => item.dataset.mode)), ['lighting', 'devices', 'env', 'security']);
      const group = page.locator('.device-label[data-id="mixed"]');
      await group.waitFor({ state: 'visible' });
      const previewSize = await group.evaluate(el => ({ width: el.offsetWidth, height: el.offsetHeight }));
      await page.locator('#btn-edit-toggle').click();
      assert.equal(await page.locator('.mode-btn[data-mode]:visible').count(), 0, 'editing uses workspace navigation');
      assert.deepEqual(await page.locator('[data-editor-layer]').evaluateAll(items => items.map(item => item.dataset.editorLayer)), ['lighting', 'curtains', 'env', 'security', 'devices']);
      assert.deepEqual(await group.evaluate(el => ({ width: el.offsetWidth, height: el.offsetHeight })), previewSize);
      await group.click();
      await page.locator('#collection-panel').waitFor({ state: 'visible' });
      assert.equal(await group.evaluate(el => el.classList.contains('selected')), true, 'editing a collection highlights its selected anchor');
      await page.locator('#collection-close').click();
      assert.equal(await group.evaluate(el => el.classList.contains('selected')), false, 'closing collection properties clears selection');
      if (await group.getAttribute('aria-expanded') !== 'true') await group.click();
      await page.locator('.device-label[data-id="layer-0"]').click();
      await page.locator('#control-panel').waitFor({ state: 'visible' });
      assert.equal(await page.evaluate(async () => (await import('/js/state.js')).state.selectedCollectionId), null, 'device selection cannot retain a collection delete target');
      assert.equal(await page.evaluate(async () => (await import('/js/state.js')).state.devices[0].on), false, 'edit label click never toggles');
      assert.equal(await page.locator('#device-layer').inputValue(), 'lighting');
      await (await editorLocator(page, '#device-layer')).selectOption('curtains');
      assert.equal(await page.evaluate(async () => (await import('/js/state.js')).state.currentMode), 'curtains');
      assert.equal(await page.locator('#device-type').inputValue(), 'light', 'layer does not change device type');
      await page.locator('#panel-close').click();
      assert.equal(await page.locator('.device-label').count(), 1);
      await page.screenshot({ path: path.join(output, `edit-${viewport.width}x${viewport.height}.png`) });
      await page.locator('#btn-edit-toggle').click();
      assert.equal(await page.evaluate(async () => (await import('/js/state.js')).state.currentMode), 'devices');
      await page.screenshot({ path: path.join(output, `preview-${viewport.width}x${viewport.height}.png`) });
      await page.locator('#btn-edit-toggle').click();
      await page.evaluate(async () => {
        const { state } = await import('/js/state.js');
        state.devices[0].layerId = 'lighting';
        state.devices[0].collectionId = 'floor-reset-group';
        state.devices[1].collectionId = 'floor-reset-group';
        state.deviceCollections = [{ id: 'floor-reset-group', name: 'Reset', layerId: 'lighting', x: 0, y: 1.2, z: 0 }];
      });
      await clickEditor(page, '[data-mode="lighting"]');
      await page.locator('.device-label[data-id="floor-reset-group"]').click();
      await page.evaluate(async () => {
        const { applyFloorSnapshot } = await import('/js/floors.js');
        applyFloorSnapshot({ devices: [], deviceCollections: [], walls: [], furniture: [], zones: [], doors: [], windows: [] });
      });
      assert.equal(await page.locator('#collection-panel').isVisible(), false, 'replacing the floor closes collection properties');
      assert.deepEqual(await page.evaluate(async () => {
        const { state } = await import('/js/state.js');
        return [state.selectedCollectionId, state.expandedCollectionId];
      }), [null, null], 'floor replacement clears runtime collection state');
      assert.deepEqual(errors, []);
      console.log(`Device layers ${viewport.width}x${viewport.height}: shared labels, edit selection, mixed group and independent layer move passed`);
    } finally { await context.close(); }
  }
}
