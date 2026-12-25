import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';

const light = { type: 'light', layerId: 'lighting', y: 1.1 };
const floor = {
  id: 'floor', name: '一层', floorHeight: 2.8, floorBounds: { minX: -5, maxX: 5, minZ: -4, maxZ: 4 },
  deviceCollections: [{ id: 'pair', name: '餐厅灯组', layerId: 'lighting', x: 1.2, y: 1.2, z: -.6 }],
  devices: [
    { ...light, id: 'desk', name: '书桌灯', x: -1.5, z: .7 },
    { ...light, id: 'strip', name: '灯带', x: -.3, z: 1.4, label: { visible: false } },
    { ...light, id: 'left', name: '左灯', x: .5, z: -.6, collectionId: 'pair' },
    { ...light, id: 'right', name: '右灯', x: 1.9, z: -.6, collectionId: 'pair' },
  ],
};

// Compare rendered lines with independently projected positions, including an uncommitted drag.
async function checkLine(line, vertical) {
  await line.waitFor();
  const result = await line.evaluate(async (el, vertical) => {
    const { Vector3 } = await import('three');
    const { camera, wrap } = await import('/js/scene.js');
    const { state } = await import('/js/state.js');
    const { LABEL_GROUND } = await import('/js/label-placement.js');
    const { getDeviceDragPreview } = await import('/js/device-drag.js');
    // Selecting a member may recreate guides while the modules load.
    if (!el.isConnected) {
      const target = el.id === 'light-drop-guide' ? '#light-drop-guide' : el.dataset.labelId ? '.label-guide' : '.device-label-leader';
      const key = el.dataset.labelId ? 'data-label-id' : 'data-id';
      el = document.querySelector(target + '[' + key + '="' + CSS.escape(el.dataset.id || el.dataset.labelId) + '"]');
    }
    const id = el.dataset.id || el.dataset.labelId, device = state.devices.find(d => d.id === id);
    const { x, z } = getDeviceDragPreview({ kind: 'device', id }) || device;
    const rect = wrap.getBoundingClientRect();
    const startX = parseFloat(el.style.left), startY = parseFloat(el.style.top);
    const delta = new DOMMatrix(getComputedStyle(el).transform).transformPoint({ x: parseFloat(el.style.width) });
    const distance = (u, v, height) => {
      const p = new Vector3(x, height, z).project(camera);
      return Math.hypot(u - (1 + p.x) * rect.width / 2, v - (1 - p.y) * rect.height / 2);
    };
    const end = distance(startX + delta.x, startY + delta.y, vertical ? LABEL_GROUND : device.y);
    return { id, startX, startY, dx: delta.x, dy: delta.y, x, z, height: device.y,
      error: vertical ? Math.max(end, distance(startX, startY, device.y)) : end };
  }, vertical);
  assert.ok(result.error < 1, 'line misses the projected lamp or floor: ' + JSON.stringify(result));
}

test('3D 灯具：点选灯泡后拖动、按需落点与合集灯位引线', async t => {
  const output = await mkdtemp(join(tmpdir(), '3dhome-light-editor-'));
  t.diagnostic('Light editor screenshots: ' + output);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const [width, height, touch] of [[1440, 900, false], [1024, 768, true]]) {
    await t.test(width + '×' + height + (touch ? ' touch' : ' mouse'), async t => {
      const context = await newSQLiteContext(browser, { viewport: { width, height }, hasTouch: touch, reducedMotion: 'reduce' });
      t.after(() => context.close());
      seedSQLite(context, { version: 5, activeFloorId: floor.id, floors: [floor] });
      const page = await context.newPage(), errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.setDefaultTimeout(7000);
      const press = selector => touch ? page.locator(selector).tap() : page.locator(selector).click();
      const shot = name => page.screenshot({ path: join(output, width + '-' + name + '.png') });
      const visibleMarkers = () => page.locator('.device-placeholder:visible').evaluateAll(els => els.map(el => el.dataset.id).sort());
      const guide = page.locator('#light-drop-guide[data-id=desk]');
      const stem = page.locator('#labels .label-guide[data-label-id=desk]');
      const icon = page.locator('#labels .device-label[data-id=desk] .editor-label-face svg');
      const iconCenter = async () => {
        const b = await icon.boundingBox();
        return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
      };
      await page.goto('/');
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      await press('#btn-edit-toggle');
      await icon.waitFor();
      assert.ok(await page.isChecked('#editor-layer-menu [data-layer=labels][data-setting=locked]'));
      assert.deepEqual(await visibleMarkers(), ['strip'], 'no second set of ground icons, even for a folded collection');
      assert.ok(await page.isVisible('.device-placeholder.light-dot[data-id=strip]'));
      assert.ok(await page.isHidden('#light-drop-guide'));
      await shot('idle');

      await press('.device-placeholder.light-dot[data-id=strip]');
      await checkLine(page.locator('#light-drop-guide[data-id=strip]'), true);
      await page.keyboard.press('Escape');
      await page.locator('#light-drop-guide').waitFor({ state: 'detached' });

      const point = await iconCenter();
      if (touch) await page.touchscreen.tap(point.x, point.y);
      else await page.mouse.click(point.x, point.y);
      await checkLine(guide, true);
      await checkLine(stem, false);
      await shot('selected');
      const start = await iconCenter(), end = { x: start.x + 48, y: start.y + 23 };
      const cdp = touch && await context.newCDPSession(page);
      const finger = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
      if (touch) {
        await finger('touchStart', start);
        await finger('touchMove', end);
      } else {
        await page.mouse.move(start.x, start.y);
        await page.mouse.down();
        await page.mouse.move(end.x, end.y, { steps: 5 });
      }
      await page.waitForFunction(async () => !!(await import('/js/device-drag.js')).getDeviceDragPreview({ kind: 'device', id: 'desk' }));
      await checkLine(guide, true);
      await checkLine(stem, false);
      if (touch) await finger('touchEnd');
      else await page.mouse.up();
      const moved = await page.evaluate(async () => (await import('/js/state.js')).state.devices.find(d => d.id === 'desk'));
      assert.ok(Math.hypot(moved.x - floor.devices[0].x, moved.z - floor.devices[0].z) > .1);
      assert.equal(moved.y, light.y, 'moving the upper handle preserves installation height');

      await press('#labels .cluster[data-id=pair]');
      await page.locator('#labels .cluster[data-id=pair][aria-expanded=true]').waitFor();
      await page.locator('#light-drop-guide').waitFor({ state: 'hidden' });
      // Let the canvas reproject after the inspector switches to the collection.
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      for (const id of ['left', 'right']) await checkLine(page.locator('#labels .device-label-leader[data-id=' + id + ']'), false);
      assert.deepEqual(await visibleMarkers(), []);
      await shot('expanded');
      await press('#labels .cluster[data-id=pair]');
      await press('#btn-view-plan');
      await page.waitForFunction(async () => {
        const { state } = await import('/js/state.js');
        return state.viewMode === 'plan' && !state.viewTweening;
      });
      assert.deepEqual(await visibleMarkers(), ['desk', 'left', 'right', 'strip']);
      assert.equal(await page.locator('.light-dot:visible, #light-drop-guide:visible').count(), 0);
      await press('#labels .cluster[data-id=pair]');
      await press('#btn-view-3d');
      const member = '#labels .light-handle[data-id=left] .editor-label-face svg';
      await press(member);
      await checkLine(page.locator('#light-drop-guide[data-id=left]'), true);
      assert.ok(await page.isVisible(member), 'the selected member can still be moved after the collection closes');
      await page.keyboard.press('Escape');
      await page.locator('#light-drop-guide').waitFor({ state: 'detached' });
      assert.ok(await page.isHidden(member), 'deselecting restores the collapsed group');
      assert.deepEqual(errors, []);
    });
  }
});
