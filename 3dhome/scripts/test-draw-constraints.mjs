import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';

function checkPoint(actual, expected, message) {
  assert.ok(actual && Math.hypot(actual.x - expected.x, actual.z - expected.z) < .0001,
    message + ': ' + JSON.stringify({ actual, expected }));
}

test('drawing toolbar switches constrain both previews and committed geometry', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const [width, height, touch] of [[1440, 900, false], [768, 1024, true], [1024, 768, true]]) {
    const context = await newSQLiteContext(browser, { viewport: { width, height }, hasTouch: touch, reducedMotion: 'reduce' });
    seedSQLite(context, { version: 5, activeFloorId: 'test', floors: [{
      id: 'test', name: '绘图测试', walls: [
        { id: 'target', x1: 1, z1: .2, x2: 1, z2: 2 },
        { id: 'host', x1: -3.27, z1: 1.5, x2: 3.73, z2: 1.5, height: 1.7 },
        { id: 'top', x1: -3, z1: -3, x2: 3, z2: -3 },
        { id: 'side', x1: -1.75, z1: -1.73, x2: .237, z2: -1.73, thickness: .46 },
      ],
    }] });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => { errors.push(error.message); t.diagnostic(error.stack); });
    await page.goto('/');
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    page.setDefaultTimeout(6000);
    await page.evaluate(async () => {
      const { state } = await import('/js/state.js');
      const floors = await import('/js/floors.js');
      const scene = await import('/js/scene.js');
      const view = await import('/js/view.js');
      const { hitFloorRaw } = await import('/js/editor.js');
      window.draw = { state, floors, scene, view, hitFloorRaw };
    });
    const press = selector => touch ? page.locator(selector).tap() : page.locator(selector).click();
    const action = name => '#drawing-actions [data-draw-action=' + name + ']';
    const pressed = (name, on) => page.locator(action(name) + '[aria-pressed=' + on + ']').waitFor();
    const toggle = async (name, on) => { await press(action(name)); await pressed(name, on); };
    const begin = async tool => {
      await press('#plan-quick-tools [data-quick=' + tool + ']');
      await page.waitForFunction(tool => {
        const { state, view, floors, scene } = window.draw;
        return state.currentTool === tool && scene.camera.isOrthographicCamera
          && !view.isViewTweening() && floors.isFloorSceneReady();
      }, tool);
    };
    const target = (x, z) => page.evaluate(([x, z]) => {
      const { camera, canvas, orbit } = window.draw.scene;
      const p = orbit.target.clone().set(x, 0, z).project(camera);
      const r = canvas.getBoundingClientRect();
      const clientX = Math.round(r.left + (1 + p.x) * r.width / 2);
      const clientY = Math.round(r.top + (1 - p.y) * r.height / 2);
      if (document.elementFromPoint(clientX, clientY) !== canvas) throw new Error('Target covered: ' + [x, z]);
      // The rounded input pixel, not the ideal world point, determines free placement.
      const raw = window.draw.hitFloorRaw({ clientX, clientY });
      return { x: clientX, y: clientY, raw: { x: raw.x, z: raw.z } };
    }, [x, z]);
    const tap = p => touch ? page.touchscreen.tap(p.x, p.y) : page.mouse.click(p.x, p.y);
    const read = () => page.evaluate(() => window.draw.floors.captureCurrentFloorData());
    const place = async (p, expected) => {
      if (!touch) {
        await page.mouse.move(p.x, p.y);
        const tip = await page.evaluate(() => {
          const line = window.draw.scene.previewLine;
          const a = line.geometry.attributes.position;
          return line.visible && { x: a.getX(1), z: a.getZ(1) };
        });
        checkPoint(tip, expected, 'preview tip');
      }
      await tap(p);
    };

    const aids = () => page.evaluate(() => {
      const line = window.draw.scene.previewLine;
      const marker = line.getObjectByName('drawing-snap'), guide = line.getObjectByName('drawing-alignment');
      const p = guide.geometry.attributes.position;
      return {
        snap: line.visible && marker.visible && { x: marker.position.x, z: marker.position.z },
        guide: line.visible && guide.visible && guide.material.isLineDashedMaterial &&
          [0, 1].map(i => ({ x: p.getX(i), z: p.getZ(i) })),
      };
    });
    const move = async p => { await page.mouse.move(p.x, p.y); return aids(); };
    const aligned = async () => {
      const p = await target(.26, -.5);
      const { guide } = await move(p);
      assert.ok(guide, 'show the perpendicular');
      checkPoint(guide[0], { x: .237, z: -1.73 }, 'reference endpoint');
      checkPoint(guide[1], { x: .237, z: -.5 }, 'aligned point off the grid');
      assert.equal((await move(await target(.7, -.5))).guide, false, 'guide releases');
      await place(p, { x: .237, z: -.5 });
      assert.equal((await aids()).guide, false, 'no stale guide after placing a point');
    };

    await press('#btn-edit-toggle');
    await page.waitForFunction(() => !window.draw.view.isViewTweening() && window.draw.floors.isFloorSceneReady());
    await begin('wall');
    assert.equal(await page.locator(action('ortho')).count(), 0);
    await pressed('snap', true);
    assert.ok((await read()).walls.every(w => w.thickness === .12), 'legacy walls use 120 mm');
    const edge = await target(-.847, -1.69);
    const first = () => page.evaluate(() => window.draw.state.wallDrawStart);
    const center = { x: edge.raw.x, z: -1.73 };
    checkPoint((await move(edge)).snap, center, 'wall hover');
    await tap(edge);
    checkPoint(await first(), center, 'wall centreline tap');
    await press(action('cancel'));
    await begin('wall');
    if (touch) {
      const session = await context.newCDPSession(page);
      const send = (type, ...points) => session.send('Input.dispatchTouchEvent', {
        type, touchPoints: points.map(({ x, y }, i) => ({ x, y, id: i + 1 })),
      });
      const lens = page.locator('#wall-start-lens');
      const hold = async () => {
        await send('touchStart', edge);
        await page.locator('#wall-start-lens[data-adjusting=true]').waitFor();
        assert.equal(await first(), null);
        const box = await lens.boundingBox();
        assert.ok(box.y + box.height < edge.y, 'preview above the finger');
        assert.ok(await lens.locator('canvas').evaluate(c => {
          const pixels = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
          return pixels.some((v, i) => i % 4 === 3 && v > 0);
        }), 'magnifier contains a rendered plan');
      };
      await hold();
      const adjusted = await target(-.383, -1.36);
      await send('touchMove', adjusted);
      const adjustedStart = { x: adjusted.raw.x, z: -1.73 };
      checkPoint((await aids()).snap, adjustedStart, 'slide stays on the host');
      await send('touchEnd');
      checkPoint(await first(), adjustedStart, 'release confirms the adjusted point');
      assert.ok(await lens.isHidden());
      assert.equal((await read()).walls.length, 4);
      await press(action('cancel'));
      await begin('wall');
      await hold();
      await send('touchStart', edge, adjusted);
      await send('touchEnd');
      assert.ok(await lens.isHidden());
      assert.equal(await first(), null, 'pinch clears a held start');
      await send('touchStart', edge);
      await send('touchMove', await target(-.847, -.75));
      await send('touchEnd');
      const stroke = (await read()).walls.find(w => Math.abs(w.x1 - edge.raw.x) < .001 && Math.abs(w.z2 + .8) < .15);
      assert.ok(stroke && Math.abs(stroke.z1 + 1.73) < .0001, 'quick drag still starts a wall on the centreline');
      await press(action('cancel'));
      await begin('wall');
      await session.detach();
    }
    await tap(await target(-1, -.5));
    await aligned();
    {
      const wall = (await read()).walls.at(-1);
      checkPoint({ x: wall.x2, z: wall.z2 }, { x: .237, z: -.5 }, 'committed wall matches guide');
    }
    await press(action('cancel'));
    await begin('zone');
    const side = await target(-.65, -1.73);
    const hover = await move({ ...side, y: side.y + 2 });
    assert.ok(hover.snap && Math.abs(hover.snap.z + 1.73) < 1e-6, 'show wall contact before the first click');
    assert.equal((await move({ ...side, y: side.y + 9 })).snap, false, 'release a few pixels away');
    if (!touch) {
      await move({ ...side, y: side.y + 2 });
      await page.keyboard.press('n');
      assert.equal((await aids()).snap, false, 'turning off snap clears the hover marker');
      await page.keyboard.press('n');
    }
    await tap({ ...side, y: side.y + 2 });
    await place(await target(-.65, -.5), { x: hover.snap.x, z: -.5 });
    await aligned();
    await place(await target(.237, -1.7), { x: .237, z: -1.73 });
    await press(action('close'));
    const areaLayout = await read();
    assert.equal(await page.evaluate(() => !!window.draw.scene.scene.getObjectByName('drawing-area-draft')), false);
    const [area] = areaLayout.zones;
    checkPoint(area.points[0], { x: hover.snap.x, z: -1.73 }, 'committed area starts on the wall');
    checkPoint(area.points[2], { x: .237, z: -.5 }, 'committed area matches its perpendicular guide');
    assert.equal(areaLayout.walls.length, 4, 'an area must not split its reference wall');
    await press('#btn-undo');
    await page.keyboard.press('Escape');
    await begin('wall');
    await tap(await target(-1, 0));
    if (!touch) {
      const p = await target(.6, .7);
      await page.mouse.move(p.x, p.y);
      const tip = () => page.evaluate(() => window.draw.scene.previewLine.geometry.attributes.position.getZ(1));
      assert.ok(Math.abs(await tip() - .7) < 1e-5, 'a diagonal remains free with snap enabled');
      await move(await target(.6, .11));
      assert.equal(await tip(), 0);
      await page.locator(action('snap')).hover();
      assert.ok(await page.locator('#draw-measure').isHidden(), 'the measure must not cover the toolbar');
      assert.equal(await page.evaluate(() => window.draw.scene.previewLine.visible), false);
    }
    // A wall endpoint only 20 cm off the locked axis must not bend this wall.
    await place(await target(1.01, .13), { x: 1, z: 0 });
    const locked = (await read()).walls.at(-1);
    checkPoint({ x: locked.x2, z: locked.z2 }, { x: 1, z: 0 }, 'orthogonal endpoint');
    await press(action('cancel'));

    await begin('wall');
    await toggle('snap', false);
    await tap(await target(-1.14, -.66));
    for (const p of [await target(.86, .12), await target(.89, .86)]) {
      await place(p, p.raw);
      const { walls } = await read();
      const last = walls.at(-1);
      checkPoint({ x: last.x2, z: last.z2 }, p.raw, 'free placement beside endpoint or wall');
      assert.ok(walls.some(w => w.id === 'target' && w.z2 === 2), 'a near miss must not split the target wall');
    }
    await press(action('cancel'));
    await begin('wall');
    await toggle('snap', true);
    await tap(await target(-1.14, -.66));
    await place(await target(.86, .12), { x: 1, z: .2 });
    const snapped = (await read()).walls.at(-1);
    checkPoint({ x: snapped.x2, z: snapped.z2 }, { x: 1, z: .2 }, 'snap restored');
    await press(action('cancel'));

    // The host starts at -3.27, so along-wall snapping differs from the world grid.
    for (const [tool, x, snap] of [['door', -1.41, true], ['window', .54, false]]) {
      await begin(tool);
      if (!snap) await toggle('snap', false);
      const p = await target(x, 1.36);
      await tap(p);
      const opening = (await read())[tool + 's'][0];
      assert.equal(opening.wallId, 'host');
      assert.ok(Math.abs(opening.height + (opening.sillHeight ?? 0) - 1.7) < 1e-6, 'new openings fit the low wall');
      checkPoint(opening, { x: snap ? Math.round((p.raw.x + 3.27) * 10) / 10 - 3.27 : p.raw.x, z: 1.5 }, tool);
      await page.keyboard.press('Escape');
    }
    await begin('zone');
    await toggle('snap', true);
    const points = [{ x: -1.3, z: -.6 }, { x: .5, z: -.6 }, { x: .5, z: .9 }, { x: -1.3, z: .9 }];
    await tap(await target(-1.32, -.63));
    await place(await target(.52, -.49), points[1]);
    await place(await target(.41, .91), points[2]);
    const draft = await move(await target(-1.31, .81));
    assert.ok(draft.guide, 'the first side of the unfinished area is a reference');
    checkPoint(draft.guide[0], points[0], 'opposite endpoint on the open area');
    checkPoint(draft.guide[1], points[3], 'perpendicular to the opposite side');
    await place(await target(-1.31, .81), points[3]);
    await press(action('close'));
    const { zones } = await read();
    assert.equal(zones.length, 1);
    assert.equal(zones[0].points.length, points.length);
    points.forEach((p, i) => checkPoint(zones[0].points[i], p, 'area corner ' + i));
    assert.deepEqual(errors, []);
    await context.close();
    t.diagnostic(width + 'x' + height + ' wall, openings and area placement passed');
  }
});
