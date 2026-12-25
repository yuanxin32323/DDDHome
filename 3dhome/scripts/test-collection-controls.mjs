/** Isolated browser check of collection commands; all HA entities and layouts are synthetic. */
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { chromium } from 'playwright';
import { newSQLiteContext } from './sqlite-browser-fixture.mjs';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const output = path.join(root, 'docs/verification', `collection-controls-${Date.now()}`);
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true, args: process.platform === 'win32' ? ['--enable-gpu', '--use-gl=angle', '--use-angle=d3d11'] : ['--enable-gpu'] });
try {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 1024, height: 768 }, { width: 768, height: 1024 }, { width: 390, height: 844 }]) {
    const touch = viewport.width !== 1440;
    const context = await newSQLiteContext(browser, { viewport, hasTouch: touch, reducedMotion: 'reduce' });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const click = async locator => touch ? locator.tap() : locator.click();
    try {
      // Keep testing the legacy 44px pill's geometry across collection state changes.
      assert.ok((await context.request.put('/api/preferences', { data: { labelStyle: 'pill' } })).ok());
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 30000 });
      await page.evaluate(async () => {
        const { state } = await import('/js/state.js');
        const { ha } = await import('/js/devices-panel.js');
        const { applyLayout, interruptFloorTransition } = await import('/js/floors.js');
        const devices = [
          { id: 'light-a', type: 'light', name: '阅读灯', entityId: 'light.fixture_a' },
          { id: 'light-b', type: 'light', name: '壁灯', entityId: 'light.fixture_b' },
          { id: 'cover', type: 'cover', name: '窗帘', entityId: 'cover.fixture' },
          { id: 'local-fan', type: 'fan', name: '本地风扇', entityId: null },
          { id: 'offline', type: 'light', name: '离线灯', entityId: 'light.fixture_offline' },
          { id: 'sensor', type: 'sensor', name: '温度', entityId: 'sensor.fixture' },
        ].map((dev, i) => ({ ...dev, layerId: 'lighting', collectionId: 'controls', x: (i % 3 - 1) * 1.8, z: (Math.floor(i / 3) - .5) * 1.8,
          y: .5, on: false, brightness: 0, kelvin: 4000, stateText: dev.type === 'sensor' ? '24' : '', unit: dev.type === 'sensor' ? '℃' : '' }));
        const walls = [['n', -5, -3, 5, -3], ['e', 5, -3, 5, 3], ['s', 5, 3, -5, 3], ['w', -5, 3, -5, -3]]
          .map(([id, x1, z1, x2, z2]) => ({ id, x1, z1, x2, z2, height: 2.4, thickness: .08 }));
        applyLayout({ version: 5, activeFloorId: 'fixture', floors: [{ id: 'fixture', name: '控制验收', walls, devices,
          deviceCollections: [{ id: 'controls', name: '客厅设备', layerId: 'lighting', x: 0, y: .5, z: 0 }],
          furniture: [{ id: 'sofa', type: 'sofa', x: -2.5, z: 1.8, rotY: 0 }], doors: [], windows: [] }] });
        interruptFloorTransition(); state.currentMode = 'lighting'; state.expandedCollectionId = null;
        ha.states.clear();
        for (const dev of devices.filter(v => v.entityId)) ha.states.set(dev.entityId, { entity_id: dev.entityId,
          state: dev.id === 'offline' ? 'unavailable' : dev.type === 'cover' ? 'closed' : dev.type === 'sensor' ? '24' : 'off',
          attributes: { friendly_name: dev.name, supported_features: dev.type === 'cover' ? 3 : 0, supported_color_modes: ['onoff'] } });
        ha.ready = true; ha._setStatus('connected');
        window.collectionCalls = []; window.collectionPending = []; window.collectionTestMode = 'wait';
        ha.callService = async (domain, service, data, target) => {
          window.collectionCalls.push({ domain, service, data, entity: target.entity_id });
          if (window.collectionTestMode === 'wait') {
            await new Promise(resolve => window.collectionPending.push(resolve));
            if (target.entity_id === 'light.fixture_b') throw new Error('模拟部分失败');
          }
        };
        (await import('/js/view.js')).setViewMode('3d', { instant: true, forceFit: true, silent: true });
        (await import('/js/device-state.js')).refreshDeviceViews({ rebuildLabels: true });
      });
      const card = page.locator('.device-label[data-id="controls"]');
      const toggle = card;
      const controls = page.locator('.collection-label-controls[data-collection-id="controls"]');
      const on = controls.locator('[data-collection-action="on"]'), off = controls.locator('[data-collection-action="off"]');
      const panel = page.locator('#device-card-dialog[open] #collection-control-panel');
      const checkExpanded = async () => {
        await panel.waitFor({ state: 'visible', timeout: 5000 });
        assert.equal(await panel.getAttribute('data-card-id'), 'controls');
        if (viewport.width <= 520) {
          // A full-width card hides the labels until dismissed.
          await click(panel.locator('#collection-card-close'));
          await panel.waitFor({ state: 'hidden' });
        }
        assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
        await page.locator('#labels .device-label.expanded-light:visible').first().waitFor({ timeout: 5000 });
        await on.waitFor({ state: 'visible', timeout: 5000 });
      };
      const collapsedBounds = await card.boundingBox();
      // The pill follows the text width; 108px is the expanded child width.
      const pill = card.locator('.label-face[data-style="pill"] .face-surface');
      const checkPill = async () => {
        const bounds = await card.boundingBox(), surface = await pill.boundingBox();
        assert.ok(Math.abs(bounds.height - 44) < .001, 'collection retains its full touch height');
        assert.ok(bounds.width >= 108 && bounds.width <= (viewport.width > 900 ? 176 : 148) + .001);
        assert.ok(Math.abs(bounds.width - surface.width) < .1 && bounds.height >= surface.height,
          'the hit area covers the entire pill');
        assert.ok(await pill.evaluate(el => parseFloat(getComputedStyle(el).borderRadius) >= el.offsetHeight / 2),
          'collection uses the rounded label shape');
        assert.ok(Math.abs(bounds.x + bounds.width / 2 - collapsedBounds.x - collapsedBounds.width / 2) < .1 &&
          Math.abs(bounds.y - collapsedBounds.y) < .1, 'the label stays centered on its projection');
        return bounds;
      };
      await checkPill();
      await click(toggle);
      await checkExpanded();
      assert.equal(await page.evaluate(() => window.collectionCalls.length), 0, 'opening a collection sends no commands');
      assert.equal(await card.evaluate(el => el.tagName), 'BUTTON', 'the collection label remains the original native button');
      assert.equal(await on.evaluate(el => el.tagName), 'BUTTON');
      assert.equal(await card.locator('button').count(), 0, 'power controls are not nested inside the label');
      assert.equal(await controls.evaluate(el => el.closest('button') === null), true);
      const cardBounds = await checkPill();
      const controlsBounds = await controls.boundingBox();
      assert.ok(Math.abs(controlsBounds.width - 144) < .001, 'compact two-action capsule is independent of the label width');
      assert.ok(Math.abs(controlsBounds.x + controlsBounds.width / 2 - cardBounds.x - cardBounds.width / 2) < .1,
        'toolbar centered on the collection');
      for (const button of [on, off]) {
        const box = await button.boundingBox();
        assert.equal(await button.evaluate(el => getComputedStyle(el).clipPath), 'none', 'floating controls keep their rounded shape');
        assert.ok(box.width >= 44 - .001 && box.height >= 44 - .001, 'touch targets are at least 44px');
        assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width && box.y + box.height <= viewport.height, `action bounds ${JSON.stringify(box)}, toolbar ${JSON.stringify(controlsBounds)}`);
        assert.ok(box.y >= cardBounds.y + cardBounds.height + 4, 'power actions sit below the original label');
        assert.ok(box.x >= controlsBounds.x && box.x + box.width <= controlsBounds.x + controlsBounds.width, 'actions fit their independent toolbar');
      }
      await page.screenshot({ path: path.join(output, `ready-${viewport.width}.png`), fullPage: true });
      await click(on);
      await page.waitForFunction(() => window.collectionCalls.length === 3);
      assert.equal(await on.isDisabled(), true); assert.equal(await off.isDisabled(), true);
      assert.ok(await on.evaluate(el => Number(getComputedStyle(el).opacity) > .8 && el.scrollWidth <= el.clientWidth),
        'pending action remains legible and fits the capsule');
      assert.equal(await toggle.getAttribute('aria-expanded'), 'true', 'power does not collapse the collection');
      assert.match(await controls.locator('.collection-label-status').textContent(), /正在开启/);
      assert.deepEqual(await card.boundingBox(), cardBounds, 'pending feedback never changes label geometry');
      assert.equal(await page.evaluate(() => window.collectionCalls.filter(call => call.service === 'open_cover').length), 1, 'cover opens using its supported command');
      await page.evaluate(() => document.querySelector('[data-collection-action="on"]').click());
      assert.equal(await page.evaluate(() => window.collectionCalls.length), 3, 'busy actions cannot submit duplicate commands');
      const overlap = await page.evaluate(() => {
        const card = document.querySelector('.collection-label-controls[data-collection-id="controls"]').getBoundingClientRect();
        return [...document.querySelectorAll('.device-label.expanded-light')].filter(el => el.checkVisibility()).some(el => {
          const box = el.getBoundingClientRect();
          return box.left < card.right && box.right > card.left && box.top < card.bottom && box.bottom > card.top;
        });
      });
      assert.equal(overlap, false, 'expanded members do not cover collection controls');
      await page.screenshot({ path: path.join(output, `pending-${viewport.width}.png`), fullPage: true });
      await page.evaluate(() => { window.collectionPending.splice(0).forEach(resolve => resolve()); window.collectionTestMode = 'normal'; });
      await page.waitForFunction(() => !document.querySelector('[data-collection-action="on"]').disabled);
      assert.match(await controls.locator('.collection-label-status').textContent(), /失败 1/);
      assert.match(await controls.locator('.collection-label-status').textContent(), /跳过 2/);
      assert.match(await controls.locator('.collection-label-status').getAttribute('title'), /2 台离线或不支持/);
      assert.ok(await controls.locator('.collection-label-status').evaluate(el => el.scrollWidth <= el.clientWidth &&
        el.scrollHeight <= el.clientHeight), 'partial failure and skipped counts remain readable');
      await page.screenshot({ path: path.join(output, `feedback-${viewport.width}.png`) });
      const states = await page.evaluate(async () => Object.fromEntries((await import('/js/state.js')).state.devices.map(dev => [dev.id, dev.on])));
      assert.equal(states['light-a'], true); assert.equal(states['light-b'], false, 'failed member rolls back');
      assert.equal(states.cover, true); assert.equal(states['local-fan'], true);
      await off.focus(); await page.keyboard.press('Enter');
      await page.waitForFunction(() => !document.querySelector('[data-collection-action="off"]').disabled);
      assert.equal(await page.evaluate(() => window.collectionCalls.filter(call => call.service === 'close_cover').length), 1);
      assert.equal(await toggle.getAttribute('aria-expanded'), 'true', 'keyboard action never expands or collapses the card');
      await toggle.focus(); await page.keyboard.press('Space');
      assert.equal(await on.isVisible(), false, 'native keyboard activation collapses the collection');
      await panel.waitFor({ state: 'hidden' });
      await toggle.press('Enter');
      await checkExpanded();
      assert.equal(await on.isVisible(), true);
      if (viewport.width >= 768) {
        await page.locator('#btn-edit-toggle').click();
        assert.equal(await on.isVisible(), false, 'power controls are absent from editing');
        const callCount = await page.evaluate(() => window.collectionCalls.length);
        assert.equal(await page.evaluate(async () => (await import('/js/devices-panel.js')).controlCollectionPower('controls', true)), false);
        assert.equal(await page.evaluate(() => window.collectionCalls.length), callCount, 'edit mode never issues HA commands');
        await page.locator('#btn-edit-toggle').click();
      }
      await page.evaluate(async () => {
        const { state } = await import('/js/state.js');
        state.devices = state.devices.filter(dev => ['sensor', 'offline'].includes(dev.id));
        (await import('/js/device-state.js')).refreshDeviceViews({ rebuildLabels: true });
      });
      assert.equal(await on.isDisabled(), true); assert.equal(await off.isDisabled(), true);
      assert.match(await controls.locator('.collection-label-status').textContent(), /暂无可控制/);
      await page.screenshot({ path: path.join(output, `unavailable-${viewport.width}.png`) });
      assert.deepEqual(errors, []);
      console.log(`Collection controls ${viewport.width}x${viewport.height}: centered pill and hit area, separate actions, touch/keyboard, busy lock, partial failure, cover commands and offline filtering passed${viewport.width >= 768 ? '; editing isolated' : '; preview only'}`);
    } catch (error) {
      console.error('Collection browser errors:', errors);
      await page.screenshot({ path: path.join(output, `failure-${viewport.width}.png`), fullPage: true }).catch(() => {});
      throw error;
    } finally { await context.close(); }
  }
  console.log(`Collection control screenshots: ${output}`);
} finally { await browser.close(); }
