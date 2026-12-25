import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { testApplication } from './server-test-helpers.mjs';

// Editor layer settings must never change a saved floor or send HA commands.
test('per-floor visibility and freezes: selection, write guards, toolbar and preview', async t => {
  const output = await mkdtemp(path.join(tmpdir(), '3dhome-freeze-'));
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  for (const [width, height, touch] of [[1440, 900, false], [768, 1024, true], [1024, 768, true]]) {
    const app = await testApplication(t, { dbPath: ':memory:' });
    app.store.savePreferences({ guided: true });
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: touch, reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', e => { errors.push(e.message); console.error(e.stack); });
    page.setDefaultTimeout(5500);
    await page.routeWebSocket(/.*/, ws => ws.close());
    await page.route('**/*', r => new URL(r.request().url()).origin === app.base ? r.continue() : r.abort());
    await page.goto(app.base);
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    await page.evaluate(async () => {
      const [{ state }, layers, editor, scene, view, floors, panel, undo] = await Promise.all([
        import('/js/state.js'), import('/js/canvas-layers.js'), import('/js/editor.js'), import('/js/scene.js'),
        import('/js/view.js'), import('/js/floors.js'), import('/js/devices-panel.js'), import('/js/undo.js'),
      ]);
      const floor = {
        id: 'a', name: '一层 · 书房与客厅 · 这是一个较长的楼层名称',
        floorBounds: { minX: -5, minZ: -4, maxX: 5, maxZ: 4 },
        walls: [['north',-5,-4,5,-4],['east',5,-4,5,4],['south',5,4,-5,4],['west',-5,4,-5,-4]]
          .map(([id,x1,z1,x2,z2]) => ({ id,x1,z1,x2,z2,height:2.4,thickness:.1 })),
        doors: [{ id:'door', x:-2,z:-4, wallId:'north', width:1, height:2 }],
        windows: [{ id:'window', x:2,z:-4, wallId:'north', width:1, height:1, sillHeight:.85 }],
        furniture: [{ id:'chair', type:'box', x:-2,z:1 }, { id:'fan', type:'fan', x:3,z:-2, modelHidden:true }],
        devices: [
          { id:'lamp', name:'阅读灯', type:'light', x:1,z:1,y:1.2, on:false,brightness:0,layerId:'lighting' },
          { id:'ceiling', name:'吸顶灯', type:'light', modelId:'ceiling-light', x:2.6,z:0,y:2.35, on:false,brightness:0,layerId:'lighting' },
        ],
        zones: [{ id:'zone', name:'茶室', points:[{x:-1,z:-3},{x:1,z:-3},{x:1,z:-1},{x:-1,z:-1}] }],
      };
      floors.applyLayout({ version: 5, activeFloorId: 'a', floors: [floor, { id:'b', name:'二层', floorBounds: floor.floorBounds }] });
      view.fitCameraToLayout();
      window.freezeProbe = { state, layers, editor, scene, view, floors, panel, undo };
    });
    const press = selector => touch ? page.locator(selector).tap() : page.locator(selector).click();
    const menu = '#editor-layer-menu';
    const trigger = '#editor-layers-toggle';
    const check = kind => menu + ' [data-freeze=' + kind + ']';
    const show = kind => `${menu} [data-layer="${kind}"][data-setting="visible"]`;
    const frozenSummary = () => page.locator(menu + ' .canvas-layer-footer strong').innerText();
    const toggle = async kind => {
      await press(trigger);
      await press(check(kind));
      await press(trigger);
    };
    const point = async (x,z) => {
      const [px, py] = await page.evaluate(([x,z]) => {
        const { camera, canvas, orbit } = window.freezeProbe.scene;
        const v = orbit.target.clone().set(x,0,z).project(camera);
        return [(v.x + 1) * canvas.clientWidth / 2, (1 - v.y) * canvas.clientHeight / 2];
      }, [x,z]);
      if (touch) await page.touchscreen.tap(px, py); else await page.mouse.click(px, py);
    };
    const selected = () => page.evaluate(() => {
      const { state } = window.freezeProbe;
      return state.selected?.userData.id || state.selectedDeviceId || state.selectedZoneId || null;
    });
    const snapshot = () => page.evaluate(() => window.freezeProbe.floors.captureCurrentFloorData());
    const rendered = () => page.evaluate(() => {
      const { layers, scene } = window.freezeProbe;
      const isVisible = object => {
        for (let node = object; node; node = node.parent) if (!node.visible) return false;
        return !!object;
      };
      const north = scene.entities.get('north');
      const read = () => ({
        wall: isVisible(scene.entities.get('west')),
        wallBody: north.children.some(child => !child.userData.openingDetail && isVisible(child)),
        openingOutline: north.children.some(child => child.userData.openingDetail && isVisible(child)),
        door: isVisible(scene.entities.get('door')),
        window: isVisible(scene.entities.get('window')),
        zone: isVisible(scene.zonesGroup),
        zoneName: isVisible(scene.zonesGroup.getObjectByName('茶室')),
        chair: isVisible(scene.entities.get('chair')),
      });
      const main = layers.withCanvasLayers(scene, read);
      return { main, preview: read() };
    });
    assert.equal(await page.isVisible(trigger), false);
    await press('#btn-edit-toggle');
    await press('#btn-view-plan');
    await page.waitForFunction(() => !window.freezeProbe.view.isViewTweening() && window.freezeProbe.scene.camera.isOrthographicCamera);
    assert.equal(await page.locator('#editor-topbar ' + trigger).count(), 1);
    assert.equal(await page.locator('#btn-freeze-layers, #editor-inspector-header :is(#editor-layers-toggle, #editor-label-toggle)').count(), 0);
    assert.equal(await page.locator(menu + ' .canvas-layer-devices').count(), 0, 'device lookup belongs in the library');
    const initial = await snapshot();
    await point(-2,1);
    assert.equal(await selected(), 'chair');
    await press('#editor-preview-toggle');
    await page.locator('#editor-preview-viewport canvas').waitFor({ state: 'visible' });
    await press(trigger);
    const categories = ['wall', 'opening', 'zone', 'furniture', 'device', 'labels'];
    const rows = page.locator(menu + ' .canvas-layer-row');
    assert.equal(await rows.count(), categories.length);
    for (const kind of categories) {
      const row = rows.filter({ has: page.locator(`[data-freeze="${kind}"]`) });
      assert.equal(await row.locator('input[type=checkbox]').count(), 2, kind + ' has one show and one freeze control');
      const captions = await row.locator('label').allTextContents();
      assert.deepEqual(captions.map(s => s.trim()), ['显示', '冻结']);
      assert.ok(await row.locator(`[data-layer="${kind}"][data-setting="visible"]`).isChecked());
      assert.equal(await page.isChecked(check(kind)), kind === 'labels', 'only labels start frozen');
    }
    assert.equal(await frozenSummary(), '已冻结 1 类');
    assert.ok(await page.isEnabled('#editor-unfreeze-all'));
    await page.screenshot({ path: path.join(output, width + '-layers-preview.png') });
    await press(check('furniture'));
    assert.equal(await selected(), null, 'freezing clears the selected model');
    assert.equal(await frozenSummary(), '已冻结 2 类');
    assert.equal(await page.locator(trigger + ' b').innerText(), '2');
    assert.ok(await page.isChecked(show('furniture')), 'freezing keeps the model visible');
    const visible = await page.evaluate(() => {
      const elements = [...document.querySelectorAll('#editor-topbar > div > button, #editor-topbar summary, #editor-history button, #editor-view button, #btn-save, #btn-edit-toggle, #editor-layer-menu :is(label, button)')].filter(el => el.checkVisibility());
      return elements.filter(el => {
        const b = el.getBoundingClientRect();
        return b.x < 0 || b.right > innerWidth || b.bottom > innerHeight || b.height < 44 || b.width < 44 ||
          !el.contains(document.elementFromPoint(b.x + b.width/2, b.y + b.height/2));
      }).map(el => el.id || el.textContent.trim());
    });
    assert.deepEqual(visible, [], 'toolbar and freeze targets are accessible');
    // Clearing the furniture selection refreshes the inspector on the next frame.
    await page.locator('#editor-floor-caption').waitFor({ state: 'visible' });
    const [title, caption] = await Promise.all(['#editor-floor-properties h3', '#editor-floor-caption'].map(s => page.locator(s).boundingBox()));
    assert.ok(caption.x >= title.x + title.width + 4 && caption.x + caption.width <= width,
      'long floor names fit beside the heading below the preview');
    await page.screenshot({ path: path.join(output, width + '.png') });
    await page.keyboard.press('Escape');
    assert.equal(await page.isVisible(menu), false);
    assert.ok(await page.locator(trigger).evaluate(el => el === document.activeElement), 'Escape restores the trigger');
    // On portrait tablets a movable label can cover the chair after deselection.
    // Isolate model picking, then restore labels to test the independent device target.
    await press(trigger);
    await press(show('labels'));
    await press(trigger);
    await point(-2,1);
    assert.equal(await selected(), null, 'frozen furniture cannot be picked');
    await press(trigger);
    await press(show('labels'));
    await press(trigger);
    assert.deepEqual(await page.evaluate(async () => {
      const {editor, scene} = window.freezeProbe;
      const obj = scene.entities.get('chair');
      editor.selectEntity(obj);
      const edited = editor.editEntity(obj, target => { target.position.x = 99; });
      const added = await editor.addFurnitureAtCenter('box');
      editor.deleteSelected();
      return [obj.visible, edited, !!added];
    }), [true, false, false]);
    await press('.device-placeholder[data-id="lamp"]');
    assert.equal(await selected(), 'lamp', 'devices remain editable independently');
    await toggle('device');
    assert.equal(await selected(), null);
    assert.equal(await page.locator('.device-placeholder[data-id="lamp"]').evaluate(el => getComputedStyle(el).pointerEvents), 'none');
    await point(2.6,0);
    assert.equal(await selected(), null, 'a frozen 3D light model ignores plan hits');
    assert.match(await page.evaluate(async () => (await import('/js/floor-height-ui.js')).applyCurrentFloorHeight(3.2).error),
      /解冻设备/, 'raising the ceiling must not move a frozen device');
    await press('[data-workspace=collections]');
    assert.equal(await page.locator('#device-list-panel').getAttribute('data-list-scope'), 'collections');
    assert.ok(await page.isDisabled('#device-list-new-collection'));
    await press('#device-list-scope-all');
    assert.equal(await page.locator('#device-list-panel').getAttribute('data-list-scope'), 'all');
    assert.ok(await page.isDisabled('.existing-device-row[data-id=ceiling]'));
    assert.ok(await page.locator('#device-list-new-collection').isHidden());
    await press('#device-list-close');
    await press('[data-workspace=lighting]');
    const models = page.locator('#device-catalog-panel .catalog-tiles [data-model-id=ceiling-light-white]:visible');
    await models.first().waitFor();
    assert.equal(await models.count(), 1, 'frozen white models can still be browsed');
    assert.ok(await models.evaluateAll(rows => rows.every(row =>
      row.querySelector('.device-keyboard-place')?.disabled && row.querySelector('.device-drag-handle')?.disabled
    )), 'freezing disables adding and dragging the white model');
    await press('#device-catalog-close');
    assert.deepEqual(await page.evaluate(async () => {
      const { panel, editor } = window.freezeProbe;
      panel.openPanel('lamp');
      return [!!editor.createDeviceFromTemplate({ type:'light' },{x:1,z:2}), await (await import('/js/device-drag.js')).addDeviceAtCenter({type:'light'})];
    }), [false,false]);
    assert.equal(await selected(), null);
    await toggle('wall');
    await point(-5,0);
    assert.equal(await selected(), null);
    await point(-2,-4);
    assert.equal(await selected(), 'door', 'doors remain independent of walls');
    await toggle('opening');
    await point(2,-4);
    assert.equal(await selected(), null);
    await point(0,-2);
    assert.equal(await selected(), 'zone');
    await toggle('zone');
    await point(0,-2);
    assert.equal(await selected(), null);
    assert.ok(await page.isDisabled('#btn-clear-floor'));
    assert.ok(await page.isDisabled('#btn-delete-floor'));
    await press('#btn-view-3d');
    await page.waitForFunction(() => !window.freezeProbe.view.isViewTweening() && window.freezeProbe.scene.camera.isPerspectiveCamera);
    await point(-2,1);
    assert.equal(await selected(), null, 'furniture stays frozen in 3D');
    assert.equal(await page.evaluate(() => window.freezeProbe.scene.entities.get('chair').visible), true);
    await press('#btn-view-plan');
    await page.waitForFunction(() => !window.freezeProbe.view.isViewTweening() && window.freezeProbe.scene.camera.isOrthographicCamera);
    assert.deepEqual(await snapshot(), initial);
    assert.equal(await page.evaluate(() => window.freezeProbe.undo.historyState().undo), 0);
    await press(trigger);
    await press(show('device'));
    assert.ok(await page.isChecked(check('device')), 'hiding a category keeps it frozen');
    await press(trigger);
    const switchFloor = async id => {
      await press('#editor-floor-menu summary');
      await press('#floor-switcher [data-floor-id=' + id + ']');
      await page.waitForFunction(id => window.freezeProbe.state.activeFloorId === id && window.freezeProbe.floors.isFloorSceneReady(), id);
    };
    await switchFloor('b');
    assert.equal(await page.evaluate(() => window.freezeProbe.layers.hasFrozenLayers()), false);
    await press(trigger);
    assert.ok(await page.isChecked(show('device')), 'visibility is isolated to the current floor');
    assert.equal(await frozenSummary(), '已冻结 1 类');
    await press(trigger);
    await press('[data-workspace="layout"]');
    await press('button[data-tool="wall"]');
    await switchFloor('a');
    assert.equal(await page.locator(menu + ' [data-freeze]:checked').count(), 6);
    assert.equal(await page.locator(trigger + ' b').innerText(), '6');
    assert.equal(await page.isChecked(show('device')), false);
    assert.equal(await page.evaluate(() => window.freezeProbe.state.currentTool), 'select',
      'switching to a floor with a frozen tool returns to selection');
    await press('#btn-edit-toggle');
    await page.locator('.device-label[data-id="lamp"]').waitFor({state:'visible'});
    await press('.device-label[data-id="lamp"]');
    await page.waitForFunction(() => window.freezeProbe.state.devices[0].on);
    await press('#btn-edit-toggle');
    await press(trigger);
    await press('#editor-unfreeze-all');
    assert.equal(await page.locator(menu + ' [data-freeze]:checked').count(), 0, 'unfreeze all includes labels');
    assert.ok(await page.isDisabled('#editor-unfreeze-all'));
    assert.equal(await page.isVisible(trigger + ' b'), false);
    assert.equal(await page.isChecked(show('device')), false, 'unfreeze all preserves visibility across preview');
    await press(show('device'));
    await press(trigger);
    assert.equal(await page.evaluate(() => window.freezeProbe.layers.hasFrozenLayers()), false);
    await point(-2,1);
    assert.equal(await selected(), 'chair');
    await press('#selection-action-rotate');
    await toggle('furniture');
    const rotated = await snapshot();
    await press('#btn-undo');
    assert.deepEqual(await snapshot(), rotated, 'freeze cannot be bypassed through history');
    await toggle('furniture');
    await press('#btn-undo');
    assert.equal((await snapshot()).furniture[0].rotY, 0, 'blocked action remains undoable after thawing');
    await toggle('furniture');
    await press('#btn-redo');
    assert.equal((await snapshot()).furniture[0].rotY, 0);
    await toggle('furniture');
    await press('#btn-redo');
    assert.deepEqual(await snapshot(), rotated);
    // A category's two checkboxes must not override each other or its siblings.
    await press(trigger);
    await press(check('device'));
    await press(show('device'));
    await press(show('device'));
    assert.ok(await page.isChecked(check('device')));
    assert.deepEqual(await page.evaluate(() => ['device', 'furniture'].map(window.freezeProbe.layers.canEditKind)),
      [false, true], 'showing devices preserves their freeze without freezing furniture');
    await press(show('device'));
    await press('#editor-unfreeze-all');
    assert.equal(await page.isChecked(show('device')), false);
    assert.deepEqual(await page.evaluate(() => ['device', 'furniture'].map(window.freezeProbe.layers.canEditKind)),
      [false, true], 'hidden devices remain uneditable while furniture is editable');
    const lamp = page.locator('.device-placeholder[data-id="lamp"]');
    const fan = page.locator('.device-placeholder[data-id="model:fan"]');
    await lamp.waitFor({ state: 'hidden' });
    assert.ok(await fan.isVisible(), 'a furniture marker survives hiding devices');
    await press(show('device'));
    assert.ok(await page.evaluate(() => window.freezeProbe.layers.canEditKind('device')));
    const preview = { wall: true, wallBody: true, openingOutline: true, door: true, window: true, zone: true, zoneName: true, chair: true };
    await press(show('wall'));
    assert.ok(await page.isDisabled('[data-quick=wall]'));
    assert.ok(await page.isDisabled('[data-quick=rect]'));
    assert.ok(await page.isEnabled('[data-quick=fit]'));
    assert.deepEqual(await rendered(), { main: { ...preview, wall: false, wallBody: false }, preview }, 'hiding walls keeps openings and preview intact');
    await press(show('wall'));
    await press(show('opening'));
    assert.deepEqual(await rendered(), { main: { ...preview, door: false, window: false, openingOutline: false }, preview }, 'door and window hide independently of walls');
    await press(show('opening'));
    await press(show('zone'));
    assert.deepEqual(await rendered(), { main: { ...preview, zone: false, zoneName: false }, preview }, 'zone and floor lettering hide together');
    await press(show('zone'));
    await press(show('labels'));
    assert.deepEqual(await rendered(), { main: { ...preview, zoneName: false }, preview }, 'hiding text preserves zone fill and preview');
    await press(show('labels'));
    await press(show('furniture'));
    assert.deepEqual(await rendered(), { main: { ...preview, chair: false }, preview }, 'hidden furniture stays in the preview');
    await fan.waitFor({ state: 'hidden' });
    assert.ok(await lamp.isVisible(), 'a device marker survives hiding furniture');
    await press(show('furniture'));
    await press(menu + ' .canvas-layer-heading button');
    assert.deepEqual(await snapshot(), rotated, 'layer interactions leave the layout untouched');
    await press('[data-workspace="layout"]');
    await press('button[data-tool="wall"]');
    await point(0,0);
    await point(1,0);
    await toggle('wall');
    assert.deepEqual(await page.evaluate(() => {
      const { state } = window.freezeProbe;
      return [state.wallDrawStart, state.currentTool];
    }), [null, 'select'], 'a frozen drawing tool drops the pending gesture');
    assert.equal((await snapshot()).walls.length, 5, 'already drawn segments are retained');
    await press('#btn-undo');
    assert.equal((await snapshot()).walls.length, 5, 'frozen structure blocks snapshot replay');
    await toggle('wall');
    await press('#btn-undo');
    assert.equal((await snapshot()).walls.length, 4);
    assert.deepEqual(errors, []);
    await page.close();
    console.log(width + 'x' + height + ': independent freeze, selection and preview passed');
  }
  console.log('Freeze screenshots: ' + output);
});
