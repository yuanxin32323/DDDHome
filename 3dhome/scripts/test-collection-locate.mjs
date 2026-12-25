import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';

const group = { id: 'living', name: '客厅照明', layerId: 'lighting', x: 0, y: 1.2, z: 0 };
const lamp = { collectionId: group.id, type: 'light', layerId: group.layerId, y: 2.4 };
const floor = {
  id: 'sample', name: '一层', floorBounds: { minX: -4, maxX: 4, minZ: -3, maxZ: 3 },
  deviceCollections: [group],
  devices: [
    { ...lamp, id: 'pendant', name: '餐桌吊灯', modelId: 'pendant-light-white', x: -1.6, z: -.8 },
    { ...lamp, id: 'desk', name: '沙发台灯', x: 1.3, z: -.6 },
    { ...lamp, id: 'strip', name: '餐边柜灯带', x: -.5, z: 1.2, label: { visible: false } },
  ],
};

test('合集定位框跟随可见标签或图标，不平移、缩放、改变选择或写入历史', async t => {
  const output = await mkdtemp(join(tmpdir(), '3dhome-collection-locate-'));
  t.diagnostic('Locate screenshots: ' + output);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const [width, height, touch, reducedMotion] of [
    [1440, 900, false, 'no-preference'], [1024, 768, true, 'no-preference'], [768, 1024, true, 'reduce'],
  ]) {
    await t.test(`${width}×${height} ${touch ? 'touch' : 'mouse'} ${reducedMotion}`, async t => {
      const context = await newSQLiteContext(browser, { viewport: { width, height }, hasTouch: touch, reducedMotion });
      t.after(() => context.close());
      seedSQLite(context, { version: 5, activeFloorId: floor.id, floors: [floor] });
      const page = await context.newPage(), errors = [];
      page.on('pageerror', error => errors.push(error.message));
      page.setDefaultTimeout(7500);
      const press = selector => touch ? page.locator(selector).tap() : page.locator(selector).click();
      const frame = page.locator('#collection-member-locator');
      await page.goto('/');
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      await page.evaluate(async () => {
        const { state } = await import('/js/state.js');
        const { historyState } = await import('/js/undo.js');
        const scene = await import('/js/scene.js');
        const { isFloorSceneReady } = await import('/js/floors.js');
        window.ready = view => state.editMode && state.viewMode === view && !state.viewTweening && isFloorSceneReady();
        // Sample every frame: a fly-to followed by a reset would pass a before/after test.
        const snapshot = () => {
          const { camera, orbit } = scene;
          return JSON.stringify({
            view: [...camera.position, ...camera.quaternion, ...orbit.target, camera.zoom,
              orbit.panX, orbit.panY, ...camera.projectionMatrix.elements].map(n => n.toFixed(7)),
            group: state.selectedCollectionId, expanded: state.expandedCollectionId,
            device: state.selectedDeviceId, undo: historyState(),
          });
        };
        window.watch = () => {
          const before = snapshot();
          let raf, frames = 0, changed;
          const tick = () => {
            frames++;
            const current = snapshot();
            if (current !== before) changed ||= current;
            raf = requestAnimationFrame(tick);
          };
          tick();
          window.stopWatching = () => { cancelAnimationFrame(raf); return { before, changed, frames }; };
        };
      });
      await press('#btn-edit-toggle');
      for (const view of ['3d', 'plan']) {
        if (view === 'plan') await press('#btn-view-plan');
        await page.waitForFunction(mode => window.ready(mode), view);
        const cluster = '#labels .cluster[data-id=living]';
        if (await page.getAttribute(cluster, 'aria-expanded') !== 'true') await press(cluster);
        const labels = view === 'plan' ? '#plan-device-names' : '#labels';
        await page.waitForFunction(root => [...document.querySelectorAll(root + ' .expanded-light')]
          .filter(el => el.checkVisibility({ visibilityProperty: true }) && Number(getComputedStyle(el).opacity) > .99).length === 2, labels);
        const strip = page.locator('.device-placeholder[data-id=strip]');
        await strip.waitFor();
        assert.equal(await strip.evaluate(el => el.classList.contains('light-dot')), view === '3d',
          'a hidden light label uses a dot in 3D and a normal plan icon');
        assert.equal(await page.locator('.device-placeholder[data-id=desk]').isVisible(), view === 'plan',
          'the visible desk label needs no duplicate floor icon in 3D');
        await page.locator('#collection-members [data-locate]').first().waitFor();
        await page.evaluate(() => window.watch());
        const locate = async id => {
          const target = id === 'strip' ? '.device-placeholder[data-id=strip]' : labels + ' .expanded-light[data-id=' + id + ']';
          await press('#collection-members [data-id=' + id + '] [data-locate]');
          await page.waitForFunction(({ id, target }) => {
            const el = document.getElementById('collection-member-locator');
            if (el?.dataset.id !== id || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false;
            const a = el.getBoundingClientRect();
            const label = document.querySelector(target);
            const b = (label.querySelector('.editor-label-face') || label).getBoundingClientRect();
            return Math.abs(a.left + a.width / 2 - b.left - b.width / 2) < 4
              && Math.abs(a.top + a.height / 2 - b.top - b.height / 2) < 4
              && a.width >= b.width - (id === 'strip' ? 20 : 2) && a.width <= b.width + 44
              && a.height >= b.height - (id === 'strip' ? 20 : 2) && a.height <= b.height + 44;
          }, { id, target });
          assert.equal(await frame.count(), 1, 'switching a target leaves no old frame');
          const animation = await frame.evaluate(async el => {
            const running = el.getAnimations({ subtree: true }).filter(a => a.playState === 'running');
            // A CSS animation can be running but still waiting for its first compositor frame.
            await Promise.all(running.map(a => a.ready));
            return { pointerEvents: getComputedStyle(el).pointerEvents, count: running.length,
              start: Math.max(...running.map(a => a.startTime)) };
          });
          assert.equal(animation.pointerEvents, 'none');
          if (reducedMotion === 'reduce') assert.equal(animation.count, 0, 'static frame with reduced motion');
          else assert.ok(animation.count > 0, 'the locator has an active animation');
          return animation.start;
        };
        const start = await locate('pendant');
        await page.screenshot({ path: join(output, width + '-' + view + '-label.png') });
        const replay = await locate('pendant');
        if (reducedMotion !== 'reduce') assert.ok(replay > start, 'locating again restarts the animation');
        await locate('desk');
        await locate('strip');
        await page.screenshot({ path: join(output, width + '-' + view + '-icon.png') });
        await frame.waitFor({ state: 'hidden', timeout: 4500 });
        const { before, changed, frames } = await page.evaluate(() => window.stopWatching());
        assert.equal(JSON.parse(before).group, group.id);
        assert.equal(JSON.parse(before).expanded, group.id);
        assert.ok(frames > 3);
        assert.equal(changed, undefined, 'camera, selection or history changed: ' + before + ' -> ' + changed);

        // A collapsed member with a 3D model has neither a label nor a placeholder.
        await press(cluster);
        await page.locator('#labels [data-closing]').first().waitFor({ state: 'detached' });
        await page.evaluate(() => window.watch());
        await press('#collection-members [data-id=pendant] [data-locate]');
        await frame.locator('svg').waitFor();
        assert.equal(await page.getAttribute(cluster, 'aria-expanded'), 'false');
        assert.equal((await page.evaluate(() => window.stopWatching())).changed, undefined);
        await press(cluster);
        await frame.waitFor({ state: 'detached', timeout: 1000 });
      }
      assert.deepEqual(errors, []);
    });
  }
});
