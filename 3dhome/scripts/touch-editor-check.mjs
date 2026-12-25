import { seedSQLite } from './sqlite-browser-fixture.mjs';
import assert from 'node:assert/strict';
import { tapEditor, clickEditor, fillEditor } from './editor-ui-helpers.mjs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export async function touchEditorFlow(browser, baseUrl) {
  const output = await mkdtemp(join(tmpdir(), '3dhome-touch-editor-'));
  for (const profile of [
    { width: 768, height: 1024, touch: true },
    { width: 1024, height: 768, touch: true },
    { width: 1280, height: 800, touch: true },
    { width: 1440, height: 900, touch: false },
  ]) {
    const context = await browser.newContext({ viewport: { width: profile.width, height: profile.height }, hasTouch: profile.touch });
    seedSQLite(context, {
      version: 5, revision: 1, activeFloorId: 'touch-fixture', idSeq: 100,
      floors: [{ id: 'touch-fixture', name: 'Touch fixture', walls: [], doors: [], windows: [], furniture: [], zones: [],
        devices: [], deviceCollections: [], floorBounds: { minX: -5, maxX: 5, minZ: -4, maxZ: 4 } }],
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const tap = async selector => profile.touch ? tapEditor(page, selector) : clickEditor(page, selector);
    const action = name => tap(`#selection-actions [data-action="${name}"]`);
    const draw = name => tap(`#drawing-actions [data-draw-action="${name}"]`);
    const tool = name => tap(`[data-tool="${name}"]`);
    const read = () => page.evaluate(async () => {
      const { state } = await import('/js/state.js');
      const { entities } = await import('/js/scene.js');
      const all = [...entities.values()].map(object => ({ id: object.userData.id, kind: object.userData.kind, type: object.userData.type || null,
        x: object.position.x, y: object.position.y, z: object.position.z, rotation: object.rotation.y, scale: object.scale.toArray(), entityId: object.userData.entityId || null }));
      return { tool: state.currentTool, view: state.viewMode, wallStart: !!state.wallDrawStart,
        selected: state.selected?.userData.id, devices: state.devices.map(device => ({ id: device.id, x: device.x, y: device.y || 0, z: device.z, entityId: device.entityId || null })), all,
        history: (await import('/js/undo.js')).historyState() };
    });
    const settledCamera = async mode => {
      await page.evaluate(async () => {
        window.touchTestCamera = { scene: await import('/js/scene.js'), state: (await import('/js/state.js')).state };
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      await page.waitForFunction(mode => {
        const { scene, state } = window.touchTestCamera;
        return state.viewMode === mode && !state.viewTweening && Math.abs(scene.orbit._sphericalDelta.theta) < 1e-10
          && Math.abs(scene.orbit._sphericalDelta.phi) < 1e-10 && scene.orbit._panOffset.lengthSq() < 1e-20;
      }, mode);
      return page.evaluate(() => {
        const { camera, orbit } = window.touchTestCamera.scene;
        return { position: camera.position.toArray(), target: orbit.target.toArray(), zoom: camera.zoom };
      });
    };
    const worldPoint = (x, z, y = 0) => page.evaluate(async ({ x, y, z }) => {
      const THREE = await import('three');
      const { camera, canvas } = await import('/js/scene.js');
      const v = new THREE.Vector3(x, y, z).project(camera);
      const r = canvas.getBoundingClientRect();
      return { x: r.x + (v.x + 1) * r.width / 2, y: r.y + (1 - v.y) * r.height / 2 };
    }, { x, y, z });
    const pointTap = async point => profile.touch ? page.touchscreen.tap(point.x, point.y) : page.mouse.click(point.x, point.y);
    const modelCount = async kind => (await read()).all.filter(item => item.kind === kind).length;
    const cdp = profile.touch ? await context.newCDPSession(page) : null;
    const dragPoint = async (point, cancel = false) => {
      if (profile.touch) {
        const p = { ...point, id: 1 };
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] });
        for (let n = 1; n <= 8; n++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...p, x: p.x + n * 7, y: p.y + n * 2 }] });
        if (cancel) await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...p, x: p.x + 56, y: p.y + 16 }, { x: p.x + 90, y: p.y + 60, id: 2 }] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else {
        await page.mouse.move(point.x, point.y);
        await page.mouse.down();
        await page.mouse.move(point.x + 56, point.y + 16, { steps: 8 });
        await page.mouse.up();
      }
      await page.waitForTimeout(80);
    };
    const furniturePoint = id => page.evaluate(async id => {
      const THREE = await import('three');
      const { entities, camera, canvas } = await import('/js/scene.js');
      const object = entities.get(id);
      const point = new THREE.Box3().setFromObject(object).getCenter(new THREE.Vector3()).project(camera);
      const rect = canvas.getBoundingClientRect();
      const center = { x: rect.x + (point.x + 1) * rect.width / 2, y: rect.y + (1 - point.y) * rect.height / 2 };
      const ray = new THREE.Raycaster();
      for (let radius = 0; radius < 90; radius += 8) for (const [dx, dy] of [[0, radius], [radius, 0], [0, -radius], [-radius, 0]]) {
        const x = center.x + dx, y = center.y + dy;
        if (document.elementFromPoint(x, y) !== canvas) continue;
        ray.setFromCamera(new THREE.Vector2((x - rect.x) / rect.width * 2 - 1, 1 - (y - rect.y) / rect.height * 2), camera);
        if (ray.intersectObject(object, true).length) return { x, y };
      }
      throw new Error('No reachable furniture point');
    }, id);
    try {
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      await tap('#btn-edit-toggle');
      const originalCamera = await settledCamera('3d');
      await tool('wall');
      assert.equal((await read()).view, 'plan', 'drawing switches to plan without a keyboard');
      await draw('3d');
      const returnedCamera = await settledCamera('3d');
      assert.equal((await read()).tool, 'select', 'Return 3D exits drawing without leaving edit mode');
      for (const key of ['position', 'target']) assert.ok(returnedCamera[key].every((value, index) => Math.abs(value - originalCamera[key][index]) < 1e-6), `Return 3D restores original camera ${key}`);
      assert.ok(Math.abs(returnedCamera.zoom - originalCamera.zoom) < 1e-8, 'Return 3D restores original zoom');
      await tool('wall');
      await page.waitForTimeout(400);
      if (profile.touch) {
        const p = await worldPoint(-2, -1);
        const second = { x: p.x + 80, y: p.y + 30, id: 2 };
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...p, id: 1 }] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...p, id: 1 }, second] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        assert.equal((await read()).wallStart, false, 'two fingers cannot leave a wall starting point');
        assert.equal(await modelCount('wall'), 0);
      }
      const beforeWalls = (await read()).history.undo;
      for (const [x, z] of [[-3, -2], [3, -2], [3, 2]]) await pointTap(await worldPoint(x, z));
      await draw('back');
      assert.equal(await modelCount('wall'), 1, 'back removes only the latest wall segment');
      await pointTap(await worldPoint(3, 2));
      await pointTap(await worldPoint(-3, 2));
      await draw('close');
      assert.equal(await modelCount('wall'), 4, 'close makes one closed room');
      assert.equal((await read()).history.undo, beforeWalls + 1, 'closed wall chain is one undo transaction');
      await tap('#btn-undo');
      assert.equal(await modelCount('wall'), 0);
      await tap('#btn-redo');
      assert.equal(await modelCount('wall'), 4);
      await pointTap(await worldPoint(-1, -1));
      await pointTap(await worldPoint(1, -1));
      await draw('cancel');
      assert.equal(await modelCount('wall'), 4, 'cancel restores the structure before this chain');
      await pointTap(await worldPoint(-1, 1));
      await pointTap(await worldPoint(1, 1));
      await draw('finish');
      assert.equal(await modelCount('wall'), 5, 'finish commits an open wall line');
      await tap('#btn-undo');
      for (const [kind, x, z] of [['door', -1, -2], ['window', 1, 2]]) {
        await tool(kind);
        await pointTap(await worldPoint(x, z));
        assert.equal(await modelCount(kind), 1, `${kind} snaps onto a wall`);
        assert.equal((await read()).tool, 'select', 'opening placement exits after one item');
        await action('properties');
        await page.locator('#edit-panel').waitFor({ state: 'visible', timeout: 3000 });
        assert.equal(await page.locator('#edit-panel').isVisible(), true);
        await tap('#edit-panel-close');
      }
      await tool('furniture');
      const sofa = page.locator('.catalog-item').filter({ hasText: /沙发/ }).first();
      const beforeFurniture = (await read()).history.undo;
      if (profile.touch) await sofa.tap(); else await sofa.click();
      await page.waitForTimeout(100);
      assert.equal(await modelCount('furniture'), 1, 'directory tap adds exactly one furniture item');
      assert.equal((await read()).tool, 'select');
      assert.equal((await read()).history.undo, beforeFurniture + 1);
      assert.equal(await page.locator('#edit-panel').isVisible(), false, 'center add keeps full properties closed');
      const selected = (await read()).selected;
      assert.ok(selected);
      const furnitureBeforeDrag = (await read()).all.find(item => item.id === selected);
      await dragPoint(await furniturePoint(selected));
      const furnitureAfterDrag = (await read()).all.find(item => item.id === selected);
      assert.ok(Math.hypot(furnitureAfterDrag.x - furnitureBeforeDrag.x, furnitureAfterDrag.z - furnitureBeforeDrag.z) > .1, 'new furniture can immediately be dragged');
      assert.equal((await read()).history.undo, beforeFurniture + 2, 'furniture movement is separate from creation');
      if (profile.touch) {
        const historyBeforeCancel = (await read()).history.undo;
        await dragPoint(await furniturePoint(selected), true);
        const afterCancel = (await read()).all.find(item => item.id === selected);
        assert.deepEqual(afterCancel, furnitureAfterDrag, 'second finger cancels furniture movement without deleting the new item');
        assert.equal((await read()).history.undo, historyBeforeCancel);
      }
      const rotationBefore = (await read()).all.find(item => item.id === selected).rotation;
      await action('rotate');
      assert.ok(Math.abs((await read()).all.find(item => item.id === selected).rotation - rotationBefore - Math.PI / 2) < 1e-6, 'rotate action turns furniture exactly once');
      assert.equal(await modelCount('furniture'), 1, 'quick rotate does not add furniture');
      await page.locator('#edit-panel #ep-rot').waitFor();
      assert.equal(await page.locator('#ep-x, #ep-y, #ep-z, #ep-sx, #ep-sy, #ep-sz').count(), 0);
      await fillEditor(page, '#ep-rot', '45');
      await page.locator('#ep-rot').blur();
      const rotated = (await read()).all.find(item => item.id === selected);
      assert.ok(Math.abs(rotated.rotation - Math.PI / 4) < 1e-6);
      assert.deepEqual([rotated.x, rotated.z], [furnitureAfterDrag.x, furnitureAfterDrag.z], 'rotation preserves the dragged position');
      await tool('device');
      const beforeDevice = (await read()).history.undo;
      await tap('.device-catalog-item[data-device-type="light"] .device-keyboard-place');
      await page.waitForTimeout(100);
      let snapshot = await read();
      assert.equal(snapshot.devices.length, 1);
      assert.equal(snapshot.tool, 'select');
      assert.equal(snapshot.history.undo, beforeDevice + 1);
      assert.equal(await page.locator('#control-panel').isVisible(), false);
      assert.equal(await page.locator('#device-catalog-panel').isVisible(), false);
      const deviceId = snapshot.devices[0].id;
      const deviceLabel = await page.locator(`.device-label[data-id="${deviceId}"]`).boundingBox();
      assert.ok(deviceLabel);
      await dragPoint({ x: deviceLabel.x + deviceLabel.width / 2, y: deviceLabel.y + deviceLabel.height / 2 });
      const movedDevice = (await read()).devices[0];
      assert.ok(Math.hypot(movedDevice.x - snapshot.devices[0].x, movedDevice.z - snapshot.devices[0].z) > .1, 'new device can immediately be dragged');
      assert.equal((await read()).history.undo, beforeDevice + 2, 'device drag has its own history');
      const beforeBinding = (await read()).history.undo;
      await page.evaluate(async () => {
        const { ha } = await import('/js/devices-panel.js');
        ha.status = 'connected'; ha.ready = true; window.touchWrites = [];
        ha.callService = async (...args) => { window.touchWrites.push(args); };
        for (let i = 0; i < 60; i++) {
          const entity = { entity_id: `light.touch_${i}`, state: 'off', attributes: { friendly_name: `测试灯 ${i}`, supported_color_modes: ['brightness'], brightness: 0 } };
          ha.states.set(entity.entity_id, entity);
        }
      });
      await action('bind');
      const search = page.locator('.entity-picker-search');
      await search.fill('touch_42');
      await tap('.entity-picker-option[data-entity-id="light.touch_42"]');
      assert.equal((await read()).devices[0].entityId || '', '', 'candidate tap is not a binding commit');
      const pendingCandidate = page.locator('.entity-picker-pending');
      const confirmCandidate = page.locator('.entity-picker-dialog [data-action="confirm"]');
      const clearCandidate = page.locator('.entity-picker-dialog [data-action="clear-candidate"]');
      await search.fill('没有匹配实体');
      assert.equal(await page.locator('.entity-picker-option').count(), 0);
      assert.equal(await pendingCandidate.getAttribute('data-entity-id'), 'light.touch_42');
      assert.match(await pendingCandidate.innerText(), /待绑定：.*测试灯 42.*light\.touch_42/s, 'filtered-out candidate name and ID remain visible');
      assert.equal(await confirmCandidate.isDisabled(), false, 'searching does not silently discard the pending selection');
      assert.equal(await clearCandidate.evaluate(element => {
        const box = element.getBoundingClientRect(); return box.width >= 44 && box.height >= 44;
      }), true, 'canceling a candidate has a 44px target');
      if (profile.width === 1024) {
        await page.setViewportSize({ width: 844, height: 390 });
        await search.focus();
        await page.evaluate(() => {
          Object.defineProperty(window.visualViewport, 'height', { configurable: true, value: 253 });
          Object.defineProperty(window.visualViewport, 'offsetTop', { configurable: true, value: 12 });
          window.visualViewport.dispatchEvent(new Event('resize'));
        });
        await page.waitForTimeout(60);
        for (const element of [search, confirmCandidate, clearCandidate, pendingCandidate]) {
          assert.equal(await element.evaluate(element => {
            const box = element.getBoundingClientRect();
            const viewport = window.visualViewport;
            const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
            return box.top >= viewport.offsetTop && box.bottom <= viewport.offsetTop + viewport.height
              && box.left >= viewport.offsetLeft && box.right <= viewport.offsetLeft + viewport.width
              && (element === hit || element.contains(hit));
          }), true, 'pending summary, search and actions stay reachable inside the short keyboard viewport');
        }
        await page.screenshot({ path: join(output, '844x390-keyboard-pending-binding.png') });
        await page.evaluate(() => {
          delete window.visualViewport.height; delete window.visualViewport.offsetTop;
          window.visualViewport.dispatchEvent(new Event('resize'));
        });
        await page.setViewportSize({ width: profile.width, height: profile.height });
      }
      await tap('.entity-picker-dialog [data-action="clear-candidate"]');
      assert.equal(await pendingCandidate.isVisible(), false);
      assert.equal(await confirmCandidate.isDisabled(), true);
      assert.equal(await search.inputValue(), '没有匹配实体', 'canceling a pending candidate keeps the search');
      assert.equal((await read()).history.undo, beforeBinding, 'canceling a candidate creates no history or binding');
      await search.fill('touch_42');
      await tap('.entity-picker-option[data-entity-id="light.touch_42"]');
      await page.evaluate(async () => {
        const { ha } = await import('/js/devices-panel.js');
        window.touchRemovedCandidate = ha.states.get('light.touch_42');
        ha.states.delete('light.touch_42');
        for (const listener of ha.listeners) listener('light.touch_42', null, window.touchRemovedCandidate);
      });
      assert.equal(await confirmCandidate.isDisabled(), true, 'a removed candidate cannot be confirmed');
      assert.match(await pendingCandidate.innerText(), /待选失效：.*light\.touch_42/s);
      assert.match(await page.locator('.entity-picker-status').innerText(), /待选实体已失效/);
      await page.evaluate(async () => {
        const { ha } = await import('/js/devices-panel.js');
        ha.states.set('light.touch_42', window.touchRemovedCandidate);
        for (const listener of ha.listeners) listener('light.touch_42', window.touchRemovedCandidate, null);
      });
      assert.equal(await confirmCandidate.isDisabled(), false);
      await page.evaluate(async () => {
        const { ha } = await import('/js/devices-panel.js');
        const old = ha.states.get('light.touch_42');
        const next = { ...old, state: 'on', attributes: { ...old.attributes, friendly_name: '实时测试灯 42', brightness: 192 } };
        ha.states.set(next.entity_id, next);
        for (const listener of ha.listeners) listener(next.entity_id, next, old);
      });
      assert.equal(await search.inputValue(), 'touch_42', 'live HA events preserve binding search');
      assert.equal(await page.locator('.entity-picker-option[aria-selected="true"]').getAttribute('data-entity-id'), 'light.touch_42');
      assert.match(await pendingCandidate.innerText(), /实时测试灯 42.*light\.touch_42/s, 'HA name updates retain a clear pending summary');
      await tap('.entity-picker-dialog [data-action="confirm"]');
      assert.equal((await read()).devices[0].entityId, 'light.touch_42');
      assert.equal((await read()).history.undo, beforeBinding + 1, 'binding is separate from creation and movement');
      assert.equal(await page.evaluate(() => window.touchWrites.length), 0, 'binding sends no HA control calls');
      await tap('#btn-undo');
      assert.equal((await read()).devices[0].entityId || '', '');
      await tap('#btn-redo');
      assert.equal((await read()).devices[0].entityId, 'light.touch_42');
      await tap('#entity-select-picker-button');
      await page.evaluate(async () => (await import('/js/devices-panel.js')).ha._setStatus('disconnected'));
      assert.equal(await page.locator('.entity-picker-dialog [data-action="confirm"]').isDisabled(), true);
      assert.equal(await page.locator('.entity-picker-dialog [data-action="unbind"]').isDisabled(), true);
      assert.equal((await read()).devices[0].entityId, 'light.touch_42', 'offline retains original binding');
      await tap('.entity-picker-dialog [data-action="close"]');
      await tap('#panel-close');
      await tool('device');
      if (profile.touch) {
        const item = await page.locator('.device-catalog-item').first().boundingBox();
        const p = { x: item.x + item.width / 2, y: item.y + item.height / 2, id: 1 };
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...p, y: p.y - 45 }] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        assert.equal((await read()).devices.length, 1, 'scrolling directory does not add a device');
      } else {
        const item = await page.locator('.device-catalog-item[data-device-type="light"]').boundingBox();
        const destination = await worldPoint(2, 0);
        await page.mouse.move(item.x + 30, item.y + item.height / 2);
        await page.mouse.down();
        await page.mouse.move(destination.x, destination.y, { steps: 12 });
        await page.mouse.up();
        await page.waitForTimeout(100);
        assert.equal((await read()).devices.length, 2, 'mouse directory drag adds once without a second synthetic-click addition');
      }
      await tool('select');
      await tool('furniture');
      const fan = page.locator('.catalog-item').filter({ hasText: /^风扇$/ });
      if (profile.touch) await fan.tap(); else await fan.click();
      await page.waitForTimeout(100);
      const fanId = (await read()).selected;
      await page.evaluate(async () => {
        const { ha } = await import('/js/devices-panel.js');
        ha.status = 'disconnected'; ha.ready = false;
        const remote = { entity_id: 'fan.touch_fixture', state: 'off', attributes: { friendly_name: '触屏风扇', percentage: 0, supported_features: 1 } };
        ha.states.set(remote.entity_id, remote);
      });
      await action('bind');
      await page.locator('.entity-picker-search').fill('重连风扇');
      assert.equal(await page.locator('.entity-picker-option').count(), 0, 'offline furniture chooser starts without candidates');
      await page.evaluate(async () => {
        const { ha } = await import('/js/devices-panel.js');
        ha.states.get('fan.touch_fixture').attributes.friendly_name = '重连风扇';
        ha.ready = true;
        ha._setStatus('connected');
      });
      assert.equal(await page.locator('.entity-picker-search').inputValue(), '重连风扇', 'reconnect keeps the current query');
      await tap('.entity-picker-option[data-entity-id="fan.touch_fixture"]');
      await page.evaluate(async () => {
        const { ha } = await import('/js/devices-panel.js');
        const old = ha.states.get('fan.touch_fixture');
        const next = { ...old, attributes: { ...old.attributes, friendly_name: '实时风扇' } };
        ha.states.set(next.entity_id, next);
        for (const listener of ha.listeners) listener(next.entity_id, next, old);
      });
      await page.locator('.entity-picker-search').fill('实时风扇');
      assert.equal(await page.locator('.entity-picker-option[aria-selected="true"]').getAttribute('data-entity-id'), 'fan.touch_fixture', 'live friendly-name search preserves selected candidate');
      await tap('.entity-picker-dialog [data-action="confirm"]');
      assert.equal((await read()).all.find(item => item.id === fanId).entityId, 'fan.touch_fixture', 'furniture uses shared searchable binding');
      await tap('#ep-entity-picker-button');
      await tap('.entity-picker-dialog [data-action="unbind"]');
      assert.equal((await read()).all.find(item => item.id === fanId).entityId || '', '');
      await tap('#btn-undo');
      assert.equal((await read()).all.find(item => item.id === fanId).entityId, 'fan.touch_fixture', 'furniture unbind is undoable');
      assert.equal(await page.evaluate(() => window.touchWrites.length), 0, 'all binding operations remain read-only against HA');
      await tap('#edit-panel-close');
      await tap('#btn-save');
      const saved = await read();
      await page.screenshot({ path: join(output, `${profile.width}x${profile.height}-${profile.touch ? 'touch' : 'mouse'}.png`) });
      await page.reload({ waitUntil: 'networkidle' });
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      snapshot = await read();
      assert.equal(snapshot.devices.find(device => device.id === deviceId).entityId, 'light.touch_42');
      assert.equal(snapshot.all.length, saved.all.length, 'saved structure survives reload without fixture reseeding');
      const sorted = values => [...values].sort((a, b) => a.id.localeCompare(b.id));
      const compareSaved = (expected, actual, path = 'layout') => {
        if (typeof expected === 'number') { assert.ok(Math.abs(actual - expected) < 1e-6, `${path} survives reload: ${expected} -> ${actual}`); return; }
        if (Array.isArray(expected)) {
          assert.equal(actual.length, expected.length, `${path} length survives reload`);
          expected.forEach((value, index) => compareSaved(value, actual[index], `${path}[${index}]`));
          return;
        }
        if (expected && typeof expected === 'object') {
          assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort(), `${path} schema survives reload`);
          for (const key of Object.keys(expected)) compareSaved(expected[key], actual[key], `${path}.${key}`);
          return;
        }
        assert.equal(actual, expected, `${path} survives reload`);
      };
      compareSaved(sorted(saved.all), sorted(snapshot.all), 'entity transforms and bindings');
      compareSaved(sorted(saved.devices), sorted(snapshot.devices), 'device coordinates and bindings');
      assert.deepEqual(errors, []);
      console.log(`Touch editor ${profile.width}x${profile.height} ${profile.touch ? 'touch' : 'mouse'} passed`);
    } finally { await context.close(); }
  }
  console.log(`Touch editor screenshots: ${output}`);
  await catalogStateGestureFlow(browser, baseUrl);
}

export async function catalogStateGestureFlow(browser, baseUrl) {
  for (const profile of [
    { width: 1024, height: 768, touch: true },
    { width: 1280, height: 800, touch: true },
    { width: 1440, height: 900, touch: false },
  ]) {
    const context = await browser.newContext({ viewport: { width: profile.width, height: profile.height }, hasTouch: profile.touch });
    seedSQLite(context, { version: 5, revision: 1, activeFloorId: 'catalog-state', idSeq: 100,
      floors: [{ id: 'catalog-state', name: '目录实时状态', walls: [], doors: [], windows: [], furniture: [], zones: [],
        devices: [], deviceCollections: [], floorBounds: { minX: -4, maxX: 4, minZ: -3, maxZ: 3 } }] });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const cdp = profile.touch ? await context.newCDPSession(page) : null;
    const activate = selector => profile.touch ? page.locator(selector).tap() : page.locator(selector).click();
    const read = () => page.evaluate(async () => ({ devices: (await import('/js/state.js')).state.devices.map(item => ({ ...item })), history: (await import('/js/undo.js')).historyState() }));
    const emit = (id, name, removed = false) => page.evaluate(async ({ id, name, removed }) => {
      const { ha } = await import('/js/devices-panel.js');
      const old = ha.getState(id);
      const next = removed ? null : { ...old, entity_id: id, state: 'on', attributes: { ...old?.attributes, friendly_name: name, brightness: 204 } };
      ha._handleMessage({ type: 'event', event: { event_type: 'state_changed', data: { entity_id: id, old_state: old, new_state: next } } });
    }, { id, name, removed });
    const open = async id => {
      await activate('[data-workspace="devices"]');
      await page.locator('#device-catalog-search').fill(id);
      await page.locator(`.device-catalog-item[data-device-key="${id}"]`).waitFor({ state: 'visible' });
    };
    const press = async (id, control) => {
      const rowSelector = `.device-catalog-item[data-device-key="${id}"]`;
      const target = page.locator(`${rowSelector} ${control}`);
      await target.scrollIntoViewIfNeeded();
      await page.evaluate(selector => {
        const row = document.querySelector(selector);
        window.catalogPressedNodes = { row, name: row.querySelector('.device-catalog-name'), copy: row.querySelector('.device-catalog-copy'),
          add: row.querySelector('.device-keyboard-place'), handle: row.querySelector('.device-drag-handle'), scroll: document.getElementById('device-catalog-list').scrollTop };
      }, rowSelector);
      const box = await target.boundingBox();
      const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...point, id: 1 }] });
      else { await page.mouse.move(point.x, point.y); await page.mouse.down(); }
      return point;
    };
    const stable = async id => assert.equal(await page.evaluate(id => {
      const saved = window.catalogPressedNodes;
      const row = document.querySelector(`.device-catalog-item[data-device-key="${id}"]`);
      return row === saved.row && row?.querySelector('.device-catalog-name') === saved.name && row?.querySelector('.device-catalog-copy') === saved.copy
        && row?.querySelector('.device-keyboard-place') === saved.add && row?.querySelector('.device-drag-handle') === saved.handle
        && document.getElementById('device-catalog-list').scrollTop === saved.scroll;
    }, id), true, 'HA refresh keeps the pressed row, text region, buttons and scroll position');
    const release = async () => {
      if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      else await page.mouse.up();
    };
    const canvasPoint = () => page.evaluate(async () => {
      const area = (await import('/js/placement-space.js')).visibleEditingRect();
      for (let y = area.top + 140; y < area.bottom - 40; y += 60) for (let x = area.left + 80; x < area.right - 40; x += 60) {
        if (document.elementFromPoint(x, y)?.id === 'scene') return { x, y };
      }
      throw new Error('No reachable catalog drag destination');
    });
    try {
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      await activate('#btn-edit-toggle');
      await page.evaluate(async () => {
        const { ha } = await import('/js/devices-panel.js');
        const { state } = await import('/js/state.js');
        window.catalogDevicePlaced = id => state.devices.some(item => item.entityId === id);
        ha.ready = true; ha.status = 'connected'; window.catalogStateWrites = [];
        ha.callService = async (...args) => window.catalogStateWrites.push(args);
        for (const key of ['button', 'name', 'drag', 'removed', 'placed']) {
          const id = `light.catalog_${key}`;
          ha.states.set(id, { entity_id: id, state: 'off', attributes: { friendly_name: `目录 ${key}`, brightness: 0, supported_color_modes: ['brightness'] } });
        }
      });
      for (const [key, control] of [['button', '.device-keyboard-place'], ['name', '.device-catalog-name']]) {
        const id = `light.catalog_${key}`, name = `实时更新 ${key}`;
        await open(id);
        const before = await read();
        await press(id, control);
        await emit(id, name);
        await stable(id);
        assert.equal(await page.locator(`.device-catalog-item[data-device-key="${id}"] .device-catalog-name`).innerText(), name);
        await release();
        await page.waitForFunction(id => window.catalogDevicePlaced(id), id);
        await page.waitForTimeout(100);
        const after = await read(), device = after.devices.find(item => item.entityId === id);
        assert.equal(after.devices.length, before.devices.length + 1, 'press/update/release adds exactly one device');
        assert.equal(after.history.undo, before.history.undo + 1);
        assert.equal(device.name, name, 'creation reads the latest HA name');
        assert.equal(device.brightness, 80);
        await open(id);
        await stable(id);
        assert.equal(await page.locator(`.device-catalog-item[data-device-key="${id}"] .device-keyboard-place`).isDisabled(), true);
      }
      if (!profile.touch) {
        const id = 'light.catalog_drag';
        await open(id);
        const before = await read();
        await press(id, '.device-drag-handle');
        const point = await canvasPoint();
        await page.mouse.move(point.x, point.y, { steps: 10 });
        await page.locator('.device-drag-ghost').waitFor({ state: 'visible' });
        await emit(id, '拖动中的最新名称');
        await stable(id);
        assert.equal(await page.locator('.device-drag-ghost').count(), 1, 'HA refresh keeps the mouse drag session');
        await release();
        await page.waitForFunction(id => window.catalogDevicePlaced(id), id);
        await page.waitForTimeout(100);
        const after = await read();
        assert.equal(after.devices.length, before.devices.length + 1);
        assert.equal(after.devices.find(item => item.entityId === id).name, '拖动中的最新名称');
        assert.equal(after.history.undo, before.history.undo + 1);
      }
      for (const key of ['removed', 'placed']) {
        const id = `light.catalog_${key}`;
        await open(id);
        await press(id, profile.touch ? '.device-keyboard-place' : '.device-drag-handle');
        if (!profile.touch) {
          const point = await canvasPoint();
          await page.mouse.move(point.x, point.y, { steps: 10 });
          await page.locator('.device-drag-ghost').waitFor({ state: 'visible' });
        }
        if (key === 'placed') await page.evaluate(async id => {
          const { state } = await import('/js/state.js');
          state.devices.push({ id: 'externally-placed', entityId: id, name: '已被其他操作放置', type: 'light', layerId: 'lighting', collectionId: null, x: 3, y: 1.2, z: 2, on: false, brightness: 0, kelvin: 4000 });
          (await import('/js/device-state.js')).refreshDeviceViews({ rebuildLabels: true, save: false });
        }, id);
        await emit(id, '本次已失效', key === 'removed');
        if (key === 'removed') assert.equal(await page.locator(`.device-catalog-item[data-device-key="${id}"]`).count(), 0);
        else assert.equal(await page.locator(`.device-catalog-item[data-device-key="${id}"] .device-keyboard-place`).isDisabled(), true);
        assert.equal(await page.locator('.device-drag-ghost').count(), 0, 'entity removal/placement cancels a pending catalog drag');
        const invalidated = await read();
        await release();
        await page.waitForTimeout(100);
        assert.deepEqual(await read(), invalidated, 'releasing a removed or already placed entity creates no object or history');
      }
      assert.equal(await page.evaluate(() => window.catalogStateWrites.length), 0);
      assert.deepEqual(errors, []);
      console.log(`Catalog state gestures ${profile.width}x${profile.height} ${profile.touch ? 'touch' : 'mouse'}: retained press targets, latest names, drag continuity, deletion/duplicate cancellation and single creation passed`);
    } finally { await context.close(); }
  }
}
