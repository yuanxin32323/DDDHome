import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';

const near = (a, b) => assert.ok(Math.abs(a - b) < .0001, `${a} should equal ${b}`);
const floor = {
  id: 'magnets', name: '吸附测试',
  floorBounds: { minX: -5, maxX: 5, minZ: -4, maxZ: 4 },
  walls: [
    { id: 'extend', x1: -2, z1: 0, x2: -.5, z2: 0, thickness: .1 },
    { id: 'host', x1: 1.3, z1: -2.5, x2: 1.3, z2: 2.5, thickness: .2 },
  ],
  furniture: [{ id: 'box', type: 'wallAc', entityId: 'climate.fixture', x: -1.5, z: 1.6, y: .1,
    rotY: .36, scale: { x: 1.1, y: 1, z: .8 } }],
};

test('wall frame, T junction, furniture drag, snap switches and toolbar duplication', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const [width, height, touch] of [[1440, 900, false], [1024, 768, true], [768, 1024, true]]) {
    const context = await newSQLiteContext(browser, { viewport: { width, height }, hasTouch: touch, reducedMotion: 'reduce' });
    seedSQLite(context, { version: 5, activeFloorId: floor.id, floors: [floor] });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', err => errors.push(err.message));
    page.setDefaultTimeout(8000);
    await page.goto('/');
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    const click = selector => touch ? page.locator(selector).tap() : page.locator(selector).click();
    const tap = (x, y) => touch ? page.touchscreen.tap(x, y) : page.mouse.click(x, y);
    await click('#btn-edit-toggle');
    await click('#btn-view-plan');
    await page.evaluate(async () => {
      const { state } = await import('/js/state.js');
      const { entities, camera, canvas } = await import('/js/scene.js');
      const { selectEntity, deselect } = await import('/js/editor.js');
      const { captureCurrentFloorData, isFloorSceneReady } = await import('/js/floors.js');
      const { localModelBounds } = await import('/js/anchored-transform.js');
      window.magnets = { state, entities, camera, canvas, selectEntity, deselect, captureCurrentFloorData, isFloorSceneReady, localModelBounds };
    });
    await page.waitForFunction(() => !magnets.state.viewTweening && magnets.isFloorSceneReady() && magnets.camera.isOrthographicCamera);
    const read = () => page.evaluate(() => magnets.captureCurrentFloorData());
    const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const frame = '.selection-frame-box', snap = '#selection-action-snap', quick = '#plan-snap-toggle';
    const select = async id => {
      await page.evaluate(id => magnets.selectEntity(magnets.entities.get(id), { properties: false }), id);
      await page.locator(`#selection-frame[data-entity-id="${id}"]`).waitFor();
      await page.locator(snap).waitFor();
      await settle();
    };
    const px = () => page.evaluate(() => magnets.canvas.clientWidth * magnets.camera.projectionMatrix.elements[0] / 2);
    const drag = async (selector, dx, dy = 0) => {
      const b = await page.locator(selector).boundingBox(), scale = await px();
      const x = b.x + b.width / 2, y = b.y + b.height / 2;
      if (touch) {
        const cdp = await context.newCDPSession(page);
        const send = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
        await send('touchStart', { x, y });
        await send('touchMove', { x: x + dx * scale, y: y + dy * scale });
        await send('touchEnd');
        await cdp.detach();
      } else {
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + dx * scale, y + dy * scale, { steps: 5 });
        await page.mouse.up();
      }
      await settle();
    };

    const floorBefore = await read();
    assert.ok(floorBefore.walls.every(w => w.thickness === .12), 'all loaded walls have a fixed 120 mm section');
    await page.locator(quick + '[aria-pressed=true]').waitFor();
    await click(quick);
    await select('extend');
    assert.equal(await page.locator('.selection-resize-handle:visible').count(), 2, 'only end handles resize a plan wall');
    assert.equal(await page.locator(snap).getAttribute('aria-pressed'), 'false');
    const box = await page.locator(frame).boundingBox();
    assert.ok(box.height <= 32, 'thin walls no longer use a 96px frame');
    await tap(box.x + box.width / 2, box.y + box.height / 2 + 35);
    await settle();
    assert.equal(await page.evaluate(() => magnets.state.selected?.userData.id ?? null), null, 'empty space outside a wall is not a wall hit');
    await select('extend');
    const end = '[data-resize-handle=e]';
    await drag(end, 1.74);
    const free = await read();
    assert.equal(free.walls.length, 2);
    assert.ok(Math.abs(free.walls.find(w => w.id === 'extend').x2 - 1.24) < .025, 'free extension');
    await click('#btn-undo');
    await select('extend');
    if (touch) await click(snap);
    else await page.keyboard.press('n');
    await page.locator(snap + '[aria-pressed=true]').waitFor();
    await drag(end, 1.74);
    const joined = await read();
    const wall = joined.walls.find(w => w.id === 'extend');
    near(wall.x1, -2); near(wall.x2, 1.3); near(wall.z2, 0);
    assert.equal(joined.walls.length, 3, 'T contact splits the host once');
    await click('#btn-undo');
    assert.deepEqual((await read()).walls, floorBefore.walls, 'one undo restores both sides');
    await click('#btn-redo');
    assert.deepEqual((await read()).walls, joined.walls);
    await click('#btn-undo');
    await select('box');
    const original = (await read()).furniture[0];
    assert.equal(original.entityId, 'climate.fixture');
    assert.ok(await page.locator('#selection-actions').evaluate(bar => bar.clientWidth >= bar.scrollWidth),
      'the full model toolbar fits next to the inspector');
    const right = () => page.evaluate(() => {
      const obj = magnets.entities.get('box');
      return magnets.localModelBounds(obj).applyMatrix4(obj.matrixWorld).max.x;
    });
    const wallFace = 1.3 - .12 / 2;
    const distance = wallFace - await right() - .055;
    await drag(frame, distance);
    near(await right(), wallFace);
    const placed = (await read()).furniture[0];
    near(placed.y, original.y); near(placed.rotY, original.rotY);
    assert.deepEqual(placed.scale, original.scale);
    await click('#btn-undo');
    await select('box');
    await click(snap);
    await drag(frame, distance);
    assert.ok(Math.abs(await right() - (wallFace - .055)) < .025, 'free drag retains the gap');
    await click('#selection-action-duplicate');
    await settle();
    const copies = (await read()).furniture;
    assert.equal(copies.length, 2);
    const copy = copies.find(item => item.id !== 'box');
    near(copy.rotY, original.rotY); near(copy.y, original.y);
    assert.deepEqual(copy.scale, original.scale);
    assert.ok(!copy.entityId);
    assert.equal(await page.evaluate(() => magnets.state.selected.userData.id), copy.id);
    await click('#btn-undo');
    assert.equal((await read()).furniture.length, 1);
    await click('#btn-redo');
    assert.equal((await read()).furniture.length, 2);
    assert.deepEqual(errors, []);
    t.diagnostic(width + 'x' + height + ' wall and furniture magnets, frame, copy, undo/redo passed');
    await context.close();
  }
});
