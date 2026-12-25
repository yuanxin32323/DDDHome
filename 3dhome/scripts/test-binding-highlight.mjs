import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';

test('预览绑定高亮：分类、静态贴面、离线、编辑和全楼隔离', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await newSQLiteContext(browser, { viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference' });
  t.after(() => context.close());
  const floorBounds = { minX: -5, maxX: 5, minZ: -4, maxZ: 4 };
  seedSQLite(context, { version: 5, activeFloorId: 'main', floors: [{
    id: 'main', name: '一层', floorBounds,
    furniture: [
      { id: 'drape', type: 'curtainWhite', name: '纱帘', entityId: 'cover.test', x: -3, z: 0,
        rotY: -.9, scale: { x: 1, y: .8, z: 1.4 }, openness: .4, label: { visible: false } },
      { id: 'roller', type: 'rollerBlindWhite', name: '卷帘', entityId: 'cover.test_roller',
        x: 3, z: -2, rotY: -1.4, openness: .4 },
      { id: 'local', type: 'curtain', name: '本地窗帘', x: 0, z: -2 },
      { id: 'hidden', type: 'curtain', name: '仅标签', entityId: 'cover.hidden', modelHidden: true, x: 3, z: -1 },
      { id: 'fan', type: 'fanWhite', name: '风扇', entityId: 'fan.test', x: 1, z: 2 },
      { id: 'wrong', type: 'fan', name: '不兼容', entityId: 'cover.wrong', x: 3, z: 2 },
      { id: 'tv', type: 'tvWhite', name: '仅电源指示', feedbackDeviceId: 'plug', x: -1, z: 2 },
    ],
    devices: [
      { id: 'plug', name: '插座', type: 'switch', entityId: 'switch.test', x: -1, y: .5, z: 1 },
      { id: 'bath', name: '浴霸', type: 'switch', modelId: 'bath-heater-white', entityId: 'switch.bath', x: -1.8, y: 2.35, z: -2 },
      { id: 'socket', name: '智能插座', type: 'switch', modelId: 'smart-plug-white', entityId: 'switch.socket', x: -2, y: .3, z: 1 },
      { id: 'air', name: '空气净化器', type: 'fan', modelId: 'air-purifier-white', entityId: 'fan.air', x: 1.4, y: 0, z: -1.8 },
      { id: 'exhaust', name: '换气扇', type: 'fan', modelId: 'exhaust-fan-white', entityId: 'fan.exhaust', x: 2.4, y: 2.35, z: 1.5 },
      { id: 'wrongPlug', name: '绑定不兼容', type: 'switch', modelId: 'smart-plug-white', entityId: 'fan.wrong', x: 0, y: .3, z: 2 },
      { id: 'localAir', name: '未绑定净化器', type: 'fan', modelId: 'air-purifier-white', x: 3, y: 0, z: .5 },
      { id: 'lamp', name: '改分类灯具', type: 'light', modelId: 'ceiling-light-white', layerId: 'devices',
        entityId: 'light.test', x: 0, y: 2.35, z: 0, collectionId: 'group' },
      { id: 'unbound', name: '未绑定灯具', type: 'light', modelId: 'pendant-light', layerId: 'devices',
        x: 2, y: 2.35, z: 0, collectionId: 'group' },
    ],
    deviceCollections: [{ id: 'group', name: '合集', layerId: 'devices', x: 1, y: 2, z: 0 }],
  }, { id: 'upper', name: '二层', floorBounds }] });

  const page = await context.newPage(), errors = [];
  const output = await mkdtemp(join(tmpdir(), '3dhome-binding-'));
  console.log('Screenshots:', output);
  const shot = name => page.screenshot({ path: join(output, name + '.png') });
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (/Shader Error|VALIDATE_STATUS false/.test(message.text())) errors.push(message.text());
  });
  await page.goto('/');
  await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 30000 });
  await page.evaluate(async () => {
    const { home, entities, orbit } = await import('/js/scene.js');
    const { state } = await import('/js/state.js');
    const { isFloorSceneReady } = await import('/js/floors.js');
    const { animateCurtainOpenness } = await import('/js/furniture.js');
    const { Box3, Raycaster, Vector3 } = await import('three');
    const root = () => home.getObjectByName('binding-highlights');
    const meshes = group => group.getObjectsByProperty('isMesh', true);
    window.qa = {
      state, orbit, isFloorSceneReady, root,
      open: () => ['drape', 'roller'].forEach(id => animateCurtainOpenness(entities.get(id), 1)),
      curtainZ: () => entities.get('drape').getObjectByName('curtainRight').position.z,
      rollerY: () => entities.get('roller').getObjectByName('rollerHem').position.y,
      ids: () => root()?.children.map(group => group.userData.targetId).sort(),
      aligned: () => !root().getObjectByProperty('isPoints', true) && root().children.every(group => {
        const source = entities.get(group.userData.targetId);
        const original = meshes(source), overlay = meshes(group);
        return overlay.length > 0 && overlay.length === original.length &&
          original.every((mesh, i) => overlay[i].geometry === mesh.geometry && overlay[i].material !== mesh.material &&
            overlay[i].matrixWorld.equals(mesh.matrixWorld));
      }),
      pick: () => {
        const source = entities.get('drape');
        const center = new Box3().setFromObject(source).getCenter(new Vector3());
        const ray = new Raycaster(center.add(new Vector3(0, 4, 0)), new Vector3(0, -1, 0));
        return [ray.intersectObject(source).length > 0, ray.intersectObject(root()).length];
      },
    };
  });
  const mode = name => page.click('#mode-tabs [data-mode=' + name + ']');
  const expect = async ids => {
    await page.waitForFunction(ids => ids.length ? JSON.stringify(window.qa.ids()) === JSON.stringify(ids)
      : !window.qa.root(), ids);
    if (ids.length) assert.equal(await page.evaluate(() => window.qa.aligned()), true, 'overlay follows the source meshes');
  };
  await page.waitForFunction(() => window.qa.isFloorSceneReady());
  await expect([]);
  const boundModels = ['air', 'bath', 'drape', 'exhaust', 'fan', 'lamp', 'roller', 'socket'];
  await mode('devices');
  await expect(boundModels);
  assert.deepEqual(await page.evaluate(() => window.qa.pick()), [true, 0], 'the source is pickable but its light effect is not');
  const idle = () => page.evaluate(async () => {
    const { syncBindingHighlights } = await import('/js/binding-highlight.js');
    for (let i = 0; i < 8; i++) {
      await new Promise(requestAnimationFrame);
      if (syncBindingHighlights(window.qa.isFloorSceneReady()) !== false) return false;
    }
    return true;
  });
  assert.ok(await idle(), 'unchanged highlights never request another redraw');
  await shot('devices');
  // Render the same silhouette with and without its highlight on a temporary
  // layer, excluding labels, the floor and all unrelated objects.
  const measure = (id, centerY, offset) => page.evaluate(async ({ id, centerY, offset }) => {
    const { scene, renderer, entities, renderFrame } = await import('/js/scene.js');
    const { PerspectiveCamera, Vector3 } = await import('three');
    const model = entities.get(id), effect = window.qa.root().children.find(group => group.userData.targetId === id);
    const gl = renderer.getContext(), w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const camera = new PerspectiveCamera(34, w / h, .01, 20);
    const center = new Vector3(0, centerY, 0);
    camera.position.copy(model.localToWorld(new Vector3(...offset).add(center)));
    camera.lookAt(model.localToWorld(center));
    camera.layers.set(30);
    const masks = new Map(), background = scene.background;
    const capture = visible => {
      effect.visible = visible;
      renderer.render(scene, camera);
      const rgba = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
      return rgba;
    };
    try {
      scene.background = null;
      for (const group of [model, effect]) group.traverse(node => {
        masks.set(node, node.layers.mask);
        node.layers.enable(30);
      });
      const base = capture(false), lit = capture(true);
      let spill = 0, outside = 0, inside = 0, tinted = 0;
      for (let i = 0; i < base.length; i += 4) {
        // Any nonzero alpha is covered, including partially covered MSAA edges.
        if (!base[i + 3]) {
          outside++;
          if (lit[i + 3]) spill++;
        } else if (base[i + 3] === 255) {
          inside++;
          // The original yellow adds red and green, with almost no blue.
          const blue = lit[i + 2] - base[i + 2];
          if (lit[i] - base[i] > blue + 15 && lit[i + 1] - base[i + 1] > blue + 15) tinted++;
        }
      }
      return { spill, outside, inside, tinted };
    } finally {
      for (const [node, mask] of masks) node.layers.mask = mask;
      scene.background = background;
      effect.visible = true;
      renderFrame(true);
    }
  }, { id, centerY, offset });
  for (const [id, centerY, offset] of [
    ['drape', 1.1, [4, 0, 0]], ['fan', .65, [0, .1, 2.7]], ['lamp', -.05, [0, 1.2, .35]],
    ['roller', 1.65, [2.4, 0, 0]], ['bath', -.05, [0, -.95, .25]], ['socket', 0, [.03, .02, .23]],
    ['air', .32, [.4, .3, 1.3]], ['exhaust', -.035, [0, -.8, .25]],
  ]) {
    const result = await measure(id, centerY, offset);
    assert.ok(result.outside > 10000 && result.inside > 1000, id + ': nonempty silhouette and background');
    assert.equal(result.spill, 0, id + ': no light outside the model');
    assert.ok(result.tinted > result.inside * .95, id + ': whole surface is yellow: ' + JSON.stringify(result));
  }
  await page.evaluate(async () => {
    const { entities } = await import('/js/scene.js');
    (await import('/js/selection-scan.js')).setSelectionScan(entities.get('drape'));
  });
  await expect(boundModels.filter(id => id !== 'drape')); // No second yellow layer on the selected curtain.
  await page.evaluate(async () => (await import('/js/selection-scan.js')).clearSelectionScan());
  await expect(boundModels);
  await page.evaluate(() => window.qa.open());
  await page.waitForFunction(() => window.qa.curtainZ() > .45 && window.qa.rollerY() > 1.5);
  await expect(boundModels);
  await page.waitForFunction(() => window.qa.curtainZ() > .7 && window.qa.rollerY() > 2);
  await expect(boundModels);
  for (const view of ['plan', '3d']) {
    await page.click('#btn-view-' + view);
    await page.waitForFunction(view => window.qa.state.viewMode === view && !window.qa.state.viewTweening, view);
    await expect(boundModels);
    if (view === 'plan') await shot('plan');
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(async () => {
    const { entities } = await import('/js/scene.js');
    (await import('/js/furniture.js')).setCurtainOpenness(entities.get('drape'), .4);
  });
  await expect(boundModels);
  await shot('narrow');
  await page.setViewportSize({ width: 1440, height: 900 });
  await mode('env');
  await expect([]);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mode('devices');
  await expect(boundModels);
  assert.ok(await idle(), 'static feedback also stays idle with reduced motion');
  await page.click('#btn-edit-toggle');
  await page.waitForFunction(() => window.qa.state.editMode);
  await expect([]);
  await page.click('#btn-edit-toggle');
  await expect(boundModels);
  await page.click('#floor-switcher .all-btn');
  await page.waitForFunction(() => window.qa.state.showAllFloors && window.qa.orbit.enabled);
  await expect([]);
  assert.deepEqual(errors, []);
});
