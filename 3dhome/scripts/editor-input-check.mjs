import { seedSQLite } from './sqlite-browser-fixture.mjs';
import { fillEditor } from './editor-ui-helpers.mjs';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export async function editorInputFlow(browser, baseUrl) {
  const output = await mkdtemp(join(tmpdir(), '3dhome-editor-input-'));
  // Touch-capable desktop also exercises a mouse plugged into a tablet.
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, hasTouch: true });
  seedSQLite(context, { version: 5, revision: 1, activeFloorId: 'input', idSeq: 20,
    floors: [{ id: 'input', name: 'Input', walls: [], doors: [], windows: [], zones: [], devices: [], deviceCollections: [],
      furniture: [{ id: 'box-input', type: 'box', x: 0, z: 0, rotY: 0 }, { id: 'curtain-input', type: 'curtain', x: 2, z: 1, rotY: 0 }],
      floorBounds: { minX: -4, maxX: 4, minZ: -3, maxZ: 3 } }] });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const read = () => page.evaluate(() => {
    const { state } = window.inputState;
    const { transform, entities } = window.inputScene;
    return { selected: state.selected?.userData.id, mode: state.gizmoMode, dragging: state.transformDragging,
      attached: transform.object?.userData.id, visible: transform.visible, scale: entities.get('box-input').scale.toArray() };
  });
  const clickModel = async id => {
    const point = await page.evaluate(id => {
      const { entities, camera, canvas } = window.inputScene;
      const obj = entities.get(id);
      const v = obj.position.clone().project(camera);
      const rect = canvas.getBoundingClientRect();
      return { x: rect.x + (v.x + 1) * rect.width / 2, y: rect.y + (1 - v.y) * rect.height / 2 };
    }, id);
    assert.equal(await page.evaluate(p => document.elementFromPoint(p.x, p.y)?.id, point), 'scene');
    await page.mouse.click(point.x, point.y);
  };
  try {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    await page.evaluate(async () => {
      window.inputScene = await import('/js/scene.js'); window.inputState = await import('/js/state.js');
      window.inputEditor = await import('/js/editor.js');
    });
    await page.locator('#btn-edit-toggle').click();
    await page.evaluate(async () => {
      window.inputEditor.setEditorLayer('layout'); window.inputEditor.setTool('select');
      (await import('/js/view.js')).setViewMode('plan', { instant: true, silent: true });
    });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await clickModel('box-input');
    assert.equal((await read()).selected, 'box-input', 'plan click selects a model');
    await page.locator('#selection-frame[data-entity-id="box-input"]').waitFor();
    assert.equal(await page.locator('#ep-x, #ep-y, #ep-z, #ep-sx, #ep-sy, #ep-sz').count(), 0);
    await fillEditor(page, '#ep-rot', '45');
    await page.locator('#ep-rot').press('Tab');
    const boxPose = () => page.evaluate(() => {
      const box = window.inputScene.entities.get('box-input');
      return [box.rotation.y, ...box.position.toArray(), ...box.scale.toArray()];
    });
    assert.deepEqual(await boxPose(), [Math.PI / 4, 0, 0, 0, 1, 1, 1], 'rotation preserves position and scale');
    await page.locator('#btn-undo').click();
    assert.deepEqual(await boxPose(), [0, 0, 0, 0, 1, 1, 1], 'the remaining rotation input is undoable');
    await page.screenshot({ path: join(output, 'plan-selection.png') });
    await page.evaluate(() => window.inputEditor.setEditorLayer('curtains'));
    await clickModel('curtain-input');
    assert.equal((await read()).selected, 'curtain-input', 'thin plan-view curtain is selectable');
    await page.evaluate(() => window.inputEditor.deselect());
    const edge = await page.evaluate(async () => {
      const THREE = await import('three');
      const { entities, camera, canvas } = window.inputScene;
      const model = entities.get('curtain-input');
      const box = new THREE.Box3().setFromObject(model);
      const padding = (camera.top - camera.bottom) / camera.zoom / canvas.clientHeight * 3;
      const v = new THREE.Vector3(box.max.x + padding, 0, (box.min.z + box.max.z) / 2).project(camera);
      const rect = canvas.getBoundingClientRect();
      return { x: rect.x + (v.x + 1) * rect.width / 2, y: rect.y + (1 - v.y) * rect.height / 2 };
    });
    await page.mouse.click(edge.x, edge.y);
    assert.equal((await read()).selected, 'curtain-input', 'plan footprint assist accepts the narrow model edge');
    for (const layer of ['layout', 'lighting', 'curtains', 'env', 'security', 'devices']) {
      await page.evaluate(layer => { window.inputEditor.setEditorLayer(layer); window.inputEditor.deselect(); }, layer);
      await clickModel('box-input');
      assert.equal((await read()).selected, 'box-input', `furniture remains selectable in ${layer}`);
    }
    await page.evaluate(async () => {
      window.inputEditor.setEditorLayer('layout');
      window.inputEditor.selectEntity(window.inputScene.entities.get('box-input'));
      (await import('/js/view.js')).setViewMode('3d', { instant: true, silent: true });
    });
    await page.locator('#selection-actions [data-action="more"]').click();
    const scale = page.locator('#gizmo-bubble [data-gizmo="scale"]');
    await scale.click();
    assert.equal((await read()).mode, 'scale');
    assert.equal((await read()).attached, 'box-input');
    assert.equal((await read()).visible, true);
    assert.equal(await scale.evaluate(el => el.classList.contains('active')), true, 'scale button reflects the selected mode');
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.screenshot({ path: join(output, 'mouse-scale-axes.png') });
    const initial = (await read()).scale;
    await page.mouse.move(800, 490, { steps: 12 });
    await page.waitForTimeout(450);
    assert.deepEqual((await read()).scale, initial, 'hover after a mouse click cannot scale the model');
    const button = await scale.boundingBox();
    await page.mouse.move(button.x + button.width / 2, button.y + button.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(500);
    await page.mouse.move(button.x + button.width / 2 + 50, button.y + button.height / 2, { steps: 5 });
    await page.mouse.up();
    assert.deepEqual((await read()).scale, initial, 'holding a mouse on the mode button does not start touch scaling');
    const cdp = await context.newCDPSession(page);
    const box = await scale.boundingBox();
    const p = { x: box.x + box.width / 2, y: box.y + box.height / 2, id: 1 };
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(450);
    assert.deepEqual((await read()).scale, initial, 'a touch tap does not leave a pending hold');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] });
    await page.waitForTimeout(500);
    for (let dx = 10; dx <= 70; dx += 10) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...p, x: p.x + dx }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const afterTouch = await read();
    assert.deepEqual(afterTouch.scale, initial, 'touch mode-button hold no longer performs uniform scaling');
    assert.equal(afterTouch.mode, 'scale', 'touch uses the same directional gizmo as mouse');
    assert.equal(afterTouch.attached, 'box-input');
    assert.equal(afterTouch.visible, true);
    assert.equal(afterTouch.dragging, false, 'touch release ends the transformation');
    await page.screenshot({ path: join(output, 'touch-scale.png') });
    await page.mouse.move(750, 450, { steps: 8 });
    assert.deepEqual((await read()).scale, afterTouch.scale, 'switching back to a mouse does not keep scaling');
    assert.deepEqual((await read()).scale, initial, 'mode selection leaves model dimensions unchanged');
    await page.locator('#btn-edit-toggle').click();
    assert.deepEqual(errors, []);
    console.log('Editor input: plan model/curtain selection, layer boundaries, mouse and touch-capable PC mode clicks, touch directional-gizmo selection and release passed');
    console.log(`Editor input screenshots: ${output}`);
  } finally { await context.close(); }
}
