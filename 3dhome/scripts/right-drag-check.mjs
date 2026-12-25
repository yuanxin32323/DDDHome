import assert from 'node:assert/strict';

const close = (p, q, reason) => {
  const drift = Math.hypot(p.x - q.x, p.y - q.y);
  assert.ok(drift < .5, reason + ': ' + drift.toFixed(3) + 'px drift');
};

export async function rightDragFlow(browser, baseUrl) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    page.setDefaultTimeout(6000);
    await page.evaluate(async () => {
      const { state } = await import('/js/state.js');
      const scene = await import('/js/scene.js');
      const floors = await import('/js/floors.js');
      const view = await import('/js/view.js');
      const { historyState } = await import('/js/undo.js');
      const floor = id => ({ id, name: id, floorBounds: { minX: 4, maxX: 12, minZ: -7, maxZ: -1 },
        walls: [[4,-7,12,-7], [12,-7,12,-1], [12,-1,4,-1], [4,-1,4,-7]]
          .map(([x1,z1,x2,z2], i) => ({ id: id + '-wall-' + i, x1,z1,x2,z2,height:2.4,thickness:.1 })),
        furniture: [{ id: id + '-sofa', type: 'sofa', x: 8, z: -4 }] });
      floors.applyLayout({ version: 5, activeFloorId: 'a', floors: [floor('a'), floor('b')] });
      view.fitCameraToLayout();
      const axis = scene.orbit.target.clone();
      window.dragProbe = () => {
        const { camera, orbit, entities, canvas } = scene;
        camera.updateMatrixWorld();
        const project = p => {
          const pos = p.project(camera), r = canvas.getBoundingClientRect();
          return { x: r.left + (pos.x + 1) * r.width / 2, y: r.top + (1 - pos.y) * r.height / 2 };
        };
        return { axis: project(axis.clone()), foot: project(axis.clone().setY(0)),
          angle: orbit.getAzimuthalAngle(), distance: camera.position.distanceTo(orbit.target),
          target: orbit.target.toArray(), wall: state.wallDrawStart, rect: state.rectDrawStart,
          entities: entities.size, furniture: floors.captureCurrentFloorData().furniture,
          history: historyState(), zones: state.zones.length, tool: state.currentTool,
          view: state.viewMode, selected: state.selected?.userData.id,
          ready: floors.isFloorSceneReady() && !view.isViewTweening() };
      };
    });
    const read = () => page.evaluate(() => window.dragProbe());
    const settle = () => page.evaluate(async () => {
      let last = window.dragProbe(), stable = 0;
      for (let i = 0; i < 220 && stable < 5; i++) {
        await new Promise(requestAnimationFrame);
        const p = window.dragProbe();
        stable = p.ready && Math.abs(p.angle - last.angle) + Math.abs(p.axis.x - last.axis.x) +
          Math.abs(p.axis.y - last.axis.y) < 1e-5 ? stable + 1 : 0;
        last = p;
      }
    });
    const drag = async (x, y, dx, dy, button = 'right') => {
      await page.mouse.move(x, y);
      await page.mouse.down({ button });
      await page.mouse.move(x + dx, y + dy, { steps: 8 });
      await page.mouse.up({ button });
      await settle();
    };
    const toggle = async () => { await page.locator('#btn-edit-toggle').click(); await settle(); };
    await settle();
    await drag(600, 310, 30, -16);
    const preview = await read();
    await toggle();
    const start = await read();
    assert.equal(start.view, '3d');
    assert.equal(start.tool, 'select');
    assert.equal(start.target[0], 8);
    assert.equal(start.target[2], -4);
    await drag(540, 320, 90, 40);
    const moved = await read();
    close(moved.axis, { x: start.axis.x + 90, y: start.axis.y + 40 }, '3D selection mode follows the right drag');
    assert.deepEqual(moved.target, start.target);
    await drag(460, 310, -100, 0, 'left');
    const rotated = await read();
    assert.ok(Math.abs(rotated.angle - moved.angle) > .2, 'left drag actually rotates');
    close(rotated.axis, moved.axis, 'yaw keeps translated center');
    close(rotated.foot, moved.foot, 'yaw keeps translated axis foot');
    await page.mouse.wheel(0, -150);
    await settle();
    const zoomed = await read();
    assert.ok(zoomed.distance < rotated.distance);
    close(zoomed.axis, moved.axis, 'wheel zoom around translated center');
    await page.evaluate(async () => {
      const { selectEntity } = await import('/js/editor.js');
      selectEntity((await import('/js/scene.js')).entities.get('a-sofa'));
    });
    await page.locator('.selection-frame-box').waitFor({ state: 'visible' });
    const box = await page.locator('.selection-frame-box').boundingBox();
    await drag(Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2), -60, -20);
    const selected = await read();
    assert.equal(selected.selected, 'a-sofa');
    assert.deepEqual(selected.furniture, start.furniture);
    assert.deepEqual(selected.history, start.history);
    close(selected.axis, { x: start.axis.x + 30, y: start.axis.y + 20 }, 'right drag inside selection');
    await page.mouse.click(465, 310, { button: 'right' });
    assert.equal((await read()).selected, undefined);
    for (const view of ['plan', '3d']) {
      await page.locator('#btn-view-' + view).click();
      await settle();
    }
    close((await read()).axis, selected.axis, 'plan round trip');
    await toggle();
    close((await read()).axis, preview.axis, 'editing pan is isolated from preview');
    await toggle();
    close((await read()).axis, selected.axis, 'editor pan is restored on re-entry');
    await page.keyboard.press('f');
    await settle();
    close((await read()).axis, start.axis, 'fit centers model');
    await toggle();
    close((await read()).axis, preview.axis, 'editing fit leaves preview pan intact');
    await toggle();
    for (const view of ['plan', '3d']) {
      for (const tool of ['wall', 'rect', 'zone', 'door', 'window']) {
        await page.locator('[data-workspace=layout]').click();
        await page.locator(`#editor-layout-tools [data-tool="${tool}"]`).click();
        // Drawing opens plan by default. Switch after choosing the tool so
        // the 3D assertions exercise the perspective camera, too.
        await page.evaluate(async view => {
          const { setViewMode, fitCameraToLayout } = await import('/js/view.js');
          setViewMode(view, { instant: true, silent: true });
          fitCameraToLayout();
        }, view);
        await settle();
        const box = await page.locator('#scene').boundingBox();
        const x = box.x + box.width * 0.5;
        const y = box.y + box.height * 0.5;
        if (['wall', 'rect', 'zone'].includes(tool)) await page.mouse.click(x, y);
        const before = await read();
        assert.equal(before.view, view);
        assert.equal(before.tool, tool);
        if (tool === 'wall' || tool === 'rect') assert.ok(before[tool], 'a drawing draft must be active');
        await page.mouse.move(x, y);
        await page.mouse.down({ button: 'right' });
        await page.locator('#scene').dispatchEvent('contextmenu', { button: 2 });
        await page.mouse.move(x + 90, y + 40, { steps: 10 });
        await page.mouse.up({ button: 'right' });
        await page.locator('#scene').dispatchEvent('contextmenu', { button: 2 });
        if (view === '3d') await settle();
        const after = await read();
        if (view === 'plan') {
          assert.ok(Math.hypot(...after.target.map((value, i) => value - before.target[i])) > 0.01, tool + ': plan pan moves target');
        } else {
          assert.deepEqual(after.target, before.target);
          close(after.axis, { x: before.axis.x + 90, y: before.axis.y + 40 }, tool + ': 3D drag moves projected axis');
        }
        assert.deepEqual(after.wall, before.wall, 'pan must preserve the wall draft');
        assert.deepEqual(after.rect, before.rect, 'pan must preserve the rectangle draft');
        assert.equal(after.entities, before.entities);
        assert.equal(after.zones, before.zones);
        assert.deepEqual(after.history, before.history, 'camera navigation must not add edit history');
        assert.equal(await page.locator('#context-menu').isVisible(), false);
        assert.equal(await page.locator('body').evaluate(el => el.classList.contains('camera-panning')), false);
        await page.mouse.click(x + 90, y + 40, { button: 'right' });
        const ended = await read();
        assert.equal(ended.tool, 'select', 'stationary right click always restores the selection tool');
        if (tool === 'wall') assert.equal(ended.wall, null, 'stationary right click still ends wall drawing');
      }
    }
    await page.evaluate(async () => (await import('/js/editor.js')).setTool('furniture'));
    await page.locator('#edit-toolbar').click({ button: 'right', position: { x: 8, y: 8 } });
    assert.equal((await read()).tool, 'select', 'right-click outside the canvas also cancels the active tool');
    await page.locator('#editor-floor-menu summary').click();
    await page.locator('#floor-switcher [data-floor-id="b"]').click();
    await settle();
    close((await read()).axis, start.axis, 'floor switch clears editor pan');
    const selection = await page.evaluate(async () => {
      const { state } = await import('/js/state.js');
      const { entities } = await import('/js/scene.js');
      const { selectEntity, setEditMode } = await import('/js/editor.js');
      const { setCanvasLayer } = await import('/js/canvas-layers.js');
      const wall = [...entities.values()].find(entity => entity.userData.kind === 'wall');
      setCanvasLayer('structure', { locked: true });
      selectEntity(wall);
      const blocked = state.selected === null;
      setCanvasLayer('structure', { locked: false });
      selectEntity(wall);
      const selected = !!wall && state.selected === wall;
      setEditMode(false);
      return { blocked, selected, previewMode: state.currentMode };
    });
    assert.equal(selection.blocked, true, 'locked structure cannot select layout entities');
    assert.equal(selection.selected, true, 'layout layer can select walls');
    assert.notEqual(selection.previewMode, 'layout', 'leaving edit restores a valid preview layer');
    assert.deepEqual(errors, []);
    console.log('Right-drag navigation: translated 3D pivot, rotation/zoom, selection, plan/3D, five drawing tools, draft/history and stationary click passed');
  } finally {
    await context.close();
  }
}
