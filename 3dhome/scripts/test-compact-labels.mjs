import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { newSQLiteContext } from './sqlite-browser-fixture.mjs';

test('compact editor captions and group controls stay distinct from preview and from the hit targets', async t => {
  const output = await mkdtemp(path.join(tmpdir(), '3dhome-labels-'));
  t.diagnostic('Label screenshots: ' + output);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const [width, height] of [[1440, 900], [1024, 768], [768, 1024]]) {
    const context = await newSQLiteContext(browser, {
      viewport: { width, height }, hasTouch: width < 1200, reducedMotion: 'reduce'
    });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(6000);
    const shot = name => page.screenshot({ path: path.join(output, width + '-' + name + '.png') });
    const settle = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    try {
      await page.goto('/', { waitUntil: 'networkidle' });
      const group = page.locator('#labels .device-label.cluster').first();
      await group.waitFor();
      const disc = group.locator('.smart-disc');
      assert.equal(await disc.evaluate(el => el.offsetWidth), 32);
      assert.ok(await group.evaluate(el => el.offsetHeight >= 48));
      await shot('preview');

      await page.click('#btn-edit-toggle');
      const names = page.locator('#labels .device-label:not(.cluster,.light-handle):visible .editor-label-text .name:visible');
      await names.first().waitFor();
      await settle();
      const inspector = page.locator('#editor-inspector-toggle');
      const initialInspector = await inspector.getAttribute('aria-expanded');
      const markers = page.locator('.device-placeholder:visible');
      const lampIds = await page.evaluate(async () => (await import('/js/state.js')).state.devices
        .filter(d => d.type === 'light' && !d.modelId).map(d => d.id));
      assert.ok(lampIds.length > 0);
      const markerIds = () => markers.evaluateAll(nodes => nodes.map(el => el.dataset.id).sort());
      const regularIds = await markerIds();
      assert.ok(regularIds.every(id => !lampIds.includes(id)), 'no duplicate floor icons for lights or collapsed members');
      const bulbs = page.locator('#labels .light-handle:visible .editor-label-face svg');
      const bulbIds = () => bulbs.evaluateAll(nodes => nodes.map(el => el.closest('button').dataset.id).sort());
      const initialBulbs = await bulbIds();
      assert.ok(initialBulbs.length > 0);
      const targets = await markers.evaluateAll(buttons => buttons.map(el => {
        const disc = getComputedStyle(el, '::before');
        return [el.offsetWidth, el.offsetHeight, el.offsetWidth - 2 * parseFloat(disc.left)];
      }));
      assert.ok(targets.length && targets.every(([w,h,disc]) => w === 48 && h === 48 && disc === 28));
      const groupFace = group.locator('.editor-label-face');
      assert.equal(await groupFace.evaluate(el => el.offsetHeight), 28);
      assert.ok(await group.evaluate(el => el.offsetHeight >= 44));
      assert.ok(await group.locator('.editor-label-count').evaluate(el => Number(el.textContent) >= 2));
      assert.equal(await page.locator('#labels .smart-disc').count(), 0);
      assert.ok((await names.allTextContents()).every(name => name.trim()));
      assert.ok(await names.evaluateAll(els => els.every(el => {
        const button = el.closest('button');
        return button.tabIndex === 0 && getComputedStyle(button).pointerEvents !== 'none';
      })), 'compact labels also select the device, independent of the text layer lock');
      assert.equal(await page.locator('.device-placeholder .marker-caption.shown').count(), 0, 'no second name beside the ground icon');
      await shot('edit');

      await group.press('Enter');
      const member = page.locator('#labels .expanded-light.light-handle').first();
      await member.waitFor();
      await settle();
      await member.focus();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      assert.ok(await member.evaluate(el => el.matches(':focus-visible')));
      assert.ok(await member.locator('.editor-label-face .name').isVisible());
      assert.equal(await markers.count(), 0, 'expanded lights remain usable without ground markers');
      await shot('expanded');
      await group.press('Space');
      await page.locator('#labels .expanded-light').first().waitFor({ state: 'hidden' });
      await page.click('#editor-layers-toggle');
      const visible = page.locator('#editor-layer-menu [data-layer=labels][data-setting=visible]');
      await visible.uncheck();
      await settle();
      assert.equal(await page.locator('.marker-caption:not(:empty), .label-guide, #labels .editor-label-face').count(), 0);
      const ids = await markerIds();
      assert.deepEqual(ids.filter(id => !lampIds.includes(id)), regularIds, 'non-light handles belong to the model layer');
      const dots = page.locator('.device-placeholder.light-dot:visible');
      assert.ok(await dots.count() > 0, 'hiding labels keeps lights accessible via small dots');
      assert.deepEqual(await dots.evaluateAll(nodes => nodes.map(el => el.dataset.id).sort()), ids.filter(id => lampIds.includes(id)));
      await visible.check();
      await page.keyboard.press('Escape');
      await page.click('#btn-view-plan');
      await page.locator('#plan-device-names .plan-device-name:visible').first().waitFor();
      assert.ok((await markerIds()).some(id => lampIds.includes(id)), 'plan view restores lights for placement');
      assert.equal(await dots.count(), 0);
      assert.equal(await names.count(), 0, 'plan captions do not double up');
      await shot('plan');

      await page.click('#btn-view-3d');
      await page.waitForFunction(async () => {
        const { state } = await import('/js/state.js');
        return state.viewMode === '3d' && !state.viewTweening;
      });
      await settle();
      await shot('return-3d');
      assert.deepEqual(await markerIds(), regularIds, '3D removes plan light icons and retains non-light handles');
      assert.deepEqual(await bulbIds(), initialBulbs, 'all 3D bulb handles are restored after plan view');
      assert.ok(await bulbs.evaluateAll(nodes => nodes.every(el => {
        const b = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2));
      })), 'the restored bulb handles remain tappable even with the inspector open');
      // Opening the collection expands the portrait inspector. Restore the
      // original workspace before comparing space-dependent caption placement.
      if (await inspector.getAttribute('aria-expanded') !== initialInspector) await inspector.click();
      await names.first().waitFor();
      await page.click('#btn-edit-toggle');
      await disc.waitFor();
      assert.equal(await page.locator('.device-placeholder, .editor-label-face').count(), 0);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
});
