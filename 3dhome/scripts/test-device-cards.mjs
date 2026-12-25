/** Preview cards in a disposable project. No external requests or real HA. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { testApplication } from './server-test-helpers.mjs';
import { mkdir, readFile } from 'node:fs/promises';

const captures = process.env.UI_REGRESSION_SCREENSHOTS || (process.argv.includes('--screenshots') && 'docs/verification/device-rails-2026-12-21');
if (captures) await mkdir(captures, { recursive: true });

const climate = { supported_features: 1, hvac_modes: ['off', 'cool', 'heat'], temperature: 22, min_temp: 16, max_temp: 30 };
const devices = [
  ['light', '阅读灯', null],
  ['switch', '书桌插座', 'switch.test_desk'],
  ['cover', '百叶窗', 'cover.test_shade', 'closed', { supported_features: 15, current_position: 0 }],
  ['fan', '循环扇', 'fan.test_desk', 'off', { supported_features: 1, percentage: 25 }],
  ['climate', '书房空调', 'climate.test_study', 'off', climate],
  ['sensor', '室内温度', 'sensor.test_temperature', '23.5', { unit_of_measurement: '°C', device_class: 'temperature' }],
  ['binary_sensor', '入户门磁', 'binary_sensor.test_door', 'on', { device_class: 'door' }],
  ['scene', '晚间阅读', 'scene.test_read', 'unknown'],
  ['light', '离线灯', 'light.test_offline', 'unavailable', { supported_color_modes: ['color_temp'] }],
  ['light', '主灯', null, 'on', {}, 'ceiling-light'],
  ['light', '过道筒灯', null, 'on', {}, 'downlight'],
  ['light', '床头灯带', null, 'on', {}, 'light-strip'],
  ['sensor', '书房湿度', 'sensor.test_rh', '52', { device_class: 'humidity', unit_of_measurement: '%' }],
  ['binary_sensor', '厨房烟感', 'binary_sensor.test_smoke', 'off', { device_class: 'smoke' }],
  ['binary_sensor', '人体传感器', 'binary_sensor.test_motion', 'on', { device_class: 'motion' }],
  ['switch', '浴霸', 'switch.bath', 'off', {}, 'bath-heater-white'],
  ['fan', '空气净化器', 'fan.purifier', 'off', { supported_features: 1 }, 'air-purifier-white'],
  ['fan', '换气扇', 'fan.exhaust', 'off', {}, 'exhaust-fan-white'],
  ['switch', '智能插座', 'switch.socket', 'off', {}, 'smart-plug-white'],
];
const models = [
  ['curtain', '客厅纱帘', 'cover.test_model', 'closed', { supported_features: 15, current_position: 0 }],
  ['fan', '落地扇', null],
  ['wallAc', '卧室壁挂机', 'climate.test_model', 'cool', climate],
  ['rollerBlindWhite', '书房卷帘', 'cover.roller', 'open', { supported_features: 15, current_position: 40, device_class: 'blind' }],
];

async function seed(page) {
  await page.evaluate(async ({ devices, models }) => {
    const { ha } = await import('/js/devices-panel.js');
    const { applyLayout } = await import('/js/floors.js');
    window.cardCalls = [];
    ha.callService = async (domain, service, data, target) => {
      window.cardCalls.push({ service: domain + '.' + service, entity: target.entity_id, data });
      if (window.rejectCardCall) throw new Error('fixture rejected command');
    };
    for (const [, name, id, state = 'off', attrs] of [...devices, ...models]) {
      if (id) ha.states.set(id, { entity_id: id, state, attributes: { friendly_name: name, ...attrs } });
    }
    ha.ready = true;
    ha._setStatus('connected');
    applyLayout({ version: 5, idSeq: 100, activeFloorId: 'demo', floors: [{
      id: 'demo', name: '演示层', walls: [], doors: [], windows: [], zones: [], deviceCollections: [],
      floorBounds: { minX: -5, maxX: 5, minZ: -4, maxZ: 4 },
      devices: devices.map(([type, name, entityId, initial, , modelId], i) => ({
        id: 'd' + i, name, entityId, type, room: '书房', x: i % 3 * 2 - 2, y: 1.2, z: Math.floor(i / 3) * 2 - 2,
        modelId, on: initial === 'on', brightness: initial === 'on' ? 80 : 0, kelvin: 4000,
      })),
      furniture: models.map(([type, name, entityId], i) => ({
        id: 'm' + i, name, entityId, type, x: i * 2 - 2, z: -3, y: 0, rotY: 0,
      })),
    }] });
  }, { devices, models });
}

async function exercise(t, browser, width, height, touch) {
  const app = await testApplication(t);
  app.store.savePreferences({ guided: true });
  const page = await browser.newPage({ viewport: { width, height }, hasTouch: touch, reducedMotion: 'reduce' });
  t.after(() => page.close());
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket(/.*/, ws => ws.close());
  await page.route('**/*', r => new URL(r.request().url()).origin === app.base ? r.continue() : r.abort());
  await page.goto(app.base);
  await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 20000 });
  page.setDefaultTimeout(5000);
  await seed(page);
  if (captures) await page.locator('.toast-item').waitFor({ state: 'detached' });

  const dialog = page.locator('#device-card-dialog');
  const surface = dialog.locator('#panel-dock.device-card-open');
  const capture = async name => {
    if (!captures) return;
    await page.mouse.move(2, 2);
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    await page.screenshot({ path: captures + '/' + width + '-' + name + '.png' });
    if (width === 1440) await surface.screenshot({ path: captures + '/card-' + name + '.png' });
  };
  const click = selector => touch ? page.locator(selector).tap() : page.locator(selector).click();
  const calls = () => page.evaluate(() => window.cardCalls);
  const publishEntity = (id, state, attributes) => page.evaluate(async ([id, state, attributes]) => {
    const { ha } = await import('/js/devices-panel.js');
    const event = { entity_id: id, state, attributes };
    ha.states.set(id, event);
    for (const listener of ha.listeners) listener(id, event);
  }, [id, state, attributes]);
  const command = async (action, service, entity, data = {}) => {
    const count = (await calls()).length;
    await action();
    await page.waitForFunction(n => window.cardCalls.length > n, count);
    assert.deepEqual((await calls()).slice(count), [{ service, entity, data }]);
  };
  const open = async (index, furniture = false) => {
    const [type, name] = (furniture ? models : devices)[index];
    const before = await calls();
    if (width >= 1024) {
      const id = (furniture ? 'model:m' : 'd') + index;
      const layer = await page.evaluate(async id => {
        const { currentDeviceRecords } = await import('/js/device-runtime.js');
        const { previewLayerId } = await import('/js/device-organization.js');
        return previewLayerId(currentDeviceRecords().find(d => d.id === id).layerId);
      }, id);
      if (type === 'climate' || type === 'wallAc') assert.equal(layer, 'env');
      if (['cover', 'curtain', 'rollerBlindWhite'].includes(type)) assert.equal(layer, 'devices');
      await click(`#mode-tabs [data-mode="${layer}"]`);
      const tile = `#room-deck .room-tile[data-device="${id}"]`;
      if (!furniture && ['light', 'switch', 'fan'].includes(type)) await page.locator(tile).press('Shift+Enter');
      else await click(tile);
    } else {
      // The dense fixture deliberately overlaps anchors. Exercise every card
      // on narrow screens without a list or relying on label hit order.
      await page.evaluate(async ({ index, furniture }) => {
        if (furniture) {
          const { entities } = await import('/js/scene.js');
          (await import('/js/furniture-controls.js')).openFurnitureControls(entities.get('m' + index));
        } else (await import('/js/devices-panel.js')).openPanel('d' + index);
      }, { index, furniture });
    }
    await page.locator('#panel-dock.device-card-open').waitFor({ state: 'visible' });
    const panel = page.locator(furniture ? '#furniture-control-panel' : '#control-panel');
    await panel.waitFor({ state: 'visible' });
    assert.equal(await dialog.locator('.card-list-back:visible').count(), 0);
    assert.equal(await panel.locator(furniture ? '#furniture-control-title' : '#panel-title').innerText(), name);
    await dialog.locator('.card-layout:visible').waitFor({ state: 'visible' });
    const box = await surface.boundingBox();
    assert.ok(box.x >= 0 && box.x < 48 && box.width <= 380
        && box.y >= -1 && box.y + box.height <= height + 1 && box.width <= width,
      name + ' must slide in from the left and fit the viewport: ' + JSON.stringify(box));
    assert.equal(await dialog.evaluate(el => el.matches(':modal')), false);
    assert.equal(await page.isVisible('#room-deck'), false, 'the card temporarily replaces the overview');
    assert.ok(await panel.evaluate(el => [el, el.querySelector('.panel-body')].every(node =>
      node.scrollWidth <= node.clientWidth + 1)), name + ' has no horizontal overflow');
    if (['light', 'climate', 'wallAc'].includes(type)) {
      const rail = panel.locator('.card-gauge:visible').first();
      assert.ok((await rail.boundingBox()).height >= 120, 'vertical controls are usable');
      if (type !== 'light') {
        assert.equal(await panel.locator('.card-stepper input').evaluate(input =>
          getComputedStyle(input).writingMode), 'horizontal-tb', 'temperature text stays upright beside vertical rails');
      }
    } else assert.ok(await panel.locator('.card-art svg').evaluate(svg => svg.getBoundingClientRect().height > 80));
    assert.deepEqual(await calls(), before, 'opening ' + name + ' must not send a command');
    await capture((furniture ? 'model-' : '') + index);
  };
  const close = async (button = '#panel-close') => {
    await click(button);
    await dialog.waitFor({ state: 'hidden' });
  };

  await open(0);
  await click('[data-level="50"]');
  await click('[data-level="2700"]');
  assert.ok(await page.locator('#panel-close').evaluate(button => {
    const r = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  }), 'card close button stays reachable after adjusting temperature');
  await capture('lit');
  assert.equal(await page.innerText('#brightness-val'), '50%');
  assert.deepEqual(await page.evaluate(async () => {
    const { on, brightness, kelvin } = (await import('/js/state.js')).state.devices[0];
    return { on, brightness, kelvin };
  }), { on: true, brightness: 50, kelvin: 2700 });
  assert.deepEqual(await calls(), []);
  await close();

  await open(1);
  await command(() => click('#power-row .switch'), 'switch.turn_on', devices[1][2]);
  await capture('switch-on');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });

  await open(2);
  for (const action of ['open', 'stop', 'close']) {
    await command(() => click('#cover-' + action), 'cover.' + action + '_cover', devices[2][2]);
    if (action === 'open') await capture('open');
  }
  await close();

  await open(3);
  await command(() => page.locator('#brightness').press('End'), 'fan.turn_on', devices[3][2], { percentage: 100 });
  await capture('fan-on');
  await close();

  await open(4);
  await command(() => page.selectOption('#device-climate-mode', 'cool'), 'climate.set_hvac_mode', devices[4][2], { hvac_mode: 'cool' });
  await command(() => click('#control-panel [aria-label="升高目标温度"]'), 'climate.set_temperature', devices[4][2], { temperature: 22.5 });
  await capture('cool');
  await close();

  for (const i of [5, 6]) {
    await open(i);
    assert.ok((await page.innerText('#sensor-value')).trim());
    assert.equal(await page.isVisible('#power-row'), false, 'sensors never offer power controls');
    if (i === 5) {
      assert.match(await page.innerText('#sensor-value'), /23\.5/);
      await page.evaluate(async id => {
        const { ha } = await import('/js/devices-panel.js');
        const event = { ...ha.getState(id), state: '24.2' };
        ha.states.set(id, event);
        for (const listener of ha.listeners) listener(id, event);
      }, devices[i][2]);
      await page.waitForFunction(() => document.getElementById('sensor-value').textContent.includes('24.2'));
      await page.mouse.click(2, 2);
      await dialog.waitFor({ state: 'hidden' });
    } else await close();
  }

  await open(7);
  await command(() => page.locator('#scene-activate').press('Enter'), 'scene.turn_on', devices[7][2]);
  await close();
  await open(8);
  for (const selector of ['#toggle-power', '#brightness', '#kelvin', '[data-level="50"]']) {
    assert.equal(await page.isDisabled(selector), true, selector + ' disabled offline');
  }
  await close();

  await open(0, true);
  const slider = page.locator('#furniture-cover-position');
  await command(async () => {
    const r = await slider.boundingBox();
    const point = { x: r.width / 2, y: r.height / 2 };
    if (touch) await slider.tap({ position: point });
    else await slider.click({ position: point });
  }, 'cover.set_cover_position', models[0][2], { position: 50 });
  await command(() => click('#furniture-cover-open'), 'cover.open_cover', models[0][2]);
  await close('#furniture-control-close');
  await open(1, true);
  const beforeFan = await calls();
  await click('#furniture-fan-power');
  assert.equal(await page.evaluate(async () => (await import('/js/scene.js')).entities.get('m1').userData.running), true);
  assert.deepEqual(await calls(), beforeFan);
  await close('#furniture-control-close');
  await open(2, true);
  await command(async () => {
    await page.fill('#furniture-climate-temperature', '24');
    await page.locator('#furniture-climate-temperature').press('Tab');
  }, 'climate.set_temperature', models[2][2], { temperature: 24 });
  await close('#furniture-control-close');

  await open(3, true);
  const fabric = page.locator('#furniture-control-panel .roller-shade');
  // Read the movement inside the SVG: tapping a button can scroll the entire card.
  const shadePosition = () => fabric.evaluate(el => {
    const transform = el.getCTM();
    return { x: transform.e, y: transform.f };
  });
  assert.equal(await slider.inputValue(), '40');
  const before = await shadePosition();
  await command(() => click('#furniture-cover-open'), 'cover.open_cover', models[3][2]);
  await publishEntity(models[3][2], 'open', { ...models[3][4], current_position: 100 });
  assert.equal(await slider.inputValue(), '100');
  const after = await shadePosition();
  assert.equal(after.x, before.x);
  assert.ok(after.y < before.y, 'roller shade rises instead of parting sideways');
  await close('#furniture-control-close');
  for (const i of [15, 16, 17, 18]) {
    const [type, name, entity, , , modelId] = devices[i];
    await open(i);
    assert.equal(await page.getAttribute('#control-panel', 'data-card-kind'), modelId.replace('-white', ''));
    assert.ok((await page.innerText('#panel-room')).endsWith(name));
    await command(() => click('#power-row .switch'), type + '.turn_on', entity);
    if (modelId === 'air-purifier-white') {
      await command(() => page.press('#brightness', 'Home'), 'fan.set_percentage', entity, { percentage: 0 });
      await command(() => page.press('#brightness', 'End'), 'fan.turn_on', entity, { percentage: 100 });
    }
    await close();
  }

  if (width === 1440) {
    const publish = (index, state, attributes) => publishEntity(devices[index][2], state, attributes);
    const field = key => page.locator(`#control-panel [data-card-field="${key}"]`);
    const more = '#control-panel .card-extra summary';
    await open(8);
    await publish(8, 'on', { supported_color_modes: ['color_temp', 'rgbww'], color_mode: 'rgbww',
      rgbww_color: [82, 209, 255, 0, 0], brightness: 199, friendly_name: '客厅灯带' });
    assert.ok(await page.isVisible('#light-hue'), 'restored connection reveals advertised color controls');
    await page.locator('#panel-close').evaluate(button => button.blur());
    await capture('rgbcw');
    await close();
    const thermostat = devices[4][2];
    const ac = { ...climate, supported_features: 1 | 4 | 8 | 16 | 32 | 128 | 256 | 512,
      hvac_modes: ['off', 'cool', 'heat', 'auto', 'dry', 'fan_only'], hvac_action: 'cooling',
      current_temperature: 26.5, current_humidity: 56, temperature: 24, target_temp_step: 0.5,
      fan_modes: ['low', 'medium', 'high'], fan_mode: 'medium', swing_mode: 'off', swing_modes: ['off', 'on'],
      swing_horizontal_mode: 'off', swing_horizontal_modes: ['off', 'left', 'right'],
      min_humidity: 35, max_humidity: 65, target_humidity_step: 5, humidity: 50,
      preset_modes: ['eco', 'sleep'], preset_mode: 'eco' };
    await publish(4, 'cool', ac);
    await open(4);
    assert.match(await page.innerText('.card-readouts:visible'), /26\.5°C/);
    await capture('ac');
    await command(() => field('temperature').press('ArrowUp'), 'climate.set_temperature', thermostat, { temperature: 24.5 });
    await command(() => field('fanMode').press('End'), 'climate.set_fan_mode', thermostat, { fan_mode: 'high' });
    await click(more);
    await command(() => field('humidity').press('ArrowRight'), 'climate.set_humidity', thermostat, { humidity: 55 });
    await command(() => field('presetMode').selectOption('sleep'), 'climate.set_preset_mode', thermostat, { preset_mode: 'sleep' });
    await command(() => field('swingMode').selectOption('on'), 'climate.set_swing_mode', thermostat, { swing_mode: 'on' });
    await command(() => field('swingHorizontalMode').selectOption('right'), 'climate.set_swing_horizontal_mode', thermostat, { swing_horizontal_mode: 'right' });
    await publish(4, 'heat_cool', { ...ac, supported_features: 3, hvac_modes: ['off', 'heat_cool'],
      temperature: null, target_temp_low: 20, target_temp_high: 25 });
    assert.equal(await page.isVisible('#device-climate-temperature'), false);
    assert.equal(await field('swingMode').count(), 0);
    assert.equal(await field('fanMode').count(), 0);
    await command(() => field('low').press('ArrowUp'), 'climate.set_temperature', thermostat, { target_temp_low: 20.5, target_temp_high: 25 });
    await command(() => field('high').press('ArrowDown'), 'climate.set_temperature', thermostat, { target_temp_low: 20.5, target_temp_high: 24.5 });
    await publish(4, 'heat', { friendly_name: '主卧地暖', supported_features: 17, hvac_modes: ['off', 'heat'], hvac_action: 'heating',
      current_temperature: 21.5, temperature: 23, min_temp: 15, max_temp: 30,
      preset_modes: ['home', 'away', 'sleep'], preset_mode: 'home' });
    await capture('heat');
    await command(() => click('#power-row .switch'), 'climate.set_hvac_mode', thermostat, { hvac_mode: 'off' });
    await close();

    const fan = devices[3][2];
    const fanAttrs = { supported_features: 63, percentage_step: 100 / 3, percentage: 33, oscillating: false,
      direction: 'forward', preset_modes: ['normal', 'sleep', 'eco'], preset_mode: 'normal' };
    await publish(3, 'on', fanAttrs);
    await open(3);
    await capture('fan');
    await command(() => page.press('#brightness', 'ArrowRight'), 'fan.set_percentage', fan, { percentage: 66 });
    await command(() => page.press('#brightness', 'End'), 'fan.set_percentage', fan, { percentage: 100 });
    await command(() => field('oscillate').click(), 'fan.oscillate', fan, { oscillating: true });
    await click(more);
    await page.evaluate(() => { window.rejectCardCall = true; });
    await command(() => field('direction').selectOption('reverse'), 'fan.set_direction', fan, { direction: 'reverse' });
    assert.equal(await field('direction').inputValue(), 'forward', 'rejected change rolls back');
    await page.evaluate(() => { window.rejectCardCall = false; });
    await publish(3, 'unavailable', fanAttrs);
    assert.equal(await field('direction').isDisabled(), true);
    await publish(3, 'on', { supported_features: 48 });
    assert.equal(await page.isVisible('#brightness-row'), false);
    assert.equal(await field('direction').count(), 0);
    await command(() => click('#power-row .switch'), 'fan.turn_off', fan);
    await close();

    const cover = devices[2][2];
    await publish(2, 'open', { supported_features: 511, device_class: 'blind', current_position: 36,
      current_tilt_position: 48, supported_speeds: ['slow', 'fast'] });
    await open(2);
    await capture('blind');
    await command(() => field('tiltPosition').press('ArrowRight'), 'cover.set_cover_tilt_position', cover, { tilt_position: 49 });
    await command(() => click('#control-panel [data-tilt="tiltStop"]'), 'cover.stop_cover_tilt', cover);
    await click(more);
    const previous = await calls();
    await field('coverSpeed').selectOption('fast');
    assert.deepEqual(await calls(), previous, 'select speed for the next movement only');
    await command(() => page.press('#brightness', 'ArrowRight'), 'cover.set_cover_position', cover, { position: 37, speed: 'fast' });
    await command(() => click('#cover-close'), 'cover.close_cover', cover, { speed: 'fast' });
    await close();

    for (const [i, kind] of ['ceiling', 'spot', 'strip', 'humidity', 'smoke', 'motion'].entries()) {
      await open(i + 9);
      assert.equal(await page.getAttribute('#control-panel', 'data-card-kind'), kind);
      await close();
    }
  }
  if (Math.min(width, height) >= 600) {
    const before = await calls();
    await click('#btn-edit-toggle');
    await page.waitForFunction(() => document.body.classList.contains('edit-mode'));
    const blocked = await page.evaluate(async () => {
      const devices = await import('/js/devices-panel.js');
      const furniture = await import('/js/furniture-controls.js');
      const { entities } = await import('/js/scene.js');
      devices.openPanel('d0');
      return [devices.toggleDevicePower('d1'), await devices.activateDeviceScene('d7'), furniture.openFurnitureControls(entities.get('m0'))];
    });
    assert.deepEqual(blocked, [false, false, false]);
    await page.locator('#device-name').waitFor({ state: 'visible' });
    assert.equal(await dialog.isVisible(), false);
    assert.equal(await page.isVisible('#control-panel .device-card-visual'), false);
    assert.deepEqual(await calls(), before);
  }
  assert.deepEqual(errors, []);
}

// Compose a contact sheet of actual captures, without rebuilding their UI.
async function gallery(browser) {
  const page = await browser.newPage({ viewport: { width: 1134, height: 1520 } });
  const images = await Promise.all(['lit', 'rgbcw', 'ac', 'fan', 'heat', 'blind'].map(async key =>
    (await readFile(captures + '/card-' + key + '.png')).toString('base64')));
  await page.setContent(`<style>body{margin:0;padding:24px;display:grid;width:max-content;gap:22px;
    grid-template-columns:repeat(3, auto);align-items:start;background:#0e171c}</style>` +
    images.map(b64 => '<img src="data:image/png;base64,' + b64 + '">').join(''));
  await page.locator('body').screenshot({ path: captures + '/overview.png' });
  await page.close();
}

test('device and smart furniture cards', async t => {
  const browser = await chromium.launch({ headless: true });
  try {
    const viewport = process.argv.find(arg => arg.startsWith('--viewport='));
    for (const [w, h, touch] of [[1440, 900, false], [1024, 768, true], [390, 844, true], [844, 390, true]]) {
      if (viewport && Number(viewport.split('=')[1]) !== w) continue;
      await t.test(w + '×' + h, sub => exercise(sub, browser, w, h, touch));
    }
    if (captures && (!viewport || viewport === '--viewport=1440')) await gallery(browser);
  } finally { await browser.close(); }
});
