import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { newSQLiteContext } from './sqlite-browser-fixture.mjs';

test('46 设备示例：自动精简、独立图层、连续添加和楼层条', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await newSQLiteContext(browser, {
    guided: false, viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce',
  });
  t.after(() => context.close());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(10000);
  const click = selector => page.locator(selector).click();
  const open = name => click('#editor-workspaces [data-workspace=' + name + ']');
  const layers = () => page.evaluate(async () => (await import('/js/canvas-layers.js')).canvasLayers());
  const view = () => page.evaluate(async () => {
    const { camera, orbit } = await import('/js/scene.js');
    // OrbitControls recomputes its spherical target every frame (roundoff ~1e-15).
    return [camera.position.toArray(), camera.quaternion.toArray(), camera.zoom, orbit.target.toArray(), camera.projectionMatrix.toArray()]
      .flat().map(n => Number(n.toFixed(10)));
  });
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const task = name => page.waitForFunction(name => document.body.dataset.editorFocus === name, name);
  await page.goto('/');
  await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 25000 });
  await click('#guide-start [data-start=demo]');
  await page.locator('#room-deck:not([inert])').waitFor();
  assert.match(await page.innerText('#ui-device-count'), /46/);
  await click('#btn-edit-toggle');
  await page.locator('#editor-topbar').waitFor();
  assert.ok(await page.isHidden('#editor-floor-shortcuts'));
  const original = await layers();
  for (const mode of ['3d', 'plan']) {
    await click('#btn-view-' + mode);
    await page.waitForFunction(async mode => {
      const { state } = await import('/js/state.js');
      return state.viewMode === mode && !state.viewTweening;
    }, mode);
    await settle();
    const before = await view();
    const labels = mode === 'plan' ? '#plan-device-names .plan-device-name' : '#labels .device-label';
    await page.locator(labels + ':visible').first().waitFor();
    await open('furnish');
    await task('placement');
    await settle();
    assert.deepEqual(await view(), before, 'borrowing the inspector must not refocus the house');
    assert.ok(await page.locator(labels).evaluateAll(nodes => nodes.length && nodes.every(el =>
      getComputedStyle(el).visibility === 'hidden' && getComputedStyle(el).pointerEvents === 'none')));
    assert.ok(await page.locator('.device-placeholder:visible').count(), 'keep no-model devices');
    await click('#editor-layers-toggle');
    await click('#editor-task-focus');
    await task('');
    await page.locator(labels + ':visible').first().waitFor();
    assert.ok(await page.isVisible('#catalog-panel'));
    assert.deepEqual(await layers(), original);
    await click('#editor-task-focus');
    await task('placement');
    await click('#editor-layers-toggle');
    for (const workspace of ['lighting','sensors']) {
      await open(workspace);
      await task(workspace);
      await page.locator(labels + ':visible').first().waitFor();
    }
    await click('#device-catalog-panel .panel-header .icon-btn:visible');
    assert.deepEqual(await layers(), original);
  }
  await click('#editor-floor-menu summary');
  await click('#btn-copy-floor');
  const strip = '#editor-floor-shortcuts';
  const active = strip + ' button[aria-current]:enabled';
  await page.locator(active).waitFor();
  const order = await page.locator(strip + ' button').evaluateAll(nodes => nodes.map(b => b.dataset.floorId));
  assert.equal(order.length, 2);
  assert.deepEqual(order, (await page.locator('#floor-switcher .floor-btn[data-floor-id]').evaluateAll(nodes => nodes.map(b => b.dataset.floorId))).reverse());
  const target = page.locator(strip + ' button:not([aria-current])');
  const targetId = await target.getAttribute('data-floor-id');
  await target.click();
  await page.waitForFunction(id => document.querySelector('#editor-floor-shortcuts button[aria-current]:enabled')?.dataset.floorId === id, targetId);
  await page.setViewportSize({ width: 768, height: 1024 });
  await settle();
  if (await page.isVisible('#editor-inspector-toggle[aria-expanded=true]')) await click('#editor-inspector-toggle');
  await open('furnish');
  const grid = page.locator('#catalog-grid');
  await grid.waitFor();
  await settle();
  const withCatalog = await view();
  const end = await grid.evaluate(list => { list.scrollTop = list.scrollHeight; return list.scrollTop; });
  assert.ok(end > 0);
  await settle();
  await grid.locator('.catalog-item').last().click();
  await page.locator('#edit-panel').waitFor();
  await page.locator('#selection-frame:not([hidden])').waitFor();
  await settle();
  assert.deepEqual(await view(), withCatalog, 'catalog and properties use the same portrait projection');
  const toolbar = await page.locator('#selection-actions').boundingBox();
  for (const target of await page.locator('.selection-frame-box, .selection-resize-handle:visible, #editor-floor-shortcuts, #panel-dock').all()) {
    const box = await target.boundingBox();
    assert.ok(toolbar.x + toolbar.width <= box.x || box.x + box.width <= toolbar.x ||
      toolbar.y + toolbar.height <= box.y || box.y + box.height <= toolbar.y, 'toolbar leaves selection and panels accessible');
  }
  assert.ok(await page.locator('#selection-action-delete').isHidden());
  await click('#selection-action-more');
  assert.ok(await page.isVisible('#selection-action-delete'));
  await click('#selection-action-more');
  await click('#selection-action-add');
  await grid.waitFor();
  await settle();
  assert.equal(await grid.evaluate(list => list.scrollTop), end);
  await open('sensors');
  await click('#device-catalog-list [data-standalone] .device-keyboard-place');
  await page.locator('#control-panel').waitFor();
  assert.ok(await page.evaluate(async () => {
    const { state } = await import('/js/state.js');
    const selected = state.devices.find(item => item.id === state.selectedDeviceId);
    return selected?.type === 'sensor' && !selected.modelId;
  }));
  assert.deepEqual(errors, []);
});
