import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const intersects = (a, b) => a.x < b.right && a.right > b.x && a.y < b.bottom && a.bottom > b.y;
// The fixture replaces device/collection records, but leaves modeled furniture intact.
const fixtureLabels = '#labels .device-label:not([data-kind="furniture"])';

async function readLabels(page) {
  return page.locator(`${fixtureLabels}:visible`).evaluateAll(elements => elements.map(el => {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    const name = el.querySelector('.name');
    const value = el.querySelector('.value');
    const face = el.querySelector('.label-face');
    return { id: el.dataset.id, box: rect.toJSON(), background: style.backgroundColor,
      edit: document.body.classList.contains('edit-mode'), faceWidth: face?.getBoundingClientRect().width,
      appearance: face?.dataset.style,
      borderRadius: style.borderRadius, compact: el.classList.contains('compact-device'),
      name: name.textContent, value: value.textContent,
      nameVisible: getComputedStyle(name).visibility, valueVisible: getComputedStyle(value).visibility };
  }));
}

function assertLabels(labels) {
  assert.ok(labels.length > 0, 'device mode must display device labels');
  for (const label of labels) {
    assert.equal(label.compact, false, 'device labels must not require hover to show text');
    assert.equal(label.nameVisible, 'visible');
    assert.equal(label.valueVisible, 'visible');
    assert.ok(label.name.length && label.value.length, 'each label displays its name and current status');
    if (label.edit) {
      assert.ok(Math.abs(label.box.width - 108) < .02, 'editor retains its 108px label width');
    } else {
      assert.equal(label.appearance, 'pill', 'selected pill style applies to all device types');
      assert.ok(label.faceWidth >= 44 && label.faceWidth <= 176.02, `pill fits the allowed label width: ${JSON.stringify(label)}`);
      assert.ok(Math.abs(label.box.width - label.faceWidth) < .02, 'hit area follows the rendered pill width');
    }
    assert.ok(Math.abs(label.box.height - 44) < .02, 'label retains its 44px hit area after projection');
  }
}

async function assertFixedProjection(page) {
  const result = await page.evaluate(async selector => {
    const THREE = await import('three');
    const { state } = await import('/js/state.js');
    const { defaultWallHeight } = await import('/js/floor-height.js');
    const { camera, orbit, wrap } = await import('/js/scene.js');
    const { projectLabels } = await import('/js/overlays.js');
    const position = camera.position.clone();
    const target = orbit.target.clone();
    const offsets = new Map();
    let maxOffset = 0;
    let maxError = 0;
    let samples = 0;
    for (let frame = 0; frame < 24; frame++) {
      const shift = new THREE.Vector3(Math.sin(frame * 1.7) * 0.8, 0, Math.cos(frame * 1.3) * 0.8);
      camera.position.copy(position).add(shift);
      orbit.target.copy(target).add(shift);
      camera.lookAt(orbit.target);
      camera.updateMatrixWorld();
      projectLabels();
      for (const el of document.querySelectorAll(selector)) {
        const item = [...state.devices, ...state.deviceCollections].find(item => item.id === el.dataset.id);
        // Every device and the mixed (light + switch) group use the same
        // ceiling plane, regardless of installation height or active tab.
        const projected = new THREE.Vector3(item.x, defaultWallHeight(state), item.z).project(camera);
        const x = (projected.x * 0.5 + 0.5) * wrap.clientWidth;
        const y = (-projected.y * 0.5 + 0.5) * wrap.clientHeight;
        const box = el.getBoundingClientRect();
        const wrapBox = wrap.getBoundingClientRect();
        const dx = box.x + box.width / 2 - wrapBox.x - x, dy = box.y + box.height / 2 - wrapBox.y - y;
        if (state.devices.length > 1 && el.dataset.kind === 'device') {
          // In either mode, avoid collisions locally without changing a
          // device's screen-space offset while the camera is moving.
          if (!offsets.has(el)) offsets.set(el, { dx, dy });
          const first = offsets.get(el);
          maxOffset = Math.max(maxOffset, Math.hypot(dx, dy));
          maxError = Math.max(maxError, Math.abs(dx - first.dx), Math.abs(dy - first.dy));
        } else maxError = Math.max(maxError, Math.abs(dx), Math.abs(dy));
        samples++;
      }
      await new Promise(requestAnimationFrame);
    }
    camera.position.copy(position);
    orbit.target.copy(target);
    camera.lookAt(target);
    camera.updateMatrixWorld();
    projectLabels();
    return { maxError, maxOffset, samples, edit: state.editMode };
  }, fixtureLabels);
  assert.ok(result.samples >= 24, 'camera movement must test every projected frame');
  // Edit labels compete with the ground handles for space. The extra row
  // is only available to the editor; keep the tighter preview limit.
  assert.ok(result.maxOffset <= (result.edit ? 180.02 : 96.02), 'device label avoids collisions locally: ' + JSON.stringify(result));
  assert.ok(result.maxError < 0.02, `ordinary labels follow current world projection without settling: ${JSON.stringify(result)}`);
}

export async function deviceDisplayFlow(browser, baseUrl) {
  const screenshotDir = process.env.UI_REGRESSION_SCREENSHOTS || path.resolve('docs/verification/device-display-2026-09-06');
  await mkdir(screenshotDir, { recursive: true });
  for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
    const supportsEdit = Math.min(viewport.width, viewport.height) >= 600;
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
      // Check the pill's 44px height and each type's projection at every viewport.
      assert.ok((await context.request.put('/api/preferences', { data: { labelStyle: 'pill' } })).ok());
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      await page.evaluate(async () => {
        const THREE = await import('three');
        const { state } = await import('/js/state.js');
        const { defaultWallHeight } = await import('/js/floor-height.js');
        const { camera } = await import('/js/scene.js');
        const { refreshDeviceViews } = await import('/js/device-state.js');
        const ray = new THREE.Raycaster();
        // Leave the ceiling projection clear of the left editor toolbar
        // and the preview controls at the top of short viewports.
        ray.setFromCamera(new THREE.Vector2(0, .1), camera);
        const point = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -defaultWallHeight(state)), new THREE.Vector3());
        state.expandedCollectionId = null;
        state.deviceCollections = [];
        state.devices = ['light', 'switch', 'cover', 'fan', 'binary_sensor', 'sensor'].map((type, index) => ({
          id: `display-${index}`, type, layerId: index === 0 ? 'lighting' : 'devices', collectionId: null, name: `Display ${type}`, room: '',
          x: point.x + (index % 3 - 1) * 0.5, z: point.z + Math.floor(index / 3) * 0.5,
          y: 1.2, label: { offsetY: .3 }, on: index % 2 === 0, brightness: 60, kelvin: 4000,
        }));
        state.devices.push({ ...state.devices[4], id: 'display-security', layerId: 'security' });
        refreshDeviceViews({ rebuildLabels: true, save: false });
      });
      await page.waitForTimeout(1000);
      const lightingLabel = (await readLabels(page))[0];
      assert.ok(lightingLabel, 'lighting style baseline must be visible');
      await page.locator('#mode-tabs [data-mode="devices"]').click();
      await page.waitForTimeout(1000);
      const labels = await readLabels(page);
      assertLabels(labels, viewport);
      assert.equal(labels.length, 5, 'all supported device-mode types retain name/status labels');
      assert.ok(labels.every(label => label.background === lightingLabel.background && label.borderRadius === lightingLabel.borderRadius),
        'device label styling matches the lighting page');
      assert.equal(await page.locator('#labels .device-screen-cluster:visible').count(), 0, 'device names are not replaced by icon-only clusters');
      await page.screenshot({ path: path.join(screenshotDir, `devices-${viewport.width}x${viewport.height}.png`) });
      const clicked = labels.find(label => label.id === 'display-5');
      await page.locator(`#labels .device-label[data-id="${clicked.id}"]`).click({ delay: 600, timeout: 5000 });
      await page.locator('#control-panel').waitFor({ state: 'visible', timeout: 3000 });
      assert.ok(await page.locator('#control-panel').isVisible(), 'real pointer click opens device details');
      assert.equal(await page.locator('#device-name').inputValue(), clicked.name);
      await page.locator('#panel-close').click();
      await page.locator('#mode-tabs [data-mode="security"]').click();
      await page.waitForTimeout(300);
      const securityLabels = await readLabels(page);
      assertLabels(securityLabels, viewport);
      assert.deepEqual(securityLabels.map(label => label.id), ['display-security'], 'security uses the same label UI with independent membership');
      await page.locator('#mode-tabs [data-mode="devices"]').click();
      for (const count of [1, 12, 30, 60]) {
        await page.evaluate(async count => {
          const { state } = await import('/js/state.js');
          const { refreshDeviceViews } = await import('/js/device-state.js');
          const sample = state.devices[0];
          state.selectedDeviceId = null;
          state.deviceCollections = [];
          state.devices = Array.from({ length: count }, (_, index) => ({ ...sample, id: `dense-display-${index}`,
            type: ['light', 'switch', 'cover', 'fan', 'binary_sensor'][index % 5], layerId: 'devices', collectionId: null, name: `Dense device ${index}`,
            x: sample.x + (index % 6) * 0.01, y: index % 2 ? .6 : 2.35, z: sample.z + Math.floor(index / 6) * 0.01 }));
          refreshDeviceViews({ rebuildLabels: true, save: false });
        }, count);
        const inspect = async mode => {
          await page.waitForTimeout(1200);
          const labels = await readLabels(page);
          assertLabels(labels);
          assert.equal(labels.length, count, 'overlap does not hide ordinary labels');
          if (count > 1) {
            assert.equal(intersects(labels[0].box, labels[1].box), false,
              mode + ' nudges the first colliding pair apart');
          }
          await assertFixedProjection(page);
          await page.screenshot({ path: path.join(screenshotDir, `${mode}-${count}-${viewport.width}x${viewport.height}.png`) });
          return labels.map(label => [label.id, label.name, label.value]);
        };
        const preview = await inspect('preview');
        assert.equal(await page.locator('#btn-device-list, #device-list-panel:visible, #device-label-overflow:visible').count(), 0,
          'overlapping labels do not reintroduce the preview list');
        if (supportsEdit) {
          await page.locator('#btn-edit-toggle').click();
          if (await page.locator('body.quiet-labels').count()) {
            await page.locator('#editor-layers-toggle').click();
            await page.locator('#editor-label-toggle').click();
            await page.locator('#editor-layers-toggle').click();
          }
          assert.deepEqual(await inspect('edit'), preview, 'each mode preserves labels, names and states at its own projection');
          await page.locator('#editor-workspaces [data-workspace="collections"]').click();
          await page.locator('#device-list-scope-all').click();
          await page.locator('#device-list-panel[data-list-scope="all"]').waitFor({ state: 'visible' });
          const rows = page.locator('#device-list-items .existing-device-row[data-id^="dense-display-"]');
          const listedIds = await rows.evaluateAll(rows => rows.map(row => row.dataset.id));
          assert.deepEqual(listedIds.sort(), preview.map(([id]) => id).sort(), 'all devices remain available in the editor');
          const row = rows.last();
          const name = await row.locator('.existing-device-name').innerText();
          await row.click();
          await page.locator('#control-panel').waitFor({ state: 'visible' });
          assert.equal(await page.locator('#device-name').inputValue(), name, 'editor list opens the chosen device');
          if (await page.locator('#device-list-close').isVisible()) await page.locator('#device-list-close').click();
          await page.locator('#btn-edit-toggle').click();
          await page.locator('body:not(.edit-mode)').waitFor();
          assert.equal(await page.locator('#device-list-panel:visible').count(), 0);
        }
        if (count > 1) {
          await page.evaluate(async () => {
            const { state } = await import('/js/state.js');
            const sample = state.devices[0];
            state.deviceCollections = [{ id: 'projection-group', name: 'Projection group', layerId: 'devices', x: sample.x, y: sample.y, z: sample.z }];
            state.devices.slice(0, 2).forEach(device => { device.collectionId = 'projection-group'; });
            (await import('/js/overlays.js')).rebuildDeviceLabels();
          });
          await assertFixedProjection(page);
        }
        assert.deepEqual(errors, []);
        console.log(`Device display ${viewport.width}x${viewport.height}: ${count} fixed-coordinate labels and preview list removal passed; screenshots ${screenshotDir}`);
      }
    } finally {
      await context.close();
    }
  }
}
