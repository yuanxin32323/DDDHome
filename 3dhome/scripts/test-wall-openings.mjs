import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { centeredWallOpening } from '../js/wall-openings.js';
import { testApplication } from './server-test-helpers.mjs';

test('geometry: nearest free opening on the chosen wall, with end clearance', () => {
  const wall = { userData: { id: 'w', length: 6, height: 2.4 }, position: { x: 2, z: 1 }, rotation: { y: Math.PI / 4 } };
  const slot = (kind, cuts = []) => centeredWallOpening(wall, cuts, kind);
  const door = slot('door');
  assert.deepEqual([door.x, door.z, door.id, door.rotY], [2, 1, 'w', Math.PI / 4]);
  const win = slot('window', [{ along: 3, width: .85 }, { along: 1, width: 2 }, { along: .7, width: .5 }]);
  const offset = (.85 / 2 + .04 + 1.2 / 2) / Math.sqrt(2);
  assert.ok(Math.abs(win.x - 2 - offset) < 1e-6 && Math.abs(win.z - 1 + offset) < 1e-6);
  assert.equal(slot('door', [{ along: 3, width: 4.4 }]), null, 'neither side has room');
  wall.userData.length = .93;
  assert.equal(slot('door').width, .85);
  assert.equal(slot('window'), null);
  wall.userData.length = 1.28;
  wall.userData.height = 1.7;
  assert.ok(slot('window').height + .9 <= 1.7);
  wall.userData.height = 1;
  assert.equal(slot('window'), null, 'window sill leaves insufficient height');
});

async function checkWindowDrag(page, touch, screenshot) {
  const cdp = touch && await page.context().newCDPSession(page);
  const finger = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  // Use an angled wall with its own height, different from the overall storey.
  await page.evaluate(async () => {
    const { editor, view, floors, scene, undo } = window.fixture;
    editor.deselect();
    floors.applyLayout({ version: 5, activeFloorId: 'angle', floors: [{
      id: 'angle', name: '斜墙', floorHeight: 3,
      walls: [{ id: 'host', x1: -3, z1: 1, x2: 3, z2: -1, height: 2.6 }],
      windows: [{ id: 'win', wallId: 'host', x: 0, z: 0, rotY: Math.atan(1/3), width: 1.4, height: 1, sillHeight: .8 }],
    }] });
    view.fitCameraToLayout();
    window.projectWindow = (dx, dy) => {
      const win = scene.entities.get('win');
      const p = win.position.clone();
      p.x += dx; p.z -= dx / 3;
      p.y = win.userData.sillHeight + win.userData.height / 2 + dy;
      p.project(scene.camera);
      const r = scene.canvas.getBoundingClientRect();
      return { x: r.left + (1 + p.x) * r.width / 2, y: r.top + (1 - p.y) * r.height / 2 };
    };
    window.readWindow = () => {
      const win = scene.entities.get('win'), wall = scene.entities.get('host');
      const trim = wall.children.find(m => m.material === scene.matOpeningFrame);
      trim.geometry.computeBoundingBox();
      const { min, max } = trim.geometry.boundingBox;
      return { ...floors.captureCurrentFloorData().windows[0], bottom: min.y, top: max.y,
        marker: win.children[0].position.y, undo: undo.historyState().undo };
    };
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  const read = () => page.evaluate(() => window.readWindow());
  const point = (dx = 0, dy = 0) => page.evaluate(([x, y]) => window.projectWindow(x, y), [dx, dy]);
  const press = async () => {
    const { x, y } = await point();
    if (touch) await page.touchscreen.tap(x, y);
    else await page.mouse.click(x, y);
    await page.locator('#selection-frame[data-entity-id=win]').waitFor();
  };
  const drag = async (dx, dy, cancel = false) => {
    const start = await point(), end = await point(dx, dy);
    if (touch) {
      await finger('touchStart', start);
      await finger('touchMove', end);
      await finger(cancel ? 'touchCancel' : 'touchEnd');
    } else {
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.mouse.move(end.x, end.y, { steps: 4 });
      if (cancel) await page.evaluate(() => window.dispatchEvent(new Event('blur')));
      await page.mouse.up();
    }
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    return read();
  };
  const check = (w, x, sill, count) => {
    assert.equal(w.wallId, 'host');
    assert.equal(w.undo, count);
    assert.deepEqual([w.width, w.height], [1.4, 1]);
    for (const [key, expected] of Object.entries({ x, z: -x/3, sillHeight: sill, bottom: sill, top: sill + 1, marker: sill + .5 })) {
      assert.ok(Math.abs(w[key] - expected) < .03, key + ' expected ' + expected + ': ' + JSON.stringify(w));
    }
  };
  await press();
  const start = await read();
  const moved = await drag(0, .45);
  check(moved, 0, 1.25, start.undo + 1);
  assert.equal(await page.inputValue('#ep-win-sill'), moved.sillHeight.toFixed(2));
  await page.screenshot({ path: screenshot });
  await page.evaluate(() => window.fixture.undo.performUndo());
  check(await read(), 0, .8, start.undo);
  await page.evaluate(() => window.fixture.undo.performRedo());
  assert.deepEqual(await read(), moved);
  await press();
  check(await drag(.45, .9), .45, 1.6, start.undo + 2);
  check(await drag(0, -2), .45, 0, start.undo + 3);
  check(await drag(-.5, .5, true), .45, 0, start.undo + 3);
  await page.evaluate(() => window.fixture.view.setViewMode('plan', { instant: true, fit: true }));
  await page.waitForFunction(() => !window.fixture.view.isViewTweening() && window.fixture.scene.camera.isOrthographicCamera);
  await press();
  check(await drag(-.45, 0), 0, 0, start.undo + 4);
  await page.evaluate(() => window.fixture.undo.performUndo());
  check(await read(), .45, 0, start.undo + 3);
  await page.evaluate(() => window.fixture.floors.saveLayout());
  await page.reload();
  await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
  const saved = await page.evaluate(async () => (await import('/js/floors.js')).captureCurrentFloorData().windows[0]);
  assert.equal(saved.sillHeight, 0);
  assert.ok(Math.abs(saved.x - .45) < .03);
}

test('wall selection shortcuts and 3D window movement on desktop and tablet', async t => {
  const captures = process.env.UI_REGRESSION_SCREENSHOTS || await mkdtemp(path.join(tmpdir(), '3dhome-wall-openings-'));
  console.log('Wall screenshots:', captures);
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  for (const [width, height, touch] of [[1440, 900, false], [768, 1024, true], [1024, 768, true]]) {
    const { base, store } = await testApplication(t, { dbPath: ':memory:' });
    store.savePreferences({ guided: true });
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: touch, reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.routeWebSocket(/.*/, ws => ws.close());
    await page.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    await page.goto(base);
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    page.setDefaultTimeout(6000);
    await page.evaluate(async () => {
      const { state } = await import('/js/state.js');
      const floors = await import('/js/floors.js');
      const view = await import('/js/view.js');
      const scene = await import('/js/scene.js');
      const editor = await import('/js/editor.js');
      const layers = await import('/js/canvas-layers.js');
      const undo = await import('/js/undo.js');
      floors.applyLayout({ version: 5, activeFloorId: 'test', floors: [{
        id: 'test', name: '演示层', floorBounds: { minX: -4, maxX: 4, minZ: -3, maxZ: 3 },
        walls: [{ id: 'main', x1: -3, z1: 0, x2: 3, z2: 0, height: 2.4, thickness: .1 },
          { id: 'short', x1: -.4, z1: 2, x2: .4, z2: 2, height: 2.4, thickness: .1 }],
      }] });
      view.fitCameraToLayout();
      window.fixture = { state, floors, view, scene, editor, layers, undo };
    });
    const press = selector => touch ? page.locator(selector).tap() : page.locator(selector).click();
    const wall = async x => {
      const [cx, cy] = await page.evaluate(x => {
        const { camera, canvas, orbit } = window.fixture.scene;
        const v = orbit.target.clone().set(x, 0, 0).project(camera);
        const r = canvas.getBoundingClientRect();
        return [r.left + (1 + v.x) * r.width / 2, r.top + (1 - v.y) * r.height / 2];
      }, x);
      if (touch) await page.touchscreen.tap(cx, cy);
      else await page.mouse.click(cx, cy);
    };
    const select = id => page.evaluate(id => {
      const { editor, scene } = window.fixture;
      editor.selectEntity(scene.entities.get(id), { properties: false });
    }, id);
    const read = () => page.evaluate(() => {
      const { state, floors, undo } = window.fixture;
      const { doors, windows } = floors.captureCurrentFloorData();
      return { doors, windows, selected: state.selected?.userData.id, undo: undo.historyState().undo };
    });
    const door = '#selection-action-add-door', win = '#selection-action-add-window';
    await press('#btn-edit-toggle');
    await press('#btn-view-plan');
    await page.waitForFunction(() => !window.fixture.view.isViewTweening() && window.fixture.scene.camera.isOrthographicCamera);
    await wall(0);
    await page.locator(door).waitFor();
    await page.waitForFunction(() => {
      const bar = document.querySelector('#selection-actions').getBoundingClientRect();
      const frame = document.querySelector('.selection-frame-box').getBoundingClientRect();
      return [frame.top - bar.bottom, bar.top - frame.bottom].some(gap => gap >= 22 && gap <= 32);
    });
    for (const selector of [door, win]) {
      assert.ok(await page.locator(selector).evaluate(button => {
        const r = button.getBoundingClientRect();
        return r.width >= 44 && r.height >= 44 && button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }), selector + ' must be reachable');
    }
    await page.screenshot({ path: path.join(captures, width + '-wall.png') });
    await press(door);
    const first = await read();
    assert.equal(first.doors.length, 1);
    assert.deepEqual([first.selected, first.doors[0].wallId, first.doors[0].x, first.doors[0].z, first.undo],
      [first.doors[0].id, 'main', 0, 0, 1]);
    await page.locator(door).waitFor({ state: 'hidden' });
    await page.locator('#ep-door-w').waitFor();
    assert.equal(await page.locator('#ep-door-w').inputValue(), '0.85');
    await press('#btn-undo');
    assert.equal((await read()).doors.length, 0);
    await press('#btn-redo');
    assert.deepEqual((await read()).doors, first.doors);
    await wall(1.8);
    await press(win);
    const second = await read();
    assert.equal(second.windows.length, 1);
    const opening = second.windows[0];
    assert.deepEqual([opening.id, opening.wallId, opening.z, second.undo], [second.selected, 'main', 0, 2]);
    assert.ok(Math.abs(Math.abs(opening.x) - 1.065) < 1e-6, 'window is as near to center as free space permits');
    await select('short');
    await press(door);
    assert.deepEqual(await read(), { ...second, selected: 'short' }, 'never fall back to an adjacent wall');
    await select('main');
    await page.evaluate(() => window.fixture.layers.setKindFrozen('opening', true));
    await page.waitForFunction(() => document.getElementById('selection-action-add-door').disabled);
    await page.locator(win).evaluate(button => button.click());
    assert.equal((await read()).undo, 2);
    await page.evaluate(() => {
      window.fixture.layers.setKindFrozen('opening', false);
      window.fixture.layers.setCanvasLayer('structure', { locked: true });
    });
    await select('main');
    await page.locator(door).waitFor({ state: 'hidden' });
    assert.equal((await read()).selected, undefined);
    await page.evaluate(() => {
      const { editor, layers } = window.fixture;
      layers.setCanvasLayer('structure', { locked: false });
      editor.setTool('door');
    });
    await wall(2.2);
    assert.equal((await read()).doors.length, 2, 'manual tool still works');
    await press('#btn-view-3d');
    await page.waitForFunction(() => !window.fixture.view.isViewTweening() && window.fixture.scene.camera.isPerspectiveCamera);
    await select('main');
    await page.locator(win).waitFor();
    await page.screenshot({ path: path.join(captures, width + '-3d.png') });
    await press(door);
    assert.equal((await read()).doors.length, 3, '3D selection also exposes the shortcuts');
    await checkWindowDrag(page, touch, path.join(captures, width + '-window.png'));
    assert.deepEqual(errors, []);
    await page.close();
    console.log(width + 'x' + height + ': wall shortcuts, 3D drag, undo, guards and reload passed');
  }
});
