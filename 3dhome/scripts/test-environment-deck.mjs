import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';

test('环境预览：未指定分类的地暖和壁挂空调归到环境，空楼层保留可收起的设备栏', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const populated of [true, false]) {
    const ctx = await newSQLiteContext(browser, {
      viewport: { width: 1366, height: 850 }, hasTouch: true, reducedMotion: 'reduce',
    });
    try {
      seedSQLite(ctx, {
        version: 5, revision: 1, activeFloorId: 'f', floors: [{
          id: 'f', name: '1F', floorBounds: { minX: -5, maxX: 5, minZ: -4, maxZ: 4 },
          devices: populated ? [{ id: 'heat', type: 'climate', name: '客厅地暖', x: -2, y: 1, z: 1,
            on: true, temperature: 23, hvacMode: 'heat' }] : [],
          furniture: populated ? [{ id: 'ac', type: 'wallAc', name: '壁挂空调', x: 2, y: 0, z: -2, rotY: 0 }] : [],
        }],
      });
      const page = await ctx.newPage();
      page.setDefaultTimeout(6000);
      await page.goto('/');
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      const select = async mode => {
        const tab = '#mode-tabs [data-mode="' + mode + '"]';
        await page.locator(tab).click();
        await page.locator(tab + '[aria-pressed=true]').waitFor();
      };
      await select('env');
      await page.locator('#room-deck').waitFor();
      const handle = page.locator('#room-deck-handle');
      if (!populated) {
        await page.locator('#room-deck .room-deck-empty').filter({ hasText: '本层暂无环境设备' }).waitFor();
        await handle.click();
        await page.locator('#room-deck').waitFor({ state: 'hidden' });
        assert.equal(await handle.getAttribute('aria-expanded'), 'false');
        continue;
      }
      const count = mode => page.locator('#mode-tabs [data-mode="' + mode + '"] .ui-mode-count').textContent();
      assert.equal(await count('env'), '2');
      const tiles = page.locator('#room-deck .room-tile:visible');
      assert.equal(await tiles.count(), 2);
      assert.match(await page.locator('.room-tile.lit[data-device="heat"]').innerText(), /制热 23°C/);
      const dialog = page.locator('#device-card-dialog');
      for (const [id, name, panel] of [['heat', '客厅地暖', 'panel'], ['model:ac', '壁挂空调', 'furniture-control']]) {
        await page.locator('#labels .device-label[data-id="' + id + '"]').waitFor();
        await page.locator('#room-deck .room-tile[data-device="' + id + '"]').click();
        await dialog.waitFor();
        assert.equal((await page.locator('#' + panel + '-title').textContent()).trim(), name);
        const detail = page.locator(id === 'heat' ? '#control-panel' : '#furniture-control-panel');
        assert.equal(await detail.getAttribute('data-card-kind'), id === 'heat' ? 'thermostat' : 'climate');
        assert.equal(await detail.locator('.ac-air').count(), id === 'heat' ? 0 : 1);
        await page.locator('#' + panel + '-close').click();
        await dialog.waitFor({ state: 'hidden' });
      }
      await select('devices');
      assert.equal(await count('devices'), '0');
      await page.locator('#room-deck').waitFor({ state: 'hidden' });
      await page.locator('#labels .device-label:visible').first().waitFor({ state: 'hidden' });
      assert.equal(await tiles.count(), 0);
      assert.equal(await page.locator('#labels .device-label:visible').count(), 0);
      await select('env');
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator('#room-deck-handle[aria-haspopup=dialog]').tap();
      const narrowTiles = page.locator('#room-deck-dialog .room-tile:visible');
      await narrowTiles.first().waitFor();
      assert.equal(await narrowTiles.count(), 2);
      await page.locator('#room-deck-close').tap();
    } finally {
      await ctx.close();
    }
  }
});

test('在电器中搜索地暖，添加恒温器并手动改分类后保存、重载', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const ctx = await newSQLiteContext(browser, { viewport: { width: 1366, height: 850 }, reducedMotion: 'reduce' });
  try {
    seedSQLite(ctx, { version: 5, revision: 1, activeFloorId: 'f', floors: [{ id: 'f', name: '一层' }] });
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    await page.goto('/');
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    await page.click('#btn-edit-toggle');
    await page.click('#editor-workspaces [data-workspace=appliances]');
    await page.fill('#furniture-search', '地暖');
    await page.click('[data-device-type=climate] .device-keyboard-place');
    await page.click('#control-panel .property-advanced summary');
    assert.equal(await page.inputValue('#device-type'), 'climate');
    assert.equal(await page.inputValue('#device-layer'), 'env');
    await page.selectOption('#device-layer', 'devices');
    const saved = page.waitForResponse(res => res.url().endsWith('/api/layout') && res.request().method() === 'PUT');
    await page.click('#btn-save');
    assert.ok((await saved).ok());
    await page.reload();
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    await page.click('#mode-tabs [data-mode=devices]');
    await page.locator('#room-deck .room-tile').filter({ hasText: '恒温器' }).waitFor();
    assert.equal(await page.locator('#mode-tabs [data-mode=env] .ui-mode-count').textContent(), '0');
  } finally {
    await ctx.close();
  }
});
