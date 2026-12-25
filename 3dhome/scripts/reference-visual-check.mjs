import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export async function referenceVisualFlow(browser, baseUrl) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1100 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const directory = new URL('../docs/verification/reference-2026-09-05/', import.meta.url);
  await mkdir(directory, { recursive: true });
  const shot = name => page.screenshot({ path: fileURLToPath(new URL(name + '.png', directory)) });
  try {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    const lightId = await page.evaluate(async () => {
      const { loadDefaultLayout } = await import('/js/floors.js');
      const { state } = await import('/js/state.js');
      const { refreshDeviceViews } = await import('/js/device-state.js');
      loadDefaultLayout(true);
      for (const device of state.devices) { device.entityId = null; if (device.type === 'light') { device.on = false; device.brightness = 0; device.kelvin = 2700; } }
      (await import('/js/workspace-ui.js')).syncWorkspaceLayout();
      (await import('/js/view.js')).fitCameraToLayout();
      (await import('/js/daylight.js')).applyDaylight(14);
      refreshDeviceViews({ rebuildLabels: true });
      return state.devices.find(device => device.type === 'light' && device.room === '客厅').id;
    });
    await page.locator('#btn-edit-toggle').click();
    await page.waitForTimeout(500);
    await shot('edit');
    await page.locator('#btn-edit-toggle').click();
    await page.waitForTimeout(500);
    assert.equal(await page.locator('#home-panel-group').isVisible(), false, 'model is the default operation surface');
    await shot('day');
    await page.evaluate(async () => (await import('/js/daylight.js')).applyDaylight(22));
    const collectionId = await page.evaluate(async id => (await import('/js/state.js')).state.devices.find(device => device.id === id).collectionId, lightId);
    assert.ok(collectionId, 'demo living-room lights belong to an explicit collection');
    await page.locator(`.device-label[data-id="${collectionId}"]`).click();
    await page.waitForTimeout(600);
    await page.evaluate(async () => {
      const { renderer, renderFrame } = await import('/js/scene.js');
      renderFrame(true);
      const gl = renderer.getContext();
      const pixels = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
      gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      window.referenceOffPixels = pixels;
    });
    await shot('lights-off');
    await page.locator(`.device-label.expanded-light[data-id="${lightId}"]`).click();
    const intensities = await page.evaluate(async id => {
      const { deviceLights } = await import('/js/scene.js');
      const out = [];
      for (let i = 0; i < 30; i++) { await new Promise(requestAnimationFrame); out.push(deviceLights.get(id)?.intensity || 0); }
      return out;
    }, lightId);
    assert.ok(intensities.some(value => value > 0 && value < 12), 'lamp intensity must transition through intermediate values');
    const measurement = await page.evaluate(async () => {
      const { renderer, renderFrame, entities, deviceLights } = await import('/js/scene.js');
      renderFrame(true);
      const gl = renderer.getContext();
      const pixels = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
      gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      let brighter = 0, darker = 0, delta = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const change = (pixels[i] + pixels[i + 1] + pixels[i + 2] - window.referenceOffPixels[i] - window.referenceOffPixels[i + 1] - window.referenceOffPixels[i + 2]) / 3;
        if (change > 5) brighter++;
        if (change < -5) darker++;
        delta += change;
      }
      let finiteGeometry = true;
      for (const entity of entities.values()) entity.traverse(part => {
        const values = part.geometry?.getAttribute('position')?.array;
        if (values && !values.every(Number.isFinite)) finiteGeometry = false;
      });
      return { brighter, darker, meanDelta: delta / (pixels.length / 4), finiteGeometry, triangles: renderer.info.render.triangles,
        calls: renderer.info.render.calls, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures,
        activeLights: [...deviceLights.values()].filter(light => light.visible && light.intensity > 0).length };
    });
    assert.ok(measurement.brighter > 1500 && measurement.meanDelta > 0.2, `light must illuminate the model: ${JSON.stringify(measurement)}`);
    assert.ok(measurement.finiteGeometry);
    assert.equal(measurement.activeLights, 1, 'the single enabled lamp has an active light');
    await shot('lights-on');
    await page.evaluate(async id => {
      const { deviceLights } = await import('/js/scene.js');
      const { state } = await import('/js/state.js');
      window.referenceLightIsOff = () => !state.devices.find(device => device.id === id)?.on
        && deviceLights.get(id)?.intensity === 0;
    }, lightId);
    await page.locator(`.device-label.expanded-light[data-id="${lightId}"]`).click();
    await page.waitForFunction(() => window.referenceLightIsOff(), null, { timeout: 5000 });
    assert.equal(await page.evaluate(async id => (await import('/js/scene.js')).deviceLights.get(id).intensity, lightId), 0);
    measurement.viewports = [];
    for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(viewport);
      await page.evaluate(async () => {
        const wrap = document.getElementById('canvas-wrap');
        const { perspCamera } = await import('/js/scene.js');
        let previous = '', stableFrames = 0;
        for (let frame = 0; frame < 120; frame++) {
          await new Promise(requestAnimationFrame);
          const size = `${wrap.clientWidth}:${wrap.clientHeight}`;
          const projected = wrap.clientHeight > 0 && Math.abs(perspCamera.aspect - wrap.clientWidth / wrap.clientHeight) < 0.001;
          stableFrames = size === previous && projected ? stableFrames + 1 : 0;
          if (stableFrames >= 4) return;
          previous = size;
        }
        throw new Error('viewport layout and camera projection did not settle');
      });
      await page.evaluate(async () => {
        const { state } = await import('/js/state.js'); state.expandedCollectionId = null;
        (await import('/js/overlays.js')).rebuildDeviceLabels();
        (await import('/js/view.js')).fitCameraToLayout();
      });
      await page.waitForTimeout(600);
      measurement.viewports.push(await page.evaluate(async () => {
        const { wrap, camera, orbit } = await import('/js/scene.js');
        return { width: innerWidth, height: innerHeight, canvasWidth: wrap.clientWidth, canvasHeight: wrap.clientHeight,
          aspect: camera.aspect, radius: camera.position.distanceTo(orbit.target) };
      }));
      await shot(`operation-${viewport.width}x${viewport.height}`);
    }
    await writeFile(new URL('metrics.json', directory), JSON.stringify(measurement, null, 2));
    assert.deepEqual(errors, []);
    console.log(`Reference visual: rounded models, ${measurement.brighter} illuminated pixels, on/off fading and responsive screenshots passed`);
  } finally { await context.close(); }
}
