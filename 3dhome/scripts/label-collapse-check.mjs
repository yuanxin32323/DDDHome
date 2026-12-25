import assert from 'node:assert/strict';

async function seedLights(page, count = 8) {
  await page.evaluate(async count => {
    const THREE = await import('three');
    const { state } = await import('/js/state.js');
    const { camera } = await import('/js/scene.js');
    const { refreshDeviceViews } = await import('/js/device-state.js');
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(0, 0.15), camera);
    const point = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -1.35), new THREE.Vector3());
    state.expandedCollectionId = null;
    state.deviceCollections = [{ id: 'collapse-group', layerId: 'lighting', name: 'Collapse', x: point.x, y: 1.2, z: point.z }];
    state.devices = Array.from({ length: count }, (_, i) => ({
      id: `collapse-${i}`, type: 'light', layerId: 'lighting', collectionId: 'collapse-group', name: `Collapse light ${i}`, room: 'Collapse',
      x: point.x + (i % 4) * 0.01, z: point.z + Math.floor(i / 4) * 0.01,
      y: 1.2, on: false, brightness: 60, kelvin: 4000,
    }));
    refreshDeviceViews({ rebuildLabels: true, save: false });
  }, count);
}

async function canvasTarget(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector('#scene');
    const rect = canvas.getBoundingClientRect();
    for (const ry of [0.75, 0.6, 0.35, 0.2]) {
      for (const rx of [0.2, 0.4, 0.6, 0.8]) {
        const x = rect.x + rect.width * rx;
        const y = rect.y + rect.height * ry;
        if ([0, 20, 40].every(dx => document.elementFromPoint(x + dx, y) === canvas)) return { x, y };
      }
    }
    throw new Error('No unobstructed canvas pointer target');
  });
}

export async function labelCollapseFlow(browser, baseUrl) {
  for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      await seedLights(page);
      const cluster = page.locator('.device-label[data-id="collapse-group"]');
      const expand = async () => {
        await cluster.click();
        await page.locator('#device-card-dialog[open] #collection-control-panel').waitFor();
        if (viewport.width <= 520) await page.locator('#collection-card-close').click();
        await page.waitForTimeout(700);
        assert.equal(await cluster.getAttribute('aria-expanded'), 'true');
      };
      await expand();
      const light = page.locator('.expanded-light:visible').first();
      // The smart face delegates input to the 48px button; its full name is
      // off-flow at this zoom. Hit the visible caption just like a user would.
      const caption = await light.locator('.smart-short:visible').boundingBox();
      assert.ok(caption);
      await page.mouse.click(caption.x + caption.width / 2, caption.y + caption.height / 2);
      assert.equal(await cluster.getAttribute('aria-expanded'), 'true', 'clicking a label child must preserve expansion');
      assert.ok(await page.evaluate(async () => (await import('/js/state.js')).state.devices.some(device => device.on)),
        'short press still switches the local light');

      let point = await canvasTarget(page);
      await page.mouse.move(point.x, point.y);
      await page.mouse.down();
      assert.equal(await cluster.getAttribute('aria-expanded'), 'true', 'outside press preserves collection expansion');
      assert.ok(await page.locator('.expanded-light').count() > 0);
      await page.mouse.up();

      const before = await page.evaluate(async () => (await import('/js/scene.js')).orbit.getAzimuthalAngle());
      point = await canvasTarget(page);
      await page.mouse.move(point.x, point.y);
      await page.mouse.down();
      await page.mouse.move(point.x + 40, point.y, { steps: 10 });
      await page.mouse.up();
      assert.equal(await cluster.getAttribute('aria-expanded'), 'true', 'canvas drag preserves the expanded labels');
      const after = await page.evaluate(async () => (await import('/js/scene.js')).orbit.getAzimuthalAngle());
      assert.ok(Math.abs(after - before) > 0.01, 'expanded collection must not prevent camera rotation');
      await cluster.focus();
      await page.keyboard.press('Enter');
      assert.equal(await cluster.getAttribute('aria-expanded'), 'false', 'the collection control explicitly collapses its members');
      await page.waitForTimeout(500);
      assert.equal(await page.locator('.expanded-light').count(), 0);

      await seedLights(page);
      await expand();
      const box = await page.locator('.expanded-light:visible').first().boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      assert.equal(await cluster.getAttribute('aria-expanded'), 'true', 'long press starts without prematurely dismissing the label');
      await page.waitForTimeout(600);
      await page.mouse.up();
      await page.locator('#control-panel').waitFor({ state: 'visible' });
      assert.ok((await page.locator('#device-name').inputValue()).startsWith('Collapse light'));
      await page.locator('#panel-close').click();

      await seedLights(page, 150);
      await expand();
      const visible = await page.locator('.expanded-light:visible').count();
      assert.ok(visible > 0 && visible < 150, 'dense collection exposes a subset of its labels');
      assert.equal(await page.locator('#device-label-overflow:visible, #device-list-panel:visible').count(), 0,
        'crowded labels do not reintroduce the preview list');
      if (viewport.width >= 1024) {
        await page.locator('#collection-card-close').click();
        await page.locator('#room-deck').waitFor({ state: 'visible' });
        await page.locator('#room-deck .room-tile[data-device="collapse-149"]').press('Shift+Enter');
        await page.locator('#device-card-dialog').waitFor({ state: 'visible' });
        assert.equal(await page.locator('#device-name').inputValue(), 'Collapse light 149');
        await page.locator('#panel-close').click();
      }
      assert.deepEqual(errors, []);
      console.log(`Label collapse ${viewport.width}x${viewport.height}: outside press, camera drag, short/long press and overflow passed`);
    } finally {
      await context.close();
    }
  }
}
