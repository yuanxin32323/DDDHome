import { seedSQLite } from './sqlite-browser-fixture.mjs';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const handleNames = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const sameVector = (a, b) => a.every((value, index) => Math.abs(value - b[index]) < 1e-5);

export async function resizeHandlesFlow(browser, baseUrl) {
  const output = await mkdtemp(path.join(tmpdir(), '3dhome-resize-handles-'));
  console.log(`Resize handles screenshots: ${output}`);
  for (const profile of [
    { width: 1440, height: 900, touch: false },
    { width: 1024, height: 768, touch: true },
  ]) {
    const context = await browser.newContext({ viewport: { width: profile.width, height: profile.height }, hasTouch: profile.touch });
    seedSQLite(context, { version: 5, revision: 1, idSeq: 100, activeFloorId: 'resize-handles', floors: [{
      id: 'resize-handles', name: '八点缩放验证', walls: [], doors: [], windows: [], zones: [], deviceCollections: [],
      floorBounds: { minX: -3, maxX: 3, minZ: -2.5, maxZ: 2.5 },
      // Leave room below the model so all four outward drags are legal in 3D.
      furniture: [{ id: 'small-furniture', type: 'box', x: -1, y: 1, z: .7, rotY: .2, scale: { x: .22, y: .22, z: .22 } }],
      devices: [{ id: 'small-device', name: '小吸顶灯模型', type: 'light', layerId: 'lighting', modelId: 'ceiling-light',
        x: .1, y: 1.3, z: -.6, rotY: -.15, scale: { x: .22, y: .22, z: .22 }, on: false, brightness: 0 }],
    }] });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/api/settings', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ haUrl: '', token: '', autoConnect: false }) }));
    const cdp = profile.touch ? await context.newCDPSession(page) : null;
    const read = id => page.evaluate(id => window.resizeHandlesRead(id), id);
    const activate = selector => profile.touch ? page.locator(selector).tap() : page.locator(selector).click();
    const pointClick = point => profile.touch ? page.touchscreen.tap(point.x, point.y) : page.mouse.click(point.x, point.y);
    const screenshot = name => page.screenshot({ path: path.join(output, `${profile.width}x${profile.height}-${name}.png`), fullPage: true });
    const ready = mode => page.waitForFunction(mode => {
      const current = window.resizeHandlesRead();
      return current.ready && !current.tweening && current.view === mode;
    }, mode);
    const settleCamera = async () => {
      await page.evaluate(async () => {
        let previous = window.resizeHandlesRead().camera, stable = 0;
        for (let step = 0; step < 180 && stable < 4; step++) {
          await new Promise(requestAnimationFrame);
          const next = window.resizeHandlesRead().camera;
          stable = next.every((value, index) => Math.abs(value - previous[index]) < 1e-8) ? stable + 1 : 0;
          previous = next;
        }
        if (stable < 4) throw new Error('Camera did not settle after viewport zoom');
      });
    };
    const select = async id => {
      if ((await read()).selected) {
        await pointClick(await page.evaluate(() => window.resizeHandlesPoint()));
        await page.waitForFunction(() => window.resizeHandlesRead().selected === null);
        await page.locator('#selection-frame').waitFor({ state:'hidden' });
        await page.locator('#selection-actions').waitFor({ state:'hidden' });
      }
      await pointClick(await page.evaluate(id => window.resizeHandlesPoint(id), id));
      await page.waitForFunction(id => window.resizeHandlesRead().selected === id, id);
      await page.locator('#selection-frame').waitFor({ state: 'visible' });
    };
    const settleFrame = () => page.evaluate(async () => {
      let previous = null, stable = 0;
      for (let frame = 0; frame < 120 && stable < 3; frame++) {
        await new Promise(requestAnimationFrame);
        const root = document.getElementById('selection-frame'), box = root?.querySelector('.selection-frame-box');
        const controls = [...(root?.querySelectorAll('.selection-resize-handle') || [])];
        const current = window.resizeHandlesRead();
        if (!root || root.hidden || !box || controls.length !== 8 || current.tweening || !current.ready || root.dataset.entityId !== current.selected) {
          previous = null; stable = 0; continue;
        }
        const geometry = [box, ...controls].flatMap(element => {
          const rect = element.getBoundingClientRect();
          return [rect.left, rect.top, rect.width, rect.height];
        });
        stable = previous && current.selected === previous.selected
          && geometry.every((value, index) => Math.abs(value - previous.geometry[index]) < .1)
          && current.camera.every((value, index) => Math.abs(value - previous.camera[index]) < 1e-6) ? stable + 1 : 0;
        previous = { geometry, camera: current.camera, selected: current.selected };
      }
      if (stable < 3) throw new Error(`Selection-frame projection did not settle: ${JSON.stringify(previous)}`);
    });
    const inspectHandles = async () => {
      // History restores the model immediately; its frame follows on the next render.
      await settleFrame();
      const handles = await page.locator('#selection-frame .selection-resize-handle').evaluateAll(buttons => buttons.map(button => {
        const rect = button.getBoundingClientRect(), style = getComputedStyle(button);
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return { name: button.dataset.resizeHandle, visible: !button.hidden && style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0,
          cover: hit?.parentElement?.className, disabled: button.disabled, hit: hit?.closest('.selection-resize-handle')?.dataset.resizeHandle || null,
          x: rect.left, y: rect.top, width: rect.width, height: rect.height };
      }));
      assert.deepEqual(handles.map(handle => handle.name).sort(), [...handleNames].sort(), 'every frame keeps all eight control points');
      for (const handle of handles) {
        assert.equal(handle.visible, true, `${handle.name} stays visible even on a tiny model`);
        assert.equal(handle.disabled, false, `${handle.name} remains usable for furniture/device models`);
        assert.ok(handle.width >= 43.9 && handle.height >= 43.9, `${handle.name} retains its 44px touch target`);
        assert.equal(handle.hit, handle.name, `${handle.name} center hits its own control point: ${handle.cover}`);
      }
      for (let first = 0; first < handles.length; first++) for (let second = first + 1; second < handles.length; second++) {
        const a = handles[first], b = handles[second];
        const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
        const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
        assert.ok(width <= .5 || height <= .5, `${a.name}/${b.name} touch targets must not overlap`);
      }
      return handles;
    };
    const drag = async (start, delta, expectedHandle) => {
      await settleFrame();
      // Re-read the target after projection settles instead of keeping coordinates
      // captured before an undo/redo render or workspace camera adjustment.
      start = await page.locator(expectedHandle ? `.selection-resize-handle[data-resize-handle="${expectedHandle}"]` : '.selection-frame-box').evaluate((target, expectedHandle) => {
        const rect = target.getBoundingClientRect(), point = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
        const hit = document.elementFromPoint(point.x, point.y);
        if (expectedHandle ? hit?.closest('.selection-resize-handle') !== target : hit?.closest('.selection-frame-box') !== target || hit.closest('.selection-resize-handle')) {
          throw new Error(`Settled drag target is obstructed: ${expectedHandle || 'frame interior'}`);
        }
        return point;
      }, expectedHandle);
      await page.evaluate(() => { window.resizeHandlesPresses = []; });
      if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: start.x, y: start.y, id: 1 }] });
      else { await page.mouse.move(start.x, start.y); await page.mouse.down(); }
      const press = await page.evaluate(() => window.resizeHandlesPresses.find(event => event.trusted));
      assert.equal(press?.handle || null, expectedHandle, `native drag starts on the intended target: ${JSON.stringify({ start, press })}`);
      for (let step = 1; step <= 8; step++) {
        const point = { x: start.x + delta.x * step / 8, y: start.y + delta.y * step / 8 };
        if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...point, id: 1 }] });
        else await page.mouse.move(point.x, point.y);
      }
      if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      else await page.mouse.up();
      await page.waitForFunction(() => !window.resizeHandlesRead().dragging);
    };
    const expectTransform = expected => page.waitForFunction(expected => {
      const actual = window.resizeHandlesRead(expected.id).object;
      return actual && ['position', 'scale'].every(key => actual[key].every((value, index) => Math.abs(value - expected[key][index]) < 1e-5))
        && Math.abs(actual.rotation - expected.rotation) < 1e-5;
    }, expected);

    try {
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      await page.evaluate(async () => {
        const [THREE, { state }, scene, view, floors, undo] = await Promise.all([
          import('three'), import('/js/state.js'), import('/js/scene.js'), import('/js/view.js'), import('/js/floors.js'), import('/js/undo.js'),
        ]);
        const ray = new THREE.Raycaster();
        const rayAt = (point, rect) => ray.setFromCamera(new THREE.Vector2((point.x - rect.left) / rect.width * 2 - 1, 1 - (point.y - rect.top) / rect.height * 2), scene.camera);
        window.resizeHandlesPresses = [];
        window.addEventListener('pointerdown', event => {
          window.resizeHandlesPresses.push({ trusted: event.isTrusted, pointer: event.pointerType, x: event.clientX, y: event.clientY,
            handle: event.target.closest?.('.selection-resize-handle')?.dataset.resizeHandle || null, target: event.target.id || event.target.className });
          if (window.resizeHandlesPresses.length > 20) window.resizeHandlesPresses.shift();
        }, true);
        window.resizeHandlesRead = id => {
          const object = scene.entities.get(id);
          let projectedSize = null;
          if (object) {
            object.updateWorldMatrix(true, true); scene.camera.updateMatrixWorld();
            const bounds = new THREE.Box3().setFromObject(object), rect = scene.canvas.getBoundingClientRect(), points = [];
            for (const x of [bounds.min.x, bounds.max.x]) for (const y of [bounds.min.y, bounds.max.y]) for (const z of [bounds.min.z, bounds.max.z]) {
              points.push(new THREE.Vector3(x, y, z).project(scene.camera));
            }
            projectedSize = { width: (Math.max(...points.map(point => point.x)) - Math.min(...points.map(point => point.x))) * rect.width / 2,
              height: (Math.max(...points.map(point => point.y)) - Math.min(...points.map(point => point.y))) * rect.height / 2 };
          }
          return { selected: state.selected?.userData.id || null, view: state.viewMode, ready: floors.isFloorSceneReady(), tweening: view.isViewTweening(),
            dragging: state.transformDragging, history: undo.historyState(), camera: [...scene.camera.position.toArray(), ...scene.orbit.target.toArray(), scene.camera.zoom],
            object: object ? { id, position: object.position.toArray(), scale: object.scale.toArray(), rotation: object.rotation.y, projectedSize } : null };
        };
        window.resizeHandlesPoint = id => {
          scene.camera.updateMatrixWorld();
          const rect = scene.canvas.getBoundingClientRect();
          if (id) {
            const object = scene.entities.get(id);
            if (!object) throw new Error(`Missing resize fixture ${id}`);
            object.updateWorldMatrix(true, true);
            const center = new THREE.Box3().setFromObject(object).getCenter(new THREE.Vector3()).project(scene.camera);
            const projected = { x: rect.left + (center.x + 1) * rect.width / 2, y: rect.top + (1 - center.y) * rect.height / 2 };
            for (let radius = 0; radius <= 30; radius += 1) for (const [dx, dy] of [[0, radius], [radius, 0], [0, -radius], [-radius, 0]]) {
              const point = { x: projected.x + dx, y: projected.y + dy };
              const hit = document.elementFromPoint(point.x, point.y);
              if (hit !== scene.canvas && hit?.closest('.device-label, .plan-device-name, .device-placeholder')?.dataset.id !== id) continue;
              rayAt(point, rect);
              if (ray.intersectObject(object, true).length) return point;
            }
            throw new Error(`No exposed model point for ${id}: ${JSON.stringify([projected,document.elementsFromPoint(projected.x,projected.y).map(el=>el.id||el.className)])}`);
          }
          for (let y = rect.top + 100; y < rect.bottom - 24; y += 40) for (let x = rect.left + 24; x < rect.right - 24; x += 40) {
            const point = { x, y };
            if (document.elementFromPoint(x, y) !== scene.canvas) continue;
            rayAt(point, rect);
            if (!ray.intersectObjects([...scene.entities.values()], true).length) return point;
          }
          throw new Error('No empty canvas point for resize-test deselection');
        };
      });
      await activate('#btn-edit-toggle');
      await ready('3d');
      for (const mode of ['3d', 'plan']) {
        if ((await read()).view !== mode) { await activate(mode === 'plan' ? '#btn-view-plan' : '#btn-view-3d'); await ready(mode); }
        for (const id of ['small-furniture', 'small-device']) {
          await select(id);
          const small = await read(id);
          assert.ok(small.object.projectedSize.width < 80 && small.object.projectedSize.height < 80, 'the fixture actually exercises a model smaller than the resize frame');
          await inspectHandles();
          await screenshot(`${mode}-${id}-small`);
          let reachedLargeFrame = false;
          // Devices stretch around their anchor. In perspective a 96px drag
          // can still leave a tiny lamp inside the frame's 96px minimum.
          const outward = id === 'small-device' ? 144 : 96;
          for (const [edge, delta] of [['n', { x: 0, y: -96 }], ['e', { x: outward, y: 0 }], ['s', { x: 0, y: 96 }], ['w', { x: -outward, y: 0 }]]) {
            const handles = await inspectHandles(), handle = handles.find(item => item.name === edge), before = await read(id);
            await drag({ x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 }, delta, edge);
            const resized = await read(id);
            const changedAxes = resized.object.scale.map((value, axis) => Math.abs(value - before.object.scale[axis]) > 1e-5 ? axis : -1).filter(axis => axis >= 0);
            assert.equal(changedAxes.length, 1, `${mode}/${edge}: an edge handle changes exactly one model dimension`);
            assert.ok(resized.object.scale[changedAxes[0]] > before.object.scale[changedAxes[0]], `${mode}/${edge}: dragging outward increases that dimension`);
            if (mode === 'plan') assert.notEqual(changedAxes[0], 1, 'plan edge dragging changes the footprint rather than model height');
            assert.ok(Math.abs(resized.object.rotation - before.object.rotation) < 1e-6, 'edge resizing preserves rotation');
            assert.equal(resized.history.undo, before.history.undo + 1, 'one edge drag commits one history entry');
            await inspectHandles();
            const grownFrame = await page.locator('.selection-frame-box').boundingBox();
            reachedLargeFrame ||= grownFrame.width > 100 || grownFrame.height > 100;
            if (edge === 'n') await screenshot(`${mode}-${id}-resized`);
            await activate('#btn-undo'); await expectTransform(before.object); await inspectHandles();
            await activate('#btn-redo'); await expectTransform(resized.object); await inspectHandles();
            await activate('#btn-undo'); await expectTransform(before.object); await inspectHandles();
          }
          assert.ok(reachedLargeFrame, 'the real edge drags exercise both small and large frames before returning to the small model');

          const beforeZoom = await read(id), wheelPoint = await page.evaluate(() => window.resizeHandlesPoint());
          await page.mouse.move(wheelPoint.x, wheelPoint.y); await page.mouse.wheel(0, 240); await settleCamera();
          assert.ok(!sameVector((await read()).camera, beforeZoom.camera), 'the viewport actually zooms before the small-handle check');
          await inspectHandles();
          await page.mouse.wheel(0, -240); await settleCamera(); await inspectHandles();
          await expectTransform(beforeZoom.object);
          assert.deepEqual((await read()).history, beforeZoom.history, 'viewport zoom leaves model history unchanged');

          await activate('#selection-actions [data-action="move"]');
          const center = await page.locator('.selection-frame-box').evaluate(box => {
            const rect = box.getBoundingClientRect(), point = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
            const hit = document.elementFromPoint(point.x, point.y);
            if (hit?.closest('.selection-frame-box') !== box || hit.closest('.selection-resize-handle')) throw new Error('Eight handles obstruct the frame interior');
            return point;
          });
          const beforeMove = await read(id);
          await drag(center, { x: 32, y: 22 }, null);
          const moved = await read(id);
          assert.ok(!sameVector(moved.object.position, beforeMove.object.position), 'the small frame interior still supports actual movement');
          assert.ok(sameVector(moved.object.scale, beforeMove.object.scale), 'interior movement cannot accidentally resize the model');
          assert.equal(moved.history.undo, beforeMove.history.undo + 1);
          await activate('#btn-undo'); await expectTransform(beforeMove.object); await inspectHandles();
        }
      }
      assert.deepEqual(errors, []);
      console.log(`Resize handles ${profile.width}x${profile.height} ${profile.touch ? 'touch' : 'mouse'}: eight reachable non-overlapping targets, four edge drags, history, zoom and interior movement passed in 3D/plan`);
    } catch (error) {
      await screenshot('failed').catch(() => {});
      console.error(`Resize handles failure ${profile.width}x${profile.height}: ${JSON.stringify(await read().catch(() => null))}`);
      throw error;
    } finally { await context.close(); }
  }
}
