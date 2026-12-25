import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

export async function nightEnvironmentFlow(browser, baseUrl) {
  const output = process.env.UI_REGRESSION_SCREENSHOTS || path.resolve('docs/verification/spatial-night-2026-12-16/night');
  await mkdir(output, { recursive: true });
  const results = [];
  for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', msg => { if (msg.type() === 'error' && /shader|WebGL|GL_INVALID/i.test(msg.text())) errors.push(msg.text()); });
    const shot = name => page.screenshot({ path: path.join(output, `${name}-${viewport.width}x${viewport.height}.png`) });
    try {
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      assert.equal(await page.locator('#daylight-slider').inputValue(), '22');
      assert.equal(await page.evaluate(async () => (await import('/js/daylight.js')).getDaylightTime()), 22);
      const theme = await page.evaluate(async () => {
        const { scene, amb, hemi } = await import('/js/scene.js');
        const modeTargets = [...document.querySelectorAll('.mode-btn')].filter(button => button.getClientRects().length).map(button => {
          const rect = button.getBoundingClientRect();
          const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
          const style = getComputedStyle(button);
          return { mode: button.dataset.mode, rect: rect.toJSON(), hit: hit?.id || hit?.className,
            display: style.display, visibility: style.visibility, opacity: style.opacity, pointerEvents: style.pointerEvents,
            closedDetails: button.closest('details:not([open])')?.id || null,
            reachable: rect.width >= 44 && rect.height >= 44 && rect.left >= 0 && rect.right <= innerWidth && button.contains(hit) };
        });
        return {
          background: scene.background.getHexString(),
          shellBackground: getComputedStyle(document.querySelector('.chrome')).backgroundColor,
          accent: getComputedStyle(document.body).getPropertyValue('--accent').trim(),
          coolAmbient: amb.color.b > amb.color.r && hemi.color.b > hemi.color.r,
          modeTargets,
          bodyClasses: document.body.className,
          reachableModes: modeTargets.every(button => button.reachable),
        };
      });
      assert.equal(theme.background, '101a2b', 'preview preserves the shared scene color for the editor');
      assert.equal(theme.shellBackground, 'rgb(17, 23, 27)', 'preview shell matches the outer edge of the backdrop');
      assert.equal(theme.accent, '#8de8c3', 'mint preview accents');
      if (!theme.coolAmbient || !theme.reachableModes) await shot('mode-reachability-failure');
      assert.ok(theme.coolAmbient && theme.reachableModes, `cool environment and unobstructed touch-size mode controls: ${JSON.stringify(theme)}`);
      await page.evaluate(async () => {
        const scene = await import('/js/scene.js');
        const floors = await import('/js/floors.js');
        const { state } = await import('/js/state.js');
        floors.loadDefaultLayout(true);
        for (const device of state.devices) {
          device.entityId = null;
          if (device.type === 'light') { device.on = false; device.brightness = 0; device.kelvin = 2700; }
        }
        (await import('/js/device-state.js')).refreshDeviceViews({ rebuildLabels: true });
        (await import('/js/view.js')).fitCameraToLayout();
        window.modelFinish = () => {
          const wall = scene.wallsGroup.children[0];
          const edge = wall.children.find(mesh => mesh.userData.wallEdge);
          const glass = wall.children.find(mesh => !mesh.userData.wallEdge && !mesh.userData.wallPickProxy);
          const plate = scene.floorsGroup.children.find(mesh => mesh.userData.floorPlate);
          const slab = plate.children[0];
          // Compare the actual finishes, not material identity. A static contact
          // map is only appropriate in preview, where furniture cannot be dragged.
          const finish = material => ({
            color: material.color.getHexString(), opacity: material.opacity,
            transparent: material.transparent, depthWrite: material.depthWrite,
            roughness: material.roughness, metalness: material.metalness,
            envMapIntensity: material.envMapIntensity,
            emissive: material.emissive.getHexString(), emissiveIntensity: material.emissiveIntensity,
          });
          return {
            glass: finish(glass.material), edge: finish(edge.material),
            floor: finish(plate.material), slab: finish(slab.material),
            shadowOpacity: slab.children[0].material.opacity,
            silver: edge.material.color.clone().convertLinearToSRGB().toArray(),
            edgeRatio: edge.geometry.parameters.depth * edge.scale.z / wall.userData.thickness,
            edgeHeight: edge.geometry.parameters.height * edge.scale.y,
            background: scene.scene.background.getHexString(),
            environmentIntensity: scene.scene.environmentIntensity,
            lights: [scene.amb, scene.hemi, scene.key, scene.fill, scene.rim]
              .map(light => [light.color.getHexString(), light.intensity]),
          };
        };
        window.nightPixels = () => {
          scene.renderFrame(true);
          const gl = scene.renderer.getContext();
          const pixels = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
          gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
          return pixels;
        };
        window.lampsSettled = enabled => {
          const lamps = state.devices.filter(device => device.type === 'light');
          return lamps.length > 0 && lamps.every(lamp => {
            const light = scene.deviceLights.get(lamp.id);
            return light && light.visible === enabled && light.intensity === light.userData.targetIntensity;
          });
        };
        window.nightStats = pixels => {
          let luminance = 0, visible = 0, foregroundLuminance = 0, foregroundPixels = 0;
          const colors = new Set();
          for (let i = 0; i < pixels.length; i += 4) {
            const value = pixels[i] * 0.2126 + pixels[i + 1] * 0.7152 + pixels[i + 2] * 0.0722;
            luminance += value;
            if (pixels[i] !== pixels[0] || pixels[i + 1] !== pixels[1] || pixels[i + 2] !== pixels[2]) {
              foregroundLuminance += value;
              foregroundPixels++;
            }
            if (value > 25) visible++;
            colors.add(`${pixels[i] >> 4}:${pixels[i + 1] >> 4}:${pixels[i + 2] >> 4}`);
          }
          return { mean: luminance / (pixels.length / 4), foregroundMean: foregroundLuminance / Math.max(1, foregroundPixels), foregroundPixels, visible, colors: colors.size };
        };
      });
      const finish = await page.evaluate(() => window.modelFinish());
      assert.equal(finish.glass.color, '668eb2');
      assert.equal(finish.floor.color, '9dafcd');
      for (const surface of [finish.glass, finish.floor, finish.slab]) {
        assert.equal(surface.opacity, .3);
        assert.ok(surface.transparent && !surface.depthWrite);
      }
      assert.ok(finish.shadowOpacity > 0 && finish.edgeRatio < .7 && Math.min(...finish.silver) > .75);
      if (Math.min(viewport.width, viewport.height) >= 600) {
        await page.locator('#btn-edit-toggle').click();
        await page.locator('body.edit-mode').waitFor();
        assert.deepEqual(await page.evaluate(() => window.modelFinish()), finish, 'editing keeps the preview lighting, wall caps and surface finishes');
        await shot('edit-night');
        await page.locator('#btn-edit-toggle').click();
        await page.locator('body:not(.edit-mode)').waitFor();
        assert.deepEqual(await page.evaluate(() => window.modelFinish()), finish, 'returning restores the preview without narrowing caps twice');
      }
      await page.waitForFunction(() => window.lampsSettled(false));
      const night = await page.evaluate(() => {
        window.nightOffPixels = window.nightPixels();
        return window.nightStats(window.nightOffPixels);
      });
      assert.ok(night.colors > 12 && night.foregroundPixels > 500, `night model remains visible: ${JSON.stringify(night)}`);
      await shot('night-lights-off');
      await page.evaluate(async () => (await import('/js/daylight.js')).applyDaylight(13));
      const day = await page.evaluate(() => window.nightStats(window.nightPixels()));
      assert.ok(day.foregroundMean > night.foregroundMean * 1.15, `night model visibly darker than day: ${JSON.stringify({ night, day })}`);
      await shot('day-comparison');
      await page.evaluate(async () => {
        (await import('/js/daylight.js')).applyDaylight(22);
        const { state } = await import('/js/state.js');
        for (const device of state.devices) if (device.type === 'light') { device.on = true; device.brightness = 100; }
        (await import('/js/device-state.js')).refreshDeviceViews();
      });
      await page.waitForFunction(() => window.lampsSettled(true));
      const lit = await page.evaluate(async () => {
        const pixels = window.nightPixels();
        let brighter = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i] + pixels[i + 1] + pixels[i + 2] - window.nightOffPixels[i] - window.nightOffPixels[i + 1] - window.nightOffPixels[i + 2] > 18) brighter++;
        }
        const { deviceLights } = await import('/js/scene.js');
        const { state } = await import('/js/state.js');
        return { ...window.nightStats(pixels), brighter, expectedLights: state.devices.filter(device => device.type === 'light' && device.on && device.brightness > 0).length,
          lights: [...deviceLights.values()].filter(light => light.visible && light.intensity > 0).length };
      });
      assert.ok(lit.brighter > 500 && lit.mean > night.mean, `night lamps illuminate surfaces: ${JSON.stringify(lit)}`);
      assert.ok(lit.expectedLights > 0);
      assert.equal(lit.lights, lit.expectedLights, 'every enabled lamp illuminates the scene');
      await shot('night-lights-on');
      await page.getByRole('button', { name: '平面', exact: true }).click();
      await page.getByRole('button', { name: '3D', exact: true }).click();
      assert.equal(await page.evaluate(async () => (await import('/js/daylight.js')).getDaylightTime()), 22, 'view changes retain night environment');
      assert.deepEqual(errors, []);
      results.push({ viewport, theme, night, day, lit });
      console.log(`Night environment ${viewport.width}x${viewport.height}: night ${night.mean.toFixed(2)}, day ${day.mean.toFixed(2)}, ${lit.brighter} illuminated pixels; lighting and view changes passed`);
    } finally { await context.close(); }
  }
  await writeFile(path.join(output, 'metrics.json'), JSON.stringify(results, null, 2));
}
