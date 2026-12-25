import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';

function layout() {
  const light = { type: 'light', layerId: 'lighting', y: 2.4, room: '客厅' };
  return { version: 5, activeFloorId: 'sample', floors: [{
    id: 'sample', name: '一层', floorBounds: { minX: -4, maxX: 4, minZ: -3, maxZ: 3 },
    walls: [{ id: 'north', x1: -4, z1: -3, x2: 4, z2: -3 },
      { id: 'west', x1: -4, z1: -3, x2: -4, z2: 3 },
      { id: 'east', x1: 4, z1: -3, x2: 4, z2: 3 }],
    devices: [
      { ...light, id: 'pendant', name: '餐桌吊灯', modelId: 'pendant-light-white', x: -1.6, z: -.8 },
      { ...light, id: 'strip', name: '餐边柜灯带', label: { visible: false }, x: .8, z: -.8 },
      { ...light, id: 'desk', name: '沙发台灯', x: -.5, z: 1.4 },
      { id: 'temp', name: '温湿度', type: 'sensor', layerId: 'env', x: -.4, y: 1.4, z: -.8 },
    ], deviceCollections: [],
  }] };
}

const pin = id => '#collection-canvas .collection-pin[data-id=' + id + ']';
const checkbox = id => '#collection-member-editor label[data-id=' + id + '] input';
async function center(page, selector) {
  return page.locator(selector).evaluate(el => {
    const b = el.getBoundingClientRect();
    const x = Math.round(b.left + b.width / 2), y = Math.round(b.top + b.height / 2);
    if (!el.contains(document.elementFromPoint(x, y))) throw new Error(el.dataset.id + ' is covered');
    return { x, y };
  });
}

test('collection draft: canvas, list and box selection share one undoable edit', async t => {
  const output = await mkdtemp(join(tmpdir(), '3dhome-collection-canvas-'));
  t.diagnostic('Canvas screenshots: ' + output);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const [width, height, touch] of [[1440, 900, false], [1024, 768, true], [768, 1024, true]]) {
    await t.test(width + 'x' + height + (touch ? ' touch' : ' mouse'), async t => {
      const context = await newSQLiteContext(browser, { viewport: { width, height }, hasTouch: touch, reducedMotion: 'reduce' });
      t.after(() => context.close());
      seedSQLite(context, layout());
      const page = await context.newPage(), errors = [];
      page.on('pageerror', error => { errors.push(error.message); t.diagnostic(error.stack); });
      await page.goto('/');
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      page.setDefaultTimeout(8000);
      await page.evaluate(async () => {
        const { state } = await import('/js/state.js');
        const { historyState } = await import('/js/undo.js');
        const scene = await import('/js/scene.js');
        const { isFloorSceneReady } = await import('/js/floors.js');
        window.ready = mode => state.editMode && state.viewMode === mode && !state.viewTweening && isFloorSceneReady();
        window.cameraPose = () => scene.camera.matrixWorld.toArray();
        window.snapshot = () => ({
          groups: state.deviceCollections, undo: historyState().undo, selected: state.selectedDeviceId,
          members: state.devices.map(device => device.collectionId),
          placement: state.devices.map(d => [d.id, d.x, d.y, d.z, d.on]),
          model: scene.entities.get('pendant')?.userData.modelId,
        });
      });
      const press = selector => touch ? page.locator(selector).tap() : page.locator(selector).click();
      const ready = mode => page.waitForFunction(mode => window.ready(mode), mode);
      const snapshot = () => page.evaluate(() => window.snapshot());
      const camera = () => page.evaluate(() => window.cameraPose());
      const open = async () => {
        await press('#editor-workspaces [data-workspace=collections]');
        await press('#device-list-new-collection');
        await page.locator('#collection-member-editor').waitFor();
        await page.locator(pin('pendant')).waitFor();
      };
      const check = async ids => {
        const selected = await page.locator('#collection-canvas [aria-pressed=true]').evaluateAll(els => els.map(el => el.dataset.id));
        const checked = await page.locator('#collection-member-editor input:checked').evaluateAll(els => els.map(el => el.closest('label').dataset.id));
        assert.deepEqual(selected.sort(), [...ids].sort(), 'canvas selection');
        assert.deepEqual(checked.sort(), selected, 'checkboxes mirror the canvas');
      };
      const cdp = touch && await context.newCDPSession(page);
      const fingers = (type, ...points) => cdp.send('Input.dispatchTouchEvent', {
        type, touchPoints: points.map((point, i) => ({ ...point, id: i + 1 })),
      });
      const drag = async (start, end, during) => {
        if (touch) {
          await fingers('touchStart', start);
          await fingers('touchMove', end);
          await during?.();
          await fingers('touchEnd');
        } else {
          await page.mouse.move(start.x, start.y);
          await page.mouse.down();
          await page.mouse.move(end.x, end.y, { steps: 5 });
          await during?.();
          await page.mouse.up();
        }
      };

      await press('#btn-edit-toggle');
      await ready('3d');
      const before = await snapshot();
      assert.equal(before.model, 'pendant-light-white');
      await open();
      await press(pin('pendant'));
      await check(['pendant']);
      assert.equal(await page.inputValue('#collection-member-layer'), 'lighting');
      assert.equal(await page.getAttribute(pin('temp'), 'aria-disabled'), 'true');
      const other = await center(page, pin('temp'));
      if (touch) await page.touchscreen.tap(other.x, other.y);
      else await page.mouse.click(other.x, other.y);
      await check(['pendant']);
      await press(checkbox('strip'));
      await check(['pendant', 'strip']);
      await press(pin('strip'));
      await check(['pendant']);

      // A drag beginning on a pin must rotate the camera, not toggle or move the device.
      const anchor = await center(page, pin('pendant')), initial = await camera();
      await drag(anchor, { x: anchor.x + 38, y: anchor.y + 10 });
      await page.waitForFunction(matrix => window.cameraPose().some((v, i) => Math.abs(v - matrix[i]) > .001), initial);
      await check(['pendant']);
      await page.keyboard.press('Escape');
      await page.locator('#collection-canvas').waitFor({ state: 'detached' });
      assert.deepEqual(await snapshot(), before, 'cancel must discard the whole draft');

      await open();
      await page.fill('#collection-member-name', '客餐厅照明');
      await press('#btn-view-plan');
      await ready('plan');
      await press(pin('desk'));
      await press('#collection-box');
      await page.locator('#canvas-wrap.collection-box-mode').waitFor();
      const a = await center(page, pin('pendant')), b = await center(page, pin('strip'));
      const start = { x: Math.min(a.x, b.x) - 26, y: Math.min(a.y, b.y) - 28 };
      const end = { x: Math.max(a.x, b.x) + 26, y: Math.max(a.y, b.y) + 28 };
      if (touch) {
        await fingers('touchStart', a);
        await fingers('touchStart', a, b);
        await fingers('touchEnd');
        await check(['desk']);
        await fingers('touchStart', start);
        await fingers('touchMove', end);
        await fingers('touchCancel');
        await check(['desk']);
      }
      const plan = await camera();
      await drag(start, end, () => page.locator('#collection-marquee').waitFor());
      assert.deepEqual(await camera(), plan, 'drawing a box must not pan the floor');
      await check(['pendant', 'strip', 'desk']);
      assert.deepEqual(await snapshot(), before, 'no edits before completion');
      await page.waitForFunction(() => !document.getElementById('toast-container').childElementCount);
      await page.screenshot({ path: join(output, width + '-plan.png') });
      await press('#btn-view-3d');
      await ready('3d');
      assert.ok(await page.isHidden('#collection-box'));
      await page.locator('#collection-box[aria-pressed=false]').waitFor({ state: 'attached' });
      await check(['pendant', 'strip', 'desk']);
      await press('#collection-pick-bar [data-apply]');
      await page.locator('#collection-member-editor').waitFor({ state: 'detached' });
      const saved = await snapshot(), [group] = saved.groups;
      assert.equal(group.name, '客餐厅照明');
      assert.deepEqual(saved.members, [group.id, group.id, group.id, null]);
      assert.deepEqual(saved.placement, before.placement);
      assert.equal(saved.undo, before.undo + 1);
      await press('#collection-members [data-id=strip] [data-locate]');
      await page.locator('#collection-member-locator').waitFor();
      assert.deepEqual(await snapshot(), saved, 'locate even a hidden member without changing selection');
      await press('#btn-undo');
      assert.deepEqual(await snapshot(), before, 'one undo restores all devices and membership');
      assert.deepEqual(errors, []);
    });
  }
});
