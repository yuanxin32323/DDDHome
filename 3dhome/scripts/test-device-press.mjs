/** Preview-only controls with a fresh in-memory layout and a simulated HA bus. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { testApplication } from './server-test-helpers.mjs';

test('one device command per label press; holds open a card without toggling', async t => {
  const { base, store } = await testApplication(t, { dbPath: ':memory:' });
  store.savePreferences({ guided: true });
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 }, hasTouch: true, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket(/.*/, ws => ws.close());
  await page.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  await page.goto(base);
  await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
  page.setDefaultTimeout(5000);
  await page.evaluate(async () => {
    const { applyLayout } = await import('/js/floors.js');
    const { ha } = await import('/js/devices-panel.js');
    const { state } = await import('/js/state.js');
    const devices = ['light', 'switch', 'fan'].map((type, index) => ({
      id: type, type, name: type, entityId: type + '.test', layerId: 'lighting',
      x: index ? 1 : -2, y: .8, z: index - 1, on: false, brightness: 0,
      collectionId: index ? 'group' : null,
    }));
    for (const { entityId } of devices) ha.states.set(entityId, {
      entity_id: entityId, state: 'off', attributes: { supported_color_modes: ['onoff'] },
    });
    window.calls = [];
    ha.callService = async (domain, service) => {
      window.calls.push(domain + '.' + service);
      if (window.failCommand) throw new Error('模拟设备未响应');
    };
    ha.ready = true;
    ha._setStatus('connected');
    applyLayout({ version: 5, activeFloorId: 'test', floors: [{
      id: 'test', name: '测试层', floorBounds: { minX: -4, maxX: 4, minZ: -3, maxZ: 3 }, devices,
      deviceCollections: [{ id: 'group', name: '合集', layerId: 'lighting', x: 1, y: .8, z: .5 }],
    }] });
    (await import('/js/view.js')).setViewMode('3d', { instant: true, forceFit: true, silent: true });
    window.deviceOn = id => state.devices.find(d => d.id === id).on;
  });

  // Include commands deferred to the next task, not just the first success.
  const commands = () => page.evaluate(async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
    return window.calls.splice(0);
  });
  const label = id => page.locator('.device-label[data-id="' + id + '"]');
  const light = label('light');
  const dialog = page.locator('#device-card-dialog');
  await light.tap();
  assert.match(await light.getAttribute('aria-label'), /点击切换开关，长按打开详情/);
  assert.deepEqual(await commands(), ['light.turn_on']);
  assert.equal(await page.evaluate(() => window.deviceOn('light')), true);

  const { x, y } = await light.evaluate(button => {
    const r = button.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  });
  await page.touchscreen.tap(x, y);
  await page.touchscreen.tap(x, y);
  assert.deepEqual(await commands(), ['light.turn_off', 'light.turn_on'], 'two intentional taps must both work');

  const session = await page.context().newCDPSession(page);
  const touch = (type, ...touchPoints) => session.send('Input.dispatchTouchEvent', { type, touchPoints });
  const point = { x, y, id: 1 };
  await touch('touchStart', point);
  await dialog.waitFor({ state: 'visible' });
  await touch('touchEnd');
  assert.deepEqual(await commands(), [], 'releasing on top of the card does not activate anything');
  assert.equal(await dialog.locator('#control-panel').getAttribute('data-card-id'), 'light');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });

  await touch('touchStart', point);
  await touch('touchMove', { ...point, x: x + 16 });
  await touch('touchEnd');
  await touch('touchStart', point);
  await touch('touchCancel');
  await light.evaluate(button => button.addEventListener('gotpointercapture', e => {
    e.target.releasePointerCapture(e.pointerId);
  }, { once: true }));
  await touch('touchStart', point);
  await touch('touchMove', { ...point, x: x + 2 });
  await touch('touchEnd');
  await touch('touchStart', point);
  await touch('touchStart', point, { x: x + 75, y, id: 2 });
  await touch('touchEnd');
  assert.deepEqual(await commands(), [], 'drag, cancellation, lost capture and a second finger must not switch power');
  await light.click({ delay: 600 });
  await dialog.waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.deepEqual(await commands(), [], 'mouse hold only opens the card');
  await light.press('Enter');
  await light.press('Space');
  await light.click();
  assert.deepEqual(await commands(), ['light.turn_off', 'light.turn_on', 'light.turn_off']);

  const pen = type => session.send('Input.dispatchMouseEvent', { type, x, y, pointerType: 'pen', button: 'left', clickCount: 1 });
  await pen('mousePressed');
  await pen('mouseReleased');
  assert.deepEqual(await commands(), ['light.turn_on']);
  await light.tap();
  assert.deepEqual(await commands(), ['light.turn_off']);

  await page.evaluate(() => { window.failCommand = true; });
  await light.tap();
  assert.deepEqual(await commands(), ['light.turn_on']);
  assert.equal(await page.evaluate(() => window.deviceOn('light')), false, 'failed command must roll back');
  await page.evaluate(() => { window.failCommand = false; });
  await light.tap();
  assert.deepEqual(await commands(), ['light.turn_on']);
  assert.equal(await page.evaluate(() => window.deviceOn('light')), true);

  await label('group').tap();
  for (const id of ['switch', 'fan']) {
    assert.match(await label(id).getAttribute('aria-label'), /点击切换开关，长按打开详情/);
  }
  await label('switch').tap();
  await label('fan').tap();
  assert.deepEqual(await commands(), ['switch.turn_on', 'fan.turn_on']);
  await page.locator('[data-collection-action="off"]').tap();
  assert.deepEqual((await commands()).sort(), ['fan.turn_off', 'switch.turn_off']);
  assert.equal(await label('group').getAttribute('aria-expanded'), 'true');
  await label('group').tap();

  // The narrow preview has no room deck; an unbound device only updates locally.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(async () => {
    const { state } = await import('/js/state.js');
    state.devices.find(d => d.id === 'light').entityId = null;
    (await import('/js/device-state.js')).refreshDeviceViews({ rebuildLabels: true });
  });
  await light.tap();
  assert.equal(await page.evaluate(() => window.deviceOn('light')), false);
  await light.tap();
  assert.equal(await page.evaluate(() => window.deviceOn('light')), true);
  assert.deepEqual(await commands(), []);
  assert.deepEqual(errors, []);
});
