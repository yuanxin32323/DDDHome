import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export async function checkVisualExperience(page) {
  const directory = path.join(tmpdir(), '3dhome-20260905-final');
  await mkdir(directory, { recursive: true });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(async () => {
    const { loadDefaultLayout } = await import('/js/floors.js');
    const { setEditMode } = await import('/js/editor.js');
    const { fitCameraToLayout } = await import('/js/view.js');
    (await import('/js/scenes.js')).clearSceneMode();
    loadDefaultLayout(true); setEditMode(true);
    (await import('/js/workspace-ui.js')).syncWorkspaceLayout();
    fitCameraToLayout();
  });
  const metrics = [];
  for (const mode of ['edit', 'operation', 'off', 'multi', 'night']) {
    await page.evaluate(async mode => {
      const { state } = await import('/js/state.js');
      const { setEditMode } = await import('/js/editor.js');
      const { refreshDeviceViews } = await import('/js/device-state.js');
      const { applyDaylight } = await import('/js/daylight.js');
      if (mode === 'operation') setEditMode(false);
      if (mode === 'off' || mode === 'multi') for (const dev of state.devices) if (dev.type === 'light') { dev.on = mode === 'multi'; dev.brightness = mode === 'multi' ? 80 : 0; }
      applyDaylight(mode === 'night' ? 22 : 14);
      refreshDeviceViews();
      const { deviceLights } = await import('/js/scene.js');
      window.visualLightsSettled = () => [...deviceLights.values()].every(light =>
        ((light.userData.rawIntensity || 0) > 0) === ((light.userData.targetIntensity || 0) > 0)
        && ((light.userData.targetIntensity || 0) === 0
          ? light.intensity === 0
          : Math.abs(light.intensity - light.userData.targetIntensity) < 0.001));
    }, mode);
    await page.waitForFunction(() => window.visualLightsSettled());
    const result = await page.evaluate(async () => {
      const { renderer, renderFrame, deviceLights, home } = await import('/js/scene.js');
      const { state } = await import('/js/state.js');
      const samples = [];
      for (let i = 0; i < 12; i++) {
        const start = performance.now(); renderFrame(true); samples.push(performance.now() - start);
      }
      const gl = renderer.getContext();
      const pixels = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
      gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      const colors = new Set();
      for (let i = 0; i < pixels.length; i += 128) colors.add(`${pixels[i]}:${pixels[i + 1]}:${pixels[i + 2]}`);
      return { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures,
        submitMs: samples.reduce((a, b) => a + b, 0) / samples.length, colors: colors.size,
        activeLights: [...deviceLights.values()].filter(light => light.visible && light.intensity > 0).length,
        expectedLights: state.devices.filter(device => device.type === 'light' && device.on && device.brightness > 0).length,
        feedback: home.getObjectByName('device-light-feedback')?.geometry.drawRange.count };
    });
    assert.ok(result.colors > 20, `${mode} canvas must contain rendered house pixels`);
    assert.equal(result.activeLights, result.expectedLights, `${mode}: every enabled lamp has an active light`);
    if (mode === 'multi') assert.ok(result.feedback > 4, 'all lit devices need visible low-cost feedback');
    metrics.push({ mode, ...result });
    await page.screenshot({ path: path.join(directory, `${mode}-1280x720.png`) });
  }
  const lightBudget = await page.evaluate(async () => {
    const { state } = await import('/js/state.js');
    const { deviceLights, renderer } = await import('/js/scene.js');
    const { animatedFurniture } = await import('/js/furniture.js');
    const { refreshDeviceViews } = await import('/js/device-state.js');
    state.zones = [];
    for (const object of animatedFurniture) object.userData.running = false;
    state.devices = Array.from({ length: 8 }, (_, i) => ({ id: `budget-${i}`, type: 'light', room: i < 4 ? 'A' : 'B', x: i % 4, z: 0, y: 1.2, on: true, brightness: i < 4 ? 100 : 40 }));
    refreshDeviceViews({ rebuildLabels: true });
    await new Promise(resolve => setTimeout(resolve, 500));
    state.selectedDeviceId = 'budget-7';
    const frames = [];
    for (let i = 0; i < 36; i++) {
      await new Promise(requestAnimationFrame);
      frames.push([...deviceLights].filter(([, light]) => light.visible && light.intensity > 0).map(([id, light]) => ({ id, intensity: light.intensity })));
    }
    await new Promise(resolve => setTimeout(resolve, 500));
    const before = renderer.info.render.frame;
    await new Promise(resolve => setTimeout(resolve, 250));
    return { frames, idleDraws: renderer.info.render.frame - before };
  });
  assert.ok(lightBudget.frames.every(frame => frame.length === 8), 'selection preserves all eight active lights');
  assert.deepEqual(lightBudget.frames.at(-1).map(light => light.id).sort(), Array.from({ length: 8 }, (_, i) => `budget-${i}`), 'selected room does not steal other rooms lights');
  assert.ok(lightBudget.idleDraws <= 1, 'static scene uses demand rendering');
  for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(viewport);
    await page.evaluate(async () => {
      const { loadDefaultLayout } = await import('/js/floors.js');
      const { fitCameraToLayout } = await import('/js/view.js');
      const { setEditMode } = await import('/js/editor.js');
      loadDefaultLayout(true); setEditMode(true);
      (await import('/js/workspace-ui.js')).syncWorkspaceLayout();
      fitCameraToLayout();
    });
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(directory, `edit-${viewport.width}x${viewport.height}.png`) });
    await page.locator('#btn-edit-toggle').click();
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(directory, `operation-${viewport.width}x${viewport.height}.png`) });
  }
  await writeFile(path.join(directory, 'metrics.json'), JSON.stringify({ metrics, idleDraws: lightBudget.idleDraws, note: 'Headless Chromium renderer submission time, not GPU frame time or real phone FPS.' }, null, 2));
  console.log(`Visual checks passed; screenshots and measured render submissions: ${directory}`);
}
