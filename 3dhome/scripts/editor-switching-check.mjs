import { seedSQLite } from './sqlite-browser-fixture.mjs';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createPlan4F } from '../js/plan-4f.js';

function fixture() {
  const floor = { ...createPlan4F('study'), name: '4F' };
  for (const [id, name, x, z] of [['living', '客厅', -2.3, 1.5], ['bed', '卧室', 2.3, -1.5]]) {
    floor.deviceCollections.push({ id, name, layerId: 'lighting', x, z, y: 1.2 });
    for (const i of [0, 1]) {
      floor.devices.push({ id: id + i, name: name + (i ? '落地灯' : '主灯'), collectionId: id, layerId: 'lighting',
        type: 'light', x: x + i * 1.45, z, y: 1.2, on: false, brightness: 0, entityId: null });
    }
  }
  floor.devices.push({ id: 'solo', name: '独立传感器', type: 'sensor', layerId: 'env', x: -2.5, z: -2, y: 1.1 });
  floor.furniture.push({ id: 'fan', type: 'fan', name: '风扇', x: 2.5, z: 2, y: 0, modelHidden: true });
  const floors = ['1F', '2F', '3F', '4F', 'AI 户型'].map(name => name === '4F' ? floor : {
    id: name.replace(' ', '-'), name, walls: [], doors: [], windows: [], furniture: [], devices: [],
    deviceCollections: [], zones: [], floorBounds: floor.floorBounds,
  });
  return { version: 5, revision: 9, activeFloorId: floor.id, floors };
}

export async function editorSwitchingFlow(browser, baseUrl) {
  const output = await mkdtemp(path.join(tmpdir(), '3dhome-editor-switching-'));
  console.log('Editor switching screenshots:', output);
  for (const [width, height, touch] of [[1440, 900, false], [1024, 768, true], [768, 1024, true]]) {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, deviceScaleFactor: touch ? 1 : 1.25 });
    const page = await context.newPage(), errors = [];
    page.setDefaultTimeout(4500);
    page.on('pageerror', err => errors.push(err.message));
    seedSQLite(context, fixture());
    const click = sel => touch ? page.locator(sel).tap() : page.locator(sel).click();
    const shot = name => page.screenshot({ path: path.join(output, width + '-' + name + '.png') });
    const trigger = '#editor-floor-menu > summary';
    const anchor = id => '.device-label.cluster[data-id="' + id + '"]';
    const expectMembers = async (view, id) => {
      const expected = id ? [id + '0', id + '1'] : [];
      await page.waitForFunction(({ expected, view }) => {
        const root = view === 'plan' ? '#plan-device-names' : '#labels';
        const rendered = [...document.querySelectorAll(root + ' .expanded-light')]
          .filter(el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
        const ids = rendered.map(el => el.dataset.id).sort();
        if (JSON.stringify(ids) !== JSON.stringify(expected)) return false;
        if (!expected.length && [...document.querySelectorAll('#labels .device-label-leader')].some(el =>
          el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))) return false;
        const boxes = [...rendered, ...document.querySelectorAll('#labels .cluster')].map(el => el.getBoundingClientRect());
        return rendered.every((el, i) => {
          const b = boxes[i];
          return Number(getComputedStyle(el).opacity) > .99 && !boxes.some((r, j) => i !== j
            && b.right > r.left && b.left < r.right && b.bottom > r.top && b.top < r.bottom);
        });
      }, { expected, view });
      assert.deepEqual(await page.locator('#labels .cluster[aria-expanded=true]').evaluateAll(nodes =>
        nodes.map(el => el.dataset.id)), id ? [id] : []);
      if (id) {
        assert.deepEqual(await page.locator('.device-placeholder:visible').evaluateAll(nodes =>
          nodes.map(el => el.dataset.id).sort()), view === 'plan' ? expected : [], 'only plan members need floor icons');
        if (view === '3d') {
          assert.deepEqual(await page.locator('#labels .light-handle.expanded-light:visible').evaluateAll(nodes =>
            nodes.map(el => el.dataset.id).sort()), expected, 'member icons take over selection in 3D');
        }
        const visibleIds = await page.locator('.device-label, .plan-device-name, .label-guide, .device-label-leader')
          .evaluateAll(nodes => nodes.filter(el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
            .map(el => el.dataset.id || el.dataset.labelId));
        assert.deepEqual([...new Set(visibleIds)].sort(), [id, ...expected], 'only the active anchor, member labels and their guides remain');
      }
      assert.equal(await page.locator('.collection-label-controls:visible').count(), 0);
    };
    try {
      await page.goto(baseUrl);
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      await click('#btn-edit-toggle');
      await page.evaluate(async () => {
        const { state } = await import('/js/state.js');
        const { historyState } = await import('/js/undo.js');
        const { ha } = await import('/js/devices-panel.js');
        const { isViewTweening } = await import('/js/view.js');
        const { isFloorSceneReady } = await import('/js/floors.js');
        const calls = [];
        ha.callService = async (...args) => calls.push(args);
        window.switchingReady = () => !isViewTweening() && isFloorSceneReady();
        window.switchingData = () => ({ devices: state.devices, groups: state.deviceCollections, history: historyState(), calls });
      });
      await click(trigger);
      const metrics = await page.evaluate(() => {
        const rect = sel => document.querySelector(sel).getBoundingClientRect();
        const bar = rect('#editor-topbar'), menu = rect('#editor-floor-popup');
        const buttons = [...document.querySelectorAll('#editor-topbar :is(button,summary)')]
          .filter(el => !el.closest('#editor-floor-popup, #editor-transfer-items') && el.checkVisibility());
        return { gap: menu.top - bar.bottom, heights: [...new Set(buttons.map(el => el.offsetHeight))],
          minWidth: Math.min(...buttons.map(el => el.offsetWidth)),
          fits: menu.bottom <= innerHeight && menu.right <= innerWidth && buttons.every(el => {
            const r = el.getBoundingClientRect();
            return r.left >= 0 && r.right <= innerWidth && el.contains(document.elementFromPoint(r.x + r.width/2, r.y + r.height/2));
          }) };
      });
      await shot('floors');
      if (width === 1440) await page.screenshot({
        path: path.join(output, 'floor-menu.png'), clip: { x: 180, y: 0, width: 610, height: 464 },
      });
      await click(trigger);
      assert.ok(metrics.fits && metrics.gap >= 6 && metrics.gap <= 12, 'menu clears toolbar and controls are reachable');
      assert.deepEqual(metrics.heights, [44]);
      assert.ok(metrics.minWidth >= 44);
      // The opened catalog used to cover the left side of this menu.
      await click('[data-workspace=furnish]');
      await page.locator('#editor-library').waitFor({ state: 'visible' });
      await page.locator(trigger).press('Enter');
      const current = page.locator('#floor-switcher [aria-current=true]');
      assert.equal(await current.innerText(), '4F');
      assert.ok(await current.evaluate(el => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.left + 14, r.top + 22));
      }), 'library cannot intercept floor selection');
      await current.press('Alt+ArrowDown');
      assert.equal(await current.evaluate(el => el.closest('.floor-sort-row').previousElementSibling.querySelector('.text').textContent), '3F');
      await current.press('Alt+ArrowUp');
      await page.keyboard.press('Escape');
      await page.locator('#editor-floor-popup').waitFor({ state: 'hidden' });
      if (await page.locator('#editor-library').isVisible()) await click('[data-workspace=furnish]');
      await page.locator('#editor-library').waitFor({ state: 'hidden' });
      const before = await page.evaluate(() => window.switchingData());
      for (const view of ['3d', 'plan']) {
        if (view === 'plan') {
          await click('#btn-view-plan');
          await page.waitForFunction(() => document.body.classList.contains('view-plan') && window.switchingReady());
        }
        await click(anchor('living'));
        await expectMembers(view, 'living');
        await page.locator('#collection-name').waitFor({ state: 'visible' });
        await shot('expanded-' + view);
        // In plan view a child name can now occupy the old anchor position.
        await click(anchor('living'));
        await expectMembers(view, null);
        for (const selector of [anchor('bed'), '.device-placeholder[data-id=solo]', '.device-placeholder[data-id="model:fan"]']) {
          assert.ok(await page.locator(selector).isVisible(), 'collapsing restores ' + selector);
        }
        await click(anchor('living'));
        assert.equal(await page.locator(anchor('bed')).isVisible(), false);
        await click(anchor('living'));
        await click(anchor('bed'));
        assert.equal(await page.locator('#labels [data-closing]').count(), 0, 'a quick switch removes the previous group immediately');
        await expectMembers(view, 'bed');
        await click(trigger);
        await page.keyboard.press('Escape');
        await expectMembers(view, 'bed');
        await page.keyboard.press('Escape');
        await expectMembers(view, null);
        await page.locator(anchor('bed')).press('Enter');
        await expectMembers(view, 'bed');
        await page.locator(anchor('bed')).press('Space');
        await expectMembers(view, null);
        // Reverse the animation before it has finished. A late closing frame
        // must not hide the reopened member or leave a second set of leaders.
        await click(anchor('living'));
        await click(anchor('living'));
        await click(anchor('living'));
        await expectMembers(view, 'living');
        for (const full of [true, false]) {
          const layers = page.locator('#editor-layers-toggle');
          if (touch) await layers.tap();
          else await layers.press('Enter');
          const captions = '#editor-layer-menu #editor-label-toggle';
          await click(captions);
          assert.equal(await page.locator(captions).getAttribute('aria-pressed'), String(full));
          assert.equal(await page.evaluate(() => document.body.classList.contains('quiet-labels')), !full);
          assert.ok(await page.isChecked('#editor-layer-menu [data-layer=labels][data-setting=locked]'),
            'label density never changes the layer lock');
          await page.keyboard.press('Escape');
          await page.locator('#editor-layer-menu').waitFor({ state: 'hidden' });
          await expectMembers(view, 'living');
        }
        await click(view === 'plan' ? '.device-placeholder[data-id="living0"]'
          : '#labels .light-handle[data-id="living0"] .editor-label-face svg');
        await page.locator('#device-name').waitFor({ state: 'visible' });
        assert.equal(await page.inputValue('#device-name'), '客厅主灯');
        await expectMembers(view, 'living');
        await click(view === 'plan' ? '.plan-device-name[data-id="living1"]'
          : '#labels .light-handle[data-id="living1"] .editor-label-face svg');
        assert.equal(await page.inputValue('#device-name'), '客厅落地灯');
        await expectMembers(view, 'living');
        await page.keyboard.press('Escape');
        await expectMembers(view, null);
      }
      assert.deepEqual(await page.evaluate(() => window.switchingData()), before, 'toggling is display-only');
      await click(anchor('bed'));
      await expectMembers('plan', 'bed');
      await click('#btn-view-3d');
      await page.waitForFunction(() => !document.body.classList.contains('view-plan') && window.switchingReady());
      await expectMembers('3d', 'bed');
      await click('#btn-edit-toggle');
      await expectMembers('3d', null);
      await click('#btn-edit-toggle');
      await expectMembers('3d', null);
      await click(anchor('living'));
      await expectMembers('3d', 'living');
      await click(trigger);
      await click('#floor-switcher [data-floor-id="3F"]');
      await page.waitForFunction(() => document.getElementById('editor-floor-name').textContent === '3F' && window.switchingReady());
      await expectMembers('3d', null);
      assert.equal(await page.locator('#editor-floor-menu').evaluate(el => el.open), false);
      console.log(width, metrics, 'editor collection toggle, view and floor switching passed');
      assert.deepEqual(errors, []);
    } catch (error) {
      console.error(width, await page.evaluate(() => [...document.querySelectorAll('.device-label,.plan-device-name')].map(el =>
        [el.dataset.id, el.className, el.getAttribute('aria-expanded'), el.style.translate, getComputedStyle(el).opacity, el.hidden])));
      await shot('failure').catch(() => {});
      throw error;
    } finally { await context.close(); }
  }
}
