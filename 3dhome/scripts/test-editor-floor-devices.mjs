import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';

const floorBounds = { minX: -5, maxX: 5, minZ: -4, maxZ: 4 };
const lamp = { type: 'light', layerId: 'lighting', y: 2.35, collectionId: 'lights' };
const sensor = { id: 'air', type: 'sensor', name: '环境读数', x: 1.5, z: 1.2, y: 1.2, entityId: 'sensor.east_probe' };
const first = {
  id: 'a', name: '一层', floorBounds,
  zones: [{ id: 'study', name: '书房', points: [{ x: 1, z: 1 }, { x: 5, z: 1 }, { x: 5, z: 4 }, { x: 1, z: 4 }] }],
  deviceCollections: [{ id: 'lights', name: '照明合集', layerId: 'lighting', x: 0, y: 1, z: 0 }],
  devices: [
    sensor,
    { ...lamp, id: 'desk', name: '阅读吊灯', modelId: 'pendant-light-white', x: -1.6, z: -.8 },
    { ...lamp, id: 'side', name: '床头灯', x: -.9, z: -.4 },
    { ...lamp, id: 'strip', name: '餐边柜下方的暖色隐藏灯带', x: 1.6, z: -.8, label: { visible: false } },
    { id: 'bulb', type: 'light', layerId: 'lighting', name: '夜灯', x: -.3, z: -2.3, y: 1.2 },
  ],
  furniture: [{ id: 'fan', type: 'fan', name: '落地扇', x: -1.6, z: 1.3 }, { id: 'box', type: 'box', name: '普通家具', x: 0, z: 0 }],
};
// An HA entity may be shared by two floors, but their saved record IDs are unique.
const second = { id: 'b', name: '二层', floorBounds, devices: [
  ...Array.from({ length: 15 }, (_, i) => ({
    id: 'point-' + i, name: '监测点 ' + (i + 1), type: 'sensor', x: i % 5 - 2, z: Math.floor(i / 5) - 2, y: 1.2, label: { visible: false },
  })),
  { ...sensor, id: 'roof', name: '天台读数', x: -1, z: 1 },
] };

test('本层设备：空层、从目录添加、键盘定位、删除和历史恢复', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await newSQLiteContext(browser, { viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  t.after(() => context.close());
  seedSQLite(context, { version: 5, activeFloorId: 'empty', floors: [{ id: 'empty', name: '空白楼层' }] });
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  const tab = page.locator('#editor-floor-devices-toggle');
  const row = page.locator('#editor-floor-device-items li');
  const empty = page.locator('#editor-floor-device-empty');
  await page.goto('/');
  await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
  await page.click('#btn-edit-toggle');
  await tab.press('Enter');
  await empty.waitFor();
  assert.equal(await row.count(), 0);
  await page.click('[data-workspace=lighting]');
  await page.click('#device-catalog-panel .catalog-tiles [data-model-id=ceiling-light-white] .device-keyboard-place:visible');
  const name = await page.locator('#device-name:visible').inputValue();
  await tab.click();
  await row.waitFor();
  assert.equal(await row.locator('strong').innerText(), name);
  await row.locator('[data-locate]').press('Enter');
  await page.locator('#editor-device-locator').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#device-name:visible').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'editor-properties-toggle');
  await page.click('#btn-delete-device');
  await page.click('#modal-confirm');
  await tab.click();
  await empty.waitFor();
  assert.equal(await row.count(), 0);
  await page.click('#btn-undo');
  await row.waitFor();
  assert.equal(await row.locator('strong').innerText(), name);
  await page.click('#btn-redo');
  await empty.waitFor();
});

test('本层设备：编辑侧栏、筛选、画布定位及楼层隔离', async t => {
  const output = await mkdtemp(join(tmpdir(), '3dhome-floor-devices-'));
  t.diagnostic('Screenshots: ' + output);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024]]) {
    const touch = width !== 1440;
    await t.test(width + 'x' + height + (touch ? ' touch' : ' mouse'), async t => {
      const context = await newSQLiteContext(browser, { viewport: { width, height }, hasTouch: touch, reducedMotion: touch ? 'reduce' : 'no-preference' });
      t.after(() => context.close());
      seedSQLite(context, { version: 5, activeFloorId: first.id, floors: [first, second] });
      const page = await context.newPage(), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      page.setDefaultTimeout(7000);
      const press = selector => touch ? page.locator(selector).tap() : page.locator(selector).click();
      const shot = name => page.screenshot({ path: join(output, width + '-' + name + '.png') });
      const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const toggle = '#editor-floor-devices-toggle', panel = page.locator('#editor-floor-devices');
      const search = page.locator('#editor-floor-device-search');
      const rows = '#editor-floor-device-items .floor-device-row';
      const row = id => rows + '[data-id="' + id + '"]';
      const ids = () => page.locator(rows + ':visible').evaluateAll(nodes => nodes.map(n => n.dataset.id).sort());
      const open = async () => {
        if (await page.isVisible('#editor-inspector-toggle[aria-expanded=false]')) await press('#editor-inspector-toggle');
        if (!await panel.isVisible()) await press(toggle);
        await panel.waitFor();
        await settle();
        assert.equal(await page.locator('#editor-inspector-header [aria-pressed=true]').getAttribute('id'), toggle.slice(1));
      };
      await page.goto('/');
      assert.deepEqual(errors, [], 'module initialization');
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      assert.equal(await page.isVisible(toggle), false);
      await page.evaluate(async () => {
        const { state } = await import('/js/state.js');
        const { historyState } = await import('/js/undo.js');
        const { captureCurrentFloorData, isFloorSceneReady } = await import('/js/floors.js');
        const { currentDeviceRecords } = await import('/js/device-runtime.js');
        const { deviceOverlayGeometry } = await import('/js/plan-device-layout.js');
        const scene = await import('/js/scene.js');
        window.ready = (id, mode) => state.activeFloorId === id && isFloorSceneReady() && !state.viewTweening && (!mode || state.viewMode === mode);
        window.snapshot = () => {
          const { camera, orbit } = scene;
          return { data: captureCurrentFloorData(), history: historyState(), mode: state.viewMode,
            selection: [state.selectedDeviceId, state.selected?.userData.id, state.selectedCollectionId, state.expandedCollectionId],
            camera: [...camera.position, ...camera.quaternion, ...orbit.target, camera.zoom, ...camera.projectionMatrix.elements].map(n => n.toFixed(6)),
            scroll: document.getElementById('editor-floor-device-items').scrollTop };
        };
        window.isAligned = ({ id, target }) => {
          const marker = document.getElementById('editor-device-locator');
          if (marker?.dataset.id !== id) return false;
          const rect = marker.getBoundingClientRect();
          const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
          if (target) {
            const el = document.querySelector(target + '[data-id="' + id + '"]');
            if (!el?.checkVisibility({ visibilityProperty: true })) return false;
            const box = (el.querySelector('.editor-label-face') || el).getBoundingClientRect();
            return Math.hypot(cx - box.left - box.width / 2, cy - box.top - box.height / 2) < 5;
          }
          const area = scene.wrap.getBoundingClientRect();
          const record = currentDeviceRecords().find(entry => entry.id === id);
          const center = deviceOverlayGeometry(record, area)?.center;
          return !!center && Math.hypot(cx - area.left - center.x, cy - area.top - center.y) < 5;
        };
      });
      const locate = async (id, target) => {
        const button = row(id) + ' [data-locate]';
        await page.locator(button).scrollIntoViewIfNeeded();
        await settle();
        const before = await page.evaluate(() => window.snapshot());
        await press(button);
        await page.waitForFunction(args => window.isAligned(args), { id, target }, { timeout: 1800 });
        const marker = page.locator('#editor-device-locator');
        assert.equal(await marker.count(), 1, 'a new locator replaces its predecessor');
        assert.equal(await marker.evaluate(el => getComputedStyle(el).pointerEvents), 'none');
        assert.equal(await marker.evaluate(el => getComputedStyle(el, '::after').animationName), touch ? 'none' : 'locate-member');
        assert.ok(await panel.isVisible(), 'locating keeps the list open');
        assert.deepEqual(await page.evaluate(() => window.snapshot()), before, 'only the transient highlight may change');
      };
      await press('#btn-edit-toggle');
      await page.waitForFunction(() => window.ready('a', '3d'));
      await open();
      const badTargets = await page.locator('#editor-inspector-header button:visible, ' + row('air') + ' button').evaluateAll(nodes =>
        nodes.filter(el => {
          const r = el.getBoundingClientRect();
          return r.width < 44 || r.height < 44 || r.left < 0 || r.right > innerWidth || r.bottom > innerHeight
            || !el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
        }).map(el => el.id || el.textContent));
      assert.deepEqual(badTargets, [], 'inspector tabs and actions must be reachable');
      assert.deepEqual(await ids(), ['air', 'bulb', 'desk', 'model:fan', 'side', 'strip']);
      assert.match(await page.innerText('#editor-floor-device-count'), /6/);
      for (const [query, matches] of [
        ['吊灯', ['desk']], ['书房', ['air']], ['灯光', ['bulb', 'desk', 'side', 'strip']], ['EAST_PROBE', ['air']], ['普通家具', []],
      ]) {
        await search.fill(query);
        await settle();
        assert.deepEqual(await ids(), matches, query);
      }
      await page.locator('#editor-floor-device-empty').waitFor();
      await search.fill('');
      await locate('air', '#labels .device-label');
      await locate('bulb', '#labels .light-handle');
      await shot('3d');
      await locate('desk'); // collapsed collection, no individual name
      await page.locator('#editor-device-locator svg').waitFor();
      const start = await page.evaluate(() => performance.now());
      await locate('model:fan', '#labels .furniture-device-label');
      await page.locator('#editor-device-locator').waitFor({ state: 'detached', timeout: 3800 });
      assert.ok(await page.evaluate(t => performance.now() - t > 1800, start), 'locator remains for about two seconds');
      await press(row('model:fan') + ' [data-properties]');
      await page.locator('#ep-name').waitFor();
      assert.equal(await page.inputValue('#ep-name'), '落地扇');
      await press('#preview-palette-toggle');
      await page.locator('#preview-palette').waitFor();
      await open();
      assert.equal(await page.isVisible('#preview-palette'), false);
      await press('#btn-view-plan');
      await page.waitForFunction(() => window.ready('a', 'plan'));
      await open();
      await locate('air', '.plan-device-name');
      await shot('plan');
      await press(row('air') + ' [data-properties]');
      await page.locator('#device-name').waitFor();
      assert.equal(await page.inputValue('#device-name'), sensor.name);
      await page.fill('#device-name', '全新名称');
      await page.locator('#device-name').blur();
      await open();
      assert.match(await page.innerText(row('air')), /全新名称/);
      await press('#btn-undo');
      await settle();
      assert.ok(await panel.isVisible(), 'undo replaces the record but must keep the list open for the same selected device');
      assert.equal(await page.getAttribute(toggle, 'aria-pressed'), 'true');
      assert.match(await page.innerText(row('air')), /环境读数/);
      await press('#editor-layers-toggle');
      await press('#editor-layer-menu [data-freeze=device]');
      await press('#editor-layers-toggle');
      await open();
      assert.ok(await page.isDisabled(row('strip') + ' [data-properties]'));
      await locate('strip', '.device-placeholder');
      if (!touch) {
        const toggleVisibility = async () => {
          await press('#editor-layers-toggle');
          await press('#editor-layer-menu [data-layer=device][data-setting=visible]');
          await press('#editor-layers-toggle');
          await settle();
        };
        await toggleVisibility();
        assert.ok(await page.isDisabled(row('air') + ' [data-locate]'));
        assert.ok(await page.isEnabled(row('model:fan') + ' [data-locate]'));
        assert.equal(await page.locator('#editor-device-locator').count(), 0);
        await toggleVisibility();
        await locate('strip', '.device-placeholder');
      }
      await search.fill('吊灯');
      await press('#editor-floor-menu summary');
      await press('#floor-switcher [data-floor-id=b]');
      await page.waitForFunction(() => window.ready('b'));
      assert.equal(await page.locator('#editor-device-locator').count(), 0);
      await open();
      assert.equal(await search.inputValue(), '');
      assert.equal((await ids()).length, second.devices.length);
      assert.equal(await page.locator(row('air')).count(), 0);
      assert.match(await page.innerText(row('roof')), /天台读数/);
      await locate('roof', '.plan-device-name');
      assert.ok(await page.locator('#editor-floor-device-items').evaluate(el => el.scrollTop > 0));
      await press('#btn-edit-toggle');
      await page.locator('body:not(.edit-mode)').waitFor();
      await page.locator('#editor-device-locator').waitFor({ state: 'hidden' });
      assert.ok(await panel.isHidden() && !await page.isVisible(toggle));
      assert.deepEqual(errors, []);
    });
  }
});
