import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';

// Project the caption plane and the physical device independently of the
// layout solver. A manually raised caption must not raise the leader's pin.
async function checkPosition(page, id, expectedHeight) {
  const button = page.locator(`#labels .device-label[data-id="${id}"]`);
  await button.waitFor();
  const delta = await button.evaluate(async (el, expectedHeight) => {
    const THREE = await import('three');
    const { camera, wrap } = await import('/js/scene.js');
    const { state } = await import('/js/state.js');
    const { getDeviceModel } = await import('/js/device-models.js');
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const group = el.dataset.kind === 'collection';
    const item = (group ? state.deviceCollections : state.devices).find(d => d.id === el.dataset.id);
    const manual = expectedHeight === 'manual';
    const preview = (await import('/js/device-drag.js')).getDeviceDragPreview({ kind: el.dataset.kind, id: item.id });
    const pin = new THREE.Vector3(preview?.x ?? item.x, item.y, preview?.z ?? item.z);
    if (!group && item.modelId) {
      const box = new THREE.Box3().setFromObject(getDeviceModel(item.id));
      box.getCenter(pin).y = box.max.y;
    }
    const anchor = manual ? pin.clone() : new THREE.Vector3(preview?.x ?? item.x, expectedHeight, preview?.z ?? item.z);
    if (manual) anchor.y += group ? .15 : item.label.offsetY;
    if (group) pin.copy(anchor);
    pin.project(camera);
    anchor.project(camera);
    const rect = wrap.getBoundingClientRect(), label = el.getBoundingClientRect();
    const x = rect.left + (1 + anchor.x) * rect.width / 2;
    const y = rect.top + (1 - anchor.y) * rect.height / 2;
    const px = rect.left + (1 + pin.x) * rect.width / 2;
    const py = rect.top + (1 - pin.y) * rect.height / 2;
    const cx = label.left + label.width / 2, cy = label.top + label.height / 2;
    const line = document.querySelector('.label-guide[data-label-id="' + el.dataset.id + '"]');
    if (line) {
      const angle = parseFloat(line.style.transform.slice(7)), length = parseFloat(line.style.width);
      const dx = rect.left + parseFloat(line.style.left) + length * Math.cos(angle) - px;
      const dy = rect.top + parseFloat(line.style.top) + length * Math.sin(angle) - py;
      if (!(Math.hypot(dx, dy) < .1)) throw new Error('incorrect leader endpoint ' + item.id + ': ' + [dx, dy]);
    } else if (item.type === 'sensor') throw new Error('missing sensor leader');
    const handles = [...document.querySelectorAll('#selection-frame:not([hidden]) .selection-resize-handle:not([hidden])')]
      .map(handle => handle.getBoundingClientRect());
    const overlaps = (cx, cy) => handles.some(h => h.left < cx + label.width / 2 && h.right > cx - label.width / 2 &&
      h.top < cy + label.height / 2 && h.bottom > cy - label.height / 2);
    if (overlaps(x, y)) {
      // The selected model can reserve a handle directly at its manual pin.
      // Verify both the clear hit area and the exact end of its leader.
      if (overlaps(cx, cy)) throw new Error('obstructed handle');
      if (!line) {
        // A label covering its own projected anchor needs no visible connector.
        if (manual || px < label.left || px > label.right || py < label.top || py > label.bottom) {
          throw new Error('missing guide for displaced label');
        }
        return { edit: true, dx: cx - x,
          dy: label.top - Math.max(...handles.map(h => h.bottom)) - 4 };
      }
      // The physical pin no longer identifies the caption plane. Check the
      // uncluttered world anchor when the caption itself has to move.
      const { currentLabelItems } = await import('/js/overlays.js');
      const source = currentLabelItems().find(d => d.id === item.id);
      const p = new THREE.Vector3(source.x, source.y, source.z).project(camera);
      return { edit: state.editMode, dx: (p.x - anchor.x) * rect.width / 2, dy: (p.y - anchor.y) * rect.height / 2 };
    }
    return { edit: state.editMode, dx: cx - x, dy: cy - y };
  }, expectedHeight);
  assert.ok(Math.hypot(delta.dx, delta.dy) < .1, `${id} height=${expectedHeight}: ${JSON.stringify(delta)}`);
}

test('device and collection labels follow floor height in edit and preview; manual heights survive history and SQLite reload', async t => {
  const browser = await chromium.launch();
  const context = await newSQLiteContext(browser, { viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  t.after(async () => { await context.close(); await browser.close(); });
  const light = { type: 'light', layerId: 'lighting', on: false, brightness: 0 };
  const floorHeight = 2.8;
  const devices = [
    { ...light, id: 'a', name: '低灯', x: -2.5, y: .8, z: 1.8, collectionId: 'pair' },
    { ...light, id: 'b', name: '高灯', x: -.3, y: 2.3, z: .1, collectionId: 'pair' },
    { ...light, id: 'single', name: '吸顶灯', x: 1.8, y: 2.1, z: -1.3, modelId: 'ceiling-light', label: { offsetY: .45 } },
    { ...light, id: 'bare', name: '灯', x: .3, y: .7, z: -.2 },
    { id: 'sensor', type: 'sensor', name: '温度', layerId: 'lighting', x: 2.6, y: 1.5, z: 2.1, modelId: 'temperature-sensor' },
  ];
  const group = { id: 'pair', name: '灯组', layerId: 'lighting', x: -1.4, y: 1.55, z: .95 };
  seedSQLite(context, { version: 5, revision: 1, activeFloorId: 'floor', floors: [{ id: 'floor', name: '一层', floorHeight,
    floorBounds: { minX: -5, maxX: 5, minZ: -4, maxZ: 4 }, devices, deviceCollections: [group] }] });
  const page = await context.newPage(), errors = [], writes = [];
  page.setDefaultTimeout(6000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', r => { if (r.method() === 'PUT' && r.url().endsWith('/api/layout')) writes.push(r.postDataJSON()); });
  const ready = () => page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
  const toggle = page.locator('#collection-use-anchor-height'), height = page.locator('#collection-y');
  const custom = page.locator('#device-label-useModelHeight'), offset = page.locator('#device-label-offset');
  const coords = items => items.map(({ id, x, y, z }) => ({ id, x, y, z }));
  await page.goto('/');
  await ready();
  await checkPosition(page, 'pair', floorHeight);
  await page.click('#label-style-toggle');
  await page.click('[data-label-style="pill"]');
  await checkPosition(page, 'pair', floorHeight);
  await checkPosition(page, 'single', floorHeight);
  await checkPosition(page, 'bare', floorHeight);
  await checkPosition(page, 'sensor', floorHeight);
  await page.click('#btn-edit-toggle');
  await checkPosition(page, 'pair', floorHeight);
  await checkPosition(page, 'single', floorHeight);
  await checkPosition(page, 'bare', floorHeight);
  await checkPosition(page, 'sensor', floorHeight);
  await page.click('#labels .cluster');
  await page.click('#collection-body summary');
  assert.ok(!await toggle.isChecked() && await height.isDisabled());
  assert.equal(await height.inputValue(), '1.55');
  assert.ok(await page.isDisabled('#btn-undo'));
  assert.equal(writes.length, 0, 'viewing a legacy height does not opt in or write the layout');
  await toggle.check();
  assert.ok(await height.isEnabled());
  await checkPosition(page, 'pair', 'manual');
  await page.click('#btn-undo');
  assert.ok(!await toggle.isChecked() && await height.isDisabled());
  await checkPosition(page, 'pair', floorHeight);
  await page.click('#btn-redo');
  assert.ok(await toggle.isChecked() && await height.isEnabled());
  await checkPosition(page, 'pair', 'manual');
  await height.fill('1.9');
  await height.blur();
  await checkPosition(page, 'pair', 'manual');
  await page.click('#labels .cluster.expanded');
  await page.click('#editor-layers-toggle');
  await page.uncheck('#editor-layer-menu [data-layer=labels][data-setting=locked]');
  await page.click('#editor-layer-menu .canvas-layer-heading button');
  await page.click('#labels .device-label[data-id="single"]');
  assert.ok(!await custom.isChecked() && await offset.isHidden());
  await custom.check();
  assert.ok(await offset.isVisible());
  assert.equal(await offset.inputValue(), '0.45');
  await checkPosition(page, 'single', 'manual');
  await offset.fill('0.6');
  await offset.blur();
  await checkPosition(page, 'single', 'manual');
  await custom.uncheck();
  assert.ok(await offset.isHidden());
  await checkPosition(page, 'single', floorHeight);
  await custom.check();
  assert.equal(await offset.inputValue(), '0.6');
  const saved = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith('/api/layout') && r.ok());
  await page.click('#btn-save');
  await saved;
  const floor = writes.at(-1).floors[0];
  assert.deepEqual(coords(floor.devices), coords(devices));
  assert.deepEqual(floor.deviceCollections, [{ ...group, y: 1.9, useAnchorHeight: true }]);
  const label = floor.devices.find(device => device.id === 'single').label;
  assert.equal(label.useModelHeight, true);
  assert.equal(label.offsetY, .6);
  await page.reload();
  await ready();
  await checkPosition(page, 'pair', 'manual');
  await checkPosition(page, 'single', 'manual');
  await page.click('#btn-edit-toggle');
  await page.click('#labels .cluster');
  await page.click('#collection-body summary');
  assert.ok(await toggle.isChecked() && await height.isEnabled());
  await toggle.uncheck();
  assert.equal(await height.inputValue(), '1.9');
  await checkPosition(page, 'pair', floorHeight);
  await page.click('#labels .cluster.expanded');
  assert.deepEqual(await page.evaluate(async () => (await import('/js/floor-height-ui.js')).applyCurrentFloorHeight(3.2)), { changed: true });
  for (const edit of [true, false]) {
    if (!edit) await page.click('#btn-edit-toggle');
    assert.equal(await page.locator('body.edit-mode').count(), Number(edit));
    await checkPosition(page, 'pair', 3.2);
    await checkPosition(page, 'bare', 3.2);
    await checkPosition(page, 'single', 'manual');
    await checkPosition(page, 'sensor', 3.2);
  }
  assert.deepEqual(errors, []);
});

test('switching floors and dragging a light by its icon keep the label on the current ceiling', async t => {
  const browser = await chromium.launch();
  const context = await newSQLiteContext(browser, { viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  t.after(async () => { await context.close(); await browser.close(); });
  const lamp = { id: 'lamp', type: 'light', layerId: 'lighting', name: '壁灯', x: 0, y: 1.1, z: 0, on: false, brightness: 0 };
  const floor = { floorBounds: { minX: -5, maxX: 5, minZ: -4, maxZ: 4 }, devices: [lamp], deviceCollections: [] };
  seedSQLite(context, { version: 5, revision: 1, activeFloorId: 'low', floors: [
    { ...floor, id: 'low', name: '一层', devices: [{ ...lamp, id: 'low-lamp' }] },
    { ...floor, id: 'high', name: '二层', floorHeight: 3.6 },
  ] });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  await page.goto('/');
  await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
  await page.click('#label-style-toggle');
  await page.click('[data-label-style="pill"]');
  await checkPosition(page, 'low-lamp', 2.4);
  await page.click('#floor-switcher [data-floor-id="high"]');
  await checkPosition(page, 'lamp', 3.6);
  await page.click('#btn-edit-toggle');
  await checkPosition(page, 'lamp', 3.6);
  assert.equal(await page.locator('.device-placeholder[data-id="lamp"]').count(), 0);
  const bulb = page.locator('#labels .device-label.light-handle[data-id="lamp"] .editor-label-face svg');
  await bulb.click();
  await bulb.hover();
  const box = await bulb.boundingBox();
  assert.ok(box.width >= 44 && box.height >= 44, 'the icon has a touch-sized drag target');
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 64, box.y + box.height / 2 + 12, { steps: 4 });
  const preview = page.locator('.device-drag-position:not([hidden])');
  await preview.waitFor();
  assert.equal(Number(await preview.getAttribute('data-y')), lamp.y, 'installation height stays independent');
  assert.notEqual(Number(await preview.getAttribute('data-x')), lamp.x);
  await checkPosition(page, 'lamp', 3.6);
  await page.mouse.up();
  await checkPosition(page, 'lamp', 3.6);
  await page.click('#btn-edit-toggle');
  await page.click('#floor-switcher [data-floor-id="low"]');
  await checkPosition(page, 'low-lamp', 2.4);
});
