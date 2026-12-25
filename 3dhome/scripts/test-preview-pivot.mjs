import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { testApplication } from './server-test-helpers.mjs';

const delta = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const close = (a, b, reason) => assert.ok(delta(a, b) < .5, reason + ': ' + delta(a, b).toFixed(3) + ' px');

async function read(page) {
  return page.evaluate(() => window.pivotProbe());
}

async function settle(page) {
  await page.evaluate(async () => {
    let last = window.pivotProbe(), stable = 0;
    for (let i = 0; i < 240 && stable < 4; i++) {
      await new Promise(requestAnimationFrame);
      const current = window.pivotProbe();
      stable = Math.abs(last.angle - current.angle) + Math.abs(last.x - current.x) + Math.abs(last.y - current.y) < 1e-5 ? stable + 1 : 0;
      last = current;
    }
  });
}

test('preview keeps the translated vertical axis fixed through rotation and zoom', async t => {
  const app = await testApplication(t, { dbPath: ':memory:' });
  app.store.savePreferences({ guided: true });
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  for (const [width, height, touch] of [[1280, 800, false], [1024, 768, true], [390, 844, true]]) {
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: touch });
    const errors = [];
    page.on('pageerror', error => {
      if (!errors.length) console.error(error.stack || error.message);
      errors.push(error.message);
    });
    await page.routeWebSocket(/.*/, ws => ws.close());
    await page.route('**/*', r => new URL(r.request().url()).origin === app.base ? r.continue() : r.abort());
    await page.goto(app.base);
    await page.locator('#boot-loader').waitFor({ state: 'hidden' });
    await page.evaluate(async () => {
      const THREE = await import('three');
      const scene = await import('/js/scene.js');
      const view = await import('/js/view.js');
      const floors = await import('/js/floors.js');
      const floor = (id, x, z) => ({ id, name: id,
        floorBounds: { minX: x - 4, maxX: x + 4, minZ: z - 3, maxZ: z + 3 },
        furniture: [{ id: id + '-fan', type: 'fan', x: x + 2, z, entityId: 'fan.synthetic' }],
        devices: [{ id: id + '-lamp', type: 'light', layerId: 'lighting', name: 'Lamp', x: x - 3, y: 1, z: z - 2 }],
      });
      floors.applyLayout({ version: 5, activeFloorId: 'A', floors: [floor('A', 8, -4), floor('B', -5, 3)] });
      view.fitCameraToLayout();
      const axis = new THREE.Vector3(8, scene.orbit.target.y, -4);
      window.pivotProbe = () => {
        const { camera, orbit, canvas } = scene;
        camera.updateMatrixWorld();
        const project = pos => {
          const p = pos.project(camera);
          return { x: (1 + p.x) * canvas.clientWidth / 2, y: (1 - p.y) * canvas.clientHeight / 2 };
        };
        return { ...project(axis.clone()), foot: project(axis.clone().setY(0)),
          angle: orbit.getAzimuthalAngle(), distance: camera.position.distanceTo(orbit.target),
          ready: floors.isFloorSceneReady() && !view.isViewTweening() };
      };
    });
    await settle(page);
    const before = await read(page);
    // On a phone the translated smart light label covers the middle of the canvas.
    const x = Math.round(width * .59), y = Math.round(height * (width < 768 ? .65 : .52));
    const dx = Math.round(width * .09), dy = Math.round(height * .065);
    const session = touch ? await page.context().newCDPSession(page) : null;
    async function drag(pan) {
      const offsetX = pan ? dx : -90, offsetY = pan ? dy : 0;
      if (touch) {
        // Move the centroid and pinch at the same time.
        const points = factor => (pan ? [-26,26] : [0]).map((offset, id) => ({
          id: id + 1, x: x + offset * (1 + factor * .3) + offsetX * factor, y: y + offsetY * factor,
        }));
        await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(0) });
        for (let i = 1; i <= 8; i++) await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(i / 8) });
        await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else {
        const button = pan ? 'right' : 'left';
        await page.mouse.move(x,y);
        await page.mouse.down({ button });
        await page.mouse.move(x + offsetX, y + offsetY, { steps: 8 });
        await page.mouse.up({ button });
      }
      await settle(page);
    }
    await drag(true);
    const moved = await read(page);
    await drag(false);
    const rotated = await read(page);
    console.log(width, { x: moved.x - before.x, y: moved.y - before.y,
      rotation: Math.abs(moved.angle - rotated.angle), drift: delta(moved, rotated), footDrift: delta(moved.foot, rotated.foot) });
    assert.ok(Math.abs(moved.angle - rotated.angle) > .2, 'actual yaw');
    if (touch) assert.ok(moved.distance < before.distance, 'simultaneous pinch zoom remains available');
    close(moved, { x: before.x + dx, y: before.y + dy }, 'drag follows pointer');
    close(rotated, moved, 'axis stays on screen');
    close(rotated.foot, moved.foot, 'foot of the axis stays fixed');
    await page.mouse.move(x,y);
    await page.mouse.wheel(0, -150);
    await settle(page);
    const zoomed = await read(page);
    assert.ok(zoomed.distance < rotated.distance, 'wheel zoom remains available');
    close(zoomed, moved, 'zoom locks to translated center');
    await drag(false);
    close(await read(page), moved, 'yaw after zoom');
    await page.evaluate(async () => (await import('/js/devices-panel.js')).openPanel('A-lamp'));
    await page.locator('#device-card-dialog').waitFor({ state: 'visible' });
    await settle(page);
    close(await read(page), moved, 'opening a control card preserves the composition');
    if (touch) {
      await page.setViewportSize({ width: height, height: width });
      await settle(page);
      await page.setViewportSize({ width, height });
      await settle(page);
      close(await read(page), moved, 'orientation changes with a card open preserve the pivot');
    }
    await page.locator('#panel-close').click();
    await page.locator('#device-card-dialog').waitFor({ state: 'hidden' });
    await settle(page);
    close(await read(page), moved, 'dismissing a control card preserves the composition');
    for (const id of ['plan','3d']) {
      await page.locator('#btn-view-' + id).click();
      await page.waitForFunction(() => window.pivotProbe().ready);
      await settle(page);
    }
    close(await read(page), moved, 'plan round trip');
    if (width >= 1024) {
      const toggle = page.locator('#room-deck-handle');
      await toggle.click();
      await settle(page);
      const hidden = await read(page);
      close(hidden, { x: width / 2 + dx, y: height / 2 + dy }, 'hiding room deck removes only workspace shift');
      await toggle.click();
      await settle(page);
      close(await read(page), moved, 'showing room deck restores the composition');
    } else {
      await page.locator('#room-deck-handle').tap();
      await page.locator('#room-deck-dialog #room-deck').waitFor();
      close(await read(page), moved, 'the full-screen deck keeps the translated pivot');
      await page.locator('#room-deck-close').tap();
      await settle(page);
      close(await read(page), moved, 'closing the overlay preserves the composition');
    }
    await page.evaluate(async () => {
      const { entities } = await import('/js/scene.js');
      (await import('/js/model-focus.js')).selectPreviewModel(entities.get('A-fan'), { focusCamera: true });
    });
    await settle(page);
    await page.locator('#model-focus-return').click();
    await settle(page);
    close(await read(page), moved, 'return from inspection restores user pan');
    for (const id of ['B','A']) {
      await page.locator('[data-floor-id=' + id + ']').click();
      await page.waitForFunction(() => window.pivotProbe().ready);
      await settle(page);
    }
    close(await read(page), before, 'floor switches reset the preview');
    assert.deepEqual(errors, []);
    await page.close();
  }
});
