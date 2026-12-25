import { clickEditor } from './editor-ui-helpers.mjs';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

export async function plan4fFlow(browser, baseUrl) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    const before = await page.evaluate(async () => {
      const { state } = await import('/js/state.js');
      const original = state.activeFloorId;
      window.plan4fAreasReady = () => original !== state.activeFloorId && state.zones.some(zone => zone.name === '厨房' && zone.points.length === 4);
      return (await import('/js/floors.js')).serializeLayout().floors;
    });
    await page.locator('#btn-edit-toggle').click();
    await clickEditor(page, '#btn-new-floor');
    await page.locator('#nf-template').selectOption('plan-4f');
    await page.locator('#nf-name').fill('4F');
    await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/api/layout') && r.request().method() === 'PUT' && r.ok()),
      page.locator('#new-floor-create').click(),
    ]);
    await page.waitForFunction(() => window.plan4fAreasReady());
    const after = await page.evaluate(async () => (await import('/js/floors.js')).serializeLayout());
    assert.deepEqual(after.floors.slice(0, -1), before, 'adding 4F preserves existing floors');
    const floor = after.floors.at(-1);
    assert.equal(floor.name, '4F');
    assert.equal(floor.walls.length, 6);
    assert.equal(floor.furniture.length, 5);
    assert.equal(floor.doors.length, 3);
    assert.equal(floor.windows.length, 3);
    assert.equal(floor.zones.length, 3);
    assert.ok(!('rooms' in floor));
    assert.equal(floor.devices.length, 0, 'floor plan does not invent HA devices');
    const all = [...floor.walls, ...floor.furniture, ...floor.doors, ...floor.windows, ...floor.zones];
    assert.equal(new Set(all.map(x => x.id)).size, all.length);
    for (const opening of [...floor.doors, ...floor.windows]) assert.ok(floor.walls.some(w => w.id === opening.wallId));
    await mkdir('tmp/4f', { recursive: true });
    await page.evaluate(async () => (await import('/js/editor.js')).setEditorLayer('layout'));
    await page.waitForTimeout(1000);
    await page.screenshot({ path: 'tmp/4f/edit-plan.png' });
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    const saved = await page.evaluate(async () => (await import('/js/floors.js')).serializeLayout());
    const rounded = value => JSON.parse(JSON.stringify(value, (_, v) => typeof v === 'number' ? Number(v.toFixed(8)) : v));
    assert.deepEqual(rounded(saved.floors), rounded(after.floors), 'new floor survives save/reload without altering old floors');
    await page.evaluate(async () => {
      (await import('/js/editor.js')).setEditMode(false);
      (await import('/js/view.js')).setViewMode('3d', { instant: true, fit: true, silent: true });
    });
    await page.waitForTimeout(600);
    await page.screenshot({ path: 'tmp/4f/preview-3d.png' });
    const pixels = await page.evaluate(async () => {
      const { renderer, scene, camera } = await import('/js/scene.js');
      renderer.render(scene, camera);
      const gl = renderer.getContext();
      const data = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
      gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, data);
      const colors = new Set();
      for (let i = 0; i < data.length; i += 400) colors.add(`${data[i]},${data[i+1]},${data[i+2]}`);
      return colors.size;
    });
    assert.ok(pixels > 30, '3D canvas contains rendered geometry');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    await page.evaluate(async () => (await import('/js/view.js')).setViewMode('3d', { instant: true, fit: true, silent: true }));
    await page.waitForTimeout(300);
    await page.screenshot({ path: 'tmp/4f/mobile-3d.png' });
    assert.deepEqual(errors, []);
    console.log(`4F creation/preservation/save/reload/render passed: ${floor.walls.length} walls, ${floor.furniture.length} furniture, ${pixels} sampled colors`);
  } finally { await context.close(); }
}
