import assert from "node:assert/strict";
import { clickEditor } from './editor-ui-helpers.mjs';
import { checkDeviceControls } from './experience-controls.mjs';
import { checkVisualExperience } from './experience-visual.mjs';

export async function runExperienceChecks(browser, baseUrl, stage = 1) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await page.goto(baseUrl, { waitUntil: "networkidle" });
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    await page.evaluate(async () => {
      const { loadDefaultLayout } = await import("/js/floors.js");
      const { fitCameraToLayout } = await import("/js/view.js");
      loadDefaultLayout(true);
      fitCameraToLayout();
      const { perspCamera, wrap, renderer } = await import('/js/scene.js');
      window.isExperienceProjectionReady = () => wrap.clientHeight > 0
        && Math.abs(perspCamera.aspect - wrap.clientWidth / wrap.clientHeight) < 0.001
        && Math.abs(renderer.domElement.width / renderer.domElement.height - perspCamera.aspect) < 0.01;
    });
    for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 1280, height: 720 }]) {
      await page.setViewportSize(viewport);
      await page.waitForFunction(() => window.isExperienceProjectionReady());
    }
    const readPose = () => page.evaluate(async () => {
      const { perspCamera, orbit } = await import("/js/scene.js");
      return { position: perspCamera.position.toArray(), target: orbit.target.toArray() };
    });
    await page.waitForTimeout(800);
    await page.evaluate(async () => {
      const { perspCamera, orbit } = await import("/js/scene.js");
      orbit.target.set(1, 0.3, -1);
      perspCamera.position.set(-8, 12, 10);
      orbit.update();
    });
    const before = await readPose();
    await page.getByRole("button", { name: "平面", exact: true }).click();
    await page.waitForTimeout(1000);
    await page.getByRole("button", { name: "3D", exact: true }).click();
    await page.waitForTimeout(1000);
    const after = await readPose();
    for (const key of ["position", "target"]) {
      assert.ok(after[key].every((value, i) => Math.abs(value - before[key][i]) < 0.01), `view round-trip preserves ${key}`);
    }
    const navigation = await page.evaluate(async () => {
      const { orbit } = await import("/js/scene.js");
      return { min: orbit.minPolarAngle, max: orbit.maxPolarAngle, pan: orbit.enablePan };
    });
    assert.ok(navigation.pan);
    assert.ok(Math.abs(navigation.min - 35 * Math.PI / 180) < 0.0001);
    assert.ok(Math.abs(navigation.max - 70 * Math.PI / 180) < 0.0001);
    if (stage >= 2) {
      for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
        await page.setViewportSize(viewport);
        await page.locator("#btn-edit-toggle").click();
        await page.waitForTimeout(350);
        assert.equal(await page.locator("#edit-panel").isVisible(), false, "empty selection must not open properties");
        await clickEditor(page, '[data-tool="device"]');
        await page.waitForTimeout(350);
        assert.ok(await page.locator("#device-catalog-panel").isVisible());
        const regions = await page.evaluate(() => {
          const rect = (id) => document.getElementById(id).getBoundingClientRect().toJSON();
          return { canvas: rect("canvas-wrap"), panel: rect("device-catalog-panel"), tools: rect("edit-toolbar") };
        });
        const overlap = (a, b) => a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
        assert.equal(overlap(regions.canvas, regions.panel), true, "panel must overlay the canvas");
        assert.equal(overlap(regions.panel, regions.tools), false, "panel and tools must not overlap");
        assert.ok(regions.canvas.width >= 160 && regions.canvas.height >= 100, "canvas must retain usable dimensions");
        await page.locator("#device-catalog-close").click();
        await page.locator("#btn-edit-toggle").click();
        await page.waitForTimeout(150);
      }
      console.log("Experience stage 2: dock overlay and empty-property visibility passed");
    }
    if (stage >= 3) {
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.locator('#btn-edit-toggle').click();
      for (const count of [1, 12, 30, 60]) {
        await page.evaluate(async (count) => {
          const { state } = await import('/js/state.js');
          const { rebuildDeviceLabels } = await import('/js/overlays.js');
          state.devices = Array.from({ length: count }, (_, i) => ({ id: `dense-${i}`, name: `测试灯 ${String(i).padStart(2, '0')}`, room: '测试房间', type: 'light', layerId: 'lighting', collectionId: null, x: (i % 6) * 0.18, z: Math.floor(i / 6) * 0.18, y: 1.2, on: true, brightness: 60 }));
          state.deviceCollections = [];
          state.expandedCollectionId = null;
          rebuildDeviceLabels();
        }, count);
        await page.locator('#editor-workspaces [data-workspace="collections"]').click();
        await page.locator('#device-list-scope-all').click();
        await page.locator('#device-list-panel[data-list-scope="all"]').waitFor({ state: 'visible' });
        assert.equal(await page.locator('.existing-device-row[data-id^="dense-"]').count(), count, 'every placed device has a list entry');
        const query = `测试灯 ${String(count - 1).padStart(2, '0')}`;
        await page.locator('#device-list-search').fill(query);
        assert.equal(await page.locator('.existing-device-row').count(), 1);
        await page.locator('.existing-device-row').click();
        await page.locator('#control-panel').waitFor({ state: 'visible' });
        assert.equal(await page.locator('#device-name').inputValue(), query);
        assert.equal(await page.locator('#device-list-panel').isVisible(), false);
        await page.locator('#device-list-back').click();
        await page.locator('#device-list-panel[data-list-scope="all"]').waitFor({ state: 'visible' });
        assert.equal(await page.locator('#device-list-search').inputValue(), query);
        assert.equal(await page.locator('.existing-device-row').count(), 1, 'return preserves search');
        await page.locator('#device-list-close').click();
      }
      console.log('Experience stage 3: 1/12/30/60 devices reachable; list/detail return preserves search');
    }
    if (stage >= 4) await checkDeviceControls(page);
    if (stage >= 5) await checkVisualExperience(page);
    assert.deepEqual(errors, []);
    console.log(`Experience stage ${stage}: viewport orientation and camera round-trip passed`);
  } finally {
    await context.close();
  }
}
