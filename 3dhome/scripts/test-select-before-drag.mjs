import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';

const floor = { id: 'a', name: '一层', floorBounds: { minX: -5, maxX: 5, minZ: -4, maxZ: 4 } };
const lamp = { id: 'lamp', name: '阅读灯', type: 'light', layerId: 'lighting', x: 0, y: 1.2, z: 0 };
const cases = [
  ['wall', { walls: [{ id: 'wall', x1: -3, z1: 0, x2: 3, z2: 0, thickness: .15, height: 2.4 }] }],
  ['chair', { furniture: [{ id: 'chair', type: 'box', x: 0, z: 0 }] }],
  ['ceiling', { devices: [{ ...lamp, id: 'ceiling', y: 2.35, modelId: 'ceiling-light-white' }] }],
  ['fan', { furniture: [{ id: 'fan', type: 'fan', modelHidden: true, x: 0, z: 0 }] },
    '.device-placeholder[data-id="model:fan"]'],
  ['lamp', { devices: [lamp], furniture: [{ id: 'other', type: 'box', x: -2.5, z: 1.5 }] },
    '.device-placeholder[data-id=lamp]'],
];

test('dragging unselected canvas models and markers navigates; tap then drag edits once', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const touch of [false, true]) {
    const viewport = touch ? { width: 1024, height: 768 } : { width: 1440, height: 900 };
    await t.test(touch ? 'tablet touch' : 'desktop mouse', async t => {
      const context = await newSQLiteContext(browser, { viewport, hasTouch: touch, reducedMotion: 'reduce' });
      t.after(() => context.close());
      seedSQLite(context, { version: 5, activeFloorId: 'a', floors: [floor] });
      const page = await context.newPage(), errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.setDefaultTimeout(7000);
      await page.goto('/');
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      await page.click('#btn-edit-toggle');
      await page.evaluate(async () => {
        const { state } = await import('/js/state.js');
        const { historyState } = await import('/js/undo.js');
        const { applyLayout } = await import('/js/floors.js');
        const { setViewMode } = await import('/js/view.js');
        const { deselect } = await import('/js/editor.js');
        const { Box3, Vector3 } = await import('three');
        const scene = await import('/js/scene.js');
        window.prepare = ({ layout, view }) => {
          deselect();
          applyLayout({ version: 5, activeFloorId: layout.id, floors: [layout] });
          setViewMode(view, { instant: true, forceFit: true, fit: true });
          scene.requestRender();
        };
        window.read = id => {
          const item = state.devices.find(d => d.id === id) || scene.entities.get(id).position;
          return { selected: state.selectedDeviceId || state.selected?.userData.id || null,
            position: [item.x, item.z], history: historyState(), camera: scene.camera.position.toArray() };
        };
        window.center = id => {
          const p = new Box3().setFromObject(scene.entities.get(id)).getCenter(new Vector3()).project(scene.camera);
          const r = scene.canvas.getBoundingClientRect();
          return { x: r.left + (1 + p.x) * r.width / 2, y: r.top + (1 - p.y) * r.height / 2 };
        };
        window.settle = () => new Promise(resolve => {
          scene.orbit.stopDamping();
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        });
      });
      const cdp = touch && await context.newCDPSession(page);
      const finger = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
      const tap = async ({ x, y }) => {
        if (touch) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y);
        await page.evaluate(() => window.settle());
      };
      const drag = async ({ x, y }, steps = 5) => {
        if (touch) {
          await finger('touchStart', { x, y });
          for (let step = 1; step <= steps; step++) await finger('touchMove', { x: x + step * 60 / steps, y: y + step * 20 / steps });
          await finger('touchEnd');
        } else {
          await page.mouse.move(x, y);
          await page.mouse.down();
          await page.mouse.move(x + 60, y + 20, { steps });
          await page.mouse.up();
        }
        await page.evaluate(() => window.settle());
      };
      const center = async selector => {
        const el = page.locator(selector);
        await el.waitFor();
        const r = await el.boundingBox();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      };
      for (const view of ['plan', '3d']) for (const [id, data, marker] of cases) {
        const name = view + ' ' + id;
        const selector = id === 'lamp' && view === '3d' ? '#labels .light-handle[data-id=lamp] svg' : marker;
        const point = () => selector ? center(selector) : page.evaluate(id => window.center(id), id);
        const read = () => page.evaluate(id => window.read(id), id);
        await page.evaluate(args => window.prepare(args), { view, layout: { ...floor, ...data } });
        await page.evaluate(() => window.settle());
        const before = await read();
        assert.equal(before.selected, null, name);
        await drag(await point());
        const nav = await read();
        assert.ok(Math.hypot(...nav.camera.map((p, i) => p - before.camera[i])) > .01, name + ': first drag moves camera');
        assert.deepEqual(nav, { ...before, camera: nav.camera }, name + ': no edit or selection');
        if (id === 'lamp') {
          await tap(await page.evaluate(() => window.center('other')));
          const other = await page.evaluate(() => window.read('other'));
          assert.equal(other.selected, 'other');
          await drag(await point());
          const after = await page.evaluate(() => window.read('other'));
          assert.deepEqual(after, { ...other, camera: after.camera }, name + ': retains previous selection');
          assert.deepEqual((await read()).position, before.position, name + ': both positions unchanged');
        }
        await tap(await point());
        assert.equal((await read()).selected, id, name + ': tap selects');
        // A low-rate touch stream can cross the threshold in just one move.
        await drag(await center(selector || '.selection-frame-box'), 1);
        const moved = await read();
        assert.notDeepEqual(moved.position, before.position, name + ': second drag moves item');
        assert.equal(moved.history.undo, before.history.undo + 1, name + ': one edit');
        if (id === 'lamp') {
          // The name is a tap target, not a second drag handle, even after selection.
          const label = view === 'plan' ? '.plan-device-name[data-id=lamp]' : '#labels .light-handle[data-id=lamp] .name';
          await drag(await center(label));
          const after = await read();
          assert.notDeepEqual(after.camera, moved.camera, name + ': dragging the text navigates');
          assert.deepEqual(after, { ...moved, camera: after.camera }, name + ': label drag never edits the light');
        }
      }
      // Hidden 3D labels leave two dots at the exact same physical point.
      const devices = ['first', 'second'].map(id => ({ ...lamp, id, name: id, label: { visible: false } }));
      await page.evaluate(args => window.prepare(args), { view: '3d', layout: { ...floor, devices } });
      await page.evaluate(() => window.settle());
      const dot = '.device-placeholder.light-dot[data-id=first]';
      await drag(await center(dot));
      assert.equal(await page.locator('#device-candidates[open]').count(), 0);
      await tap(await center(dot));
      const first = page.locator('#device-candidates[open] .home-scroll button').filter({ hasText: 'first' });
      if (touch) await first.tap(); else await first.click();
      await drag(await center(dot + '.selected'), 1);
      assert.notDeepEqual(await page.evaluate(() => window.read('first').position), [0, 0]);
      assert.deepEqual(await page.evaluate(() => window.read('second').position), [0, 0]);
      assert.deepEqual(errors, []);
    });
  }
});
