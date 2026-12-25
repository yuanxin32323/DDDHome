import { clickEditor } from './editor-ui-helpers.mjs';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { buildAllFloorDevices } from '../js/all-floor-devices.js';

export async function allFloorPreviewFlow(browser, baseUrl) {
  const source = [{ id: 'f:1', devices: [{ id: 'same', y: 0, collectionId: 'group' }], deviceCollections: [{ id: 'group', y: 0 }] },
    { id: 'f2', devices: [{ id: 'same', y: 1 }], deviceCollections: [] }];
  const before = JSON.stringify(source);
  const projected = buildAllFloorDevices(source, 4);
  assert.equal(new Set(projected.devices.map(device => device.id)).size, 2);
  assert.deepEqual(projected.devices.map(device => device.y), [0, 5]);
  assert.equal(projected.devices[0].collectionId, projected.collections[0].id);
  assert.equal(JSON.stringify(source), before);
  const screenshots = process.env.UI_REGRESSION_SCREENSHOTS || path.join(tmpdir(), `3dhome-all-preview-${process.pid}`);
  await mkdir(screenshots, { recursive: true });
  for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
    const touch = viewport.width < 1000;
    const context = await browser.newContext({ viewport, hasTouch: touch, reducedMotion: 'reduce' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const press = locator => touch ? locator.tap() : locator.click();
    const deck = page.locator('#scene-deck');
    const tiles = deck.locator('.scene-tile');
    const closeScenes = async () => {
      await press(deck.locator('#scene-deck-close'));
      await deck.waitFor({ state: 'hidden' });
      // Layout schedules WebGL and leader projection on the next paint.
      await page.evaluate(() => new Promise(requestAnimationFrame));
    };
    const checkFloorScenes = async floor => {
      await page.locator(`#scene-deck[data-floor="${floor}"]`).waitFor({ state: 'visible' });
      await page.locator('#room-deck').waitFor({ state: 'hidden' });
      const names = await tiles.allTextContents();
      assert.equal(names.length, 3);
      names.forEach((text, i) => assert.ok(text.includes(floor + ' 场景 ' + (i + 1)), 'only this floor, in configured order'));
      const [first, second, third] = await tiles.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
      assert.ok(first.right <= second.left && first.y === second.y && first.x === third.x && first.bottom <= third.top,
        'scenes form two columns, including the unpaired last scene');
      const box = await deck.boundingBox();
      assert.ok(box.x + box.width <= viewport.width + 1 && box.x + box.width / 2 > viewport.width / 2 - 1,
        'the scene list fits on the right');
    };
    try {
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      await page.evaluate(async () => {
        const { state } = await import('/js/state.js');
        const floors = await import('/js/floors.js');
        const scene = await import('/js/scene.js');
        window.allPreviewTest = { state, floors, scene };
        const devices = ['lighting', 'curtains', 'security', 'env', 'devices'].map((layerId, i) => ({
          id: 'shared-' + i, layerId, type: ['light', 'cover', 'binary_sensor', 'sensor', 'switch'][i],
          name: layerId, x: 0, z: 0, y: 1.2, on: true, brightness: 60, entityId: null, collectionId: null,
        }));
        // The cover and switch now share a preview category. Keep both labels reachable.
        devices[4].x = -2.5;
        devices[4].z = 1.5;
        devices[0].collectionId = 'shared-group';
        devices.push({ ...devices[0], id: 'shared-extra-light', x: 0.2 });
        const floor = id => ({ id, name: id, walls: [], furniture: [], doors: [], windows: [], zones: [],
          devices: structuredClone(devices), deviceCollections: [{ id: 'shared-group', layerId: 'lighting', name: 'Lights', x: 0, y: 1.2, z: 0 }],
          sceneTags: [1, 2, 3].map(i => ({ id: 'tag-' + i, name: id + ' 场景 ' + i, entityId: 'scene.' + id + '_' + i })),
          floorBounds: { minX: -4, maxX: 4, minZ: -3, maxZ: 3 } });
        floors.applyLayout({ version: 5, activeFloorId: 'floor2', floors: [floor('floor1'), floor('floor2')] });
        state.currentMode = 'lighting';
        window.allPreviewTest.before = JSON.stringify(floors.serializeLayout().floors);
        floors.showAllFloorsView();
      });
      await page.waitForFunction(() => window.allPreviewTest.state.showAllFloors && window.allPreviewTest.scene.orbit.enabled);
      await page.waitForTimeout(350);
      const animatedHandoff = await page.evaluate(async () => {
        const { scene, floors, state } = window.allPreviewTest;
        const original = scene.deviceLights.get('all:floor2:shared-0');
        const uuid = original.uuid, intensity = original.intensity;
        const samples = [];
        floors.switchToFloor('floor2');
        const started = performance.now();
        await new Promise(resolve => {
          const sample = () => {
            const light = [...scene.deviceLights.values()].find(l => l.userData.floorId === 'floor2' && l.userData.sourceId === 'shared-0');
            const lift = scene.home.children.find(c => c.userData?.isStackedFloor && c.userData.floorId === 'floor2');
            samples.push({ same: light?.uuid === uuid, intensity: light?.intensity || 0,
              error: light ? Math.abs(light.position.y - 2.1 - (lift?.position.y || 0)) : 999 });
            if (performance.now() - started > 1250) resolve(); else requestAnimationFrame(sample);
          };
          requestAnimationFrame(sample);
        });
        const on = state.devices.find(d => d.id === 'shared-0')?.on;
        floors.showAllFloorsView();
        return { samples, intensity, on };
      });
      assert.equal(animatedHandoff.on, true);
      assert.ok(animatedHandoff.samples.every(s => s.same && s.intensity >= animatedHandoff.intensity * 0.99), 'full All-to-single animation preserves lit light identity and intensity');
      assert.ok(animatedHandoff.samples.every(s => s.error < 0.001), 'full animation light tracks its moving floor');
      await page.waitForFunction(() => window.allPreviewTest.state.showAllFloors && window.allPreviewTest.scene.orbit.enabled);
      for (const layer of ['lighting', 'devices', 'env', 'security']) {
        await clickEditor(page, `#mode-tabs [data-mode="${layer}"]`);
        const result = await page.evaluate(() => {
          const { scene } = window.allPreviewTest;
          return { labels: document.querySelectorAll('.device-label').length,
            leaders: document.querySelectorAll('.device-label-leader').length,
            lights: [...scene.deviceLights.values()].map(light => ({ y: light.position.y, target: light.userData.targetIntensity })) };
        });
        assert.equal(result.labels, 0, `${layer}: All preview contains no device or collection labels`);
        assert.equal(result.leaders, 0, `${layer}: All preview contains no label leaders`);
        assert.equal(await page.locator('#device-label-overflow').isVisible(), false, `${layer}: no overflow label`);
        assert.equal(result.lights.length, 4, `${layer}: hiding labels preserves all four light sources`);
        assert.equal(new Set(result.lights.map(light => light.y)).size, 2, `${layer}: sources remain at both floor elevations`);
        assert.ok(result.lights.every(light => light.target > 0), `${layer}: switching layers does not turn lights off`);
      }
      await clickEditor(page, '#mode-tabs [data-mode="lighting"]');
      const rows = page.locator('#floor-callouts .floor-callout');
      const checkNames = async () => {
        await rows.nth(1).waitFor({ state: 'visible' });
        assert.deepEqual(await rows.allTextContents(), ['floor2', 'floor1']);
        const anchors = await page.locator('#floor-callouts circle').evaluateAll(nodes =>
          nodes.map(dot => [Number(dot.getAttribute('cx')), Number(dot.getAttribute('cy'))]));
        const [upper, lower] = await rows.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
        assert.ok(upper.bottom <= lower.top + .5 && lower.right <= viewport.width && upper.x > viewport.width / 2,
          'floor names fit the right side without overlap');
        assert.ok(anchors.length === 2 && anchors.every(([x]) => x > 0 && x < upper.left),
          'both leaders point from a model edge to the right: ' + JSON.stringify({ anchors, upper, lower }));
        return anchors;
      };
      const firstAnchors = await checkNames();
      const [startX, startY] = firstAnchors[0];
      await page.mouse.move(startX - 18, startY + 2);
      await page.mouse.down();
      await page.mouse.move(startX - 92, startY + 4, { steps: 10 });
      await page.mouse.up();
      await page.waitForTimeout(500);
      assert.ok(await page.evaluate(() => window.allPreviewTest.state.showAllFloors), 'rotating a model must not select it');
      assert.notDeepEqual(await checkNames(), firstAnchors, 'leaders follow the projected plate after rotation');
      await press(page.locator('#scene-deck-toggle'));
      await deck.waitFor({ state: 'visible' });
      const allScenes = await tiles.allTextContents();
      assert.equal(allScenes.length, 6, 'All scenes includes both floors even when scene IDs repeat');
      for (const id of ['floor1', 'floor2']) assert.equal(allScenes.filter(text => text.includes(id)).length, 3);
      await closeScenes();
      const display = await page.evaluate(() => {
        const { scene, floors, before } = window.allPreviewTest;
        return { stored: JSON.stringify(floors.serializeLayout().floors), before,
          lightHeights: [...scene.deviceLights.values()].map(light => light.position.y) };
      });
      assert.equal(display.stored, display.before, 'All display and gestures do not alter floor snapshots');
      assert.equal(new Set(display.lightHeights).size, 2, 'lights illuminate both elevations');
      await page.evaluate(async () => {
        const { ha } = await import('/js/devices-panel.js');
        const { state } = window.allPreviewTest;
        state.floorsStore[0].devices[0].entityId = 'light.mock_all';
        ha.states.set('light.mock_all', { entity_id: 'light.mock_all', state: 'off', attributes: { brightness: 0 } });
        for (const listener of ha.listeners) listener('light.mock_all', ha.states.get('light.mock_all'));
      });
      await page.waitForFunction(() => window.allPreviewTest.scene.deviceLights.get('all:floor1:shared-0')?.userData.targetIntensity === 0);
      const updatedLights = await page.evaluate(() => [...window.allPreviewTest.scene.deviceLights.values()].map(light => light.userData.targetIntensity));
      assert.equal(updatedLights.filter(intensity => intensity > 0).length, 3, 'mock HA event turns off only its light while All labels are hidden');
      assert.equal(await page.locator('.device-label').count(), 0, 'HA refresh does not reintroduce All labels');
      await page.evaluate(async () => {
        const { state } = window.allPreviewTest;
        state.floorsStore[0].devices[0].entityId = null;
        (await import('/js/overlays.js')).rebuildDeviceLabels();
      });
      await page.screenshot({ path: path.join(screenshots, `all-${viewport.width}x${viewport.height}.png`) });
      await clickEditor(page, '#mode-tabs [data-mode="devices"]');
      assert.equal(await page.locator('#btn-device-list:visible, #device-list-panel:visible, #home-panel-group:visible').count(), 0);
      assert.equal(await page.locator('#ui-device-count').textContent(), '12 个设备', 'All still counts six devices on each floor');
      assert.equal(await page.locator('#mode-tabs [data-mode="devices"] .ui-mode-count').textContent(), '4',
        'All counts both switches and both curtains in devices');
      await page.waitForTimeout(350);
      await page.evaluate(() => {
        const { scene } = window.allPreviewTest;
        const light = scene.deviceLights.get('all:floor2:shared-0');
        window.lightHandoff = { uuid: light.uuid, initial: light.intensity, samples: [], running: true };
        const sample = () => {
          const live = [...scene.deviceLights.values()].find(l => l.userData.floorId === 'floor2' && l.userData.sourceId === 'shared-0');
          const lift = scene.home.children.find(c => c.userData?.floorId === 'floor2' && c.userData.isStackedFloor);
          window.lightHandoff.samples.push({ uuid: live?.uuid, intensity: live?.intensity || 0,
            offsetError: live ? Math.abs(live.position.y - (2.1 + (lift?.position.y || 0))) : Infinity });
          if (window.lightHandoff.running) requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      });
      const [x, y] = await page.evaluate(() => {
        const { scene } = window.allPreviewTest;
        const floor = scene.home.children.find(c => c.userData.isStackedFloor && c.userData.floorId === 'floor2');
        const center = floor.position.clone().project(scene.camera);
        return [(1 + center.x) * innerWidth / 2, (1 - center.y) * innerHeight / 2];
      });
      if (touch) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y);
      await page.waitForFunction(() => window.allPreviewTest.floors.isFloorSceneReady() && window.lightHandoff.samples.length > 3);
      const handoff = await page.evaluate(() => { window.lightHandoff.running = false; return window.lightHandoff; });
      assert.ok(handoff.samples.length > 3);
      assert.ok(handoff.samples.every(s => s.uuid === handoff.uuid), 'All to single retains the light object');
      assert.ok(handoff.samples.every(s => s.intensity >= handoff.initial * 0.99), 'lit light never fades to black during handoff');
      assert.ok(handoff.samples.every(s => s.offsetError < 0.001), 'light follows moving target floor');
      assert.equal(await page.evaluate(() => window.allPreviewTest.state.activeFloorId), 'floor2');
      assert.equal(await rows.count(), 0, 'callouts disappear after selecting a model');
      assert.equal(await page.locator('#home-hub').isVisible(), false, 'floor navigation does not open device status');
      assert.equal(await page.locator('#device-card-dialog').isVisible(), false, 'floor navigation never auto-opens details');
      if (!touch) await page.locator('#room-deck').waitFor({ state: 'visible' });
      await press(page.locator('#scene-deck-toggle'));
      await checkFloorScenes('floor2');
      await page.screenshot({ path: path.join(screenshots, `single-scenes-${viewport.width}x${viewport.height}.png`) });
      await closeScenes();
      await page.locator('.device-label[data-id="shared-1"]').waitFor({ state: 'visible' });
      await page.locator('.device-label[data-id="shared-1"]').click();
      await page.locator('#control-panel').waitFor({ state: 'visible' });
      assert.equal(await page.evaluate(() => window.allPreviewTest.state.selectedDeviceId), 'shared-1', 'single-floor label still opens device detail');
      await page.locator('#panel-close').click();
      await clickEditor(page, '.floor-button.all-btn');
      await page.waitForFunction(() => window.allPreviewTest.state.showAllFloors && window.allPreviewTest.scene.orbit.enabled);
      await checkNames();
      assert.equal(await page.locator('.device-label').count(), 0, 'returning to All clears labels from the previous floor');
      assert.equal(await page.locator('.device-label-leader').count(), 0, 'returning to All clears leaders');
      assert.equal(await page.locator('#device-label-overflow').isVisible(), false);
      const lowerName = page.locator('#floor-callouts [data-floor-id="floor1"]');
      await press(lowerName);
      await checkFloorScenes('floor1');
      await page.screenshot({ path: path.join(screenshots, `all-scenes-${viewport.width}x${viewport.height}.png`) });
      await closeScenes();
      assert.deepEqual(await page.evaluate(() => {
        const { state, floors } = window.allPreviewTest;
        return [state.showAllFloors, state.activeFloorId, !!floors.getPreviewFloorStack()];
      }), [true, 'floor2', false], 'a floor name opens that floor’s scenes without navigating');
      await checkNames();
      assert.deepEqual(errors, []);
      console.log(`All preview ${viewport.width}x${viewport.height}: leaders, scene lists, orbit, model selection, lights and HA feedback passed; ${screenshots}`);
    } finally { await context.close(); }
  }
}
