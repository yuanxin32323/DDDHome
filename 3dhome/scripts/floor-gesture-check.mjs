import assert from 'node:assert/strict';

export async function floorGestureFlow(browser, baseUrl) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let writes = 0;
  page.on('request', request => {
    if (request.method() === 'PUT' && new URL(request.url()).pathname === '/api/layout') writes++;
  });
  const reset = () => page.evaluate(async () => {
    const floors = await import('/js/floors.js');
    const editor = await import('/js/editor.js');
    const { state } = await import('/js/state.js');
    floors.applyLayout({ version: 5, activeFloorId: 'a', floors: ['a', 'b'].map(id => ({
      id, name: id, walls: [], doors: [], windows: [], devices: [], zones: [],
      furniture: id === 'a' ? [{ id: 'drag-box', type: 'box', x: 0, z: 0, rotY: 0 }] : [],
      floorBounds: { minX: -5, maxX: 5, minZ: -4, maxZ: 4 },
    })) });
    editor.setEditMode(true); editor.setEditorLayer('layout'); editor.setTool('select');
    editor.deselect(); state.snapEnabled = false; state.wallOrtho = false;
    (await import('/js/view.js')).setViewMode('plan', { instant: true, forceFit: true, silent: true });
  });
  const project = (x, z, y = 0) => page.evaluate(async point => {
    const THREE = await import('three');
    const { camera, canvas } = await import('/js/scene.js');
    const p = new THREE.Vector3(point.x, point.y, point.z).project(camera);
    const r = canvas.getBoundingClientRect();
    return { x: r.x + (p.x + 1) * r.width / 2, y: r.y + (1 - p.y) * r.height / 2 };
  }, { x, y, z });
  const clickWorld = async (x, z) => { const p = await project(x, z); await page.mouse.click(p.x, p.y); };
  const settle = () => page.evaluate(async () => (await import('/js/floors.js')).interruptFloorTransition());
  try {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    for (const operation of ['switch', 'all', 'create', 'exit', 'save']) {
      await reset();
      const p = await project(0, 0, .6);
      assert.equal(await page.evaluate(p => document.elementFromPoint(p.x, p.y)?.tagName, p), 'CANVAS');
      await page.mouse.click(p.x, p.y); // Current editor selects first; dragging an unselected object navigates.
      // The inspector may reframe the view. Start inside the displayed frame,
      // clear of its eight resize handles, after the selection has rendered.
      const box = page.locator('#selection-frame[data-entity-id="drag-box"] .selection-frame-box');
      await box.waitFor({ timeout: 4000 });
      const rect = await box.boundingBox();
      const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
      await page.mouse.move(x, y); await page.mouse.down();
      await page.mouse.move(x + 75, y + 30, { steps: 10 });
      const preview = await page.evaluate(async () => (await import('/js/scene.js')).entities.get('drag-box').position.toArray());
      assert.ok(Math.hypot(preview[0], preview[2]) > .1, 'fixture starts a real uncommitted pointer movement');
      const before = writes;
      const skippedAutosave = await page.evaluate(async () => {
        (await import('/js/floors.js')).silentSave();
        const { state } = await import('/js/state.js');
        const stored = state.floorsStore.find(f => f.id === 'a').furniture.find(f => f.id === 'drag-box');
        return { x: stored.x, z: stored.z };
      });
      assert.deepEqual(skippedAutosave, { x: 0, z: 0 }, 'autosave skips a still-held gesture without serializing the preview');
      assert.equal(writes, before, 'autosave skips SQLite writes during a held gesture');
      await page.evaluate(async operation => {
        const floors = await import('/js/floors.js');
        if (operation === 'switch') floors.switchToFloor('b');
        if (operation === 'all') floors.showAllFloorsView();
        if (operation === 'create') floors.createNewFloor({ width: 8, depth: 6, outerWalls: false, ortho: false, name: 'new', template: 'empty' });
        if (operation === 'exit') (await import('/js/editor.js')).setEditMode(false);
        if (operation === 'save') await floors.saveLayout();
      }, operation);
      await page.mouse.up(); await settle();
      const saved = await page.evaluate(async () => {
        const { state } = await import('/js/state.js');
        const floor = state.floorsStore.find(f => f.id === 'a');
        const box = floor.furniture.find(f => f.id === 'drag-box');
        return { x: box.x, z: box.z, dragging: state.transformDragging };
      });
      assert.deepEqual(saved, { x: 0, z: 0, dragging: false }, `${operation} captures the original transform after cancelling preview`);
    }

    await reset();
    await page.evaluate(async () => (await import('/js/editor.js')).setTool('wall'));
    await clickWorld(-3, -2); await clickWorld(-1, -2);
    await page.evaluate(async () => (await import('/js/floors.js')).switchToFloor('b')); await settle();
    const wallState = await page.evaluate(async () => {
      const { state } = await import('/js/state.js');
      return { walls: state.floorsStore.find(f => f.id === 'a').walls, start: state.wallDrawStart };
    });
    assert.equal(wallState.start, null);
    assert.equal(wallState.walls.length, 1, 'accepted wall survives switching while its chain ends');
    assert.ok(Math.abs(wallState.walls[0].x1 + 3) < 1e-6 && Math.abs(wallState.walls[0].x2 + 1) < 1e-6);

    await reset();
    await page.evaluate(async () => (await import('/js/editor.js')).setTool('rect'));
    await clickWorld(-3, -2);
    await page.evaluate(async () => (await import('/js/floors.js')).switchToFloor('b')); await settle();
    assert.equal(await page.evaluate(async () => (await import('/js/state.js')).state.rectDrawStart), null, 'floor change discards rectangle starting point');
    await clickWorld(-2, 1);
    assert.equal(await page.evaluate(async () => [...(await import('/js/scene.js')).entities.values()].filter(o => o.userData.kind === 'wall').length), 0, 'first new-floor rectangle click cannot complete an old-floor draft');

    await reset();
    await page.evaluate(async () => (await import('/js/editor.js')).setTool('zone'));
    await clickWorld(-3, -2); await clickWorld(-1, -2);
    await page.evaluate(async () => (await import('/js/floors.js')).switchToFloor('b')); await settle();
    await clickWorld(-2, 1); await clickWorld(0, 1); await clickWorld(0, 3); await clickWorld(-2, 1);
    const zones = await page.evaluate(async () => (await import('/js/state.js')).state.zones);
    assert.equal(zones.length, 1);
    assert.equal(zones[0].points.length, 3);
    assert.ok(zones[0].points.every(p => p.z >= 1 - 1e-6), 'new zone contains no vertices from the previous floor');
    assert.deepEqual(errors, []);
    console.log('Floor gesture boundaries: autosave skips preview, rollback before switch/All/new/exit/save snapshots, accepted wall preservation, rectangle and zone draft isolation passed');
  } finally { await context.close(); }
  await allEditEntryFlow(browser, baseUrl);
}

export async function allEditEntryFlow(browser, baseUrl) {
  const failures = [];
  for (const profile of [
    { name: '1024x768-touch', viewport: { width: 1024, height: 768 }, hasTouch: true },
    { name: '1440x900-mouse', viewport: { width: 1440, height: 900 }, hasTouch: false },
  ]) {
    const context = await browser.newContext({ viewport: profile.viewport, hasTouch: profile.hasTouch });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    // Read the private floor animation without advancing it. This test-only
    // getter is appended to the served module; production sources stay intact.
    await page.route('**/js/floors.js', async route => {
      const response = await route.fetch();
      await route.fulfill({ response, body: `${await response.text()}\nexport function __allEditEntryTweenActive() { return floorTween !== null; }\n` });
    });
    const click = selector => profile.hasTouch ? page.locator(selector).tap() : page.locator(selector).click();
    const reset = () => page.evaluate(async () => {
      const floors = await import('/js/floors.js');
      const editor = await import('/js/editor.js');
      const { state } = await import('/js/state.js');
      if (window.allEditEntryProbe) window.allEditEntryProbe.armed = false;
      editor.setEditMode(false);
      floors.applyLayout({ version: 5, activeFloorId: 'a', floors: ['a', 'b'].map(id => ({
        id, name: id === 'a' ? '首层' : '二层', walls: [], doors: [], windows: [],
        devices: [], deviceCollections: [], zones: [], furniture: [],
        floorBounds: { minX: -5, maxX: 5, minZ: -4, maxZ: 4 },
      })) });
      editor.setTool('select'); state.snapEnabled = false;
      (await import('/js/view.js')).setViewMode('3d', { instant: true, forceFit: true, silent: true });
      (await import('/js/undo.js')).clearUndo();
    });
    const snapshot = () => page.evaluate(async () => {
      const { state } = await import('/js/state.js');
      const { entities, home } = await import('/js/scene.js');
      const { historyState } = await import('/js/undo.js');
      return {
        floor: state.activeFloorId, edit: state.editMode, all: state.showAllFloors,
        furniture: [...entities.values()].filter(obj => obj.userData.kind === 'furniture').map(obj => obj.userData.id),
        devices: state.devices.map(dev => dev.id), history: historyState(),
        stacked: home.children.filter(child => child.userData?.isStackedFloor).length,
        probe: window.allEditEntryProbe,
      };
    });
    try {
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      await reset();
      // Preheat thumbnails outside the race window. No timing or animation code
      // is stubbed: subsequent creation must beat the real 900ms floor tween.
      await click('#btn-edit-toggle');
      await click('[data-workspace="furnish"]');
      await page.locator('#furniture-search').fill('box');
      await page.waitForFunction(() => {
        const panel = document.getElementById('catalog-panel');
        const images = [...panel.querySelectorAll('.catalog-tiles .catalog-item img')].filter(img => img.checkVisibility());
        return panel.classList.contains('catalog-without-thumbnails')
          || (images.length && images.every(img => img.complete && img.naturalWidth > 0));
      });
      await click('[data-workspace="lighting"]');
      await page.locator('#device-catalog-search').fill('');
      await click('#btn-edit-toggle');
      await page.evaluate(async () => {
        const floors = await import('/js/floors.js');
        const { state } = await import('/js/state.js');
        const { entities, home } = await import('/js/scene.js');
        window.allEditEntrySettled = () => !floors.__allEditEntryTweenActive()
          && !home.children.some(child => child.userData?.isStackedFloor);
        const capture = id => {
          const probe = window.allEditEntryProbe;
          if (!probe?.armed || probe.created.some(item => item.id === id)) return;
          probe.created.push({ id, at: performance.now(), tween: floors.__allEditEntryTweenActive(),
            stacked: home.children.filter(child => child.userData?.isStackedFloor).length });
        };
        // Delegate to the real creation path and record while its call stack is
        // still active; an object may disappear before Playwright regains control.
        const originalSet = entities.set;
        entities.set = function (id, obj) {
          const result = originalSet.call(this, id, obj);
          if (obj?.userData.kind === 'furniture') capture(id);
          return result;
        };
        document.addEventListener('deviceviewschange', () => state.devices.forEach(dev => capture(dev.id)));
        document.addEventListener('editor-tool-updated', () => {
          const probe = window.allEditEntryProbe;
          if (!probe?.armed || !state.editMode || probe.entry) return;
          probe.entry = { at: performance.now(), tween: floors.__allEditEntryTweenActive(),
            stacked: home.children.filter(child => child.userData?.isStackedFloor).length };
        });
      });
      for (const kind of ['furniture', 'devices']) {
        const label = `${profile.name}/${kind}`;
        try {
          await reset();
          await click('#floor-switcher .all-btn');
          // Only settle preparation. The All -> edit transition below runs with
          // its real clock and is allowed to finish naturally after addition.
          await page.evaluate(async () => (await import('/js/floors.js')).interruptFloorTransition({ preserveCamera: false }));
          const ready = await snapshot();
          assert.equal(ready.all, true, `${label}: fixture enters All through its visible UI`);
          assert.equal(ready.stacked, 2, `${label}: fixture contains both stacked floor previews`);
          await page.evaluate(() => { window.allEditEntryProbe = { armed: true, entry: null, created: [] }; });
          await click('#btn-edit-toggle');
          await click(`[data-workspace="${kind === 'furniture' ? 'furnish' : 'lighting'}"]`);
          if (kind === 'furniture') {
            const box = page.locator('#catalog-panel .catalog-tiles .catalog-item:visible').first();
            if (profile.hasTouch) await box.tap(); else await box.click();
          } else {
            await click('#device-catalog-list [data-device-type="light"][data-model-id="none"] .device-keyboard-place');
          }
          await page.waitForFunction(() => window.allEditEntryProbe.created.length > 0);
          await page.evaluate(() => { window.allEditEntryProbe.armed = false; });
          const added = await snapshot();
          console.log(`All edit entry probe ${label}: ${JSON.stringify(added.probe)}`);
          assert.ok(added.probe.entry, `${label}: probe observes the real editor entry`);
          assert.equal(added.probe.created.length, 1, `${label}: one UI add creates exactly one object`);
          if (added.probe.entry.tween) {
            assert.equal(added.probe.created[0].tween, true, `${label}: race coverage must create during the independent floor tween, not after a slow UI interaction`);
            assert.ok(added.probe.created[0].stacked > 0, `${label}: animation still owns the stacked scene when creation occurs`);
          } else {
            // A corrected entry may synchronously settle scene ownership before
            // enabling tools, in which case retaining an animation is unnecessary.
            assert.equal(added.probe.entry.stacked, 0, `${label}: safe immediate entry exposes only the authoritative single floor`);
            assert.equal(added.probe.created[0].stacked, 0);
          }
          await page.waitForFunction(() => window.allEditEntrySettled());
          const settled = await snapshot();
          assert.equal(settled.floor, 'a'); assert.equal(settled.edit, true); assert.equal(settled.all, false);
          assert.deepEqual(settled[kind], [added.probe.created[0].id], `${label}: the same added object survives the actual floor-animation completion`);
          assert.deepEqual(settled[kind === 'furniture' ? 'devices' : 'furniture'], []);
          assert.deepEqual(settled.history, { undo: 1, redo: 0 }, `${label}: floor completion preserves the one creation transaction`);
          await click('#btn-undo');
          const undone = await snapshot();
          assert.deepEqual(undone[kind], [], `${label}: UI undo removes only the added object`);
          assert.deepEqual(undone.history, { undo: 0, redo: 1 });
          await click('#btn-redo');
          const redone = await snapshot();
          assert.deepEqual(redone[kind], settled[kind], `${label}: UI redo restores the same object`);
          assert.deepEqual(redone.history, { undo: 1, redo: 0 });
        } catch (error) {
          failures.push(`${label}: ${error.message}`);
          console.log(`All edit entry failure ${label}: ${JSON.stringify(await snapshot())}`);
        }
      }
      assert.deepEqual(errors, [], `${profile.name}: no page errors`);
    } finally { await context.close(); }
  }
  assert.deepEqual(failures, [], 'All -> edit -> immediate center addition must preserve furniture/devices and their history');
  console.log('All edit entry: tablet touch and desktop UI center additions survive floor settling, with one creation transaction and UI undo/redo passed');
}
