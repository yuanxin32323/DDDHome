import { seedSQLite } from './sqlite-browser-fixture.mjs';
import assert from 'node:assert/strict';

export async function haPendingInputFlow(browser, baseUrl) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  seedSQLite(context, { version: 5, revision: 9999, activeFloorId: 'pending-floor', idSeq: 10,
    floors: [{ id: 'pending-floor', name: '1F', walls: [], furniture: [], doors: [], windows: [], zones: [],
      devices: [{ id: 'lamp', type: 'light', entityId: 'light.pending', name: 'Pending lamp', x: 0, z: 0, on: true, brightness: 20 },
        { id: 'scene', type: 'scene', entityId: 'scene.first_run', name: 'First run', x: 1, z: 0 }],
      floorBounds: { minX: -3, maxX: 3, minZ: -3, maxZ: 3 } }],
  });
  const page = await context.newPage();
  try {
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
    await page.evaluate(async () => {
      const { ha, openPanel } = await import('/js/devices-panel.js');
      const { state } = await import('/js/state.js');
      state.editMode = false;
      ha.status = 'connected'; ha.ready = true;
      window.pendingCalls = []; window.pendingRequests = [];
      ha.callService = (...args) => {
        window.pendingCalls.push(args);
        return new Promise((resolve, reject) => window.pendingRequests.push({ resolve, reject }));
      };
      window.publishBrightness = value => {
        const next = { entity_id: 'light.pending', state: 'on', attributes: { supported_color_modes: ['brightness'], brightness: Math.round(value * 2.55) } };
        ha.states.set(next.entity_id, next);
        for (const listener of ha.listeners) listener(next.entity_id, next, null);
      };
      window.setPendingBrightness = value => {
        const input = document.getElementById('brightness'); input.value = String(value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      };
      window.publishBrightness(20);
      ha.states.set('scene.first_run', { entity_id: 'scene.first_run', state: 'unknown', attributes: {} });
      openPanel('lamp'); window.setPendingBrightness(40);
    });
    await page.waitForFunction(() => window.pendingCalls.length === 1);
    const afterEvent = await page.evaluate(async () => {
      window.setPendingBrightness(80);
      window.publishBrightness(40);
      const input = document.getElementById('brightness');
      const value = Number(input.value);
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return value;
    });
    assert.equal(afterEvent, 80, 'earlier HA acknowledgment cannot reset newer slider input');
    await page.waitForFunction(() => window.pendingCalls.length === 2);
    assert.deepEqual(await page.evaluate(() => window.pendingCalls.map(call => call[2].brightness)), [102, 204], 'release sends the latest value immediately');
    await page.evaluate(async () => {
      window.publishBrightness(90);
      window.pendingRequests.forEach(request => request.reject(new Error('old request timeout')));
      await Promise.resolve(); await Promise.resolve();
    });
    assert.equal(await page.evaluate(async () => (await import('/js/state.js')).state.devices.find(dev => dev.id === 'lamp').brightness), 90, 'late failures cannot roll back a newer HA state');
    await page.evaluate(() => window.setPendingBrightness(65));
    await page.evaluate(async () => {
      const { ha } = await import('/js/devices-panel.js');
      const next = { entity_id: 'light.pending', state: 'unavailable', attributes: {} };
      ha.states.set(next.entity_id, next);
      for (const listener of ha.listeners) listener(next.entity_id, next, null);
    });
    await page.waitForTimeout(250);
    assert.equal(await page.evaluate(() => window.pendingCalls.length), 2, 'unavailable entity cancels unsent input');
    assert.equal(await page.evaluate(async () => (await import('/js/state.js')).state.devices.find(dev => dev.id === 'lamp').brightness), 90, 'offline retains the last confirmed brightness');
    await page.evaluate(async () => (await import('/js/devices-panel.js')).openPanel('scene'));
    assert.equal(await page.locator('#scene-activate').isEnabled(), true, 'never-run scene can be activated');
    await page.locator('#scene-activate').click();
    assert.deepEqual(await page.evaluate(() => window.pendingCalls.at(-1)), ['scene', 'turn_on', {}, { entity_id: 'scene.first_run' }]);
    await page.evaluate(() => window.pendingRequests.at(-1).resolve());
    console.log('HA pending slider: latest input/release, stale failures, offline cancellation and first scene execution passed');
  } finally { await context.close(); }
}
