import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { newSQLiteContext } from './sqlite-browser-fixture.mjs';

const browser = await chromium.launch({ headless: true });
try {
  for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
    const context = await newSQLiteContext(browser, { viewport });
    const page = await context.newPage();
    await page.goto('/', { waitUntil: 'networkidle' });
    for (const editing of [true, false]) {
      await page.evaluate(async (edit) => {
        const THREE = await import('three');
        const { state } = await import('/js/state.js');
        const { setEditMode } = await import('/js/editor.js');
        const { camera, wrap } = await import('/js/scene.js');
        const { refreshDeviceViews } = await import('/js/device-state.js');
        setEditMode(edit);
        state.currentMode = 'devices';
        state.currentTool = 'select';
        const rect = wrap.getBoundingClientRect();
        const ray = new THREE.Raycaster();
        state.devices = Array.from({ length: 60 }, (_, i) => {
          const x = rect.width * 0.3 + (i % 6) * 16;
          const y = rect.height * 0.3 + Math.floor(i / 6) * 10;
          ray.setFromCamera(new THREE.Vector2(x / rect.width * 2 - 1, 1 - y / rect.height * 2), camera);
          const p = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -1.35), new THREE.Vector3());
          return { id: `bounds-${i}`, type: 'switch', name: `Device ${i}`, x: p.x, z: p.z, y: 1.2, on: true };
        });
        state.selectedDeviceId = 'bounds-0';
        refreshDeviceViews({ rebuildLabels: true, save: false });
      }, editing);
      await page.waitForTimeout(900);
      const result = await page.evaluate(async (edit) => {
        const { rebuildDeviceLabels, projectLabels } = await import('/js/overlays.js');
        const selector = edit ? '#device-edit-markers .device-edit-marker, #device-edit-markers .device-screen-cluster'
          : '#labels .device-label, #labels .device-screen-cluster';
        const before = document.querySelector(edit ? '.device-edit-marker[data-id="bounds-0"]' : '.device-label[data-id="bounds-0"]');
        rebuildDeviceLabels(); projectLabels();
        const after = document.querySelector(edit ? '.device-edit-marker[data-id="bounds-0"]' : '.device-label[data-id="bounds-0"]');
        return { reused: before === after, boxes: [...document.querySelectorAll(selector)]
          .filter((el) => getComputedStyle(el).visibility !== 'hidden' && el.getClientRects().length)
          .map((el) => ({ id: el.dataset.id || el.dataset.clusterId, ...el.getBoundingClientRect().toJSON() })) };
      }, editing);
      assert.equal(result.reused, true, 'state refresh preserves marker DOM identity');
      assert.ok(result.boxes.length > 1);
      for (let i = 0; i < result.boxes.length; i += 1) {
        const a = result.boxes[i];
        assert.ok(a.width >= 44 && a.height >= 44, '44px hit areas');
        for (const b of result.boxes.slice(i + 1)) {
          assert.equal(a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top, false,
            `overlapping actual marker bounds: ${JSON.stringify({ viewport, editing, a, b })}`);
        }
      }
      console.log(`Marker bounds ${viewport.width}x${viewport.height} ${editing ? 'edit' : 'operate'}: ${result.boxes.length} separated, keyed DOM reused`);
    }
    await context.close();
  }
} finally {
  await browser.close();
}
