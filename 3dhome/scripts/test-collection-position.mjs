import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';

test('move only the selected collection label; cancel, undo, recenter and persist its horizontal anchor', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const group = { id: 'pair', name: '客厅灯', layerId: 'lighting', x: -1, y: 1.4, z: 0, useAnchorHeight: true };
  const devices = [-2, 0, 2].map((x, i) => ({
    id: 'light-' + i, name: '灯' + i, type: 'light', layerId: group.layerId, collectionId: group.id,
    x, y: 2.2, z: 1, ...(i === 2 && { label: { visible: false } }),
  }));
  for (const touch of [false, true]) {
    const viewport = touch ? { width: 1024, height: 768 } : { width: 1440, height: 900 };
    const context = await newSQLiteContext(browser, { viewport, hasTouch: touch, reducedMotion: 'reduce' });
    seedSQLite(context, { version: 5, revision: 1, activeFloorId: 'floor', floors: [{
      id: 'floor', name: '一层', devices, deviceCollections: [group], floorBounds: { minX: -5, maxX: 5, minZ: -4, maxZ: 4 },
    }] });
    const page = await context.newPage(), errors = [];
    page.setDefaultTimeout(7000);
    page.on('pageerror', error => errors.push(error.message));
    const ready = () => page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    const read = () => page.evaluate(async () => {
      const { state } = await import('/js/state.js');
      const { historyState } = await import('/js/undo.js');
      return { group: state.deviceCollections[0], members: state.devices.map(({ id, collectionId, x, y, z }) =>
        ({ id, collectionId, x, y, z })), history: historyState(), expanded: state.expandedCollectionId };
    });
    const label = page.locator('#labels .device-label.cluster[data-id="pair"]');
    const session = touch && await context.newCDPSession(page);
    const finger = (type, ...touchPoints) => session.send('Input.dispatchTouchEvent', { type, touchPoints });
    const drag = async cancel => {
      const rect = await label.boundingBox();
      const from = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, id: 1 };
      const to = { x: from.x + 76, y: from.y + 24, id: 1 };
      if (touch) {
        await finger('touchStart', from);
        await finger('touchMove', to);
      } else {
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move(to.x, to.y, { steps: 5 });
      }
      await page.locator('.device-drag-position:visible').waitFor();
      const preview = await label.boundingBox();
      assert.ok(Math.hypot(preview.x - rect.x - 76, preview.y - rect.y - 24) < 2,
        'the label stays under the pointer even when its pin is displaced');
      if (touch) {
        if (cancel) await finger('touchStart', to, { x: to.x + 50, y: to.y + 50, id: 2 });
        await finger('touchEnd');
      } else {
        if (cancel) await page.keyboard.press('Escape');
        await page.mouse.up();
      }
      await page.locator('.device-drag-ghost').waitFor({ state: 'hidden' });
    };
    await page.goto('/');
    await ready();
    await page.click('#btn-edit-toggle');
    if (touch) {
      await page.click('#btn-view-plan');
      await page.locator('body.view-plan:not(.view-morph)').waitFor();
      await label.tap();
    } else await label.click();
    const before = await read();
    assert.equal(before.expanded, group.id);
    await drag(true);
    assert.deepEqual(await read(), before, 'cancel leaves selection, layout and history intact');
    await drag(false);
    const moved = await read();
    assert.notDeepEqual(moved.group, before.group);
    assert.deepEqual(moved, { ...before, group: { ...group, x: moved.group.x, z: moved.group.z },
      history: { undo: before.history.undo + 1, redo: 0 } }, 'drag changes only the label X/Z and does not toggle');
    await page.click('#btn-undo');
    assert.deepEqual((await read()).group, group);
    await page.click('#btn-redo');
    assert.deepEqual((await read()).group, moved.group);
    await page.click('#collection-body summary');
    await page.click('#collection-recenter');
    const centered = await read();
    assert.deepEqual(centered.group, { ...group, x: 0, z: 1 }, 'center includes members with hidden labels');
    assert.deepEqual(centered.members, before.members);
    assert.equal(centered.history.undo, moved.history.undo + 1);
    await page.click('#collection-recenter');
    assert.deepEqual(await read(), centered, 'already centered is a no-op');
    await page.click('#btn-undo');
    assert.deepEqual((await read()).group, moved.group);
    const saved = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith('/api/layout') && r.ok());
    await page.click('#btn-save');
    await saved;
    await page.reload();
    await ready();
    assert.deepEqual((await read()).group, moved.group);
    assert.deepEqual((await read()).members, before.members);
    assert.deepEqual(errors, []);
    await context.close();
  }
});
