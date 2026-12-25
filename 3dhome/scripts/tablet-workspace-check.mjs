import assert from 'node:assert/strict';
import { clickEditor, fillEditor } from './editor-ui-helpers.mjs';

export async function tabletWorkspaceFlow(browser, baseUrl) {
  for (const viewport of [{ width: 768, height: 1024 }, { width: 1024, height: 768 }, { width: 1280, height: 800 }, { width: 1440, height: 900 }]) {
    const touch = viewport.width !== 1440;
    const context = await browser.newContext({ viewport, hasTouch: touch });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const tap = selector => touch ? page.locator(selector).tap() : page.locator(selector).click();
    try {
      await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      await tap('#btn-edit-toggle');
      const navigation = await page.locator('#editor-workspaces button').evaluateAll(nodes => nodes.filter(el => el.checkVisibility()).map(el => el.dataset.workspace || el.id));
      assert.deepEqual(navigation.slice(0, 4), ['layout', 'btn-ai-modeling', 'furnish', 'appliances']);
      for (const id of ['btn-undo', 'btn-redo', 'btn-save', 'btn-edit-toggle']) {
        const box = await page.locator('#' + id).boundingBox();
        assert.ok(box && box.height >= 44 && box.y >= 0 && box.y + box.height <= 60 && box.x + box.width <= viewport.width, id + ' remains in the header');
      }
      await tap('[data-workspace="appliances"]');
      await page.locator('#furniture-search').fill('风扇');
      assert.equal(await page.locator('#catalog-panel [data-catalog-group]:visible').count(), 1);
      const fans = page.locator('#catalog-panel .catalog-tiles .catalog-item:visible');
      assert.ok(await fans.count() > 0, 'search exposes matching models directly');
      await page.waitForFunction(() => document.querySelector('[data-catalog-group=fan] img')?.naturalWidth > 0);
      await fans.first().waitFor({ state: 'visible' });
      await page.waitForFunction(() => {
        const images = [...document.querySelectorAll('#catalog-panel .catalog-tiles .catalog-item img')].filter(img => img.checkVisibility());
        return images.length && images.every(img => img.complete && img.naturalWidth > 0);
      });
      if (touch) await fans.first().tap(); else await fans.first().click();
      await page.locator('#edit-panel').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#edit-panel :is(#ep-x, #ep-y, #ep-z, #ep-sx, #ep-sy, #ep-sz, .property-advanced)').count(), 0);
      assert.ok(await page.locator('#ep-rot').isVisible(), 'model rotation remains editable');
      assert.equal(await page.evaluate(async () => (await import('/js/state.js')).state.currentTool), 'select');
      assert.equal(await page.locator('#editor-library').isVisible(), false, 'adding closes the catalog');
      assert.equal(await page.locator('#selection-actions [data-action="properties"]').isVisible(), false, 'properties are automatic');
      const surface = await page.locator('#panel-dock').boundingBox();
      assert.equal(Math.round(surface.width), viewport.width < 1024 ? 280 : viewport.width < 1280 ? 300 : 336);
      await tap('#editor-inspector-toggle');
      await page.locator('#edit-panel').waitFor({ state: 'hidden' });
      assert.equal(await page.locator('#edit-panel').isVisible(), false);
      await tap('#editor-inspector-toggle');
      await page.locator('#edit-panel').waitFor({ state: 'visible' });
      await page.locator('#ep-name').fill('保留的输入草稿');
      if (viewport.width === 768) {
        const selected = await page.evaluate(async () => (await import('/js/state.js')).state.selected.userData.id);
        await page.setViewportSize({ width: 1024, height: 768 });
        assert.equal(await page.locator('#ep-name').inputValue(), '保留的输入草稿');
        assert.equal(Math.round((await page.locator('#panel-dock').boundingBox()).width), 300);
        assert.equal(await page.evaluate(async () => (await import('/js/state.js')).state.selected.userData.id), selected);
        await page.setViewportSize(viewport);
      }
      await page.locator('#ep-name').press('Tab');
      await tap('[data-workspace="lighting"]');
      await tap('#device-catalog-list .device-catalog-item[data-model-id="none"] .device-keyboard-place');
      await page.locator('#control-panel').waitFor({ state: 'visible' });
      await tap('#control-panel .property-advanced summary');
      assert.equal(await page.locator('#control-panel :is(#dev-x, #dev-z, [id^="device-scale-"])').count(), 0);
      assert.ok(await page.locator('#device-layer').isVisible(), 'preview category remains available');
      await tap('#control-panel .property-advanced summary');
      await page.evaluate(async () => {
        const { ha } = await import('/js/devices-panel.js');
        const { state } = await import('/js/state.js');
        window.tabletUiState = state; window.tabletCalls = [];
        ha.callService = async (...args) => window.tabletCalls.push(args);
        ha.states.set('light.ui_fixture', { entity_id: 'light.ui_fixture', state: 'on', attributes: { friendly_name: '远端灯光', brightness: 100, supported_color_modes: ['brightness'] } });
        ha.ready = true; ha._setStatus('connected');
        state.devices.find(dev => dev.id === state.selectedDeviceId).entityId = 'light.ui_fixture';
      });
      await page.locator('#device-name').fill('未提交的名字');
      const emit = () => page.evaluate(async () => {
        const { ha } = await import('/js/devices-panel.js');
        const remote = { ...ha.getState('light.ui_fixture'), state: 'on', attributes: { ...ha.getState('light.ui_fixture').attributes, friendly_name: 'HA 实时更新', brightness: 200 } };
        ha.states.set(remote.entity_id, remote);
        for (const listener of ha.listeners) listener(remote.entity_id, remote);
      });
      await emit();
      assert.equal(await page.locator('#device-name').inputValue(), '未提交的名字');
      assert.equal(await page.locator('#device-name').evaluate(el => document.activeElement === el), true);
      await page.locator('#device-name').press('Tab');
      await fillEditor(page, '#dev-y', '');
      await page.locator('#dev-y').press('Tab');
      assert.equal(await page.locator('#dev-y-error').isVisible(), true);
      await emit();
      assert.equal(await page.locator('#dev-y').inputValue(), '', 'invalid height draft survives state events');
      await tap('#dev-y-error button');
      assert.notEqual(await page.locator('#dev-y').inputValue(), '');
      const prohibited = await page.evaluate(async () => {
        const panel = await import('/js/devices-panel.js');
        const { state } = await import('/js/state.js');
        const { entities } = await import('/js/scene.js');
        const object = [...entities.values()].find(obj => obj.userData.type === 'fanWhite');
        const opened = (await import('/js/furniture-controls.js')).openFurnitureControls(object);
        panel.controlDevice(state.selectedDeviceId, { on: false });
        await (await import('/js/scenes.js')).applySceneMode('reading');
        return { opened, calls: window.tabletCalls.length, edit: state.editMode };
      });
      assert.deepEqual(prohibited, { opened: false, calls: 0, edit: true });
      await tap('#btn-settings');
      await page.locator('#editor-settings-dialog').waitFor({ state: 'visible' });
      if (viewport.width === 768) {
        await page.locator('#ha-url').focus();
        await page.evaluate(() => {
          Object.defineProperty(window.visualViewport, 'height', { configurable: true, value: 500 });
          Object.defineProperty(window.visualViewport, 'offsetTop', { configurable: true, value: 24 });
          window.visualViewport.dispatchEvent(new Event('resize'));
        });
        await page.waitForFunction(() => { const r = document.getElementById('btn-ha-save').getBoundingClientRect(); return r.y >= 24 && r.bottom <= 524; });
        await page.evaluate(() => { delete window.visualViewport.height; delete window.visualViewport.offsetTop; window.visualViewport.dispatchEvent(new Event('resize')); });
      }
      await page.route('**/api/settings', route => route.fulfill({ status: 503, body: '{}' }));
      await tap('#btn-ha-save');
      await page.waitForFunction(() => document.getElementById('ha-save-feedback').textContent === '保存失败，可重试');
      assert.equal(await page.locator('#btn-ha-save').isEnabled(), true);
      await page.unroute('**/api/settings');
      await page.route('**/api/settings', route => route.fulfill({ json: { ok: true } }));
      await tap('#btn-ha-save');
      await page.waitForFunction(() => document.getElementById('ha-save-feedback').textContent === '已保存到服务端');
      await tap('#settings-close');
      await page.locator('#editor-settings-dialog').waitFor({ state: 'hidden' });
      await tap('#editor-floor-menu summary');
      assert.equal(await page.locator('#btn-new-floor').isVisible(), true);
      await tap('#editor-floor-menu summary');
      const pending = page.waitForEvent('download');
      await clickEditor(page, '#btn-layout-export');
      const download = await pending, stream = await download.createReadStream(), chunks = [];
      for await (const chunk of stream) chunks.push(chunk);
      const exported = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      assert.equal(exported.version, 5);
      assert.ok(!('editorWorkspace' in exported) && !('aiSettings' in exported));
      if (viewport.width === 768) {
        await tap('[data-workspace="layout"]');
        await tap('[data-tool="zone"]');
        const start = await page.evaluate(async () => {
          const { state } = await import('/js/state.js');
          const area = (await import('/js/placement-space.js')).visibleEditingRect();
          return { count: state.zones.length, x: area.left + 60, y: area.top + 170 };
        });
        for (const [dx, dy] of [[0, 0], [110, 0], [110, 110]]) await page.touchscreen.tap(start.x + dx, start.y + dy);
        await tap('[data-draw-action="back"]');
        assert.equal(await page.locator('[data-draw-action="close"]').isDisabled(), true);
        await page.touchscreen.tap(start.x + 110, start.y + 110);
        await tap('[data-draw-action="close"]');
        assert.equal(await page.evaluate(() => window.tabletUiState.zones.length), start.count + 1);
        await tap('#btn-undo');
        assert.equal(await page.evaluate(() => window.tabletUiState.zones.length), start.count);
        await tap('#btn-redo');
        assert.equal(await page.evaluate(() => window.tabletUiState.zones.length), start.count + 1);
      }
      assert.deepEqual(errors, []);
      console.log('Current workbench ' + viewport.width + 'x' + viewport.height + ': navigation, automatic properties, drafts, HA isolation, responsive settings, export and history passed');
    } finally { await context.close(); }
  }
}
