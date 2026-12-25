import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { createPlan4F } from '../js/plan-4f.js';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';

function apartment(floorHeight) {
  const floor = createPlan4F('env');
  floor.name = '一层';
  floor.floorHeight = floorHeight;
  for (const wall of floor.walls) wall.height = floor.floorHeight;
  // The wall unit's geometry sits high above its floor-level pivot.
  floor.furniture.push(
    { id: 'ac', type: 'wallAcWhite', name: '壁挂空调', x: .21, y: 0, z: 1, rotY: Math.PI / 2 },
    { id: 'table', type: 'diningSetWhite', x: -2.4, y: 0, z: 2.4, rotY: 0 },
  );
  floor.devices.push(
    { id: 'temp', type: 'sensor', name: '客厅温度', layerId: 'env', modelId: 'temperature-sensor-white',
      x: -4.9, y: 1.55, z: -.4, rotY: Math.PI / 2, stateText: '23.5', unit: '℃' },
    { id: 'thermostat', type: 'climate', name: '恒温器 1', layerId: 'env', x: 3.1, y: 1.2, z: .1, on: false },
  );
  return { version: 5, activeFloorId: floor.id, floors: [floor] };
}

// Project each point independently: labels and leader ends must not share a height.
async function checkLabels(page, style) {
  const measurements = await page.evaluate(async style => {
    const { Box3, Vector3 } = await import('three');
    const { camera, entities, wrap } = await import('/js/scene.js');
    const { state } = await import('/js/state.js');
    const rect = wrap.getBoundingClientRect();
    const project = point => {
      point.project(camera);
      return { x: (1 + point.x) * rect.width / 2, y: (1 - point.y) * rect.height / 2 };
    };
    return ['model:ac', 'temp', 'thermostat'].map(id => {
      const button = document.querySelector('#labels .device-label[data-id="' + id + '"]');
      const smart = style === 'smart';
      const line = document.querySelector(smart ? '.smart-label-leader[data-id="' + id + '"]'
        : '.label-guide[data-label-id="' + id + '"]');
      if (!button?.checkVisibility({ visibilityProperty: true }) || !line?.checkVisibility({ visibilityProperty: true })) {
        throw new Error(style + ' missing label or leader: ' + id);
      }
      const model = entities.get(button.dataset.modelId || id);
      const { x, y, z } = model ? model.position : state.devices.find(d => d.id === id);
      const ceiling = project(new Vector3(x, state.floorHeight, z));
      const box = model && new Box3().setFromObject(model);
      const device = project(box ? box.getCenter(new Vector3()).setY(box.max.y) : new Vector3(x, y, z));
      const label = (smart ? button.querySelector('.smart-disc') : button).getBoundingClientRect();
      const delta = new DOMMatrix(getComputedStyle(line).transform).transformPoint({ x: parseFloat(line.style.width) });
      const xError = label.left + label.width / 2 - rect.left - ceiling.x;
      const centerY = label.top + label.height / 2 - rect.top;
      return { id, style, lowUnit: id === 'model:ac' && state.floorHeight === 2.4,
        xError, gap: device.y - centerY, ceilingError: Math.hypot(xError, centerY - ceiling.y),
        endError: Math.hypot(parseFloat(line.style.left) + delta.x - device.x, parseFloat(line.style.top) + delta.y - device.y),
        pointerEvents: getComputedStyle(line).pointerEvents };
    });
  }, style);
  for (const result of measurements) {
    if (result.lowUnit) {
      // A high wall unit on the default floor needs a little screen clearance.
      assert.ok(Math.abs(result.xError) < 2 && result.gap > 24 && result.gap <= 34, JSON.stringify(result));
    } else assert.ok(result.ceilingError < 2, JSON.stringify(result));
    assert.ok(result.endError < 1, JSON.stringify(result));
    assert.equal(result.pointerEvents, 'none');
  }
}

for (const height of [3.1, 2.4]) test('壁挂空调、温度传感器、恒温器的层高标注和实际引线端点 · ' + height + 'm', async t => {
  const output = await mkdtemp(join(tmpdir(), '3dhome-ceiling-leaders-'));
  t.diagnostic('Ceiling label screenshots: ' + output);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await newSQLiteContext(browser, { viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  t.after(() => context.close());
  seedSQLite(context, apartment(height));
  const page = await context.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(6000);
  await page.goto('/');
  await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
  await page.click('#mode-tabs [data-mode=env]');
  for (const style of ['pill', 'smart', 'editor']) {
    if (style === 'editor') await page.click('#btn-edit-toggle');
    else {
      await page.click('#label-style-toggle');
      await page.click('[data-label-style=' + style + ']');
    }
    await page.locator('#labels .device-label[data-id="model:ac"]').waitFor();
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    });
    await page.screenshot({ path: join(output, style + '.png') });
    await checkLabels(page, style);
  }
  assert.ok(await page.isChecked('#editor-layer-menu [data-layer=labels][data-setting=locked]'));
  const name = await page.locator('#labels [data-id="model:ac"] .editor-label-face .name').boundingBox();
  await page.mouse.click(name.x + name.width / 2, name.y + name.height / 2);
  assert.equal(await page.evaluate(async () => (await import('/js/state.js')).state.selected?.userData.id), 'ac');
  await page.click('#btn-view-plan');
  await page.locator('#plan-device-names .plan-device-name:visible').first().waitFor();
  assert.equal(await page.locator('#labels .label-guide, #labels .smart-label-leader').count(), 0);
  assert.deepEqual(errors, []);
});
