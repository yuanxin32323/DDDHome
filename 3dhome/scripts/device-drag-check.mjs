import { seedSQLite } from './sqlite-browser-fixture.mjs';
import { selectEditor, clickEditor } from './editor-ui-helpers.mjs';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

export async function deviceDragFlow(browser, baseUrl) {
  const output = path.resolve('docs/verification/device-drag-2026-09-06');
  await mkdir(output, { recursive: true });
  for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
  const touch = viewport.width === 390;
  const context = await browser.newContext({ viewport, hasTouch: touch, reducedMotion: 'reduce' });
  seedSQLite(context, { version: 5, revision: 1, idSeq: 30, activeFloorId: 'drag', floors: [{ id: 'drag', name: 'Drag',
    devices: [{ id: 'target', name: 'Target', type: 'light', layerId: 'lighting', collectionId: null, x: -2, y: 1.2, z: 0, on: false, brightness: 0 }],
    deviceCollections: [], walls: [], furniture: [], doors: [], windows: [], zones: [], floorBounds: { minX: -4, maxX: 4, minZ: -3, maxZ: 3 } }] });
  const page = await context.newPage();
  const cdp = touch ? await context.newCDPSession(page) : null;
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const read = () => page.evaluate(async () => {
    const { state } = await import('/js/state.js');
    return { devices: state.devices, groups: state.deviceCollections, history: (await import('/js/undo.js')).historyState() };
  });
  // Retain coverage of the optional keyboard placement engine; the catalog's
  // primary Add button now commits immediately and is covered by touch flow.
  const keyboardPlacement = () => page.evaluate(async () => {
    (await import('/js/device-drag.js')).beginKeyboardPlacement({ source: 'local', type: 'fan', name: '风扇' });
  });
  const blank = (awayFrom = null) => page.evaluate(awayFrom => {
    const canvas = document.getElementById('scene'), rect = canvas.getBoundingClientRect();
    for (let y = rect.top + 70; y < rect.bottom - 30; y += 40) for (let x = rect.left + 100; x < rect.right - 100; x += 80)
      if (document.elementFromPoint(x, y) === canvas && (!awayFrom || Math.hypot(x - awayFrom.x, y - awayFrom.y) > 60)) return { x, y };
    throw new Error('No unobstructed canvas point');
  }, awayFrom);
  const dragTo = async (source, destination, dwell = 320, during = null) => {
    await source.scrollIntoViewIfNeeded();
    const box = await source.boundingBox();
    assert.ok(box, 'drag source visible');
    const hit = await source.evaluate(el => {
      const b = el.getBoundingClientRect(), target = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
      return { reachable: el === target || el.contains(target), target: target?.outerHTML.slice(0, 300) };
    });
    assert.ok(hit.reachable, `drag source receives the pointer: ${hit.target}`);
    if (touch) {
      const point = { x: box.x + box.width / 2, y: box.y + box.height / 2, id: 1 };
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
      for (let i = 1; i <= 8; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: point.x + (destination.x - point.x) * i / 8, y: point.y + (destination.y - point.y) * i / 8, id: 1 }] });
      await page.waitForTimeout(dwell);
      await during?.(point);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      return;
    }
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(destination.x, destination.y, { steps: 8 });
    await page.waitForTimeout(dwell);
    await during?.({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
    await page.mouse.up();
  };
  const checkLivePreview = async (ref, destination, before, grab) => {
    assert.deepEqual(await read(), before, 'live preview does not mutate saved coordinates or history');
    const check = await page.evaluate(async ({ ref, destination, grab }) => {
      const THREE = await import('three');
      const { state } = await import('/js/state.js');
      const { camera, canvas } = await import('/js/scene.js');
      const item = (ref.kind === 'collection' ? state.deviceCollections : state.devices).find(item => item.id === ref.id);
      const rect = canvas.getBoundingClientRect();
      const ray = new THREE.Raycaster();
      const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(item.y + .15));
      const intersect = point => {
        ray.setFromCamera(new THREE.Vector2((point.x - rect.left) / rect.width * 2 - 1, 1 - (point.y - rect.top) / rect.height * 2), camera);
        return ray.ray.intersectPlane(plane, new THREE.Vector3());
      };
      const delta = intersect(destination).sub(intersect(grab));
      const snap = value => state.snapEnabled ? Math.round(value * 10) / 10 : value;
      const expected = { x: snap(item.x + delta.x), y: item.y, z: snap(item.z + delta.z) };
      const marker = document.querySelector('.device-drag-position:not([hidden])');
      const box = marker?.getBoundingClientRect();
      const projected = new THREE.Vector3(expected.x, expected.y + .15, expected.z).project(camera);
      const leader = document.querySelector(`.device-label-leader[data-id="${CSS.escape(ref.id)}"]`);
      let leaderPixels = null;
      if (leader) {
        const matrix = new DOMMatrix(getComputedStyle(leader).transform);
        const origin = document.getElementById('canvas-wrap').getBoundingClientRect();
        const length = parseFloat(leader.style.width);
        leaderPixels = Math.hypot(origin.left + parseFloat(leader.style.left) + matrix.a * length - rect.left - (projected.x + 1) * rect.width / 2,
          origin.top + parseFloat(leader.style.top) + matrix.b * length - rect.top - (1 - projected.y) * rect.height / 2);
      }
      return { expected, preview: marker && { x: Number(marker.dataset.x), y: Number(marker.dataset.y), z: Number(marker.dataset.z) },
        leaderPixels,
        pixels: box && Math.hypot(box.x + box.width / 2 - rect.left - (projected.x + 1) * rect.width / 2,
          box.y + box.height / 2 - rect.top - (1 - projected.y) * rect.height / 2) };
    }, { ref, destination, grab });
    assert.ok(check.preview, 'live placement anchor is visible while dragging');
    for (const axis of ['x', 'y', 'z']) assert.ok(Math.abs(check.preview[axis] - check.expected[axis]) < 1e-6,
      `live ${axis} follows the original grab offset on the device height plane`);
    assert.ok(check.pixels < 1, 'live placement marker projects the exact pending world position');
    if (check.leaderPixels !== null) assert.ok(check.leaderPixels < 1, 'leader endpoint follows the exact live projected device position');
    return check.expected;
  };
  try {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.locator('#boot-loader').waitFor({ state: 'hidden' });
    await page.locator('#btn-edit-toggle').click();
    await clickEditor(page, '[data-tool="device"]');
    await page.locator('#device-catalog-filter').selectOption('all');
    await page.evaluate(async point => {
      const THREE = await import('three');
      const { state } = await import('/js/state.js');
      const { camera, wrap } = await import('/js/scene.js');
      const rect = wrap.getBoundingClientRect();
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2((point.x - rect.x) / rect.width * 2 - 1, 1 - (point.y - rect.y) / rect.height * 2), camera);
      const anchor = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -1.35), new THREE.Vector3());
      state.devices[0].x = anchor.x;
      state.devices[0].z = anchor.z;
      (await import('/js/overlays.js')).rebuildDeviceLabels();
    }, await blank());
    const start = await read();
    const target = await page.locator('.device-label[data-id="target"]').boundingBox();
    await dragTo(page.locator('[data-device-key="local:sensor"] .device-drag-handle'), { x: target.x + target.width / 2, y: target.y + target.height / 2 }, 0);
    assert.deepEqual(await read(), start, 'dropping before the dwell highlight cancels without creating a device');
    await dragTo(page.locator('[data-device-key="local:sensor"] .device-drag-handle'), { x: target.x + target.width / 2, y: target.y + target.height / 2 });
    const merged = await read();
    assert.equal(merged.devices.length, 2);
    assert.equal(merged.groups.length, 1);
    assert.equal(merged.history.undo, start.history.undo + 1, 'add and merge create one history action');
    assert.ok(merged.devices.every(device => device.layerId === 'lighting'), 'catalogue type does not determine layer');
    assert.deepEqual([merged.devices[0].x, merged.devices[0].y, merged.devices[0].z], [start.devices[0].x, 1.2, start.devices[0].z]);
    await page.evaluate(async () => (await import('/js/undo.js')).performUndo());
    assert.equal((await read()).devices.length, 1);
    assert.equal((await read()).groups.length, 0);
    await page.evaluate(async () => (await import('/js/undo.js')).performRedo());
    if (await page.locator('#panel-close').isVisible()) await page.locator('#panel-close').click();
    const groupId = merged.groups[0].id;
    await page.locator(`.device-label[data-id="${groupId}"]`).click();
    const beforeMove = await read();
    await dragTo(page.locator(`.device-label[data-id="${groupId}"]`), await blank());
    const moved = await read();
    assert.deepEqual(moved.devices, beforeMove.devices, 'anchor movement preserves devices and lights');
    const horizontal = item => [item.x, item.z];
    assert.notDeepEqual(horizontal(moved.groups[0]), horizontal(beforeMove.groups[0]), 'drag updates the collection anchor');
    assert.equal(moved.groups[0].y, beforeMove.groups[0].y, 'drag keeps the label height');
    assert.equal(await page.locator('#collection-x, #collection-z').count(), 0);
    if (await page.locator(`.device-label[data-id="${groupId}"]`).getAttribute('aria-expanded') !== 'true') await page.locator(`.device-label[data-id="${groupId}"]`).click();
    const child = page.locator('.device-label[data-id="target"]');
    await child.waitFor({ state: 'visible' });
    const anchorHandle = page.locator('.device-anchor-handle[data-id="target"]');
    await anchorHandle.waitFor({ state: 'visible' });
    const anchorBox = await anchorHandle.boundingBox();
    assert.ok(anchorBox.width >= 44 && anchorBox.height >= 44, 'editable line endpoints have touch-sized hit areas');
    const beforeMemberMove = await read();
    const memberDestination = await blank();
    let expectedMember;
    await dragTo(child, memberDestination, 320, async grab => {
      expectedMember = await checkLivePreview({ kind: 'device', id: 'target' }, memberDestination, beforeMemberMove, grab);
    });
    const afterMemberMove = await read();
    assert.equal(afterMemberMove.groups.length, 1, 'moving a member does not dissolve its collection');
    assert.equal(afterMemberMove.devices.find(device => device.id === 'target').collectionId, groupId, 'moving a member preserves membership');
    assert.equal(afterMemberMove.history.undo, beforeMemberMove.history.undo + 1, 'live movement commits one history action');
    for (const axis of ['x', 'y', 'z']) assert.equal(afterMemberMove.devices.find(device => device.id === 'target')[axis], expectedMember[axis], 'release commits the previewed position');
    await child.click();
    await selectEditor(page, '#device-collection', '');
    assert.equal((await read()).groups.length, 0, 'explicit membership removal dissolves a one-member collection');
    await clickEditor(page, '[data-tool="device"]');
    await page.locator('#device-catalog-filter').selectOption('all');
    const beforeCancel = await read();
    const empty = await blank();
    await page.mouse.click(empty.x, empty.y);
    assert.deepEqual(await read(), beforeCancel, 'ordinary canvas click no longer places a device');
    // The canvas now fills the viewport: (5, 5) is valid scene space rather than a header.
    const outsideCanvas = await page.locator('#scene').evaluate(canvas => {
      const rect = canvas.getBoundingClientRect();
      return { x: rect.left - 12, y: rect.top + rect.height / 2 };
    });
    await dragTo(page.locator('[data-device-key="local:fan"] .device-drag-handle'), outsideCanvas);
    assert.deepEqual(await read(), beforeCancel, 'outside drop has no mutation or history');
    await keyboardPlacement();
    await page.keyboard.press('Escape');
    assert.deepEqual(await read(), beforeCancel, 'keyboard cancellation has no mutation');
    await keyboardPlacement();
    await page.evaluate(() => {
      const blocker = document.createElement('div');
      blocker.id = 'placement-test-obstacle';
      Object.assign(blocker.style, { position: 'fixed', inset: '0', zIndex: '9999' });
      document.body.append(blocker);
    });
    await page.keyboard.press('Enter');
    assert.deepEqual(await read(), beforeCancel, 'keyboard placement cannot pass through an overlay');
    await page.evaluate(() => document.getElementById('placement-test-obstacle').remove());
    await page.keyboard.press('Escape');
    await keyboardPlacement();
    for (let step = 0; step < 400; step++) await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => !document.querySelector('.device-drag-ghost')?.classList.contains('is-valid'));
    await page.keyboard.press('Enter');
    assert.deepEqual(await read(), beforeCancel, 'off-canvas keyboard placement cannot create devices or history');
    const ghost = await page.locator('.device-drag-ghost').boundingBox();
    assert.ok(ghost.x >= 0 && ghost.y >= 0 && ghost.x + ghost.width <= viewport.width && ghost.y + ghost.height <= viewport.height,
      'off-canvas placement preview stays inside the viewport');
    await page.keyboard.press('Escape');
    await keyboardPlacement();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    assert.equal((await read()).devices.length, beforeCancel.devices.length + 1);
    assert.equal((await read()).history.undo, beforeCancel.history.undo + 1);
    const placedDevice = (await read()).devices.at(-1);
    await page.locator('#selection-actions [data-action="properties"]').click();
    await dragTo(page.locator(`.device-label[data-id="${placedDevice.id}"]`), await blank());
    const draggedDevice = (await read()).devices.find(device => device.id === placedDevice.id);
    assert.notDeepEqual(horizontal(draggedDevice), horizontal(placedDevice), 'drag moves the selected device');
    assert.equal(draggedDevice.y, placedDevice.y, 'drag keeps the installation height');
    assert.equal(await page.locator('#dev-x, #dev-z').count(), 0);
    assert.deepEqual(errors, []);
    await page.screenshot({ path: path.join(output, `edit-${viewport.width}x${viewport.height}.png`) });
    await page.locator('#btn-edit-toggle').click();
    await page.screenshot({ path: path.join(output, `preview-${viewport.width}x${viewport.height}.png`) });
    await page.locator('#btn-edit-toggle').click();
    await clickEditor(page, '[data-tool="select"]');
    await page.evaluate(async () => {
      const THREE = await import('three');
      const { camera, wrap } = await import('/js/scene.js');
      const { state } = await import('/js/state.js');
      const space = (await import('/js/placement-space.js')).visibleEditingRect();
      state.selectedDeviceId = null;
      state.selectedCollectionId = null;
      state.expandedCollectionId = null;
      state.devices = Array.from({ length: 5 }, (_, index) => ({ id: `flat-${index}`, name: `Flat ${index}`, type: index === 4 ? 'sensor' : 'light',
        layerId: 'lighting', collectionId: index < 2 ? 'flat-a' : index < 4 ? 'flat-b' : null,
        x: index - 2, y: 1.2, z: index % 2, on: false, brightness: 0 }));
      state.deviceCollections = [{ id: 'flat-a', name: 'A', layerId: 'lighting', x: -2, y: 1.2, z: 0 },
        { id: 'flat-b', name: 'B', layerId: 'lighting', x: 2, y: 1.2, z: 0 }];
      // Direct world projection deliberately permits overlap, so drag fixtures use separated anchors.
      for (const [index, item] of [...state.deviceCollections, state.devices[4]].entries()) {
        const ray = new THREE.Raycaster();
        const landscape = window.innerWidth <= 900 && window.innerHeight <= 480;
        const x = (space.left + space.right) / 2 + (landscape ? (index - 1) * 130 : 0);
        const y = space.top + 46 + (landscape ? 0 : index * 65);
        ray.setFromCamera(new THREE.Vector2(x / wrap.clientWidth * 2 - 1, 1 - y / wrap.clientHeight * 2), camera);
        const point = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -1.35), new THREE.Vector3());
        item.x = point.x;
        item.z = point.z;
      }
      (await import('/js/device-state.js')).refreshDeviceViews({ rebuildLabels: true, save: false });
      (await import('/js/undo.js')).clearUndo();
    });
    const center = async id => {
      const box = await page.locator(`.device-label[data-id="${id}"]`).boundingBox();
      assert.ok(box, `${id} has a visible drag target`);
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const flatStart = await read();
    await dragTo(page.locator('.device-label[data-id="flat-a"]'), await center('flat-b'));
    const flatMerged = await read();
    assert.equal(flatMerged.groups.length, 1, 'group-to-group merging is flat');
    assert.equal(flatMerged.groups[0].id, 'flat-b', 'receiving collection retains its anchor and identity');
    assert.equal(flatMerged.devices.filter(device => device.collectionId === 'flat-b').length, 4);
    assert.equal(flatMerged.history.undo, 1);
    assert.deepEqual(flatMerged.devices.map(({ x, y, z }) => [x, y, z]), flatStart.devices.map(({ x, y, z }) => [x, y, z]));
    await page.evaluate(async () => (await import('/js/undo.js')).performUndo());
    assert.deepEqual((await read()).groups, flatStart.groups);
    await page.evaluate(async () => (await import('/js/undo.js')).performRedo());
    assert.deepEqual((await read()).groups, flatMerged.groups);
    await page.evaluate(async () => (await import('/js/undo.js')).performUndo());
    await dragTo(page.locator('.device-label[data-id="flat-a"]'), await center('flat-4'));
    const groupToSingle = await read();
    const received = groupToSingle.groups.find(group => group.id !== 'flat-b');
    assert.equal(received.name, 'Flat 4');
    assert.deepEqual([received.x, received.y, received.z], [flatStart.devices[4].x, 1.2, flatStart.devices[4].z]);
    assert.equal(groupToSingle.devices.filter(device => device.collectionId === received.id).length, 3);
    await page.evaluate(async () => (await import('/js/undo.js')).performUndo());
    await dragTo(page.locator('.device-label[data-id="flat-4"]'), await center('flat-b'));
    assert.equal((await read()).devices.find(device => device.id === 'flat-4').collectionId, 'flat-b', 'independent labels join collapsed collections before focus hides them');
    await page.locator('.device-label[data-id="flat-b"]').click();
    assert.equal(await page.locator('#collection-count').innerText(), '3 个设备', 'open collection count updates after a drop');
    assert.equal(await page.locator('.device-label[data-id="flat-a"]').count(), 0, 'expanded collection hides unrelated groups');
    const expandedTarget = page.locator('.device-label.expanded-light:visible').first();
    const expandedId = await expandedTarget.getAttribute('data-id');
    const beforeSameCollectionDrop = await read();
    const otherMember = page.locator(`.device-label.expanded-light:not([data-id="${expandedId}"]):visible`).first();
    // Let panel-driven camera positioning settle before choosing the drop point.
    await expandedTarget.scrollIntoViewIfNeeded();
    await otherMember.scrollIntoViewIfNeeded();
    const sameCollectionPoint = await center(expandedId);
    await dragTo(otherMember, sameCollectionPoint, 320, async () => {
      const target = await expandedTarget.boundingBox();
      const hit = await page.evaluate(point => document.elementFromPoint(point.x, point.y)?.outerHTML.slice(0, 300), sameCollectionPoint);
      assert.ok(target && Math.abs(target.x + target.width / 2 - sameCollectionPoint.x) < 1 && Math.abs(target.y + target.height / 2 - sameCollectionPoint.y) < 1,
        `collection drop target stays under the pointer: ${JSON.stringify({ target, sameCollectionPoint, hit })}`);
    });
    assert.deepEqual(await read(), beforeSameCollectionDrop, 'dropping a member on its own expanded collection is a no-op');
    await page.locator('#btn-edit-toggle').click();
    const saved = await page.evaluate(async () => {
      const { serializeLayout } = await import('/js/floors.js');
      const { persistLayout } = await import('/js/storage.js');
      const layout = serializeLayout();
      await persistLayout(layout);
      return layout;
    });
    // The fixture seeds once; reload must read the layout written by the app.
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    const restored = await read();
    const savedFloor = saved.floors.find(floor => floor.id === saved.activeFloorId);
    assert.deepEqual(restored.groups, savedFloor.deviceCollections, 'reload retains the resulting collections');
    assert.deepEqual(restored.devices.map(({ id, layerId, collectionId, x, y, z }) => ({ id, layerId, collectionId, x, y, z })),
      savedFloor.devices.map(({ id, layerId, collectionId, x, y, z }) => ({ id, layerId, collectionId, x, y, z })), 'reload retains member coordinates and organization');
    await page.locator('#btn-edit-toggle').click();
    const handleId = restored.devices.find(device => device.collectionId)?.id;
    assert.ok(handleId, 'persisted fixture retains a member for endpoint editing');
    await clickEditor(page, '[data-mode="lighting"]');
    await page.evaluate(async id => {
      const { state } = await import('/js/state.js');
      state.expandedCollectionId = state.devices.find(device => device.id === id).collectionId;
      (await import('/js/overlays.js')).rebuildDeviceLabels();
    }, handleId);
    const handleStart = await blank();
    await page.evaluate(async ({ id, point }) => {
      const THREE = await import('three');
      const { camera, canvas } = await import('/js/scene.js');
      const { state } = await import('/js/state.js');
      const device = state.devices.find(device => device.id === id);
      const rect = canvas.getBoundingClientRect();
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2((point.x - rect.left) / rect.width * 2 - 1, 1 - (point.y - rect.top) / rect.height * 2), camera);
      const world = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -(device.y + .15)), new THREE.Vector3());
      device.x = world.x;
      device.z = world.z;
      (await import('/js/overlays.js')).rebuildDeviceLabels();
    }, { id: handleId, point: handleStart });
    const handle = page.locator(`.device-anchor-handle[data-id="${handleId}"]`);
    assert.equal(await page.evaluate(point => document.elementFromPoint(point.x, point.y)?.dataset.id, handleStart), handleId,
      'endpoint is reachable by an actual pointer without forced clicks');
    const handleDestination = await blank(handleStart);
    const beforeHandleMove = await read();
    let expectedHandle;
    await dragTo(handle, handleDestination, 320, async grab => {
      expectedHandle = await checkLivePreview({ kind: 'device', id: handleId }, handleDestination, beforeHandleMove, grab);
      await page.screenshot({ path: path.join(output, `anchor-drag-${viewport.width}x${viewport.height}.png`) });
    });
    const afterHandleMove = await read();
    const movedHandleDevice = afterHandleMove.devices.find(device => device.id === handleId);
    for (const axis of ['x', 'y', 'z']) assert.equal(movedHandleDevice[axis], expectedHandle[axis], 'dragging a line endpoint commits its previewed position');
    assert.equal(movedHandleDevice.collectionId, beforeHandleMove.devices.find(device => device.id === handleId).collectionId);
    assert.equal(afterHandleMove.history.undo, beforeHandleMove.history.undo + 1, 'endpoint drag is one undoable edit');
    const handleBeforeCancel = await handle.boundingBox();
    const cancelDestination = await blank({ x: handleBeforeCancel.x + handleBeforeCancel.width / 2, y: handleBeforeCancel.y + handleBeforeCancel.height / 2 });
    await dragTo(handle, cancelDestination, 320, async grab => {
      await checkLivePreview({ kind: 'device', id: handleId }, cancelDestination, afterHandleMove, grab);
      await page.keyboard.press('Escape');
      assert.deepEqual(await read(), afterHandleMove, 'cancelled endpoint drag does not change coordinates or history');
      assert.equal(await page.locator('.device-drag-position').count(), 0, 'cancellation removes the live position marker');
      const restoredHandle = await handle.boundingBox();
      assert.ok(Math.hypot(restoredHandle.x - handleBeforeCancel.x, restoredHandle.y - handleBeforeCancel.y) < 1, 'cancellation restores the original endpoint');
    });
    await page.locator('#btn-view-plan').click();
    await page.evaluate(async () => { window.dragTestScene = await import('/js/scene.js'); });
    await page.waitForFunction(() => window.dragTestScene.camera.isOrthographicCamera === true);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.evaluate(async id => {
      const { state } = await import('/js/state.js');
      state.devices = [{ ...state.devices.find(device => device.id === id), collectionId: null }];
      state.deviceCollections = [];
      state.expandedCollectionId = null;
      (await import('/js/overlays.js')).rebuildDeviceLabels();
    }, handleId);
    const planStart = await blank();
    await page.evaluate(async ({ id, point }) => {
      const THREE = await import('three');
      const { camera, canvas } = await import('/js/scene.js');
      const { state } = await import('/js/state.js');
      const device = state.devices.find(device => device.id === id);
      const rect = canvas.getBoundingClientRect();
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2((point.x - rect.left) / rect.width * 2 - 1, 1 - (point.y - rect.top) / rect.height * 2), camera);
      const world = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -(device.y + .15)), new THREE.Vector3());
      device.x = world.x;
      device.z = world.z;
      (await import('/js/overlays.js')).rebuildDeviceLabels();
    }, { id: handleId, point: planStart });
    const beforePlanMove = await read();
    const planDestination = await blank(planStart);
    let expectedPlan;
    await dragTo(page.locator(`.device-label[data-id="${handleId}"]`), planDestination, 320, async grab => {
      expectedPlan = await checkLivePreview({ kind: 'device', id: handleId }, planDestination, beforePlanMove, grab);
      await page.screenshot({ path: path.join(output, `plan-drag-${viewport.width}x${viewport.height}.png`) });
    });
    const afterPlanMove = await read();
    for (const axis of ['x', 'y', 'z']) assert.equal(afterPlanMove.devices[0][axis], expectedPlan[axis], 'plan-view release matches the live position without a height offset');
    assert.equal(afterPlanMove.history.undo, beforePlanMove.history.undo + 1);
    await page.locator('#btn-edit-toggle').click();
    assert.equal(await page.locator('.device-anchor-handle').count(), 0, 'preview mode never exposes editing handles');
    assert.deepEqual(errors, []);
    console.log(`Flat collections ${viewport.width}x${viewport.height}: group/group, group/device, device/group, expanded-member no-op, undo/redo and save/reload passed`);
    console.log(`Device drag ${viewport.width}x${viewport.height} ${touch ? 'touch' : 'mouse'}: catalogue merge, anchor move, precise live preview, preserved membership, explicit split, one-step undo/redo, cancel and keyboard placement passed`);
  } catch (error) {
    await page.screenshot({ path: path.join(output, `failure-${viewport.width}x${viewport.height}.png`) });
    throw error;
  } finally { await context.close(); }
  }
}
