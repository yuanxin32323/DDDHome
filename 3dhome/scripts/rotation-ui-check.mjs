import { seedSQLite } from './sqlite-browser-fixture.mjs';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const near = (a, b, tolerance = 1e-6) => Math.abs(a - b) <= tolerance;
const sameVector = (a, b) => a.every((value, index) => near(value, b[index]));

export async function rotationUIFlow(browser, baseUrl) {
  const output = await mkdtemp(path.join(tmpdir(), '3dhome-rotation-ui-'));
  console.log(`Rotation UI screenshots: ${output}`);
  for (const profile of [
    { width: 1440, height: 900, touch: false },
    { width: 1024, height: 768, touch: true },
    { width: 768, height: 1024, touch: true },
  ]) {
    const context = await browser.newContext({ viewport: { width: profile.width, height: profile.height }, hasTouch: profile.touch });
    seedSQLite(context, { version: 5, revision: 1, idSeq: 100, activeFloorId: 'rotation-ui', floors: [{
      id: 'rotation-ui', name: '旋转指示验证', walls: [], doors: [], windows: [], zones: [], deviceCollections: [],
      floorBounds: { minX: -4, maxX: 4, minZ: -3, maxZ: 3 },
      furniture: [{ id: 'rotation-furniture', type: 'box', x: -1.3, y: 0, z: 1.1, rotY: .35, scale: { x: 1.5, y: 1, z: 1.3 } }],
      devices: [{ id: 'rotation-device', name: '隔离灯带模型', type: 'light', layerId: 'lighting', modelId: 'light-strip',
        x: -.2, y: 1.8, z: -.9, rotY: -.25, scale: { x: 2.6, y: 1, z: 1 }, on: false, brightness: 0 }],
    }] });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/api/settings', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ haUrl: '', token: '', autoConnect: false }) }));
    const cdp = profile.touch ? await context.newCDPSession(page) : null;
    const indicator = page.locator('#selection-rotation-indicator');
    const activate = selector => profile.touch ? page.locator(selector).tap() : page.locator(selector).click();
    const clickPoint = point => profile.touch ? page.touchscreen.tap(point.x, point.y) : page.mouse.click(point.x, point.y);
    const read = id => page.evaluate(id => window.rotationUiRead(id), id);
    const ready = mode => page.waitForFunction(mode => {
      const current = window.rotationUiRead();
      return current.ready && !current.tweening && current.view === mode;
    }, mode);
    const screenshot = name => page.screenshot({ path: path.join(output, `${profile.width}x${profile.height}-${name}.png`), fullPage: true });

    const deselect = async () => {
      await clickPoint(await page.evaluate(() => window.rotationUiBlankPoint()));
      await page.waitForFunction(() => window.rotationUiRead().selected === null);
      await indicator.waitFor({ state: 'hidden' });
    };
    const select = async id => {
      if ((await read()).selected !== id) {
        if ((await read()).selected) await deselect();
        await clickPoint(await page.evaluate(id => window.rotationUiEntityPoint(id), id));
      }
      await page.waitForFunction(id => window.rotationUiRead().selected === id, id);
      await page.locator('#selection-frame').waitFor({ state: 'visible' });
    };
    const assertIndicator = async id => {
      await indicator.waitFor({ state: 'visible' });
      await page.waitForFunction(id => {
        const current = window.rotationUiRead(id);
        const text = document.querySelector('#selection-rotation-indicator .selection-rotation-angle')?.textContent || '';
        const match = /^旋转 (-?\d+\.\d)°$/.exec(text);
        return current.selected === id && match && Math.abs(Number(match[1]) - current.object.rotation * 180 / Math.PI) <= .051;
      }, id);
      assert.equal(await page.locator('#selection-frame').getAttribute('data-transform-mode'), 'rotate');
      assert.equal(await page.locator('.selection-resize-handle:visible').count(), 0, 'no resize targets during rotation');
      assert.equal(await indicator.evaluate(element => getComputedStyle(element).pointerEvents), 'none', 'the visual indicator must not capture the drag');
      assert.equal(await indicator.locator('svg').isVisible(), true, 'the rotation ring is rendered');
      assert.ok(await indicator.locator('svg path[d]').count() > 0, 'the direction marker is present');
      assert.doesNotMatch(await indicator.locator('.selection-rotation-angle').textContent(), /-0\.0°/, 'near-zero angles do not display negative zero');
      const current = await read(id);
      assert.equal(current.legacyTransform, false, 'the visual indicator does not restore the old axis controls');
      return current;
    };
    const rotateMode = async id => {
      const before = await read(id);
      await activate('#selection-actions [data-action="rotate-mode"]');
      await assertIndicator(id);
      assert.equal((await read(id)).history.undo, before.history.undo, 'switching transform mode does not add history');
    };
    // Exercise the transparent part of the former 44px edge and corner targets.
    const framePoint = async (from = 'center') => {
      const box = await page.locator('.selection-frame-box').boundingBox();
      return {
        x: box.x + (from === 'center' ? box.width / 2 : box.width - 12),
        y: box.y + (from === 'corner' ? box.height - 12 : box.height / 2),
      };
    };
    const startDrag = async from => {
      const start = await framePoint(from);
      const direction = await page.evaluate(start => {
        const rect = document.getElementById('scene').getBoundingClientRect();
        for (const sign of [1, -1]) {
          const x = start.x + sign * 84;
          const hit = document.elementFromPoint(x, start.y);
          if (x > rect.left + 10 && x < rect.right - 10 && (hit === document.getElementById('scene') || hit?.closest('#selection-frame'))) return sign;
        }
        throw new Error('No unobstructed horizontal rotation destination');
      }, start);
      let current = { ...start };
      await page.evaluate(() => { window.rotationUiPresses = []; });
      if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: start.x, y: start.y, id: 1 }] });
      else { await page.mouse.move(start.x, start.y); await page.mouse.down(); }
      const press = await page.evaluate(() => window.rotationUiPresses.find(event => event.trusted));
      assert.ok(press?.target === 'selection-frame-box' && !press.resizeHandle, `native press must reach the frame interior: ${JSON.stringify({ start, press })}`);
      return {
        async move(distance) {
          const destination = { x: start.x + direction * distance, y: start.y };
          if (cdp) {
            for (let step = 1; step <= 6; step++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{
              x: current.x + (destination.x - current.x) * step / 6, y: current.y, id: 1,
            }] });
          } else await page.mouse.move(destination.x, destination.y, { steps: 6 });
          current = destination;
        },
        async release() {
          if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
          else await page.mouse.up();
        },
        async cancel() {
          if (cdp) {
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: current.x, y: current.y, id: 1 }, { x: start.x - direction * 36, y: start.y + 48, id: 2 }] });
          } else await page.keyboard.press('Escape');
          await this.release();
        },
      };
    };
    const assertUnchangedShape = (before, after) => {
      assert.ok(sameVector(after.object.position, before.object.position), 'rotation preserves the model position');
      assert.ok(sameVector(after.object.scale, before.object.scale), 'rotation preserves the model scale');
      if (after.object.kind === 'device') assert.ok(near(after.deviceRotation, after.object.rotation), 'model and saved device rotation remain synchronized');
    };
    const checkPinchAfterTap = async id => {
      await clickPoint(await framePoint('edge'));
      const before = await assertIndicator(id);
      const { x, y } = await framePoint();
      const pair = (dx, dy) => [{ id: 1, x: x - dx, y: y - dy }, { id: 2, x: x + dx, y: y + dy }];
      const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
      await touch('touchStart', pair(20, 0).slice(0, 1));
      await touch('touchStart', pair(20, 0));
      for (let i = 1; i <= 6; i++) {
        const angle = i * Math.PI / 12, radius = 20 + 2 * i;
        await touch('touchMove', pair(radius * Math.cos(angle), radius * Math.sin(angle)));
      }
      await touch('touchEnd', []);
      const after = await assertIndicator(id);
      assert.ok(after.cameraZoom > before.cameraZoom * 1.1, 'two fingers spread on the selection zoom the camera');
      assert.deepEqual(after.object, before.object, 'a pinch and twist must not edit the selected model');
      assert.deepEqual(after.history, before.history);
    };

    try {
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      await page.evaluate(async () => {
        const [THREE, { state }, scene, view, floors, undo] = await Promise.all([
          import('three'), import('/js/state.js'), import('/js/scene.js'), import('/js/view.js'), import('/js/floors.js'), import('/js/undo.js'),
        ]);
        const raycaster = new THREE.Raycaster();
        const rayAt = (point, rect) => raycaster.setFromCamera(new THREE.Vector2((point.x - rect.left) / rect.width * 2 - 1, 1 - (point.y - rect.top) / rect.height * 2), scene.camera);
        window.rotationUiPresses = [];
        window.addEventListener('pointerdown', event => {
          window.rotationUiPresses.push({ trusted: event.isTrusted, type: event.pointerType, x: event.clientX, y: event.clientY,
            target: event.target.id || event.target.className, resizeHandle: event.target.closest?.('.selection-resize-handle')?.dataset.resizeHandle || null });
          if (window.rotationUiPresses.length > 20) window.rotationUiPresses.shift();
        }, true);
        window.rotationUiRead = id => {
          const object = scene.entities.get(id);
          return { selected: state.selected?.userData.id || null, view: state.viewMode, mode: state.gizmoMode,
            ready: floors.isFloorSceneReady(), tweening: view.isViewTweening(), dragging: state.transformDragging,
            orbitEnabled: scene.orbit.enabled, cameraZoom: scene.camera.isOrthographicCamera
              ? scene.camera.zoom : 1 / scene.camera.position.distanceTo(scene.orbit.target),
            history: undo.historyState(), legacyTransform: !!scene.transform.object || scene.transform.enabled || scene.transform.visible,
            deviceRotation: state.devices.find(device => device.id === id)?.rotY,
            object: object ? { kind: object.userData.kind, rotation: object.rotation.y, position: object.position.toArray(), scale: object.scale.toArray() } : null };
        };
        window.rotationUiEntityPoint = id => {
          const object = scene.entities.get(id);
          if (!object) throw new Error(`Missing fixture model: ${id}`);
          object.updateWorldMatrix(true, true); scene.camera.updateMatrixWorld();
          const projected = new THREE.Box3().setFromObject(object).getCenter(new THREE.Vector3()).project(scene.camera);
          const rect = scene.canvas.getBoundingClientRect();
          const center = { x: rect.left + (projected.x + 1) * rect.width / 2, y: rect.top + (1 - projected.y) * rect.height / 2 };
          for (let radius = 0; radius <= 80; radius += 4) for (const [dx, dy] of [[0, radius], [radius, 0], [0, -radius], [-radius, 0]]) {
            const point = { x: center.x + dx, y: center.y + dy };
            const hit = document.elementFromPoint(point.x, point.y);
            if (hit !== scene.canvas && hit?.closest('.device-label, .plan-device-name')?.dataset.id !== id) continue;
            rayAt(point, rect);
            if (raycaster.intersectObject(object, true).length) return point;
          }
          throw new Error(`No exposed canvas hit for ${id}: ${JSON.stringify(center)}`);
        };
        window.rotationUiBlankPoint = () => {
          const rect = scene.canvas.getBoundingClientRect();
          scene.camera.updateMatrixWorld();
          for (let y = rect.top + 80; y < rect.bottom - 24; y += 40) for (let x = rect.left + 24; x < rect.right - 24; x += 40) {
            const point = { x, y };
            if (document.elementFromPoint(x, y) !== scene.canvas) continue;
            rayAt(point, rect);
            if (!raycaster.intersectObjects([...scene.entities.values()], true).length) return point;
          }
          throw new Error('No exposed empty canvas point for deselection');
        };
      });
      await activate('#btn-edit-toggle');
      await ready('3d');
      for (const mode of ['3d', 'plan']) {
        if ((await read()).view !== mode) {
          await activate(mode === 'plan' ? '#btn-view-plan' : '#btn-view-3d');
          await indicator.waitFor({ state: 'hidden' });
          await ready(mode);
        }
        for (const id of ['rotation-furniture', 'rotation-device']) {
          await deselect();
          await select(id);
          assert.equal(await indicator.isVisible(), false, 'a newly selected model starts without a rotation indicator');
          await rotateMode(id);
          const before = await read(id);
          await clickPoint(await framePoint('corner'));
          const tapped = await assertIndicator(id);
          assert.deepEqual(tapped.object, before.object, 'a corner tap does not transform the model');
          assert.deepEqual(tapped.history, before.history);
          assert.equal(tapped.orbitEnabled, true, 'releasing without dragging restores camera controls');
          const drag = await startDrag('edge');
          await drag.move(42);
          await page.waitForFunction(id => window.rotationUiRead(id).dragging, id);
          const during = await assertIndicator(id);
          assert.ok(Math.abs(during.object.rotation - before.object.rotation) > .1, 'angle changes before the pointer is released');
          assert.equal(during.history.undo, before.history.undo, 'an in-progress rotation has not committed history');
          assertUnchangedShape(before, during);
          await screenshot(`${mode}-${id}-dragging`);
          await drag.move(84);
          const later = await assertIndicator(id);
          assert.ok(Math.abs(later.object.rotation - during.object.rotation) > .1, 'the indicator keeps updating during the same drag');
          await drag.release();
          await page.waitForFunction(() => !window.rotationUiRead().dragging);
          const rotated = await assertIndicator(id);
          assertUnchangedShape(before, rotated);
          assert.equal(rotated.history.undo, before.history.undo + 1, 'one rotation gesture adds one history entry');

          await activate('#btn-undo');
          await page.waitForFunction(({ id, rotation }) => Math.abs(window.rotationUiRead(id).object.rotation - rotation) < 1e-6, { id, rotation: before.object.rotation });
          await assertIndicator(id);
          await activate('#btn-redo');
          await page.waitForFunction(({ id, rotation }) => Math.abs(window.rotationUiRead(id).object.rotation - rotation) < 1e-6, { id, rotation: rotated.object.rotation });
          await assertIndicator(id);

          const beforeCancel = await read(id), canceledDrag = await startDrag();
          await canceledDrag.move(56);
          assert.ok(Math.abs((await assertIndicator(id)).object.rotation - beforeCancel.object.rotation) > .1);
          await canceledDrag.cancel();
          await page.waitForFunction(() => !window.rotationUiRead().dragging);
          const canceled = await read(id);
          assert.ok(near(canceled.object.rotation, beforeCancel.object.rotation), 'canceling the gesture restores its starting rotation');
          assertUnchangedShape(beforeCancel, canceled);
          assert.deepEqual(canceled.history, beforeCancel.history, 'canceling a gesture preserves undo and redo history');
          if (canceled.selected === id) await assertIndicator(id);
          else await indicator.waitFor({ state: 'hidden' });

          await select(id);
          if ((await read()).mode !== 'rotate') await rotateMode(id);
          const resumedBefore = await read(id), resumed = await startDrag('corner');
          await resumed.move(42); await resumed.release();
          await page.waitForFunction(() => !window.rotationUiRead().dragging);
          const afterCorner = await assertIndicator(id);
          assert.ok(Math.abs(afterCorner.object.rotation - resumedBefore.object.rotation) > .1, 'a corner drag rotates after cancellation');
          assertUnchangedShape(resumedBefore, afterCorner);
          await activate('#selection-actions [data-action="move"]');
          await indicator.waitFor({ state: 'hidden' });
          assert.equal(await page.locator('.selection-resize-handle:visible:enabled').count(), 8, 'move restores all resize targets');
          await rotateMode(id);
          await deselect();
          await select(id);
          await rotateMode(id);
          if (cdp && id === 'rotation-device') await checkPinchAfterTap(id);
        }
      }
      await activate('#btn-edit-toggle');
      await indicator.waitFor({ state: 'hidden' });
      assert.deepEqual(errors, []);
      console.log(`Rotation UI ${profile.width}x${profile.height} ${profile.touch ? 'touch + pinch' : 'mouse'}: furniture/device, 3D/plan, edges and corners, live angle, history, cancellation and indicator lifecycle passed`);
    } catch (error) {
      await screenshot('failed').catch(() => {});
      console.error(`Rotation UI failure ${profile.width}x${profile.height}: ${JSON.stringify(await read().catch(() => null))}`);
      throw error;
    } finally { await context.close(); }
  }
}
