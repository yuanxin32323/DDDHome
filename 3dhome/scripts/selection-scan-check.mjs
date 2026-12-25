import { seedSQLite } from './sqlite-browser-fixture.mjs';
import { clickEditor } from './editor-ui-helpers.mjs';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

export async function selectionScanFlow(browser, baseUrl) {
  const output = process.env.UI_REGRESSION_SCREENSHOTS || path.resolve('docs/verification/selection-scan-2026-09-06');
  await mkdir(output, { recursive: true });
  const results = [];
  for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
    const context = await browser.newContext({ viewport });
    const floor = id => ({ id, name: id, walls: [], furniture: [], devices: [], zones: [], doors: [], windows: [], floorBounds: { minX: -2, maxX: 2, minZ: -2, maxZ: 2 } });
    const first = floor('Scan');
    first.furniture = [{ id: 'scan-curtain', type: 'curtain', x: 0, z: 0, rotY: Math.PI / 2, openness: 0 }];
    seedSQLite(context, { version: 5, revision: 1, activeFloorId: 'Scan', idSeq: 20, floors: [first, floor('Empty')] });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', msg => { if (msg.type() === 'error' && /shader|WebGL|GL_INVALID/i.test(msg.text())) errors.push(msg.text()); });
    try {
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      await page.evaluate(async () => {
        const THREE = await import('three');
        const scene = await import('/js/scene.js');
        const scan = await import('/js/selection-scan.js');
        const { serializeLayout } = await import('/js/floors.js');
        const root = scene.entities.get('scan-curtain');
        root.userData.entityId = 'cover.scan_fixture';
        const { ha } = await import('/js/devices-panel.js');
        ha.status = 'connected'; ha.ready = true;
        ha.states.set(root.userData.entityId, { entity_id: root.userData.entityId, state: 'closed', attributes: { supported_features: 15, current_position: 0 } });
        ha.callService = async () => {};
        const originals = [];
        root.traverse(mesh => { if (mesh.isMesh) originals.push({ mesh, material: mesh.material, geometry: mesh.geometry }); });
        const bounds = new THREE.Box3().setFromObject(root);
        window.scanFixture = { THREE, scene, scan, root, originals, bounds, snapshot: JSON.stringify(serializeLayout().floors) };
        window.readScanPixels = () => {
          scene.renderFrame(true);
          const gl = scene.renderer.getContext();
          const pixels = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
          gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
          return pixels;
        };
        window.scanBasePixels = window.readScanPixels();
      });
      const point = await page.evaluate(() => {
        const { THREE, scene, root } = window.scanFixture;
        scene.scene.updateMatrixWorld(true);
        const rect = scene.canvas.getBoundingClientRect();
        const ray = new THREE.Raycaster();
        for (let y = rect.top + 20; y < rect.bottom - 20; y += 6) for (let x = rect.left + 20; x < rect.right - 20; x += 6) {
          if (document.elementFromPoint(x, y) !== scene.canvas) continue;
          ray.setFromCamera(new THREE.Vector2((x - rect.left) / rect.width * 2 - 1, 1 - (y - rect.top) / rect.height * 2), scene.camera);
          if (ray.intersectObject(root, true).length) return { x, y };
        }
        throw new Error('No reachable curtain surface');
      });
      await page.mouse.click(point.x, point.y);
      await page.locator('#furniture-control-panel').waitFor({ state: 'visible' });
      const measure = await page.evaluate(async () => {
        const { THREE, root, scan, originals, bounds, snapshot } = window.scanFixture;
        const aTime = performance.now() + 600;
        scan.tickSelectionScan(aTime);
        const a = window.readScanPixels();
        scan.tickSelectionScan(aTime + 750);
        const b = window.readScanPixels();
        let yellowGain = 0, changed = 0;
        for (let i = 0; i < a.length; i += 4) {
          if (a[i] > 110 && a[i + 1] > 85 && a[i] > a[i + 2] * 1.2 && a[i + 1] > a[i + 2] * 1.1
            && a[i] + a[i + 1] - window.scanBasePixels[i] - window.scanBasePixels[i + 1] > 20) yellowGain++;
          if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 12) changed++;
        }
        const nextBounds = new THREE.Box3().setFromObject(root);
        const effects = []; root.traverse(part => { if (part.userData.selectionScan) effects.push(part); });
        return { ...scan.getSelectionScanState(), yellowGain, changed,
          boundsSame: bounds.min.distanceTo(nextBounds.min) < 1e-6 && bounds.max.distanceTo(nextBounds.max) < 1e-6,
          originalsSame: originals.every(item => item.mesh.material === item.material && item.mesh.geometry === item.geometry),
          dataSame: snapshot === JSON.stringify((await import('/js/floors.js')).serializeLayout().floors),
          followingMeshes: effects.every(effect => effect.parent.isMesh),
          effectCount: effects.length,
          pointEffectCount: effects.filter(effect => effect.isPoints).length,
        };
      });
      assert.ok(measure.active && measure.effectCount > 0, 'selection keeps its static surface highlight');
      assert.equal(measure.pointEffectCount, 0, 'selection creates no particle effects');
      assert.equal(measure.particles, 0, 'diagnostics report no particles');
      assert.ok(measure.yellowGain > 25, `visible static yellow highlight ${JSON.stringify({ viewport, measure })}`);
      assert.equal(measure.changed, 0, 'ordinary selection has no moving scan');
      assert.ok(measure.boundsSame && measure.originalsSame && measure.dataSame && measure.followingMeshes);
      await page.screenshot({ path: path.join(output, `selected-${viewport.width}x${viewport.height}.png`) });
      await page.locator('#furniture-cover-open').click();
      await page.waitForFunction(() => window.scanFixture.root.getObjectByName('curtainLeft').position.z < -0.69);
      assert.equal(await page.evaluate(() => window.scanFixture.scan.getSelectionScanState().active), true, 'scan follows opening curtain');
      await page.evaluate(async () => {
        const fan = (await import('/js/entities.js')).createFurniture('fan', 1, 0, 0, { id: 'scan-fan' });
        (await import('/js/furniture-controls.js')).openFurnitureControls(fan);
      });
      assert.equal(await page.evaluate(() => window.scanFixture.scan.getSelectionScanState().id), 'scan-fan');
      assert.equal(await page.evaluate(() => { let count = 0; window.scanFixture.root.traverse(part => { if (part.userData.selectionScan) count++; }); return count; }), 0, 'previous model scan is removed');
      await page.evaluate(async () => (await import('/js/furniture-controls.js')).openFurnitureControls(window.scanFixture.root));
      await page.keyboard.press('Escape');
      await page.locator('#device-card-dialog').waitFor({ state: 'hidden' });
      await page.waitForFunction(() => !window.scanFixture.scan.getSelectionScanState().active);
      await page.evaluate(async () => (await import('/js/furniture-controls.js')).openFurnitureControls(window.scanFixture.root));
      await page.waitForTimeout(100);
      assert.equal(await page.evaluate(() => window.scanFixture.scan.getSelectionScanState().active), true, 'model scan survives panel handoff');
      await page.emulateMedia({ reducedMotion: 'reduce' });
      assert.equal(await page.evaluate(() => window.scanFixture.scan.tickSelectionScan(performance.now())), false, 'reduced motion retains static selection without redraw loop');
      await page.locator('#furniture-control-close').click();
      assert.equal(await page.evaluate(() => window.scanFixture.scan.getSelectionScanState().active), false);
      assert.equal(await page.evaluate(() => { let count = 0; window.scanFixture.root.traverse(part => { if (part.userData.selectionScan) count++; }); return count; }), 0);
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      if (Math.min(viewport.width, viewport.height) >= 600) {
        await page.evaluate(() => window.scanFixture.scan.setSelectionScan(window.scanFixture.root));
        await page.locator('#btn-edit-toggle').click();
        await page.waitForFunction(() => !window.scanFixture.scan.getSelectionScanState().active);
        await page.locator('#btn-edit-toggle').click();
      }
      await page.evaluate(async () => {
        (await import('/js/furniture-controls.js')).openFurnitureControls(window.scanFixture.root);
        window.emptyPromptSeen = false;
        new MutationObserver(records => {
          if (document.getElementById('mode-empty-state') || records.some(record => [...record.addedNodes].some(node =>
            node.nodeType === Node.ELEMENT_NODE && (node.id === 'mode-empty-state' || node.querySelector('#mode-empty-state'))))) {
            window.emptyPromptSeen = true;
          }
        })
          .observe(document.body, { childList: true, subtree: true });
        (await import('/js/floors.js')).switchToFloor('Empty');
      });
      await page.waitForTimeout(1500);
      assert.equal(await page.evaluate(() => window.scanFixture.scan.getSelectionScanState().active), false, 'floor switching clears selection scan');
      assert.equal(await page.locator('#mode-empty-state').count(), 0, 'empty lighting floor has no blocking prompt');
      assert.equal(await page.evaluate(() => window.emptyPromptSeen), false, 'no prompt during floor transition');
      for (const mode of ['lighting', 'devices', 'security', 'env']) {
        await clickEditor(page, `.mode-btn[data-mode="${mode}"]`);
        assert.equal(await page.locator('#mode-empty-state').count(), 0, `empty ${mode} mode has no blocking prompt`);
        for (const floorId of ['Scan', 'Empty']) {
          await page.evaluate(async id => (await import('/js/floors.js')).switchToFloor(id), floorId);
          await page.waitForTimeout(1500);
          assert.equal(await page.locator('#mode-empty-state').count(), 0, `${mode} has no prompt after switching to ${floorId}`);
          assert.equal(await page.evaluate(() => window.emptyPromptSeen), false, `${mode} has no transient prompt while switching floors`);
        }
      }
      assert.deepEqual(errors, []);
      results.push({ viewport, ...measure });
      console.log(`Selection scan ${viewport.width}x${viewport.height}: ${measure.yellowGain} yellow pixels, ${measure.changed} moving pixels, no particle effects; lifecycle/materials/layout preserved`);
    } finally { await context.close(); }
  }
  await writeFile(path.join(output, 'metrics.json'), JSON.stringify(results, null, 2));
}
