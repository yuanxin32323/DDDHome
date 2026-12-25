import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { newSQLiteContext } from './sqlite-browser-fixture.mjs';
import { clickEditor } from './editor-ui-helpers.mjs';

const layout = page => page.evaluate(async () => (await import('/js/floors.js')).serializeLayout());
const boot = page => page.locator('#boot-loader').waitFor({ state: 'hidden' });

test('experience the sample, run its local scenes and add a separate editable copy', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await newSQLiteContext(browser, {
    guided: false, viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await boot(page);
  page.setDefaultTimeout(10000);
  await page.click('#guide-start [data-start=demo]');
  await page.locator('#room-deck:not([inert])').waitFor();
  assert.equal(await page.locator('#ui-device-count').textContent(), '46 个设备');
  assert.equal(await page.locator('#room-deck [data-room]').count(), 10);
  assert.match(await page.locator('#room-deck [data-room="客厅"] h2').textContent(), /23.5℃ · 48%/);
  await page.evaluate(async () => {
    const { ha } = await import('/js/devices-panel.js');
    window.serviceCalls = [];
    ha.callService = async (...args) => window.serviceCalls.push(args);
  });
  await page.click('#scene-deck-toggle');
  const lit = () => page.evaluate(async () => {
    const { state } = await import('/js/state.js');
    return state.devices.filter(d => d.type === 'light' && d.on).map(d => d.id).sort();
  });
  for (const [mode, expected] of Object.entries({
    entertainment: ['lr-main', 'lr-sofa', 'lr-tv', 'lr-dining', 'reading'],
    reading: ['bed-side', 'bed-window', 'reading', 'office', 'office-ct', 'guest-bed'],
    sleep: ['bed-main', 'bed-side', 'bed-window', 'guest-bed', 'hall-light'],
    away: [],
  })) {
    await page.click('#scene-deck [data-tag="scene-' + mode + '"]');
    assert.deepEqual(await lit(), expected.sort(), mode);
  }
  // Simulate a user binding one sample and replacing another with a custom lamp.
  await page.evaluate(async () => {
    const { state } = await import('/js/state.js');
    const [bound, custom] = state.devices.filter(d => d.type === 'light');
    bound.entityId = 'light.fixture';
    delete custom.demoLight;
    bound.on = custom.on = true;
  });
  await page.click('#scene-deck [data-tag=scene-away]');
  assert.deepEqual(await lit(), ['lr-main', 'lr-sofa']);
  await page.evaluate(async () => {
    const { state } = await import('/js/state.js');
    const [bound, custom] = state.devices.filter(d => d.type === 'light');
    bound.entityId = null;
    custom.demoLight = true;
    bound.on = custom.on = false;
  });
  await page.click('#scene-deck-close');
  await page.click('#mode-tabs [data-mode=env]');
  const humidity = page.locator('#room-deck [data-room="卫生间"] .zone-readings [data-reading=humidity] b');
  await humidity.waitFor();
  assert.equal(await humidity.textContent(), '69%');
  assert.equal(await page.locator('.zone-readings :is(button, [aria-pressed])').count(), 0);
  const visibleZones = await page.evaluate(async () => {
    const { zonesGroup } = await import('/js/scene.js');
    return zonesGroup.children.filter(mesh => mesh.visible).map(mesh => mesh.userData.zoneId);
  });
  assert.deepEqual(visibleZones, []);
  assert.deepEqual(await page.evaluate(() => window.serviceCalls), []);

  const before = await layout(page);
  await page.click('#btn-edit-toggle');
  await clickEditor(page, '#btn-new-floor');
  await page.selectOption('#nf-template', 'demo-home');
  await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/api/layout') && r.request().method() === 'PUT' && r.ok()),
    page.click('#new-floor-create'),
  ]);
  const after = await layout(page);
  assert.deepEqual(after.floors.slice(0, -1), before.floors);
  const copy = after.floors.at(-1);
  assert.equal(copy.name, '南风里');
  assert.equal(copy.sceneTags.length, 4);
  assert.equal(copy.devices.length, 39);
  assert.ok(copy.devices.every(d => !before.floors[0].devices.some(old => old.id === d.id)));
  await page.reload();
  await boot(page);
  const saved = await layout(page);
  assert.deepEqual(saved.floors.map(f => f.id), after.floors.map(f => f.id));
  assert.deepEqual(saved.floors.at(-1).sceneTags, copy.sceneTags);
  assert.deepEqual(saved.floors.at(-1).devices, copy.devices);
  assert.deepEqual(errors, []);
});
