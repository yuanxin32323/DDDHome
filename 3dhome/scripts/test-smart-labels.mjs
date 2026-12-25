import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { newSQLiteContext } from './sqlite-browser-fixture.mjs';

// Leave one lamp away from the coincident anchors. These are unrelated devices,
// not a saved collection, and none has a Home Assistant binding.
async function installLights() {
  const { applyLayout } = await import('/js/floors.js');
  const { setViewMode } = await import('/js/view.js');
  const devices = Array.from({ length: 9 }, (_, i) => ({
    id: i ? 'dense-' + i : 'separate', type: 'light', layerId: 'lighting',
    name: i ? '过道吸顶灯 ' + i : '客厅吸顶灯', x: i ? 0 : -2.4, y: 1.2, z: i ? 0 : 1.6,
    on: !!(i % 2), brightness: i % 2 ? 75 : 0, kelvin: 4000,
  }));
  applyLayout({ version: 5, activeFloorId: 'fixture', floors: [{
    id: 'fixture', name: '4F', floorBounds: { minX: -4, maxX: 4, minZ: -3, maxZ: 3 },
    devices, deviceCollections: [],
    furniture: [{ id: 'drape', type: 'curtain', name: '模拟窗帘', x: 0, z: 0, rotY: 0, openness: .4 }],
  }] });
  setViewMode('3d', { instant: true, forceFit: true, silent: true });
}

async function powers(page) {
  return page.evaluate(async () => {
    const { state } = await import('/js/state.js');
    return Object.fromEntries(state.devices.map(d => [d.id, !!d.on]));
  });
}

async function checkTargets(page) {
  const boxes = await page.locator('#labels .device-label:visible').evaluateAll(nodes => nodes.map(el => {
    const { left, right, top, bottom, width, height } = el.getBoundingClientRect();
    const x = left + width / 2, y = top + height / 2;
    return {
      id: el.dataset.id, smart: el.matches('[data-smart-mode], .smart-label-pile'),
      left, right, top, bottom, width, height, cssWidth: el.offsetWidth, cssHeight: el.offsetHeight,
      // Check actual input hit testing outside the visual disc, not just the CSS dimensions.
      reachable: [[0,0],[-22,0],[22,0],[0,-22],[0,22]].every(([dx,dy]) =>
        el.contains(document.elementFromPoint(x + dx, y + dy))),
    };
  }));
  assert.ok(boxes.length);
  for (const [i,a] of boxes.entries()) {
    // Projected fractional translates can make a 48px rect read as 47.99997.
    assert.ok(a.smart && a.cssWidth >= 48 && a.cssHeight >= 48 &&
      a.width >= 47.999 && a.height >= 47.999 && a.reachable, JSON.stringify(a));
    for (const b of boxes.slice(0,i)) {
      assert.ok(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top,
        'overlapping smart targets: ' + a.id + ' / ' + b.id);
    }
  }
}

test('iPad Air: dense smart labels separate touch targets without switching devices', async t => {
  const output = await mkdtemp(path.join(tmpdir(), '3dhome-smart-labels-'));
  console.log('Smart label screenshots:', output);
  const browser = await chromium.launch({
    args: process.platform === 'win32' ? ['--enable-gpu', '--use-gl=angle', '--use-angle=d3d11'] : ['--enable-gpu'],
  });
  t.after(() => browser.close());
  for (const viewport of [{ width: 1180, height: 820 }, { width: 820, height: 1180 }]) {
    await t.test(viewport.width + 'x' + viewport.height, async t => {
      const context = await newSQLiteContext(browser, { viewport, hasTouch: true, reducedMotion: 'reduce' });
      t.after(() => context.close());
      const page = await context.newPage(), errors = [];
      const capture = async name => {
        await page.evaluate(async () => {
          await document.fonts.ready;
          for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame);
        });
        await page.screenshot({ path: path.join(output, viewport.width + '-' + name + '.png'), animations: 'disabled' });
      };
      page.on('pageerror', e => errors.push(e.message));
      await page.goto('/');
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
      page.setDefaultTimeout(5000);
      await capture('preview');
      await page.evaluate(installLights);
      const single = '#labels .device-label[data-kind=device][data-smart-mode]';
      const separate = page.locator(single + '[data-id="separate"]');
      const pile = page.locator('#labels .smart-label-pile:visible').first();
      await separate.waitFor({ state: 'visible' });
      await pile.waitFor({ state: 'visible' });
      for (const [factor, mode] of [[.75, 'icon'], [1.35, 'full'], [1, 'short']]) {
        await page.evaluate(async factor => {
          const { camera, orbit, requestRender } = await import('/js/scene.js');
          const { state } = await import('/js/state.js');
          const { framingDistanceForBounds } = await import('/js/view.js');
          const fit = framingDistanceForBounds(state.floorBounds).sph.radius;
          camera.position.sub(orbit.target).setLength(fit / factor).add(orbit.target);
          orbit.update();
          requestRender();
        }, factor);
        await page.locator(single + '[data-id="separate"][data-smart-mode="' + mode + '"]').waitFor();
        await checkTargets(page);
      }
      await capture('pile');
      const before = await powers(page);
      const count = await page.locator(single + ':visible').count();
      await pile.tap();
      await page.waitForFunction(({ single, count }) =>
        [...document.querySelectorAll(single)].filter(el => el.checkVisibility({ visibilityProperty: true })).length > count,
        { single, count });
      await checkTargets(page);
      assert.equal(await page.locator(single + ':visible').count(), 9);
      assert.equal(await page.locator(single + '[data-id^="dense-"][data-smart-mode="full"]:visible').count(), 8,
        'all revealed bulbs can be distinguished by name');
      assert.deepEqual(await powers(page), before, 'revealing a pile does not toggle its members');
      assert.ok(await page.locator('#device-card-dialog').isHidden());
      await capture('open');

      const lamp = page.locator(single + '[data-id^="dense-"]:visible').first();
      const id = await lamp.getAttribute('data-id');
      const { x, y, width, height } = await lamp.boundingBox();
      const session = await context.newCDPSession(page);
      try {
        await session.send('Input.dispatchTouchEvent', {
          type: 'touchStart', touchPoints: [{ x: x + width / 2, y: y + height / 2 }],
        });
        await page.locator('#device-card-dialog #control-panel').waitFor({ state: 'visible' });
        await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } finally { await session.detach(); }
      assert.equal(await page.locator('#control-panel').getAttribute('data-card-id'), id);
      assert.deepEqual(await powers(page), before, 'holding a revealed lamp opens only its own card');
      await page.keyboard.press('Escape');
      await page.locator('#device-card-dialog').waitFor({ state: 'hidden' });
      await separate.tap();
      assert.deepEqual(await powers(page), { ...before, separate: !before.separate });
      await separate.tap();
      assert.deepEqual(await powers(page), before);
      await page.keyboard.press('Escape');
      await pile.waitFor({ state: 'visible' });
      await page.locator('#label-style-toggle').tap();
      await page.locator('[data-label-style="pill"]').tap();
      await page.locator('#labels .label-face[data-style="pill"]').first().waitFor();
      assert.equal(await page.locator('#labels .smart-label-pile, #labels [data-smart-mode], .smart-label-leader').count(), 0);
      await page.locator('#label-style-toggle').tap();
      await page.locator('[data-label-style="smart"]').tap();
      await pile.waitFor({ state: 'visible' });
      await page.locator('#mode-tabs [data-mode="devices"]').tap();
      const curtain = page.locator('#labels .furniture-device-label[data-model-id="drape"]');
      await curtain.waitFor({ state: 'visible' });
      assert.equal(await page.locator('.smart-label-pile').count(), 0);
      await checkTargets(page);
      assert.equal(await curtain.locator('.label-face').getAttribute('data-style'), 'smart');
      await curtain.tap();
      await page.locator('#furniture-control-panel').waitFor({ state: 'visible' });
      assert.deepEqual(errors, []);
    });
  }
});
