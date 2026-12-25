import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';

test('grouped editor catalogs: browse, choose a model, undo and reload', async t => {
  const output = await mkdtemp(join(tmpdir(), '3dhome-catalog-groups-'));
  console.log('Catalog screenshots: ' + output);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const [width, height, hasTouch] of [[1440, 900, false], [1280, 720, false], [1024, 768, true], [768, 1024, true]]) {
    await t.test(`${width}x${height}`, async t => {
      const context = await newSQLiteContext(browser, { viewport: { width, height }, hasTouch, reducedMotion: 'reduce' });
      t.after(() => context.close());
      seedSQLite(context, { version: 5, activeFloorId: 'catalog', idSeq: 1, floors: [{
        id: 'catalog', name: '模型测试', floorBounds: { minX: -4, maxX: 4, minZ: -3, maxZ: 3 },
        walls: [], doors: [], windows: [], furniture: [], devices: [], deviceCollections: [], zones: [],
      }] });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      page.setDefaultTimeout(10000);
      const ready = () => page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      const press = locator => hasTouch ? locator.tap() : locator.click();
      const click = selector => press(page.locator(selector));
      const shot = name => page.screenshot({ path: join(output, `${width}x${height}-${name}.png`) });
      const floor = () => page.evaluate(async () => {
        const { furniture, devices } = (await import('/js/floors.js')).captureCurrentFloorData();
        return { furniture: furniture.map(({ id, type, scale }) => ({ id, type, scale })), devices: devices.map(({ id, modelId, scale }) => ({ id, modelId, scale })) };
      });
      const thumbnails = selector => page.waitForFunction(selector => {
        const images = [...document.querySelectorAll(selector)];
        return images.length > 0 && images.every(img => img.checkVisibility() && img.complete && img.naturalWidth > 0);
      }, selector);
      const open = async (workspace, panel, group) => {
        await click(`#editor-workspaces [data-workspace=${workspace}]`);
        const button = page.locator(`${panel} [data-catalog-group=${group}]`);
        await button.waitFor({ state: 'visible' });
        assert.equal(await page.locator(panel + ' select').count(), 0, workspace);
        assert.equal(await page.locator(panel + ' .catalog-models:visible').count(), 0);
        return button;
      };
      const verifyGroup = async group => {
        const rail = await page.locator('#edit-toolbar').boundingBox();
        const library = await page.locator('#editor-library').boundingBox();
        assert.equal(rail.width, 72);
        assert.equal(library.width, width >= 1280 ? 336 : width >= 1024 ? 300 : 280);
        assert.equal(library.x, width - library.width);
        if (width === 1440) assert.equal(library.x - rail.width, 1032);
        assert.ok(await page.locator('#panel-dock').evaluate(el => el.inert));
        const first = group.locator('.catalog-tiles > *').first();
        await first.scrollIntoViewIfNeeded();
        await first.locator('img, .device-model-thumbnail svg').first().waitFor({ state: 'visible' });
        assert.match(await first.getAttribute('aria-label'), /基础白模/);
        for (const action of await first.locator('.device-keyboard-place, .device-drag-handle').all()) {
          assert.ok(await action.evaluate(el => {
            const r = el.getBoundingClientRect();
            return !el.disabled && r.width >= 44 && r.height >= 44 &&
              el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
          }), 'device actions must have unobstructed touch targets');
        }
      };

      await page.goto('/');
      await ready();
      await click('#btn-edit-toggle');
      const empty = await floor();
      for (const [workspace, panel, group] of [['appliances', '#catalog-panel', 'fan'], ['lighting', '#device-catalog-panel', 'ceiling-light']]) {
        await verifyGroup(await open(workspace, panel, group));
        await shot(workspace);
        assert.deepEqual(await floor(), empty, workspace + ' browsing must not place an object');
      }

      const sofa = await open('furnish', '#catalog-panel', 'sofa');
      await verifyGroup(sofa);
      await thumbnails('#catalog-grid [data-catalog-group=sofa] img');
      assert.equal(await sofa.locator('.catalog-item').count(), 5);
      assert.ok(await page.locator('#catalog-grid img:not([src])').count() > 0, 'defer off-screen thumbnails');
      const tiles = await sofa.locator('.catalog-item').evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().top));
      assert.equal(tiles.filter(y => y === tiles[0]).length, width >= 1024 ? 3 : 2);
      const whiteSofa = sofa.locator('.catalog-item').first();
      assert.equal(await whiteSofa.getAttribute('data-furniture-type'), 'sofaWhite');
      await shot('sofas');
      assert.deepEqual(await floor(), empty);
      if (!hasTouch) {
        const b = await whiteSofa.boundingBox();
        await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
        await page.mouse.down();
        await page.mouse.move(820, 460, { steps: 10 });
        await page.mouse.up();
        await page.locator('#edit-panel').waitFor({ state: 'visible' });
        const dragged = (await floor()).furniture;
        assert.deepEqual(dragged.map(item => item.type), ['sofaWhite'], 'drag and synthetic click add exactly once');
        assert.deepEqual(dragged[0].scale, { x: 1, y: 1, z: 1 }, 'drag preserves the default size');
        await click('#btn-undo');
        assert.deepEqual(await floor(), empty);
        await open('furnish', '#catalog-panel', 'sofa');
      }
      for (const retired of ['小户型', '双人直排']) {
        await page.locator('#furniture-search').fill(retired);
        assert.equal(await page.locator('#catalog-panel [data-catalog-group]').count(), 0, retired);
      }
      await page.locator('#furniture-search').fill('转角');
      const corner = page.locator('#catalog-panel .catalog-match');
      assert.equal(await corner.getAttribute('data-furniture-type'), 'cornerSofaWhite');
      await thumbnails('#catalog-panel img');
      assert.equal(await sofa.locator('img').getAttribute('src'), await corner.locator('img').getAttribute('src'));
      await shot('corner');
      await page.locator('#furniture-search').fill('茶桌椅');

      const tea = page.locator('#catalog-panel [data-furniture-type=teaSetWhite]');
      await tea.focus();
      assert.match(await page.locator('#catalog-panel .catalog-detail').innerText(), /茶桌椅/);
      assert.ok(await tea.evaluate(item => {
        const row = item.getBoundingClientRect(), list = item.parentElement.getBoundingClientRect();
        return item === document.activeElement && row.top >= list.top - 1 && row.bottom <= list.bottom + 1;
      }), 'a match at the end of a long list is visible and keyboard-ready');
      await page.locator('#furniture-search').fill('基础白模沙发');
      assert.equal(await page.locator('#catalog-panel [data-catalog-group]:visible').count(), 1);
      assert.equal(await page.locator('#catalog-panel .catalog-match').getAttribute('data-furniture-type'), 'sofaWhite');
      await shot('search');
      await press(whiteSofa);
      await page.locator('#edit-panel').waitFor({ state: 'visible' });
      const placed = await floor();
      assert.deepEqual(placed.furniture.map(item => item.type), ['sofaWhite']);
      assert.equal((await page.locator('#panel-dock').boundingBox()).width, width >= 1280 ? 336 : width >= 1024 ? 300 : 280);
      await click('#selection-action-add');
      await whiteSofa.waitFor();
      assert.equal(await page.inputValue('#furniture-search'), '基础白模沙发');
      await click('#catalog-panel .panel-header .icon-btn:visible');
      await page.locator('#edit-panel').waitFor();
      for (const [action, count] of [['undo', 0], ['redo', 1]]) {
        await click('#btn-' + action);
        await page.waitForFunction(async n => (await import('/js/floors.js')).captureCurrentFloorData().furniture.length === n, count);
        assert.deepEqual((await floor()).furniture, count ? placed.furniture : []);
      }

      await verifyGroup(await open('sensors', '#device-catalog-panel', 'temperature-sensor'));
      const sensor = page.locator('#device-catalog-panel [data-catalog-group=temperature-sensor] .device-catalog-item');
      assert.equal(await sensor.getAttribute('data-model-id'), 'temperature-sensor-white');
      assert.deepEqual((await floor()).devices, []);
      await shot('sensors');
      await press(sensor.locator('.device-keyboard-place'));
      await page.locator('#device-name').waitFor({ state: 'visible' });
      const { devices } = await floor();
      assert.deepEqual(devices.map(item => item.modelId), ['temperature-sensor-white']);
      assert.deepEqual(devices[0].scale, { x: 1, y: 1, z: 1 });
      await Promise.all([
        page.waitForResponse(r => r.url().endsWith('/api/layout') && r.request().method() === 'PUT' && r.ok()),
        click('#btn-save'),
      ]);
      await page.reload();
      await ready();
      assert.deepEqual(await floor(), { furniture: placed.furniture, devices });
      assert.deepEqual(errors, []);
    });
  }
});
