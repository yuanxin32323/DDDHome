import { clickEditor } from './editor-ui-helpers.mjs';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const intersects = (a, b) => a.x < b.right - 1 && a.right > b.x + 1 && a.y < b.bottom - 1 && a.bottom > b.y + 1;

async function snapshot(page) {
  await page.waitForTimeout(400);
  const result = await page.evaluate(async () => {
    const { camera, orbit } = await import('/js/scene.js');
    const { state } = await import('/js/state.js');
    const wrap = document.getElementById('canvas-wrap');
    const device = state.devices.find(item => item.id === 'overlay-device');
    const projected = device && camera.position.clone().set(device.x, device.y + .15, device.z).project(camera);
    const rect = wrap.getBoundingClientRect();
    const chrome = [...document.querySelectorAll('#editor-topbar, #edit-toolbar, #panel-dock, #selection-actions, #gizmo-bubble')]
      .filter(el => el.checkVisibility()).map(el => el.getBoundingClientRect().toJSON());
    return { edit: document.body.classList.contains('edit-mode'), headerHit: !!document.elementFromPoint(innerWidth / 2, 4)?.closest('#editor-topbar'), edgeHits: [document.elementFromPoint(innerWidth / 2, 4)?.id, document.elementFromPoint(innerWidth - 2, innerHeight - 2)?.id], viewport: { width: innerWidth, height: innerHeight }, canvas: wrap.getBoundingClientRect().toJSON(), renderAspect: wrap.clientWidth / wrap.clientHeight, aspect: camera.isPerspectiveCamera ? camera.aspect : (camera.right - camera.left) / (camera.top - camera.bottom),
      point: projected && { x: rect.x + (projected.x + 1) * rect.width / 2, y: rect.y + (1 - projected.y) * rect.height / 2 }, chrome, zoom: camera.zoom,
      position: camera.position.toArray(), target: orbit.target.toArray(), direction: camera.getWorldDirection(camera.position.clone()).toArray() };
  });
  assert.equal(result.canvas.x, 0, 'canvas starts at left viewport edge');
  assert.equal(result.canvas.y, 0, 'canvas extends behind header');
  assert.equal(result.canvas.width, result.viewport.width, 'canvas spans viewport width');
  assert.equal(result.canvas.height, result.viewport.height, 'canvas extends behind footer');
  if (result.edit) assert.equal(result.headerHit, true, 'editing has a persistent header');
  else assert.deepEqual(result.edgeHits, ['scene', 'scene'], 'preview empty space reaches canvas');
  return result;
}

function assertUnchanged(before, after, action) {
  for (const key of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(before.canvas[key] - after.canvas[key]) < 0.1, `${action}: canvas ${key} is unchanged`);
  assert.ok(Math.abs(after.aspect - after.renderAspect) < 0.001, `${action}: camera aspect matches canvas pixels`);
  assert.ok(Math.abs(before.aspect - after.aspect) < 0.00001, `${action}: aspect is unchanged`);
  const covered = point => point && after.chrome.some(rect => point.x + 24 > rect.left && point.x - 24 < rect.right && point.y + 24 > rect.top && point.y - 24 < rect.bottom);
  assert.equal(after.zoom, before.zoom, `${action}: zoom is unchanged`);
  const moved = after.position.some((value, i) => Math.abs(value - before.position[i]) > 1e-5);
  if (moved && after.edit) {
    assert.ok(covered(before.point), `${action}: camera only pans if the original position is obstructed`);
    assert.ok(after.position.every((value, i) => Math.abs(value - before.position[i] - after.target[i] + before.target[i]) < 1e-5), `${action}: camera and target translate together`);
    assert.equal(covered(after.point), false, `${action}: selected device becomes reachable`);
  }
  for (const key of moved && after.edit ? ['direction'] : ['position', 'target', 'direction']) {
    assert.ok(after[key].every((value, i) => Math.abs(value - before[key][i]) < 0.00001), `${action}: camera ${key} is unchanged`);
  }
}

async function assertOverlay(page, panelId) {
  const boxes = await page.evaluate(id => {
    const rect = element => element.getBoundingClientRect().toJSON();
    return { panel: rect(document.getElementById(id)), canvas: rect(document.getElementById('canvas-wrap')),
      controls: ['#edit-toolbar', '.workspace-navigation', '#floor-rail', '#bottom-bar'].flatMap(selector => {
        const element = document.querySelector(selector);
        return element && element.checkVisibility() ? [{ ...rect(element), selector }] : [];
      }) };
  }, panelId);
  assert.ok(intersects(boxes.canvas, boxes.panel), `${panelId}: overlays the canvas`);
  for (const control of boxes.controls) assert.equal(intersects(boxes.panel, control), false, `${panelId}: ${control.selector} stays clear (${JSON.stringify({ panel: boxes.panel, control })})`);
}

export async function panelOverlayFlow(browser, baseUrl) {
  const screenshots = process.env.UI_REGRESSION_SCREENSHOTS || path.join(tmpdir(), `3dhome-panel-overlay-${process.pid}`);
  await mkdir(screenshots, { recursive: true });
  for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
    const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      await page.locator('#btn-edit-toggle').click();
      await page.waitForTimeout(600);
      await page.evaluate(async () => {
        const THREE = await import('three');
        const { state } = await import('/js/state.js');
        const { camera } = await import('/js/scene.js');
        const ray = new THREE.Raycaster();
        ray.setFromCamera(new THREE.Vector2(-0.15, 0.1), camera);
        const point = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -1.35), new THREE.Vector3());
        state.deviceCollections = [];
        state.expandedCollectionId = null;
        state.devices = [{ id: 'overlay-device', type: 'switch', layerId: 'devices', collectionId: null, name: 'Overlay test', room: '', x: point.x, z: point.z, y: 1.2, on: false }];
        (await import('/js/device-state.js')).refreshDeviceViews({ rebuildLabels: true, save: false });
      });
      await clickEditor(page, '[data-mode="devices"]');
      let before = await snapshot(page);
      const checkTransition = async action => {
        const after = await snapshot(page);
        assertUnchanged(before, after, action);
        before = after;
      };
      await page.locator('.device-label[data-id="overlay-device"]').click();
      await page.locator('#control-panel').waitFor({ state: 'visible' });
      await checkTransition('edit device open');
      await assertOverlay(page, 'control-panel');
      await page.screenshot({ path: path.join(screenshots, `edit-${viewport.width}x${viewport.height}.png`) });
      if (viewport.width <= 900) {
        await page.locator('#control-panel .panel-sheet-toggle').click();
        await checkTransition('edit device collapse');
        await page.locator('#control-panel .panel-sheet-toggle').click();
        await checkTransition('edit device expand');
      }
      await page.locator('#panel-close').click();
      await checkTransition('edit device close');
      await clickEditor(page, '[data-tool="device"]');
      await checkTransition('catalog open');
      await assertOverlay(page, 'device-catalog-panel');
      await page.locator('#device-catalog-close').click();
      await checkTransition('catalog close');
      await page.locator('#btn-edit-toggle').click();
      await clickEditor(page, '[data-mode="devices"]');
      before = await snapshot(page);
      const labelBox = await page.locator('.device-label[data-id="overlay-device"]').boundingBox();
      await page.mouse.move(labelBox.x + labelBox.width / 2, labelBox.y + labelBox.height / 2);
      await page.mouse.down();
      await page.waitForTimeout(600);
      await page.mouse.up();
      await page.locator('#control-panel').waitFor({ state: 'visible' });
      await checkTransition('preview device open');
      await assertOverlay(page, 'control-panel');
      await page.screenshot({ path: path.join(screenshots, `preview-${viewport.width}x${viewport.height}.png`) });
      await page.locator('#panel-close').click();
      await checkTransition('preview device close');
      assert.deepEqual(errors, []);
      console.log(`Panel overlay ${viewport.width}x${viewport.height}: canvas, zoom and direction preserved; editing only pans obstructed selections; screenshots ${screenshots}`);
    } finally { await context.close(); }
  }
}
