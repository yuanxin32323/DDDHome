import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';

const floor = {
  id: 'test', name: '一层', floorHeight: 2.4, floorBounds: { minX: -4, maxX: 4, minZ: -3, maxZ: 3 },
  // A taller partition puts the label itself, not just the device mesh, over selectable geometry.
  walls: [{ id: 'partition', x1: -4, z1: 0, x2: 4, z2: 0, thickness: .2, height: 3.8 }],
  devices: [
    { id: 'sensor', name: '墙面温度计', type: 'sensor', modelId: 'temperature-sensor', layerId: 'env', x: 0, y: 1.4, z: .12 },
    { id: 'lamp', name: '阅读灯', type: 'light', layerId: 'lighting', x: 1.8, y: 1.2, z: -.5 },
    { id: 'behind', name: '吸顶灯', type: 'light', layerId: 'lighting', x: 1.8, y: 2.4, z: -.5,
      modelId: 'ceiling-light-white', label: { visible: false } },
  ],
};

test('编辑标签：整张标签优先于墙、设备和选中框，平面名称可点，冻结与绘制不抢事件', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const touch of [false, true]) {
    await t.test(touch ? 'tablet touch' : 'desktop mouse', async t => {
      const viewport = touch ? { width: 1024, height: 768 } : { width: 1440, height: 900 };
      const context = await newSQLiteContext(browser, { viewport, hasTouch: touch, reducedMotion: 'reduce' });
      t.after(() => context.close());
      seedSQLite(context, { version: 5, activeFloorId: floor.id, floors: [floor] });
      const page = await context.newPage(), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      page.setDefaultTimeout(7000);
      const press = selector => touch ? page.locator(selector).tap() : page.locator(selector).click();
      const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const point = async (selector, padding = false) => {
        const element = page.locator(selector);
        await element.waitFor();
        const r = await element.boundingBox();
        return { x: Math.round(r.x + (padding ? r.width - 4 : r.width / 2)), y: Math.round(r.y + r.height / 2) };
      };
      const tap = async ({ x, y }) => {
        if (touch) await page.touchscreen.tap(x, y);
        else await page.mouse.click(x, y);
        await settle();
        return page.evaluate(async () => (await import('/js/state.js')).state.selectedDeviceId || null);
      };
      const sensor = '#labels .device-label[data-id=sensor]';
      // The two lights deliberately share one plan footprint. Check the
      // sensor, whose plan caption has space on both viewport sizes.
      const plan = '.plan-device-name[data-id=sensor]';
      await page.goto('/');
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      await press('#btn-edit-toggle');
      await page.locator(sensor).waitFor();
      assert.ok(await page.isChecked('#editor-layer-menu [data-layer=labels][data-setting=locked]'));
      await page.evaluate(async () => {
        const { selectEntity } = await import('/js/editor.js');
        const { entities } = await import('/js/scene.js');
        selectEntity(entities.get('partition'), { properties: false });
      });
      await page.locator('#selection-frame[data-entity-id=partition] .selection-frame-box').waitFor();
      await settle();
      const name = await point(sensor + ' .name');
      const overlapAt = (position, id) => page.evaluate(async ({ x, y, id }) => {
        const { Raycaster } = await import('three');
        const { camera, canvas, entities } = await import('/js/scene.js');
        const rect = canvas.getBoundingClientRect(), ray = new Raycaster();
        ray.setFromCamera({ x: (x - rect.left) / rect.width * 2 - 1, y: 1 - (y - rect.top) / rect.height * 2 }, camera);
        const frame = document.querySelector('.selection-frame-box').getBoundingClientRect();
        return {
          hit: ray.intersectObject(entities.get(id), true).length > 0,
          frame: x > frame.left && x < frame.right && y > frame.top && y < frame.bottom,
          top: document.elementFromPoint(x, y)?.closest('.device-label')?.dataset.id,
        };
      }, { ...position, id });
      assert.deepEqual(await overlapAt(name, 'partition'), { hit: true, frame: true, top: 'sensor' });
      assert.equal(await tap(name), 'sensor', 'a tap on the name must not reselect the wall');

      await press('#editor-layers-toggle');
      await press('#editor-label-toggle');
      await press('#editor-layer-menu .canvas-layer-heading button');
      assert.equal(await tap(await point('#labels .device-label[data-id=lamp] .value')), 'lamp', 'status');
      assert.equal(await tap(await point(sensor + ' .editor-label-face', true)), 'sensor', 'right-hand padding');
      await page.keyboard.press('Escape');
      await settle();
      const lamp = await point('#labels .device-label[data-id=lamp]');
      const overlap = await overlapAt(lamp, 'behind');
      assert.ok(overlap.hit && overlap.top === 'lamp', 'another physical device is directly under the label');
      assert.equal(await tap(lamp), 'lamp', 'a tap selects the labeled lamp, not the ceiling light beneath it');

      await page.evaluate(async () => (await import('/js/canvas-layers.js')).setKindFrozen('device', true));
      await settle();
      assert.equal(await tap(await point(sensor + ' .name')), null, 'frozen device cannot be selected');
      await page.evaluate(async () => {
        (await import('/js/editor.js')).deselect();
        (await import('/js/canvas-layers.js')).setKindFrozen('device', false);
      });
      await press('#btn-view-plan');
      await page.waitForFunction(async () => {
        const { state } = await import('/js/state.js');
        return state.viewMode === 'plan' && !state.viewTweening;
      });
      const planPoint = await point(plan);
      assert.equal(await tap(planPoint), 'sensor', 'plan name');
      await page.evaluate(async () => (await import('/js/editor.js')).setTool('wall'));
      await settle();
      assert.ok(await page.locator(plan).isHidden(), 'drawing hides the caption and its hit area');
      assert.equal(await tap(planPoint), null, 'a plan name must not select while drawing');
      assert.equal(await page.evaluate(async () => (await import('/js/state.js')).state.currentTool), 'wall');
      assert.deepEqual(errors, []);
    });
  }
});
