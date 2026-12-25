/** Native light controls on the real preview surface. Disposable layout; no external HA. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { testApplication } from './server-test-helpers.mjs';

const entity = 'light.demo_strip';
const rgbww = {
  supported_color_modes: ['color_temp', 'rgbww'], supported_features: 4,
  color_mode: 'rgbww', rgbww_color: [255, 127, 0, 38, 91], brightness: 180,
  min_color_temp_kelvin: 3000, max_color_temp_kelvin: 5900,
  effect_list: ['虹彩', '呼吸'], effect: '虹彩',
};

test('light cards follow live HA modes and submit only the chosen native field', async t => {
  const app = await testApplication(t);
  app.store.savePreferences({ guided: true });
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket(/.*/, ws => ws.close());
  await page.route('**/*', r => new URL(r.request().url()).origin === app.base ? r.continue() : r.abort());
  await page.goto(app.base);
  assert.deepEqual(errors, [], 'application modules load successfully');
  await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
  page.setDefaultTimeout(5000);
  await page.evaluate(async ({ entity, rgbww }) => {
    const { ha, openPanel } = await import('/js/devices-panel.js');
    const { applyLayout } = await import('/js/floors.js');
    window.lightCalls = [];
    ha.callService = async (domain, service, data, target) => {
      window.lightCalls.push({ domain, service, data, target });
      if (window.rejectLight) throw new Error('mock rejection');
    };
    window.updateLight = (attributes, state = 'on') => {
      const event = { entity_id: entity, state, attributes };
      ha.states.set(entity, event);
      for (const listener of ha.listeners) listener(entity, event);
    };
    ha.ready = true;
    ha._setStatus('connected');
    window.updateLight(rgbww);
    applyLayout({ version: 5, idSeq: 20, activeFloorId: 'demo', floors: [{
      id: 'demo', name: '测试层', walls: [], doors: [], windows: [], zones: [],
      floorBounds: { minX: -4, maxX: 4, minZ: -4, maxZ: 4 }, deviceCollections: [], furniture: [],
      devices: [{ id: 'strip', name: '客厅灯带', modelId: 'light-strip', type: 'light', room: '客厅',
        entityId: entity, x: 0, y: 2.2, z: 0, on: true, brightness: 71, kelvin: 4000 }],
    }] });
    openPanel('strip');
  }, { entity, rgbww });
  const update = (attrs, state) => page.evaluate(([attrs, state]) => window.updateLight(attrs, state), [attrs, state]);
  const calls = () => page.evaluate(() => window.lightCalls);
  const action = async (run, data) => {
    const count = (await calls()).length;
    await run();
    await page.waitForFunction(n => window.lightCalls.length > n, count);
    assert.deepEqual((await calls()).slice(count), [{ domain: 'light', service: 'turn_on', data, target: { entity_id: entity } }]);
  };
  const capture = async name => {
    const dir = process.env.UI_REGRESSION_SCREENSHOTS || (process.argv.includes('--screenshots') && 'docs/verification/device-rails-2026-12-21');
    if (!dir) return;
    await mkdir(dir, { recursive: true });
    await page.mouse.move(2, 2);
    await page.locator('#device-card-dialog').screenshot({ path: dir + '/light-' + name + '.png' });
  };
  const tab = mode => page.locator('[data-light-mode=' + mode + ']');
  const panel = page.locator('#device-card-dialog[open] #control-panel');
  await panel.locator('#light-hue').waitFor({ state: 'visible' });
  await capture('rgbww');
  assert.equal(await tab('mix').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.isVisible('#kelvin-row'), false);
  assert.deepEqual(await calls(), []);
  await action(() => page.press('#light-mix-cw', 'End'), { rgbww_color: [255, 127, 0, 255, 91] });
  await action(() => page.press('#light-mix-ww', 'Home'), { rgbww_color: [255, 127, 0, 255, 0] });
  await action(() => tab('color').click(), { rgbww_color: [255, 127, 0, 0, 0] });
  assert.equal(await page.isVisible('#light-mix-cw'), false);
  await action(() => page.press('#light-hue', 'Home'), { rgbww_color: [255, 0, 0, 0, 0] });
  await capture('color');
  await action(() => tab('white').click(), { color_temp_kelvin: 4000 });
  assert.ok(!await page.isVisible('#light-hue') && await page.isVisible('#kelvin-row'));
  assert.equal(await page.getAttribute('#kelvin', 'min'), '3000');
  assert.equal(await page.getAttribute('#kelvin', 'max'), '5900');
  assert.deepEqual(await panel.locator('#kelvin-stops button:enabled').evaluateAll(buttons =>
    buttons.map(button => Number(button.dataset.level))), [3000, 4000, 5900]);
  await capture('temperature');
  const more = panel.locator('.card-extra > summary');
  await more.click();
  await action(() => page.press('#light-g', 'End'), { rgbww_color: [255, 255, 0, 0, 0] });
  assert.equal(await page.inputValue('#light-cw'), '0');
  await action(() => page.selectOption('#light-effect', '呼吸'), { effect: '呼吸' });
  assert.equal(await page.locator('#light-effect option').count(), 3);
  await page.locator('#light-effect').scrollIntoViewIfNeeded();
  await capture('raw');
  await more.click();

  const hs = { supported_color_modes: ['hs', 'white'], color_mode: 'hs', hs_color: [30, 100], brightness: 160 };
  await update(hs);
  assert.equal(await page.locator('#light-r, #light-effect, [data-light-mode=mix]').count(), 0);
  const hue = await page.locator('#light-hue').elementHandle();
  await update({ ...hs, brightness: 177 });
  assert.equal(await hue.evaluate(input => input === document.getElementById('light-hue')), true);
  await action(() => page.click('[data-hue="151"]'), { hs_color: [151, 100] });
  await action(() => page.press('#light-saturation', 'Home'), { hs_color: [151, 0] });
  await action(() => tab('white').click(), { white: 177 });
  await update({ ...hs, color_mode: 'white' });
  assert.equal(await page.isVisible('#kelvin-row'), false);
  await update(hs);
  await page.evaluate(() => { window.rejectLight = true; });
  await action(() => page.press('#light-hue', 'End'), { hs_color: [360, 100] });
  await page.waitForFunction(() => document.getElementById('light-hue').value === '30');
  await page.evaluate(() => { window.rejectLight = false; });

  await update({ supported_color_modes: ['xy'], color_mode: 'xy', hs_color: [130, 100] });
  await action(() => page.press('#light-hue', 'Home'), { xy_color: [0.70061, 0.2993] });
  await update({ supported_color_modes: ['rgb'], color_mode: 'rgb', rgb_color: [255, 0, 0] });
  await action(() => page.press('#light-saturation', 'Home'), { rgb_color: [255, 255, 255] });
  await update({ supported_color_modes: ['rgbw'], color_mode: 'rgbw', rgbw_color: [255, 0, 0, 32] });
  await action(() => page.press('#light-mix-w', 'End'), { rgbw_color: [255, 0, 0, 255] });
  const white = page.locator('#light-mix-w');
  await white.scrollIntoViewIfNeeded();
  const rect = await white.boundingBox();
  const count = (await calls()).length;
  await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await page.mouse.down();
  const draft = Number(await white.inputValue());
  assert.ok(draft > 120 && draft < 136);
  await update({ supported_color_modes: ['rgbw'], color_mode: 'rgbw', rgbw_color: [0, 0, 255, 0] });
  assert.equal(await white.inputValue(), String(draft));
  assert.equal((await calls()).length, count);
  await action(() => page.mouse.up(), { rgbw_color: [0, 0, 255, draft] });
  const before = await calls();
  await update(rgbww, 'unavailable');
  for (const selector of ['#light-hue', '#light-effect', '#light-cw', '#light-mix-ww', '[data-light-mode=color]']) {
    assert.equal(await page.isDisabled(selector), true, selector);
  }
  await update({ supported_color_modes: ['onoff'], rgb_color: [255, 0, 0] });
  assert.ok(!await page.isVisible('#brightness') && !await page.isVisible('#kelvin'));
  assert.equal(await panel.locator('#light-hue, .light-field, [data-light-mode]').count(), 0);
  await page.setViewportSize({ width: 1024, height: 768 });
  await update({ ...rgbww, brightness: 199, rgbww_color: [82, 209, 255, 0, 0] });
  await page.locator('#light-hue').waitFor({ state: 'visible' });
  const brightness = await page.locator('#brightness-row .card-gauge').boundingBox();
  const hueRail = await page.locator('[data-color-field=hue] .light-track').boundingBox();
  for (const key of ['width', 'height', 'y']) {
    assert.ok(Math.abs(brightness[key] - hueRail[key]) < 2, 'tablet light rails align: ' + key);
  }
  assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await capture('tablet');
  assert.deepEqual(await calls(), before);
  await action(() => page.press('#brightness', 'End'), { brightness: 255 });
  assert.equal(await tab('color').getAttribute('aria-pressed'), 'true', 'dimming never selects white mode');
  await action(() => tab('white').click(), { color_temp_kelvin: 4000 });
  await action(() => page.press('#kelvin', 'End'), { color_temp_kelvin: 5900 });
  await action(() => page.click('#brightness-stops [data-level="50"]'), { brightness: 128 });
  assert.deepEqual(errors, []);
});
