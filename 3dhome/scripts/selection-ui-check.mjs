import { seedSQLite } from './sqlite-browser-fixture.mjs';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export async function selectionUIFlow(browser, baseUrl) {
  for (const profile of [
    { width: 1024, height: 768, touch: true },
    { width: 1280, height: 800, touch: true },
    { width: 1440, height: 900, touch: false },
  ]) {
    const context = await browser.newContext({ viewport: { width: profile.width, height: profile.height }, hasTouch: profile.touch });
    seedSQLite(context, { version: 5, revision: 1, idSeq: 50, activeFloorId: 'selection-ui', floors: [{
      id: 'selection-ui', name: '选择状态验证', walls: [], doors: [], windows: [],
      floorBounds: { minX: -4, maxX: 4, minZ: -3, maxZ: 3 },
      furniture: [{ id: 'model-ui', type: 'box', x: -1.8, z: 1.2, rotY: 0 }],
      zones: [{ id: 'zone-ui', name: '操作区域', x: 1.8, z: -1.2,
        points: [{ x: .7, z: -2.4 }, { x: 3, z: -2.4 }, { x: 3, z: -.1 }, { x: .7, z: -.1 }] }],
      devices: [
        { id: 'device-ui', name: '独立灯', type: 'light', layerId: 'lighting', x: -2.5, y: 1.2, z: -1.6, on: false, brightness: 0 },
        { id: 'member-ui-a', name: '合集灯一', type: 'light', layerId: 'lighting', collectionId: 'group-ui', x: -.9, y: 1.2, z: -.3, on: false, brightness: 0 },
        { id: 'member-ui-b', name: '合集灯二', type: 'light', layerId: 'lighting', collectionId: 'group-ui', x: -.1, y: 1.2, z: -.3, on: false, brightness: 0 },
      ],
      deviceCollections: [{ id: 'group-ui', name: '测试合集', layerId: 'lighting', x: .5, y: 1.2, z: 1.4 }],
    }] });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const cdp = profile.touch ? await context.newCDPSession(page) : null;
    const activate = selector => profile.touch ? page.locator(selector).tap() : page.locator(selector).click();
    const read = () => page.evaluate(async () => {
      const { state } = await import('/js/state.js');
      const { entities, transform, orbit } = await import('/js/scene.js');
      return { tool: state.currentTool, model: entities.has('model-ui'), selected: state.selected?.userData.id || null,
        device: state.selectedDeviceId, group: state.selectedCollectionId, zone: state.selectedZoneId,
        gizmo: !!transform.object, orbit: orbit.enabled, target: orbit.target.toArray(),
        zones: state.zones.map(item => ({ ...item })), devices: state.devices.map(item => ({ ...item })), groups: state.deviceCollections.map(item => ({ ...item })),
        history: (await import('/js/undo.js')).historyState(),
      };
    });
    const center = async selector => {
      await page.locator(selector).waitFor({ state: 'visible' });
      await page.waitForFunction(selector => {
        const el = document.querySelector(selector);
        if (!el) return false;
        const box = el.getBoundingClientRect();
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return box.width > 0 && box.height > 0 && el.contains(hit);
      }, selector);
      for (let attempt = 0; attempt < 20; attempt++) {
        const before = await page.locator(selector).boundingBox();
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const box = await page.locator(selector).boundingBox();
        if (before && box && Math.hypot(box.x - before.x, box.y - before.y) < .5) return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      }
      throw new Error(`${selector} did not settle after panel/view changes`);
    };
    const destination = from => page.evaluate(async from => {
      const area = (await import('/js/placement-space.js')).visibleEditingRect();
      const candidates = [];
      for (const [dx, dy] of [[80, 60], [-80, 60], [80, -60], [-80, -60], [0, 100], [0, -100]]) {
        const point = { x: from.x + dx, y: from.y + dy };
        candidates.push({ ...point, hit: document.elementFromPoint(point.x, point.y)?.outerHTML.slice(0, 180) });
        if (point.x > area.left + 16 && point.x < area.right - 16 && point.y > area.top + 16 && point.y < area.bottom - 16 && document.elementFromPoint(point.x, point.y)?.id === 'scene') return point;
      }
      throw new Error(`No unobstructed nearby drag destination: ${JSON.stringify({ from, area, candidates })}`);
    }, from);
    const drag = async selector => {
      const from = typeof selector === 'string' ? await center(selector) : selector, to = await destination(from);
      if (cdp) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...from, id: 1 }] });
        await page.waitForTimeout(350);
        for (let step = 1; step <= 6; step++) {
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + (to.x - from.x) * step / 6, y: from.y + (to.y - from.y) * step / 6, id: 1 }] });
          await page.waitForTimeout(20);
        }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else {
        await page.mouse.move(from.x, from.y); await page.mouse.down();
        await page.mouse.move(to.x, to.y, { steps: 6 });
        await page.mouse.up();
      }
      // Keep the next action close to release to exercise compatibility-click suppression.
      await page.waitForTimeout(100);
    };
    const moreAction = async id => {
      if (!await page.locator('#editor-more-menu').evaluate(menu => menu.open)) await activate('#editor-more-menu > summary');
      await page.waitForFunction(() => document.getElementById('editor-more-menu').open, null, { timeout: 2000 });
      await activate(`#${id}`);
    };
    const fit = async () => {
      await moreAction('btn-fit-view');
      await page.waitForTimeout(200);
    };
    const selectModel = async () => {
      if (await page.locator('#device-list-close').isVisible()) await activate('#device-list-close');
      await activate('#btn-view-plan');
      await page.waitForFunction(() => window.selectionUiPlanReady());
      await fit();
      const point = await page.evaluate(async () => {
        const THREE = await import('three');
        const { camera, canvas, entities } = await import('/js/scene.js');
        const v = new THREE.Box3().setFromObject(entities.get('model-ui')).getCenter(new THREE.Vector3()).project(camera);
        const rect = canvas.getBoundingClientRect();
        return { x: rect.left + (v.x + 1) * rect.width / 2, y: rect.top + (1 - v.y) * rect.height / 2 };
      });
      if (profile.touch) await page.touchscreen.tap(point.x, point.y);
      else await page.mouse.click(point.x, point.y);
      assert.equal((await read()).selected, 'model-ui', 'actual canvas interaction selects the model');
    };
    try {
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      await page.evaluate(async () => {
        const scene = await import('/js/scene.js');
        window.selectionUiPlanReady = () => scene.camera.isOrthographicCamera === true;
        window.selectionUiEvents = [];
        for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'click']) document.addEventListener(type, event => {
          window.selectionUiEvents.push({ type, x: event.clientX, y: event.clientY, target: event.target.className });
        }, true);
      });
      await activate('#btn-edit-toggle');

      // The name stays on the floor and is never a separate hit target, even when labels are unlocked.
      const letteringCenter = () => page.evaluate(async () => {
        const { zonesGroup, camera, canvas } = await import('/js/scene.js');
        const text = zonesGroup.children.find(node => node.userData.kind === 'zone').children[0];
        const point = text.getWorldPosition(text.position.clone()).project(camera);
        const rect = canvas.getBoundingClientRect();
        const x = rect.x + (point.x + 1) * rect.width / 2, y = rect.y + (1 - point.y) * rect.height / 2;
        if (document.elementFromPoint(x, y) !== canvas) throw Error('floor name does not hit the canvas');
        return { x, y };
      });
      await activate('#editor-layers-toggle');
      const locked = '#editor-layer-menu input[data-freeze="labels"]';
      assert.equal(await page.locator(locked).isChecked(), true);
      assert.equal(await page.locator('.area-label').count(), 0);
      await activate(locked);
      await activate('#editor-layer-menu .canvas-layer-heading button');
      await selectModel();
      const point = await letteringCenter();
      if (profile.touch) {
        await page.touchscreen.tap(point.x, point.y);
        await page.touchscreen.tap(point.x, point.y);
      } else await page.mouse.dblclick(point.x, point.y);
      await page.locator('#zone-panel').waitFor({ state: 'visible' });
      const zone = await read();
      assert.equal(zone.zone, 'zone-ui');
      assert.deepEqual([zone.selected, zone.device, zone.group, zone.gizmo], [null, null, null, false], 'area selection clears every competing selection and old transform');
      await activate('#editor-layers-toggle');
      await activate(locked);
      assert.equal((await read()).zone, 'zone-ui', 'locking text leaves the selected area editable');
      await activate(locked);
      await activate('#editor-layer-menu .canvas-layer-heading button');
      await page.locator('#selection-actions [data-action="move"]').waitFor({ state: 'hidden' });
      assert.deepEqual(await page.locator('#selection-actions [data-action]:visible').evaluateAll(nodes => nodes.map(el => el.dataset.action)), ['delete'], 'area cannot expose old-model actions');
      await page.locator('#zone-name').fill('改名后的区域');
      await activate('#zone-panel .panel-header');
      const zoneBefore = await read();
      assert.equal(zoneBefore.zones[0].name, '改名后的区域');
      await drag(await letteringCenter());
      const zoneAfter = await read();
      assert.notDeepEqual(zoneAfter.target, zoneBefore.target, 'dragging a floor name pans the camera');
      assert.deepEqual(zoneAfter.zones, zoneBefore.zones, 'the gesture preserves area and name position');
      assert.equal(zoneAfter.history.undo, zoneBefore.history.undo, 'panning does not add history');
      assert.equal(zoneAfter.orbit, true);
      await activate('#btn-delete-zone');
      await page.locator('#modal-overlay').waitFor({ state: 'visible', timeout: 2000 });
      assert.equal((await read()).zones.length, 1, 'the fast post-drag deletion waits for explicit confirmation');
      await activate('#modal-confirm');
      const deletedZone = await read();
      assert.equal(deletedZone.zones.length, 0);
      assert.equal(deletedZone.history.undo, zoneAfter.history.undo + 1, 'release and compatibility click delete the area only once');
      assert.equal(deletedZone.model, true, 'deleting the area preserves the previous model');
      await activate('#btn-undo');
      assert.deepEqual((await read()).zones, zoneAfter.zones, 'undo restores the renamed area');
      await activate('#btn-undo');
      assert.deepEqual((await read()).zones, zone.zones, 'undo restores the initial name');
      await activate('#btn-redo');
      assert.deepEqual((await read()).zones, zoneAfter.zones, 'redo renames the area without changing the boundary');

      await selectModel();
      await activate('#editor-workspaces [data-workspace="collections"]');
      await activate('#device-list-scope-all');
      await page.locator('#device-list-panel[data-list-scope="all"]').waitFor({ state: 'visible' });
      await activate('.existing-device-row[data-id="device-ui"]');
      await page.locator('#control-panel').waitFor({ state: 'visible' });
      assert.equal(await page.locator('label[for="device-layer"]').textContent(), '预览分类');
      assert.equal(await page.locator('#dev-x, #dev-z, [id^="device-scale-"]').count(), 0, 'device properties omit coordinates and scale');
      const device = await read();
      assert.deepEqual([device.tool, device.selected, device.device, device.group, device.zone, device.gizmo], ['select', null, 'device-ui', null, null, false]);
      assert.equal(await page.locator('#editor-layout-tools [data-tool=select]').evaluate(el => el.classList.contains('active')), true);
      await activate('#selection-actions [data-action="move"]');
      const deviceBefore = await read();
      await drag('.device-placeholder[data-id="device-ui"]');
      const deviceAfter = await read();
      const oldDevice = deviceBefore.devices.find(item => item.id === 'device-ui'), newDevice = deviceAfter.devices.find(item => item.id === 'device-ui');
      assert.ok(Math.hypot(newDevice.x - oldDevice.x, newDevice.z - oldDevice.z) > .1, 'list selection restores direct device dragging');
      assert.equal(deviceAfter.history.undo, deviceBefore.history.undo + 1);
      await activate('#selection-actions [data-action="delete"]');
      assert.equal((await read()).devices.some(item => item.id === 'device-ui'), false);
      assert.equal((await read()).history.undo, deviceAfter.history.undo + 1, 'fast post-drag device deletion is a single action');
      assert.equal((await read()).model, true, 'device deletion does not delete the previous model');
      await activate('#btn-undo');

      await activate('[data-workspace="collections"]');
      await activate('#device-list-close');
      await fit();
      assert.equal((await read()).tool, 'select');
      await activate('.device-label[data-id="group-ui"]');
      await page.locator('#collection-panel').waitFor({ state: 'visible' });
      const group = await read();
      assert.deepEqual([group.tool, group.selected, group.device, group.group, group.zone, group.gizmo], ['select', null, null, 'group-ui', null, false]);
      assert.equal(await page.locator('#editor-layout-tools [data-tool=select]').evaluate(el => el.classList.contains('active')), true);
      const groupBefore = await read();
      await activate('#collection-body details summary');
      assert.equal(await page.locator('#collection-x, #collection-z').count(), 0);
      await activate('#collection-use-anchor-height');
      await page.locator('#collection-y').fill('1.5');
      await page.locator('#collection-y').blur();
      const groupAfter = await read();
      assert.deepEqual(groupAfter.groups[0], { ...groupBefore.groups[0], useAnchorHeight: true, y: 1.5 }, 'custom height keeps the horizontal anchor');
      assert.deepEqual(groupAfter.devices.map(({ id, x, y, z }) => ({ id, x, y, z })), groupBefore.devices.map(({ id, x, y, z }) => ({ id, x, y, z })), 'collection anchor edits preserve member positions');
      assert.equal(groupAfter.history.undo, groupBefore.history.undo + 2, 'enabling custom height and editing it are separate actions');
      await activate('#collection-disband');
      const disbanded = await read();
      assert.equal(disbanded.groups.length, 0);
      assert.equal(disbanded.devices.length, groupAfter.devices.length);
      assert.equal(disbanded.history.undo, groupAfter.history.undo + 1, 'disbanding the collection is a single action');
      assert.equal(disbanded.model, true, 'deleting the selected collection cannot delete the previous model');
      assert.deepEqual(errors, []);
      console.log(`Selection UI ${profile.width}x${profile.height} ${profile.touch ? 'touch' : 'mouse'}: area/model isolation, floor lettering, rename history, device/list and collection/catalog tool state, direct dragging and safe deletion passed`);
    } catch (error) {
      console.error(JSON.stringify({ profile, state: await read(), events: await page.evaluate(() => window.selectionUiEvents.slice(-18)) }));
      throw error;
    } finally { await context.close(); }
  }
}

// Focused coverage for the current workbench, independent of legacy workspace selectors above.
export async function collectionUIFlow(browser, baseUrl) {
  const output = await mkdtemp(path.join(tmpdir(), '3dhome-collection-ui-'));
  console.log(`Collection UI screenshots: ${output}`);
  for (const profile of [
    { width: 1440, height: 900, touch: false },
    { width: 1024, height: 768, touch: true },
  ]) {
    const context = await browser.newContext({ viewport: { width: profile.width, height: profile.height }, hasTouch: profile.touch });
    seedSQLite(context, { version: 5, revision: 1, idSeq: 100, activeFloorId: 'collection-ui', floors: [{
      id: 'collection-ui', name: '合集交互验证', walls: [], doors: [], windows: [], zones: [],
      floorBounds: { minX: -4, maxX: 4, minZ: -3, maxZ: 3 },
      furniture: [{ id: 'collection-model', type: 'box', x: -2, z: 1.1, rotY: 0 }],
      devices: [
        { id: 'collection-solo-a', name: '待归组灯一', type: 'light', layerId: 'lighting', x: -1.7, y: 1.2, z: -1.5 },
        { id: 'collection-solo-b', name: '待归组灯二', type: 'light', layerId: 'lighting', x: -.6, y: 1.2, z: -1.5 },
        { id: 'collection-member-a', name: '原合集灯一', type: 'light', layerId: 'lighting', collectionId: 'collection-existing', x: .5, y: 1.2, z: .6 },
        { id: 'collection-member-b', name: '原合集灯二', type: 'light', layerId: 'lighting', collectionId: 'collection-existing', x: 1.3, y: 1.2, z: .6 },
        { id: 'collection-scene', name: '隔离场景控制点', type: 'scene', layerId: 'devices', x: -.3, y: 1.2, z: 1.7 },
      ],
      deviceCollections: [{ id: 'collection-existing', name: '原有照明合集', layerId: 'lighting', x: .9, y: 1.2, z: .6 }],
    }] });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/api/settings', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ haUrl: '', token: '', autoConnect: false }) }));
    const activate = target => {
      const locator = typeof target === 'string' ? page.locator(target) : target;
      return profile.touch ? locator.tap() : locator.click();
    };
    const read = () => page.evaluate(() => window.collectionUiSnapshot());
    const label = page.locator('.device-label[data-kind="collection"][data-id="collection-existing"]');
    const waitForGroup = () => page.waitForFunction(() => window.collectionUiSnapshot().group === 'collection-existing');
    const assertGroupSelection = async () => {
      await waitForGroup();
      await page.locator('#collection-name').waitFor({ state: 'visible' });
      const current = await read();
      assert.deepEqual([current.tool, current.selected, current.device, current.zone, current.group], ['select', null, null, null, 'collection-existing'], 'collection click clears all competing selection state');
      assert.deepEqual(current.inspector, { kind: 'collection', id: 'collection-existing' }, 'the inspector follows the collection instead of the previous model/device');
      assert.equal(await page.locator('#collection-name').inputValue(), current.groups.find(group => group.id === 'collection-existing').name);
      assert.equal(await page.locator('#collection-count').textContent(), '2 个设备');
      assert.equal(await page.locator('#edit-panel').isVisible(), false, 'old model properties are not left on top of the collection');
      assert.equal(await page.locator('#control-panel').isVisible(), false, 'old device properties are not left on top of the collection');
    };
    const setLayer = async (layer, setting, checked) => {
      await activate('#editor-layers-toggle');
      const input = page.locator(setting === 'frozen'
        ? `#editor-layer-menu input[data-freeze="${layer}"]`
        : `#editor-layer-menu input[data-layer="${layer}"][data-setting="visible"]`);
      if (await input.isChecked() !== checked) await activate(input);
      await page.waitForFunction(({ layer, setting, checked }) => window.collectionUiSnapshot().layers[layer][setting] === checked, { layer, setting, checked });
      await activate('#editor-layer-menu .canvas-layer-heading button');
    };
    const clickPoint = point => profile.touch ? page.touchscreen.tap(point.x, point.y) : page.mouse.click(point.x, point.y);
    const saveScreenshot = name => page.screenshot({ path: path.join(output, `${profile.width}x${profile.height}-${name}.png`), fullPage: true });
    try {
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      await page.evaluate(async () => {
        const [{ state }, scene, view, layers, selection, undo, floors, THREE] = await Promise.all([
          import('/js/state.js'), import('/js/scene.js'), import('/js/view.js'), import('/js/canvas-layers.js'),
          import('/js/editor-selection.js'), import('/js/undo.js'), import('/js/floors.js'), import('three'),
        ]);
        window.collectionUiSnapshot = () => {
          const selected = selection.getEditorSelection();
          return { tool: state.currentTool, selected: state.selected?.userData.id || null, device: state.selectedDeviceId,
            zone: state.selectedZoneId, group: state.selectedCollectionId,
            inspector: selected ? { kind: selected.kind, id: selected.id } : null,
            groups: state.deviceCollections.map(group => ({ ...group })), devices: state.devices.map(device => ({ ...device })),
            layers: Object.fromEntries(['labels', 'device', 'furniture'].map(kind => [kind, {
              visible: layers.isKindVisible(kind), frozen: layers.isKindFrozen(kind),
            }])),
            history: undo.historyState(), expanded: state.expandedCollectionId,
            planReady: scene.camera.isOrthographicCamera && !view.isViewTweening() && floors.isFloorSceneReady(),
          };
        };
        window.collectionUiModelPoint = () => {
          const point = new THREE.Box3().setFromObject(scene.entities.get('collection-model')).getCenter(new THREE.Vector3()).project(scene.camera);
          const rect = scene.canvas.getBoundingClientRect();
          return { x: rect.left + (point.x + 1) * rect.width / 2, y: rect.top + (1 - point.y) * rect.height / 2 };
        };
      });
      await activate('#btn-edit-toggle');
      await activate('#btn-view-plan');
      await page.waitForFunction(() => window.collectionUiSnapshot().planReady);
      assert.equal((await read()).layers.labels.frozen, true, 'the regression starts with the default frozen text layer');

      const manager = page.locator('#editor-workspaces [data-workspace="collections"]');
      const listedIds = () => page.locator('#device-list-items .existing-device-row').evaluateAll(rows => rows.map(row => row.dataset.id));
      assert.equal(await manager.count(), 1, 'collections have one left navigation entry');
      assert.equal((await manager.textContent()).trim(), '设备合集');
      assert.equal(await page.locator('#editor-layer-menu #device-list-scopes, #editor-layer-menu .canvas-layer-devices').count(), 0);
      await activate('#btn-floor-scenes');
      await page.locator('#floor-scene-manager').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#floor-scene-manager').getByRole('button', { name: /合集/ }).count(), 0, 'scene management has no collection entry');
      await activate('#floor-scene-control-points');
      await page.locator('#device-list-panel').waitFor({ state: 'visible' });
      assert.deepEqual(await listedIds(), ['collection-scene'], 'scene control points remain available without collection rows');
      assert.equal(await page.locator('#device-list-scopes').isVisible(), false, 'scene control points have no device filters');
      assert.equal(await page.locator('#device-list-new-collection').isVisible(), false, 'scene control points no longer contain the collection creation entry');

      // The same list panel is already open: switching scope must not toggle it closed.
      await activate(manager);
      await page.locator('#device-list-panel[data-list-scope="collections"]').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#device-list-title').textContent(), '设备合集');
      assert.deepEqual(await listedIds(), ['collection-existing'], 'the collection filter excludes ordinary and scene devices');
      assert.equal(await page.locator('#device-list-new-collection').isVisible(), true);
      await activate('#device-list-scope-all');
      assert.deepEqual((await listedIds()).sort(), ['collection-member-a', 'collection-member-b', 'collection-scene', 'collection-solo-a', 'collection-solo-b']);
      assert.equal(await page.evaluate(() => document.activeElement.id), 'device-list-search');
      await page.locator('#device-list-search').fill('原合集灯二');
      assert.deepEqual(await listedIds(), ['collection-member-b']);
      await activate('#device-list-close');
      await page.locator('#device-list-panel').waitFor({ state: 'hidden' });
      await activate(manager);
      await page.locator('#device-list-panel').waitFor({ state: 'visible' });
      assert.deepEqual(await listedIds(), ['collection-existing'], 'closing and reopening retains the collections-only scope');
      await saveScreenshot('menu');

      await page.locator('#device-list-search').fill('原有');
      await activate('.existing-device-row[data-id="collection-existing"]');
      await assertGroupSelection();
      await page.locator('#device-list-panel').waitFor({ state: 'hidden' });
      await activate('#collection-panel #device-list-back');
      await page.locator('#device-list-panel[data-list-scope="collections"]').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#device-list-search').inputValue(), '原有', 'return preserves collection filter and search');
      await page.locator('#device-list-search').fill('');
      await activate('#device-list-new-collection');
      const dialog = page.getByRole('dialog', { name: '新建设备合集' });
      await dialog.waitFor({ state: 'visible' });
      await dialog.locator('input[type="text"]').fill('新建照明合集');
      for (const name of ['待归组灯一', '待归组灯二']) await activate(dialog.locator('.device-label-setting').filter({ hasText: name }).getByRole('checkbox'));
      await activate(dialog.locator('[data-create]'));
      await dialog.waitFor({ state: 'hidden' });
      await page.waitForFunction(() => window.collectionUiSnapshot().groups.length === 2);
      const created = await read(), newGroup = created.groups.find(group => group.name === '新建照明合集');
      assert.ok(newGroup, 'the left menu creates a new collection');
      assert.deepEqual(created.devices.filter(device => device.collectionId === newGroup.id).map(device => device.id).sort(), ['collection-solo-a', 'collection-solo-b']);
      assert.equal(created.group, newGroup.id, 'creation opens the new collection properties');
      await page.locator('#collection-layer').waitFor({ state: 'visible' });
      assert.equal(await page.locator('label[for="collection-layer"]').textContent(), '预览分类');
      assert.equal(await page.locator('#collection-x, #collection-z').count(), 0, 'new collections omit horizontal anchor fields');
      if (await page.locator('#device-list-close').isVisible()) await activate('#device-list-close');

      // Wait for the library to close before clicking a model on the canvas.
      await page.locator('#editor-library').waitFor({ state: 'hidden' });
      await page.waitForFunction(() => window.collectionUiSnapshot().planReady);
      await clickPoint(await page.evaluate(() => window.collectionUiModelPoint()));
      await page.waitForFunction(() => window.collectionUiSnapshot().selected === 'collection-model');
      await activate(label);
      await assertGroupSelection();
      assert.equal((await read()).layers.labels.frozen, true, 'clicking the collection does not unfreeze ordinary text labels');

      assert.equal(await page.locator('.device-placeholder[data-id="collection-scene"]').isVisible(), false,
        'a standalone scene control is hidden while the collection is expanded');
      await activate(label);
      await activate('.device-placeholder[data-id="collection-scene"]');
      await page.waitForFunction(() => window.collectionUiSnapshot().device === 'collection-scene');
      await activate(label);
      await assertGroupSelection();
      const beforeRename = await read();
      await page.locator('#collection-name').fill('重命名后的合集');
      await page.locator('#collection-name').press('Tab');
      await page.waitForFunction(() => window.collectionUiSnapshot().groups.find(group => group.id === 'collection-existing').name === '重命名后的合集');
      assert.equal((await read()).history.undo, beforeRename.history.undo + 1, 'editing the selected collection adds one history entry');
      await activate('#btn-undo');
      await page.waitForFunction(() => window.collectionUiSnapshot().groups.find(group => group.id === 'collection-existing').name === '原有照明合集');
      await activate('#btn-redo');
      await page.waitForFunction(() => window.collectionUiSnapshot().groups.find(group => group.id === 'collection-existing').name === '重命名后的合集');
      await assertGroupSelection();
      await saveScreenshot('selected');

      await setLayer('labels', 'frozen', false);
      await setLayer('labels', 'frozen', true);
      await assertGroupSelection();
      await setLayer('labels', 'visible', false);
      await page.waitForFunction(() => window.collectionUiSnapshot().group === null);
      await label.waitFor({ state: 'hidden' });
      assert.equal(await label.isVisible(), false, 'hidden labels do not leave an interactive collection anchor');
      await setLayer('labels', 'visible', true);
      await label.waitFor({ state: 'visible' });
      assert.equal(await label.getAttribute('tabindex'), '0', 'visible collections are keyboard reachable while text remains locked');
      await label.press('Enter');
      await assertGroupSelection();

      await setLayer('device', 'frozen', true);
      await page.waitForFunction(() => window.collectionUiSnapshot().group === null);
      const frozen = await read(), frozenBox = await label.boundingBox();
      assert.deepEqual(frozen.layers.furniture, { visible: true, frozen: false }, 'freezing devices leaves furniture editable');
      assert.ok(frozenBox, 'frozen devices keep the collection visible for context');
      assert.equal(await label.getAttribute('tabindex'), '-1');
      await clickPoint({ x: frozenBox.x + frozenBox.width / 2, y: frozenBox.y + frozenBox.height / 2 });
      assert.equal((await read()).group, null, 'clicking through a frozen collection cannot select it');
      assert.deepEqual((await read()).groups, frozen.groups, 'a frozen collection cannot be changed through its label');
      await setLayer('device', 'frozen', false);
      await activate(label);
      await assertGroupSelection();
      await setLayer('device', 'visible', false);
      await page.waitForFunction(() => window.collectionUiSnapshot().group === null);
      await label.waitFor({ state: 'hidden' });
      assert.equal(await label.isVisible(), false, 'hidden devices also hide their collection anchor');
      assert.deepEqual((await read()).layers.furniture, { visible: true, frozen: false }, 'hiding devices leaves furniture visible');
      await setLayer('device', 'visible', true);

      await activate('#btn-edit-toggle');
      await page.waitForFunction(() => !document.body.classList.contains('edit-mode'));
      const beforeExpand = (await read()).expanded;
      await activate(label);
      await page.waitForFunction(before => window.collectionUiSnapshot().expanded !== before, beforeExpand);
      const expanded = (await read()).expanded;
      await activate(label);
      await page.waitForFunction(before => window.collectionUiSnapshot().expanded !== before, expanded);
      assert.deepEqual(errors, []);
      console.log(`Collection UI ${profile.width}x${profile.height} ${profile.touch ? 'touch' : 'mouse'}: menu scope, creation, canvas selection, properties/history, layer protection, keyboard and preview passed`);
    } catch (error) {
      await saveScreenshot('failed').catch(() => {});
      console.error(`Collection UI failure ${profile.width}x${profile.height}: ${JSON.stringify(await read().catch(() => null))}`);
      throw error;
    } finally { await context.close(); }
  }
}
