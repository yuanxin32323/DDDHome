/** Editor-only palette. Disposable browser and SQLite storage; no HA connections. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { testApplication } from './server-test-helpers.mjs';

const defaults = { wall: { color: '#668EB2', transparency: 70 }, floor: { color: '#9DAFCD', transparency: 70 } };
const custom = { wall: { color: '#3079BA', transparency: 35 }, floor: { color: '#BC732D', transparency: 25 } };
const output = process.env.UI_REGRESSION_SCREENSHOTS;

async function exercise(t, browser, width, height) {
  const { base, store } = await testApplication(t, { dbPath: ':memory:' });
  const touch = width <= 1024;
  const page = await browser.newPage({ viewport: { width, height }, hasTouch: touch, reducedMotion: 'reduce' });
  t.after(() => page.close());
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.routeWebSocket(/.*/, ws => ws.close());
  await page.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  store.savePreferences({ guided: true });
  const click = selector => touch ? page.locator(selector).tap() : page.locator(selector).click();
  const panel = page.locator('#preview-palette');
  const toggle = '#preview-palette-toggle';
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const shot = async name => {
    if (!output) return;
    if (!touch) await page.mouse.move(2, 2);
    await settle();
    await page.screenshot({ path: path.join(output, `palette-${width}x${height}-${name}.png`) });
  };
  const preview = async () => {
    await page.locator('body:not(.edit-mode)').waitFor();
    await page.locator(toggle).waitFor({ state: 'hidden' });
    await panel.waitFor({ state: 'hidden' });
  };
  const ready = async () => {
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    await page.evaluate(async () => {
      window.paletteQA = { scene: await import('/js/scene.js'), floors: await import('/js/floors.js'),
        state: (await import('/js/state.js')).state };
    });
    await page.waitForFunction(() => window.paletteQA.floors.isFloorSceneReady());
    await preview();
  };
  const edit = async () => {
    await click('#btn-edit-toggle');
    if (width < 960) await click('#editor-inspector-toggle');
    await page.locator('body.edit-mode #editor-inspector-header > ' + toggle).waitFor();
    const box = await page.locator(toggle).boundingBox();
    assert.ok(box.x > width / 2 && box.x + box.width <= width + 1 && box.y >= 0 && box.y + box.height <= height + 1,
      'palette toggle in the right inspector');
    await settle();
  };
  const open = async () => {
    await click(toggle);
    await panel.waitFor({ state: 'visible' });
    await settle();
    const box = await panel.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= width + 1 && box.y >= 0 && box.y + box.height <= height + 1,
      'palette fits the viewport: ' + JSON.stringify(box));
  };
  const read = () => page.evaluate(() => {
    const { scene, floors, state } = window.paletteQA;
    const { camera, orbit, matWallEdge, matWall, matFloor, floorsGroup, wallsGroup } = scene;
    const plate = floorsGroup.children.find(m => m.userData.floorPlate);
    const floor = plate.material, slab = plate.children[0];
    const wall = wallsGroup.children[0].children.find(m => !m.userData.wallEdge && !m.userData.wallPickProxy).material;
    if (wall !== matWall || wall.envMap !== scene.scene.environment || matWallEdge.envMap !== scene.scene.environment)
      throw new Error('Wrong wall finish or a leaked mini-preview environment');
    if (state.editMode ? floor !== matFloor || floor.map : !floor.map) throw new Error('Wrong floor contact map');
    if (!wall.opacity && matWallEdge.opacity) throw new Error('Orphaned wall edge');
    if (slab.material.opacity !== floor.opacity || floor.depthWrite !== (floor.opacity === 1)) throw new Error('Slab opacity mismatch');
    if (!floor.opacity && slab.children[0].material.opacity) throw new Error('Orphaned ground shadow');
    const finish = m => ['#' + m.color.getHexString().toUpperCase(), Number(m.opacity.toFixed(4))];
    return {
      surface: { wall: finish(wall), floor: finish(floor) }, saved: floors.serializeLayout().modelPalette,
      camera: [...camera.position.toArray(), ...orbit.target.toArray(), ...camera.projectionMatrix.elements].map(n => n.toFixed(7)),
      frame: scene.renderer.info.render.frame,
    };
  });
  const check = async expected => {
    const { surface, saved } = await read();
    assert.deepEqual(saved, expected);
    const open = await panel.isVisible();
    for (const [name, { color, transparency }] of Object.entries(expected)) {
      assert.deepEqual(surface[name], [color, (100 - transparency) / 100], name + ' live material');
      if (!open) continue;
      assert.equal(await page.inputValue('#palette-' + name + '-color'), color.toLowerCase());
      assert.equal(await page.inputValue('#palette-' + name + '-hex'), color);
      const slider = '#palette-' + name + '-transparency';
      assert.equal(await page.inputValue(slider), String(transparency));
      assert.equal(await page.innerText(slider + ' + output'), transparency + '%');
    }
  };
  const view = async (mode, expected) => {
    await click('#btn-view-' + mode);
    await page.waitForFunction(mode => window.paletteQA.state.viewMode === mode && !window.paletteQA.state.viewTweening, mode);
    await check(expected);
  };
  const savedBy = async (action, expected) => {
    const [response] = await Promise.all([
      page.waitForResponse(r => new URL(r.url()).pathname === '/api/layout' && r.request().method() === 'PUT'
        && r.request().postDataJSON().modelPalette?.floor.transparency === expected.floor.transparency, { timeout: 15000 }),
      action(),
    ]);
    assert.ok(response.ok(), 'layout write: ' + response.status());
    assert.deepEqual(store.loadLayout().modelPalette, expected, 'SQLite');
    assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('3dhome-layout'))),
      [], 'palette saves do not create a layout cache or backup in the browser');
  };

  await page.goto(base);
  page.setDefaultTimeout(8000);
  await ready();
  await check(defaults);
  await edit();
  const before = await read();
  await open();
  await check(defaults);
  await shot('editor-open');
  const frame = (await read()).frame;
  await page.locator('#palette-wall-color').fill('#3079ba');
  await page.waitForFunction(frame => window.paletteQA.scene.renderer.info.render.frame > frame, frame);
  assert.equal((await read()).surface.wall[0], custom.wall.color);
  const hex = page.locator('#palette-floor-hex');
  await hex.fill('#bc732d');
  await hex.press('Enter');
  assert.equal(await page.inputValue('#palette-floor-color'), '#bc732d');
  const wall = page.locator('#palette-wall-transparency'), floor = page.locator('#palette-floor-transparency');
  await wall.press('Home');
  assert.equal((await read()).surface.wall[1], 1, 'zero transparency is opaque');
  await wall.press('End');
  assert.equal((await read()).surface.wall[1], 0, 'full transparency hides the wall');
  await wall.fill('35');
  await floor.press('End');
  assert.equal((await read()).surface.floor[1], 0);
  if (touch) await floor.fill('25');
  else await savedBy(() => floor.fill('25'), custom); // Allow the normal debounced autosave to run.
  await check(custom);
  assert.deepEqual((await read()).camera, before.camera, 'palette does not reframe the home');
  await shot('custom-editor');
  await click('#palette-close');
  await panel.waitFor({ state: 'hidden' });
  await view('plan', custom);
  const mini = page.locator('#editor-preview-toggle');
  const checkPreviewPosition = async body => {
    await mini.waitFor();
    const [header, preview, content] = await Promise.all(
      ['#editor-inspector-header', '#editor-mini-preview', body].map(selector => page.locator(selector).boundingBox()));
    assert.ok(Math.abs(preview.y - header.y - header.height) <= 1, 'preview immediately below the inspector tabs');
    assert.ok(content.y >= preview.y + preview.height - 1 && content.height > 0, body + ' below preview');
  };
  await checkPreviewPosition('#editor-floor-properties');
  assert.equal(await mini.getAttribute('aria-expanded'), 'false');
  assert.equal(await page.locator('#editor-preview-viewport').isVisible(), false);
  if (!touch) {
    await page.locator('#editor-inspector-toggle').press('Tab');
    assert.ok(await mini.evaluate(button => button.matches(':focus')), 'keyboard order follows the inspector layout');
  }
  await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/api/preferences') && r.request().method() === 'PUT' && r.ok()),
    touch ? click('#editor-preview-toggle') : page.keyboard.press('Enter'),
  ]);
  await page.locator('#editor-preview-viewport canvas').waitFor({ state: 'visible' });
  await settle();
  assert.equal(store.loadPreferences().editorPreviewExpanded, true);
  await checkPreviewPosition('#editor-floor-properties');
  assert.equal(await page.locator('#editor-preview-error').isVisible(), false);
  await shot('plan-editor');
  await view('3d', custom);
  await mini.waitFor({ state: 'hidden' }); // Inspector layout follows the view switch on the next frame.
  await open();
  // The desktop path already waited for autosave. Leaving without another
  // material change does not issue a second layout write.
  if (touch) await savedBy(() => click('#btn-edit-toggle'), custom);
  else await click('#btn-edit-toggle');
  await preview();
  assert.deepEqual(store.loadLayout().modelPalette, custom, 'preview uses the persisted finishes');
  await check(custom);
  await shot('custom-preview');
  if (!touch) {
    await view('plan', custom);
    await view('3d', custom);
  }

  await page.reload();
  await ready();
  await check(custom);
  if (!touch) {
    const id = await page.evaluate(() => {
      const { floors } = window.paletteQA, layout = floors.serializeLayout();
      layout.floors.push({ id: 'palette-upstairs', name: '2F', floorBounds: { minX: -3, maxX: 3, minZ: -2, maxZ: 2 } });
      floors.applyLayout(layout);
      return layout.activeFloorId;
    });
    await click('#floor-switcher .all-btn');
    await page.waitForFunction(() => window.paletteQA.state.showAllFloors && window.paletteQA.scene.orbit.enabled);
    const plates = await page.evaluate(() => window.paletteQA.scene.home.children.filter(c => c.userData.isStackedFloor)
      .map(c => [c.children[0].material.color.getHexString(), c.children[0].material.opacity]));
    assert.deepEqual(plates, [['bc732d', .75], ['bc732d', .75]]);
    await click(`#floor-switcher [data-floor-id="${id}"]`);
    await page.waitForFunction(() => window.paletteQA.floors.isFloorSceneReady());
    await check(custom);
    await page.evaluate(() => {
      const { floors } = window.paletteQA, layout = floors.serializeLayout();
      layout.floors = layout.floors.filter(f => f.id !== 'palette-upstairs');
      const { modelPalette, ...legacy } = layout;
      floors.applyLayout(legacy);
      window.paletteQA.previousLayout = layout;
    });
    await check(defaults);
    await page.evaluate(() => window.paletteQA.floors.applyLayout(window.paletteQA.previousLayout));
  }
  await edit();
  assert.equal(await mini.getAttribute('aria-expanded'), 'true', 'manual preview preference survived reload');
  await view('plan', custom);
  await click('#editor-preview-reset');
  await click('#editor-inspector-toggle');
  await mini.waitFor({ state: 'hidden' });
  await click('#editor-inspector-toggle');
  await page.locator('#editor-preview-canvas').waitFor();
  await page.evaluate(async () => {
    const { scene } = window.paletteQA;
    (await import('/js/editor.js')).selectEntity(scene.wallsGroup.children[0]);
  });
  await settle();
  const wallHighlighted = () => page.evaluate(() => {
    const { state, scene } = window.paletteQA;
    return state.selected?.children.some(part => part.userData._matBackup === scene.matWall);
  });
  assert.equal(await wallHighlighted(), true);
  await checkPreviewPosition('#edit-panel');
  await shot('plan-wall');
  await open();
  await checkPreviewPosition('#preview-palette');
  await shot('plan-palette');
  await view('3d', custom);
  assert.equal(await wallHighlighted(), false, 'palette shows the actual color of a selected wall');
  await click('#editor-properties-toggle');
  assert.equal(await wallHighlighted(), true);
  assert.equal(await page.locator('#ep-length').isVisible(), true);
  await open();
  await check(custom);
  await click('#palette-reset');
  await check(defaults);
  await page.keyboard.press('Escape');
  await panel.waitFor({ state: 'hidden' });
  assert.equal(await wallHighlighted(), true, 'closing the palette restores the current wall selection');
  await page.evaluate(async () => (await import('/js/editor.js')).deselect());
  await click('#btn-undo');
  await check(custom);
  await click('#btn-redo');
  await check(defaults);
  await savedBy(() => click('#btn-edit-toggle'), defaults);
  await preview();
  await check(defaults);
  await shot('default-preview');
  assert.deepEqual(errors, []);
}

test('editor palette is live, undoable and shared by the saved 3D and plan views', async t => {
  const filter = process.argv.find(arg => arg.startsWith('--viewport='))?.split('=')[1];
  const heights = { 768: 1024, 1024: 768, 1280: 720, 1440: 900 };
  if (filter) assert.ok(Object.hasOwn(heights, filter), 'unknown --viewport width');
  if (output) await mkdir(output, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  for (const width of filter ? [Number(filter)] : [1440, 768]) {
    const height = heights[width];
    await t.test(`${width}×${height}`, sub => exercise(sub, browser, width, height));
  }
});
