import assert from 'node:assert/strict';

export async function assertFloorHeightControlsReachable(page) {
  const controls = await page.evaluate(() => {
    const viewport = window.visualViewport;
    const left = viewport?.offsetLeft || 0, top = viewport?.offsetTop || 0;
    const right = left + (viewport?.width || innerWidth), bottom = top + (viewport?.height || innerHeight);
    return ['floor-height-input', 'floor-height-apply', 'floor-height-cancel'].map(id => {
      const element = document.getElementById(id), box = element.getBoundingClientRect();
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return { id, box: box.toJSON(), reachable: box.left >= left && box.right <= right
        && box.top >= top && box.bottom <= bottom && box.width >= 43.99 && box.height >= 43.99
        && (hit === element || element.contains(hit)) };
    });
  });
  assert.ok(controls.every(control => control.reachable), `floor height field and both actions fit the visible viewport together: ${JSON.stringify(controls)}`);
}

async function assertNativeCenter(page) {
  assert.equal(await page.locator('#floor-height-dialog').evaluate(element => {
    const box = element.getBoundingClientRect();
    return Math.abs(box.x + box.width / 2 - innerWidth / 2) < 1
      && Math.abs(box.y + box.height / 2 - innerHeight / 2) < 1;
  }), true, 'keyboard dismissal and rotation restore centered dialog placement');
}

export async function floorHeightFlow(browser, baseUrl) {
  for (const viewport of [{ width: 1280, height: 720 }, { width: 768, height: 1024 }, { width: 1024, height: 768 }]) {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
      await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      await page.evaluate(async () => {
        const floors = await import('/js/floors.js');
        const editor = await import('/js/editor.js');
        floors.applyLayout({ version: 5, activeFloorId: 'a', floors: [
          { id: 'a', name: '1F', walls: [{ id: 'w', x1: -2, z1: 0, x2: 2, z2: 0, height: 2.7 }],
            doors: [{ id: 'entry', x: -1.3, z: 0, width: .8, height: 2.1, wallId: 'w' }],
            windows: [
              { id: 'win', x: 0, z: 0, width: 1, height: 1.4, sillHeight: 1, wallId: 'w' },
              { id: 'tall', x: 1.3, z: 0, width: 1, height: 2.9, sillHeight: 0, wallId: 'w' },
            ],
            devices: [{ id: 'd', type: 'light', name: '灯', x: 0, y: 2, z: 0, on: true, brightness: 60, layerId: 'lighting' }] },
          { id: 'b', name: '2F', floorHeight: 3.8, walls: [{ id: 'wb', x1: -2, z1: 0, x2: 2, z2: 0, height: 3.8 }] },
          { id: 'c', name: '3F', walls: [{ id: 'wc', x1: -2, z1: 0, x2: 2, z2: 0, height: 2.7 }] },
        ] });
        editor.setEditMode(true);
        editor.setEditorLayer('layout');
      });
      const expand = page.locator('#editor-inspector-toggle[aria-expanded=false]');
      if (await expand.isVisible()) await expand.click();
      await page.locator('#editor-floor-height').waitFor({ state: 'visible' });
      const apply = async value => {
        await page.locator('#editor-floor-height').fill(value);
        await page.locator('#editor-floor-height-apply').click();
      };
      const toggleFreeze = async kind => {
        await page.locator('#editor-layers-toggle').click();
        await page.locator(`#editor-layer-menu [data-freeze="${kind}"]`).click();
        await page.locator('#editor-layers-toggle').click();
      };
      const snapshot = () => page.evaluate(async () => (await import('/js/floors.js')).captureCurrentFloorData());
      await toggleFreeze('wall');
      assert.ok(await page.isEnabled('#editor-floor-height'));
      assert.ok(await page.isDisabled('[data-quick=wall]'));
      await apply('2');
      await page.locator('#editor-floor-height-error').waitFor({ state: 'visible' });
      assert.match(await page.locator('#editor-floor-height-error').textContent(), /门顶部/);
      assert.equal(await page.locator('#editor-floor-height').inputValue(), '2', 'invalid height keeps its draft');
      if (viewport.width === 1024) {
        await page.setViewportSize({ width: 768, height: 1024 });
        assert.equal(await page.locator('#editor-floor-height').inputValue(), '2', 'tablet rotation preserves the draft');
        await page.setViewportSize(viewport);
      }
      await apply('3');
      const initial = await page.evaluate(async () => ({
        data: (await import('/js/floors.js')).captureCurrentFloorData(),
        history: (await import('/js/undo.js')).historyState(),
      }));
      assert.equal(initial.data.floorHeight, 3);
      assert.equal(initial.data.walls[0].height, 3);
      assert.equal(initial.history.undo, 1);
      const history = await page.evaluate(async () => {
        const undo = await import('/js/undo.js');
        const floors = await import('/js/floors.js');
        undo.performUndo();
        const before = floors.captureCurrentFloorData();
        undo.performRedo();
        return { before, after: floors.captureCurrentFloorData() };
      });
      assert.equal(history.before.floorHeight, undefined);
      assert.equal(history.before.walls[0].height, 2.7);
      assert.equal(history.after.floorHeight, 3);
      assert.deepEqual(history.after.windows, history.before.windows, 'raising does not stretch windows');
      await toggleFreeze('opening');
      await apply('2.2');
      assert.match(await page.locator('#editor-floor-height-error').textContent(), /解冻门窗/);
      assert.deepEqual(await snapshot(), history.after, 'frozen openings block dependent updates atomically');
      await toggleFreeze('opening');
      await apply('2.2');
      const lower = await snapshot();
      assert.equal(lower.floorHeight, 2.2);
      assert.equal(lower.walls[0].height, 2.2);
      assert.deepEqual(lower.doors, history.after.doors);
      assert.equal(lower.windows[0].height, 1.4);
      assert.ok(Math.abs(lower.windows[0].sillHeight - .8) < 1e-6);
      assert.equal(lower.windows[1].height, 2.2);
      assert.equal(lower.windows[1].sillHeight, 0);
      await toggleFreeze('opening');
      await page.locator('#btn-undo').click();
      assert.deepEqual(await snapshot(), lower, 'undo cannot move frozen windows');
      await toggleFreeze('opening');
      await page.locator('#btn-undo').click();
      assert.deepEqual(await snapshot(), history.after);
      await page.locator('#btn-redo').click();
      assert.deepEqual(await snapshot(), lower);
      assert.ok(await page.isDisabled('[data-quick=wall]'), 'height history keeps wall freeze active');
      await apply('3');
      await toggleFreeze('wall');
      const newWall = await page.evaluate(async () => {
        const wall = (await import('/js/entities.js')).createWall(-2, 0, -2, 2);
        return wall.userData.height;
      });
      assert.equal(newWall, 3, 'new walls inherit current configured height');
      await page.locator('#btn-save').click();
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      const restored = await snapshot();
      assert.equal(restored.floorHeight, 3);
      assert.deepEqual(restored.windows, lower.windows);
      await page.evaluate(async () => (await import('/js/floors.js')).showAllFloorsView());
      await page.waitForTimeout(1250);
      const offsets = await page.evaluate(async () => (await import('/js/scene.js')).home.children
        .filter(item => item.userData.isStackedFloor).map(item => ({ id: item.userData.floorId, y: item.position.y })));
      assert.deepEqual(offsets.map(item => item.id), ['a', 'b', 'c']);
      assert.ok(Math.abs(offsets[1].y - 5.4) < 1e-6);
      assert.ok(Math.abs(offsets[2].y - 11.6) < 1e-6);
      if (viewport.width === 768) await checkMixedStack(page);
      assert.deepEqual(errors, []);
      console.log(`Floor height UI/constraints/history/defaults/reload/stack passed ${viewport.width}x${viewport.height}`);
    } finally { await context.close(); }
  }
}

async function checkMixedStack(page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const result = await page.evaluate(async () => {
    const { applyLayout, showAllFloorsView, serializeLayout } = await import('/js/floors.js');
    const { home } = await import('/js/scene.js');
    // 2F explicitly saves the default height. Its neighbours are older copies
    // with no height metadata. Enter All from a taller top floor.
    const floors = ['1F', '2F', '1F copy', '1F copy 2', 'Top'].map((name, i) => ({
      id: 'level-' + i, name,
      ...(i === 1 ? { floorHeight: 2.4 } : i === 4 ? { floorHeight: 4 } : {}),
      floorBounds: { minX: -4, maxX: 4, minZ: -3, maxZ: 3 },
      walls: [{ id: 'w', x1: -4, z1: -3, x2: 4, z2: -3, ...(i === 4 ? { height: 4 } : {}) }],
    }));
    applyLayout({ version: 5, activeFloorId: 'level-4', floors });
    // The loader normalises old walls to 2.4m. Also exercise a runtime
    // snapshot without a per-wall override while the 4m floor is active.
    const { state } = await import('/js/state.js');
    delete state.floorsStore[2].walls[0].height;
    const before = JSON.stringify(serializeLayout().floors);
    showAllFloorsView();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const lifts = home.children.filter(c => c.userData.isStackedFloor);
    const dots = [...document.querySelectorAll('#floor-callouts circle')].reverse();
    return {
      heights: lifts.map(lift => lift.children.find(c => c.userData.kind === 'wall').userData.height),
      offsets: lifts.map(lift => lift.position.y),
      anchors: dots.map(dot => Number(dot.getAttribute('cy'))),
      unchanged: before === JSON.stringify(serializeLayout().floors),
    };
  });
  assert.deepEqual(result.heights, [2.4, 2.4, 2.4, 2.4, 4], 'wall defaults belong to their own floor');
  assert.equal(result.offsets.length, 5);
  assert.ok(result.offsets.every((y, i) => Math.abs(y - i * 5.2) < 1e-6), JSON.stringify(result));
  assert.equal(result.anchors.length, 5);
  const gaps = result.anchors.slice(1).map((y, i) => result.anchors[i] - y);
  assert.ok(Math.min(...gaps) > Math.max(...gaps) * .65, 'no compressed interval: ' + gaps);
  assert.ok(result.unchanged, 'overview spacing is never saved as physical height');
}
