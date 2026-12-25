import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export async function unlimitedLightsFlow(browser, baseUrl) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && /shader|WebGL|GL_INVALID/i.test(message.text())) errors.push(message.text());
  });
  try {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    await page.evaluate(async () => {
      const { state } = await import('/js/state.js');
      const { loadDefaultLayout } = await import('/js/floors.js');
      const { refreshDeviceViews } = await import('/js/device-state.js');
      const scene = await import('/js/scene.js');
      loadDefaultLayout(true);
      const template = state.devices.find(device => device.type === 'light');
      state.devices = Array.from({ length: 12 }, (_, i) => ({
        ...template, id: `unlimited-${i}`, entityId: null, name: `Test light ${i + 1}`,
        room: i < 4 ? 'A' : 'B', on: i < 4, brightness: i < 4 ? 10 : 100, kelvin: 2700,
      }));
      state.zones = [];
      for (const object of (await import('/js/furniture.js')).animatedFurniture) object.userData.running = false;
      (await import('/js/daylight.js')).applyDaylight(22);
      refreshDeviceViews({ rebuildLabels: true, save: false });
      (await import('/js/view.js')).fitCameraToLayout();
      window.multiLightPixels = () => {
        scene.renderFrame(true);
        const gl = scene.renderer.getContext();
        const pixels = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
        gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        return pixels;
      };
      window.multiLightCount = () => [...scene.deviceLights.values()].filter(light => light.visible && light.intensity > 0).length;
      window.multiLightsSettled = () => state.devices.every(device => {
        const light = scene.deviceLights.get(device.id);
        // Selection uses exact equality below, so wait for the timed fade to
        // reach its exact target rather than accepting a near-final frame.
        return light && light.intensity === light.userData.targetIntensity;
      });
      window.multiLightSet = (index, on) => {
        state.devices[index].on = on;
        refreshDeviceViews({ save: false });
      };
    });
    await page.waitForFunction(() => window.multiLightCount() === 4 && window.multiLightsSettled());
    assert.equal(await page.evaluate(() => window.multiLightCount()), 4);
    await page.evaluate(() => {
      window.fourLightPixels = window.multiLightPixels();
      window.multiLightSet(4, true);
    });
    await page.waitForFunction(() => window.multiLightCount() === 5 && window.multiLightsSettled());
    const fifth = await page.evaluate(() => {
      const pixels = window.multiLightPixels();
      let brighter = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] + pixels[i + 1] + pixels[i + 2] - window.fourLightPixels[i] - window.fourLightPixels[i + 1] - window.fourLightPixels[i + 2] > 15) brighter++;
      }
      return { brighter, active: window.multiLightCount() };
    });
    assert.equal(fifth.active, 5, 'the fifth lamp adds a real light');
    assert.ok(fifth.brighter > 100, `fifth lamp adds visible surface illumination: ${JSON.stringify(fifth)}`);
    await page.evaluate(async () => {
      for (let i = 5; i < 12; i++) window.multiLightSet(i, true);
      // Let the render scheduler calculate the new targets before testing settlement.
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    await page.waitForFunction(() => window.multiLightsSettled(), null, { timeout: 10000 });
    assert.equal(await page.evaluate(() => window.multiLightCount()), 12, 'all twelve enabled lamps illuminate');
    const selection = await page.evaluate(async () => {
      const { state } = await import('/js/state.js');
      const { deviceLights } = await import('/js/scene.js');
      const before = [...deviceLights].map(([id, light]) => [id, light.intensity]);
      state.selectedDeviceId = 'unlimited-11';
      await new Promise(resolve => setTimeout(resolve, 450));
      return { before, after: [...deviceLights].map(([id, light]) => [id, light.intensity]) };
    });
    assert.deepEqual(selection.after, selection.before, 'selecting another room does not steal or dim lights');
    const dense = await page.evaluate(async () => {
      const { state } = await import('/js/state.js');
      const scene = await import('/js/scene.js');
      const beforeState = JSON.stringify(state.devices);
      const lights = [...scene.deviceLights.values()];
      const calibrated = lights.map(light => ({ intensity: light.intensity, distance: light.distance }));
      const oldIntensities = [...scene.deviceLights.keys()].map(id => 12 * state.devices.find(device => device.id === id).brightness / 100);
      const capture = () => {
        const pixels = window.multiLightPixels();
        const background = [pixels[0], pixels[1], pixels[2]];
        let foreground = 0, highLuminance = 0, saturated = 0, luminance = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          if (Math.max(Math.abs(background[0] - pixels[i]), Math.abs(background[1] - pixels[i + 1]), Math.abs(background[2] - pixels[i + 2])) < 5) continue;
          foreground++;
          const value = 0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2];
          luminance += value;
          if (value > 220) highLuminance++;
          if (Number(pixels[i] >= 250) + Number(pixels[i + 1] >= 250) + Number(pixels[i + 2] >= 250) >= 2) saturated++;
        }
        return { background, foreground, highLuminance, saturated, meanLuminance: luminance / Math.max(1, foreground), png: scene.renderer.domElement.toDataURL('image/png') };
      };
      const after = capture();
      let before;
      try {
        lights.forEach((light, index) => { light.intensity = oldIntensities[index]; light.distance = 6; });
        before = capture();
      } finally {
        lights.forEach((light, index) => Object.assign(light, calibrated[index]));
        scene.renderFrame(true);
      }
      return { before, after, unchanged: beforeState === JSON.stringify(state.devices), active: window.multiLightCount() };
    });
    assert.equal(dense.active, 12, 'density compensation keeps every enabled real light');
    assert.equal(dense.unchanged, true, 'render calibration never changes device data');
    assert.deepEqual(dense.after.background, dense.before.background, 'stage background is unchanged');
    assert.ok(dense.before.highLuminance > 0, 'dense baseline contains overbright foreground pixels');
    assert.ok(dense.after.highLuminance < dense.before.highLuminance, 'calibration reduces overbright foreground area');
    assert.ok(dense.after.saturated <= dense.before.saturated, 'calibration does not increase clipped foreground area');
    assert.ok(dense.after.foreground > 1000 && dense.after.meanLuminance > 15, 'calibrated geometry stays visible');
    const output = await mkdtemp(join(tmpdir(), '3dhome-dense-light-'));
    for (const name of ['before', 'after']) {
      await writeFile(join(output, `${name}.png`), Buffer.from(dense[name].png.split(',')[1], 'base64'));
      delete dense[name].png;
    }
    await writeFile(join(output, 'metrics.json'), JSON.stringify(dense, null, 2));
    const remote = await page.evaluate(async () => {
      const { state } = await import('/js/state.js');
      const { deviceLights } = await import('/js/scene.js');
      const { refreshDeviceViews } = await import('/js/device-state.js');
      const before = [...deviceLights].map(([id, light]) => [id, light.userData.targetIntensity]);
      const snapshot = JSON.stringify(state.devices);
      state.devices.push({ ...state.devices[0], id: 'distant-light', x: state.devices[0].x + 100, on: true, brightness: 100 });
      refreshDeviceViews({ save: false });
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const after = before.map(([id]) => [id, deviceLights.get(id).userData.targetIntensity]);
      state.devices.pop();
      refreshDeviceViews({ save: false });
      return { before, after, unchanged: snapshot === JSON.stringify(state.devices) };
    });
    assert.deepEqual(remote.after, remote.before, 'a distant lamp does not dim unrelated local lights');
    assert.equal(remote.unchanged, true, 'isolated distant-light probe restores all devices');
    const fade = await page.evaluate(async () => {
      const { deviceLights } = await import('/js/scene.js');
      const initial = deviceLights.get('unlimited-4').intensity;
      window.multiLightSet(4, false);
      const samples = [];
      for (let i = 0; i < 24; i++) {
        await new Promise(requestAnimationFrame);
        samples.push(deviceLights.get('unlimited-4')?.intensity || 0);
      }
      return { initial, samples };
    });
    assert.ok(fade.samples.some(value => value > 0 && value < fade.initial), 'switching off fades through intermediate intensities');
    await page.waitForFunction(() => window.multiLightCount() === 11 && window.multiLightsSettled());
    assert.equal(await page.evaluate(() => window.multiLightCount()), 11);
    assert.deepEqual(errors, [], 'multi-light shaders and rendering stay error free');
    console.log(`Unlimited lights: 12 active lights; fifth lamp brightened ${fifth.brighter} pixels; selection and off-fade passed`);
    console.log(`Dense-light comparison: ${JSON.stringify(dense)}; captures: ${output}`);
  } finally { await context.close(); }
}
