import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dragAreaBoundary, validAreaBoundary } from '../js/areas.js';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';

const rect = (x, right) => [{ x, z: -2 }, { x: right, z: -2 }, { x: right, z: 2 }, { x, z: 2 }];
const floor = {
  id: 'floor', name: '一层', floorBounds: { minX: -5, maxX: 5, minZ: -4, maxZ: 4 },
  walls: [[-4, -3, 4, -3], [4, -3, 4, 3], [4, 3, -4, 3], [-4, 3, -4, -3], [-2, -2, -2, 2]]
    .map(([x1, z1, x2, z2], i) => ({ id: 'wall' + i, x1, z1, x2, z2, thickness: .2 })),
  zones: [
    { id: 'study', name: '书房', x: 0, z: 0, fillColor: '#29779F', fillTransparency: 82, points: rect(-2, 1) },
    { id: 'room', name: '客厅', x: 2, z: 0, points: rect(1, 3) },
  ],
};
test('diagonal edge drag only moves its two ends along the normal', () => {
  const p = [{ x: 1, z: 1 }, { x: 3, z: 3 }, { x: -1, z: 4 }];
  const moved = dragAreaBoundary(p, { kind: 'edge', index: 0 }, 2, 0);
  assert.deepEqual(moved, [{ x: 2, z: 0 }, { x: 4, z: 2 }, p[2]]);
  assert.ok(validAreaBoundary(moved));
  assert.deepEqual(dragAreaBoundary(p, { kind: 'edge', index: 0 }, 2, 2), p);
});

test('edit selected area boundaries on desktop and tablet', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const output = await mkdtemp(join(tmpdir(), '3dhome-zone-boundary-'));
  t.diagnostic('Boundary screenshots: ' + output);
  for (const [width, height, touch] of [[1440, 900, false], [1024, 768, true], [768, 1024, true]]) {
    await t.test(width + 'x' + height, async t => {
      const context = await newSQLiteContext(browser, { viewport: { width, height }, hasTouch: touch, reducedMotion: 'reduce' });
      t.after(() => context.close());
      seedSQLite(context, { version: 5, activeFloorId: floor.id, floors: [floor] });
      const page = await context.newPage(), errors = [];
      page.on('pageerror', e => { errors.push(e.message); console.error(e.stack); });
      page.setDefaultTimeout(7000);
      const ready = () => page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      const click = s => touch ? page.locator(s).tap() : page.locator(s).click();
      const snap = name => page.screenshot({ path: join(output, width + '-' + name + '.png') });
      const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      await page.goto('/');
      await ready();
      await click('#btn-edit-toggle');
      await click('#btn-view-plan');
      await page.evaluate(async () => {
        const { state } = await import('/js/state.js');
        const scene = await import('/js/scene.js');
        const { captureCurrentFloorData, isFloorSceneReady, silentSave } = await import('/js/floors.js');
        const { historyState } = await import('/js/undo.js');
        const { setKindFrozen } = await import('/js/canvas-layers.js');
        window.probe = { state, scene, captureCurrentFloorData, isFloorSceneReady, silentSave, historyState, setKindFrozen };
      });
      await page.waitForFunction(() => !probe.state.viewTweening && probe.isFloorSceneReady() && probe.scene.camera.isOrthographicCamera);
      const point = (x, z) => page.evaluate(([x, z]) => {
        const { camera, canvas, orbit } = probe.scene;
        const v = orbit.target.clone().set(x, .03, z).project(camera);
        const r = canvas.getBoundingClientRect();
        return { x: r.left + (1 + v.x) * r.width / 2, y: r.top + (1 - v.y) * r.height / 2 };
      }, [x, z]);
      const read = () => page.evaluate(() => ({
        ...probe.captureCurrentFloorData(), selected: probe.state.selectedZoneId, history: probe.historyState(),
        dragging: probe.state.transformDragging, orbit: probe.scene.orbit.enabled,
      }));
      const cdp = touch && await context.newCDPSession(page);
      const send = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
      const down = async p => {
        assert.equal(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.id, p), 'scene',
          'press must be on the visible canvas, not under an inspector');
        if (touch) return send('touchStart', p);
        await page.mouse.move(p.x, p.y);
        await page.mouse.down();
      };
      const move = p => touch ? send('touchMove', p) : page.mouse.move(p.x, p.y, { steps: 4 });
      const up = async () => {
        if (touch) await send('touchEnd');
        else await page.mouse.up();
        await settle();
      };
      const select = async () => {
        const p = await point(0, 0);
        if (touch) await page.touchscreen.tap(p.x, p.y);
        else await page.mouse.click(p.x, p.y);
        await page.locator('#zone-handles circle').first().waitFor();
      };
      await snap('idle');
      await select();
      await snap('selected');
      const before = await read();
      assert.equal(before.selected, 'study');
      assert.equal(await page.locator('#zone-handles circle').count(), 4);
      assert.equal(await page.locator('#zone-handles rect').count(), 4);
      // Last side crosses the array seam and lies directly over a wall.
      await down(await point(-2, -.72));
      await move(await point(-1.5, -.38));
      await settle();
      assert.equal((await read()).dragging, true);
      assert.deepEqual((await read()).zones, before.zones, 'only preview until release');
      assert.match(await page.innerText('#draw-measure'), /m²/);
      await snap('drag');
      await up();
      const moved = await read();
      assert.equal(moved.history.undo, before.history.undo + 1);
      assert.deepEqual(moved.walls, before.walls);
      const points = moved.zones[0].points;
      assert.ok(Math.abs(points[0].x + 1.5) < .05);
      assert.equal(points[0].x, points[3].x);
      assert.deepEqual(points.map(p => p.z), [-2, -2, 2, 2]);
      assert.deepEqual(moved.zones, [{ ...before.zones[0], points }, before.zones[1]]);
      await click('#btn-undo');
      assert.deepEqual((await read()).zones, before.zones);
      await click('#btn-redo');
      assert.deepEqual((await read()).zones, moved.zones);
      await settle();

      await down(await point(1, -2));
      await move(await point(.4, -1.5));
      await up();
      const corner = await read();
      const vertex = corner.zones[0].points[1];
      assert.ok(Math.abs(vertex.x - .4) < .05 && Math.abs(vertex.z + 1.5) < .05);
      assert.deepEqual(corner.zones[0].points, [points[0], vertex, points[2], points[3]]);
      await down(await point(vertex.x, vertex.z));
      await move(await point(-2.3, .4));
      await settle();
      assert.ok(await page.locator('#zone-handles.invalid').count());
      await up();
      assert.deepEqual(await read(), corner, 'crossed polygon is rejected with no history');

      const mid = await point((points[3].x + 1) / 2, 2);
      await down(mid);
      const dest = await point(0, 1.5);
      await move(dest);
      if (touch) await send('touchStart', dest, { x: dest.x + 70, y: dest.y });
      else await page.keyboard.press('Escape');
      await up();
      assert.deepEqual(await read(), corner, 'Esc / second finger cancels');
      await down(mid);
      await move(dest);
      await up();
      const edge = await read();
      assert.ok(Math.abs(edge.zones[0].points[2].z - 1.5) < .05);
      assert.equal(edge.history.undo, corner.history.undo + 1);
      assert.equal(edge.orbit, true);
      await click('#btn-view-3d');
      await page.waitForFunction(() => !probe.state.viewTweening && probe.scene.camera.isPerspectiveCamera);
      await settle();
      await down(await point(1, 1.5));
      await move(await point(.45, 1.8));
      await up();
      const final = await read();
      const v = final.zones[0].points[2];
      assert.ok(Math.abs(v.x - .45) < .075 && Math.abs(v.z - 1.8) < .075, JSON.stringify(v));
      assert.equal(final.history.undo, edge.history.undo + 1);
      await snap('3d');
      await down(await point(v.x, v.z));
      await move(await point(.5, 1));
      await page.evaluate(() => probe.setKindFrozen('zone', true));
      await up();
      assert.deepEqual((await read()).zones, final.zones);
      assert.equal(await page.locator('#zone-handles circle').count(), 0);
      await page.evaluate(() => probe.silentSave());
      await page.reload();
      await ready();
      const saved = await page.evaluate(async () => (await import('/js/state.js')).state.zones);
      assert.deepEqual(saved[0].points, final.zones[0].points);
      assert.equal(await page.locator('#zone-handles circle').count(), 0);
      assert.deepEqual(errors, []);
    });
  }
});
