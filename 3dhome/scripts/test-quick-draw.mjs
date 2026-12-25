import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { testApplication } from './server-test-helpers.mjs';

test('quick draw: drag, chain, cancel, tap and undo on an empty floor', async t => {
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  for (const [width, height, touch] of [[1440, 900, false], [768, 1024, true], [1024, 768, true]]) {
    const { base, store } = await testApplication(t, { dbPath: ':memory:' });
    store.savePreferences({ guided: true });
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: touch, reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.routeWebSocket(/.*/, ws => ws.close());
    await page.route('**/*', r => new URL(r.request().url()).origin === base ? r.continue() : r.abort());
    await page.goto(base);
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    page.setDefaultTimeout(6000);
    await page.evaluate(async () => {
      const { state } = await import('/js/state.js');
      const floors = await import('/js/floors.js');
      const scene = await import('/js/scene.js');
      const view = await import('/js/view.js');
      const { historyState } = await import('/js/undo.js');
      floors.applyLayout({ version: 5, activeFloorId: 'draw', floors: [{
        id: 'draw', name: '空白层', walls: [], floorBounds: { minX: -5, maxX: 5, minZ: -4, maxZ: 4 },
      }] });
      view.fitCameraToLayout();
      window.draw = { state, floors, scene, view, historyState };
    });
    const press = selector => touch ? page.locator(selector).tap() : page.locator(selector).click();
    const action = name => press('#drawing-actions [data-draw-action=' + name + ']');
    const read = () => page.evaluate(() => {
      const { state, floors, historyState } = window.draw;
      return { zones: state.zones, walls: floors.captureCurrentFloorData().walls, undo: historyState().undo,
        start: state.wallDrawStart, rect: state.rectDrawStart, tool: state.currentTool };
    });
    const empty = async () => {
      const { walls, start, rect, undo, zones } = await read();
      assert.equal(zones.length, 0, 'undo also reverts the enclosed area');
      assert.deepEqual([walls.length, start, rect, undo], [0, null, null, 0], 'gesture must not leave a wall, start or undo step');
    };
    const begin = async tool => {
      await press('#plan-quick-tools [data-quick=' + tool + ']');
      await page.waitForFunction(tool => {
        const { state, floors, scene, view } = window.draw;
        return state.currentTool === tool && state.viewMode === 'plan' && scene.camera.isOrthographicCamera
          && !view.isViewTweening() && floors.isFloorSceneReady();
      }, tool);
      return page.evaluate(async () => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const { camera, canvas, orbit } = window.draw.scene;
        const r = canvas.getBoundingClientRect();
        return [[-1.5, -1], [1.5, -1], [1.5, 1]].map(([x, z]) => {
          const p = orbit.target.clone().set(x, 0, z).project(camera);
          const point = { x: Math.round(r.left + (p.x + 1) * r.width / 2), y: Math.round(r.top + (1 - p.y) * r.height / 2) };
          if (document.elementFromPoint(point.x, point.y) !== canvas) throw new Error('Drawing target is covered');
          return point;
        });
      });
    };
    const session = touch && await page.context().newCDPSession(page);
    const send = (type, ...points) => session.send('Input.dispatchTouchEvent', {
      type, touchPoints: points.map((p, i) => ({ ...p, id: i + 1 })),
    });
    const tap = p => touch ? page.touchscreen.tap(p.x, p.y) : page.mouse.click(p.x, p.y);
    const drag = async (a, b, end = 'release') => {
      if (touch) { await send('touchStart', a); await send('touchMove', b); }
      else { await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 4 }); }
      const measure = page.locator('#draw-measure');
      await measure.waitFor({ state: 'visible' });
      assert.match(await measure.textContent(), /\d.*m/);
      if (!touch) await page.mouse.up();
      else if (end === 'cancel') await send('touchCancel');
      else {
        if (end === 'pinch') await send('touchStart', b, a);
        await send('touchEnd');
      }
    };
    await press('#btn-edit-toggle');
    await page.waitForFunction(() => !window.draw.view.isViewTweening() && window.draw.floors.isFloorSceneReady());
    assert.equal(await page.evaluate(() => window.draw.state.snapEnabled), true);
    let [a, b, c] = await begin('wall');
    if (touch) {
      await drag(a, b, 'pinch'); await empty();
      await drag(a, b, 'cancel'); await empty();
    }
    await drag(a, b);
    const first = await read();
    assert.deepEqual([first.walls.length, first.tool, first.start, first.undo], [1, 'wall', { x: 1.5, z: -1 }, 0]);
    await drag(b, c);
    assert.equal((await read()).walls.length, 2);
    await action('cancel'); await empty();

    [a, b, c] = await begin('wall');
    await drag(a, b); await drag(b, c);
    await action('finish');
    const chain = await read();
    assert.deepEqual([chain.walls.length, chain.start, chain.undo], [2, null, 1]);
    assert.deepEqual(chain.walls.map(w => [w.x1, w.z1, w.x2, w.z2].map(v => Math.round(v * 10))),
      [[-15, -10, 15, -10], [15, -10, 15, 10]], 'the second drag must continue the first segment');
    await press('#btn-undo'); await empty();
    [a, b] = await begin('wall');
    await tap(a); await tap(b);
    assert.equal((await read()).walls.length, 1, 'point-by-point placement still works');
    await action('cancel'); await empty();

    [a, b, c] = await begin('rect');
    await drag(a, c);
    const room = await read();
    assert.ok(room.walls.every(w => w.thickness === .12));
    assert.equal(room.zones.length, 1);
    assert.equal(room.zones[0].points.length, 4);
    assert.deepEqual([room.walls.length, room.rect, room.undo], [4, null, 1]);
    assert.deepEqual(room.walls.map(w => Math.round(Math.hypot(w.x2 - w.x1, w.z2 - w.z1) * 10)).sort(), [20, 20, 30, 30]);
    await press('#btn-undo'); await empty();
    for (const overshoot of [0, 24]) {
      [a, b, c] = await begin('zone');
      const x = Math.round((a.x + b.x) / 2);
      for (const p of [a, b, c, { x, y: c.y }]) await tap(p);
      const close = { x, y: a.y - overshoot };
      if (!touch) {
        await page.mouse.move(close.x, close.y);
        assert.match(await page.innerText('#draw-measure'), /闭合区域/);
        assert.equal((await read()).zones.length, 0);
      }
      await tap(close);
      const loop = await read();
      assert.deepEqual([loop.tool, loop.undo, loop.zones.length], ['select', 1, 1]);
      const expected = [[0,-1],[1.5,-1],[1.5,1],[0,1]];
      assert.equal(loop.zones[0].points.length, expected.length);
      loop.zones[0].points.forEach(({ x, z }, i) => {
        assert.ok(Math.hypot(x - expected[i][0], z - expected[i][1]) < 1e-6, 'trimmed corner ' + i);
      });
      await press('#btn-undo'); await empty();
    }
    assert.deepEqual(errors, []);
    await page.close();
    console.log(width + 'x' + height + ': quick draw passed');
  }
});
