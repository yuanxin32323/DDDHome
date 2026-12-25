/** Preview collection cards. All layouts and HA states are disposable fixtures. */
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';

const groups = [
  ['lights', '客厅照明', 'lighting'],
  ['local', '模拟照明', 'lighting'],
  ['fans', '通风设备', 'devices'],
  ['blinds', '客厅窗帘', 'curtains'],
  ['sensors', '室内环境', 'env'],
  ['climate', '空调', 'env'],
];
const white = { supported_color_modes: ['color_temp'], color_mode: 'color_temp', color_temp_kelvin: 4000,
  brightness: 180, min_color_temp_kelvin: 3000, max_color_temp_kelvin: 5900 };
const climate = { hvac_modes: ['cool', 'off'], supported_features: 1, temperature: 24, min_temp: 16, max_temp: 30 };
const members = [
  ['lights', 'light.strip', '灯带', 'on', { ...white, supported_color_modes: ['color_temp', 'rgbww'],
    color_mode: 'rgbww', rgbww_color: [255, 0, 0, 0, 0] }],
  ['lights', 'light.hs', '彩灯', 'on', { supported_color_modes: ['hs'], brightness: 180, color_mode: 'hs', hs_color: [0, 100] }],
  ['lights', 'light.white', '白光灯', 'on', white],
  ['lights', 'light.basic', '开关灯', 'on', { supported_color_modes: ['onoff'] }],
  ['lights', 'light.offline', '离线灯', 'unavailable', white],
  ['fans', 'fan.variable', '调速风扇', 'on', { supported_features: 1, percentage: 50 }],
  ['fans', 'fan.basic', '排气扇', 'on', { supported_features: 0 }],
  ['blinds', 'cover.sheer', '纱帘', 'open', { supported_features: 15, current_position: 90 }],
  ['blinds', 'cover.blackout', '遮光帘', 'open', { supported_features: 3 }],
  ['sensors', 'sensor.temp', '温度', '23', { unit_of_measurement: '°C' }],
  ['sensors', 'sensor.humidity', '湿度', '50', { unit_of_measurement: '%' }],
  ['climate', 'climate.coarse', '客厅空调', 'cool', { ...climate, target_temp_step: 1 }],
  ['climate', 'climate.fine', '卧室空调', 'cool', { ...climate, min_temp: 18, max_temp: 28, target_temp_step: .5 }],
  ['local', null, '模拟灯一'],
  ['local', null, '模拟灯二'],
];
const floor = { walls: [], doors: [], windows: [], zones: [], furniture: [],
  floorBounds: { minX: -5, maxX: 5, minZ: -4, maxZ: 4 } };
const layout = { version: 5, activeFloorId: 'a', floors: [
  { ...floor, id: 'a', name: '一层',
    deviceCollections: groups.map(([id, name, layerId], i) => ({ id, name, layerId, x: i % 3 * 3 - 3, y: 1, z: i < 3 ? -1 : 1 })),
    devices: members.map(([collectionId, entityId, name], i) => ({
      id: 'd' + i, collectionId, entityId, type: entityId?.split('.')[0] || 'light', name,
      layerId: groups.find(([id]) => id === collectionId)[2],
      x: i % 5 * 2 - 4, z: Math.floor(i / 5) * 2 - 2, y: 1, on: true, brightness: 71, kelvin: 4000,
    })),
  },
  { ...floor, id: 'b', name: '二层', deviceCollections: [], devices: [] },
] };

test('preview collection cards dispatch by live member capability', async t => {
  const output = await mkdtemp(path.join(tmpdir(), '3dhome-collection-deck-'));
  t.diagnostic('Screenshots: ' + output);
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  for (const [width, height, touch] of [[1440, 900, false], [1024, 768, true], [390, 844, true]]) {
    await t.test(width + '×' + height, async t => {
      const context = await newSQLiteContext(browser, { viewport: { width, height }, hasTouch: touch, reducedMotion: 'reduce' });
      let passed = false;
      t.after(async () => {
        if (!passed) await context.pages()[0]?.screenshot({ path: path.join(output, 'failure-' + width + '.png') }).catch(() => {});
        await context.close();
      });
      seedSQLite(context, layout);
      const page = await context.newPage(), errors = [];
      page.on('pageerror', error => errors.push(error.stack || error.message));
      await page.goto('/');
      await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 30000 });
      page.setDefaultTimeout(7000);
      await page.evaluate(async entries => {
        const { ha } = await import('/js/devices-panel.js');
        window.calls = [];
        ha.callService = async (domain, service, data, target) => {
          window.calls.push([target.entity_id, domain, service, data]);
          if (target.entity_id === window.pause) await new Promise(resolve => { window.resume = resolve; });
          if (target.entity_id === window.fail) throw new Error('模拟单台拒绝');
        };
        for (const [, entity_id, name, state, attributes] of entries) {
          if (!entity_id) continue;
          ha.states.set(entity_id, { entity_id, state, attributes: { friendly_name: name, ...attributes } });
        }
        ha.ready = true;
        ha._setStatus('connected');
        for (const listener of ha.listeners) listener(null, null, null, { full: true });
        (await import('/js/device-state.js')).refreshDeviceViews({ rebuildLabels: true });
      }, members);
      const deck = page.locator('#room-deck'), host = page.locator('#device-card-dialog[open]');
      const panel = host.locator('#collection-control-panel');
      const tap = locator => touch ? locator.tap() : locator.click();
      const cluster = id => page.locator('#labels .device-label.cluster[data-id="' + id + '"]');
      const control = name => panel.locator('[data-command="' + name + '"]');
      const tab = name => panel.locator('[data-light-mode="' + name + '"]');
      const capture = name => page.screenshot({ path: path.join(output, name + '-' + width + '.png') });
      async function mode(id) {
        await tap(page.locator('#mode-tabs [data-mode="' + id + '"]'));
        if (width < 1024) await tap(page.locator('#room-deck-handle'));
        await page.locator('#room-deck[data-mode="' + id + '"]').waitFor({ state: 'visible' });
        assert.equal(await deck.locator('.collection-tile, [data-collection-id]').count(), 0);
        assert.doesNotMatch(await deck.innerText(), /设备合集/, 'the device deck never lists collections');
        if (id === 'lighting') {
          assert.equal(await deck.locator('.room-tile[data-device]').count(), 7, 'the deck keeps individual devices');
          await capture('deck');
        }
        if (width < 1024) {
          await tap(page.locator('#room-deck-close'));
          await page.locator('#room-deck-dialog').waitFor({ state: 'hidden' });
        }
      }
      async function checkFields(id, ranges) {
        const visible = await panel.locator('input[type=range]:visible').evaluateAll(els => els.map(el => el.dataset.command));
        assert.deepEqual(visible.sort(), [...ranges].sort(), id + ' only shows applicable sliders');
        for (const name of visible) {
          const box = await control(name).boundingBox();
          const vertical = ['brightness', 'kelvin', 'hue', 'temperature'].includes(name);
          assert.equal(box.height > box.width, vertical, 'slider orientation follows the individual device: ' + name);
        }
      }
      async function open(id, ranges) {
        await tap(cluster(id));
        await panel.waitFor({ state: 'visible' });
        assert.deepEqual(errors, [], 'opening the card should not throw');
        await page.locator('#labels .device-label.cluster[data-id="' + id + '"][aria-expanded=true]').waitFor({ state: 'attached' });
        assert.equal(await host.evaluate(el => el.matches(':modal')), false, 'the same non-modal rail as device cards');
        assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
        assert.equal(await host.locator('#control-panel').isVisible(), false, 'only the collection card is visible');
        assert.equal(await deck.isVisible(), false, 'the card temporarily replaces the deck');
        await checkFields(id, ranges);
      }
      async function close(id, collapse = true) {
        await tap(page.locator('#collection-card-close'));
        await host.waitFor({ state: 'hidden' });
        await cluster(id).waitFor({ state: 'visible' });
        assert.equal(await cluster(id).getAttribute('aria-expanded'), 'true', 'closing the card keeps member labels available');
        if (collapse) {
          await tap(cluster(id));
          assert.equal(await cluster(id).getAttribute('aria-expanded'), 'false', 'a second press collapses the collection');
          assert.equal(await panel.isVisible(), false);
        }
      }
      const calls = () => page.evaluate(() => window.calls);
      async function midpoint(field) {
        await field.scrollIntoViewIfNeeded();
        const { x, y, width, height } = await field.boundingBox();
        if (touch) return field.tap({ position: { x: width / 2, y: height / 2 } });
        await page.mouse.move(x + width / 2, y + height * .3);
        await page.mouse.down();
        assert.ok(Number(await field.inputValue()) > 50, 'the top of the vertical rail is brighter');
        await page.mouse.move(x + width / 2, y + height / 2, { steps: 4 });
        assert.equal(await field.inputValue(), '50');
        assert.deepEqual(await calls(), [], 'pointer drag waits for release');
        await page.mouse.up();
      }
      async function command(name, value, expected, during) {
        const field = control(name);
        assert.deepEqual(await calls(), [], 'opening cards and switching modes never sends a command');
        if (value === null) await tap(field);
        else if (typeof value === 'function') await value(field);
        else {
          await field.evaluate((el, value) => {
            el.value = value;
            el.dispatchEvent(new Event('input', { bubbles: true }));
          }, value);
          assert.deepEqual(await calls(), [], 'dragging only previews a draft');
          await field.dispatchEvent('change');
        }
        await page.waitForFunction(n => window.calls.length >= n, expected.length);
        if (during) await during();
        await panel.locator('[data-command="' + name + '"]:enabled').waitFor({ state: 'visible' });
        const order = (a, b) => a[0].localeCompare(b[0]);
        assert.deepEqual((await calls()).sort(order), expected.map(([entity, service, data]) =>
          [entity, entity.split('.')[0], service, data]).sort(order), name);
        await page.evaluate(() => { window.calls = []; });
      }

      await mode('lighting');
      await capture('canvas');
      await open('lights', ['brightness', 'kelvin']);
      const staleCommand = await control('off').elementHandle();
      assert.match(await panel.innerText(), /客厅照明/);
      await capture('lights');
      await page.evaluate(() => { window.pause = 'light.strip'; });
      await command('brightness', midpoint, ['light.strip', 'light.hs', 'light.white'].map(id => [id, 'turn_on', { brightness: 128 }]), async () => {
        assert.equal(await panel.locator('[data-command]:visible:enabled').count(), 0, 'pending group blocks additional commands');
        await control('off').evaluate(el => el.click());
        await page.evaluate(() => { window.pause = null; window.resume(); });
      });
      await tap(tab('color'));
      await checkFields('color', ['brightness', 'hue', 'saturation']);
      assert.deepEqual(await calls(), [], 'showing color controls does not switch the actual lamps');
      await capture('color');
      await command('hue', 120, [
        ['light.strip', 'turn_on', { rgbww_color: [0, 255, 0, 0, 0] }],
        ['light.hs', 'turn_on', { hs_color: [120, 100] }],
      ]);
      await command('saturation', 50, [
        ['light.strip', 'turn_on', { rgbww_color: [128, 255, 128, 0, 0] }],
        ['light.hs', 'turn_on', { hs_color: [120, 50] }],
      ]);
      await tap(tab('white'));
      await checkFields('white', ['brightness', 'kelvin']);
      assert.deepEqual(await calls(), [], 'returning to white controls sends no command');
      await command('kelvin', 4500, ['light.strip', 'light.white'].map(id => [id, 'turn_on', { color_temp_kelvin: 4500 }]));
      const online = ['light.strip', 'light.hs', 'light.white', 'light.basic'];
      await page.evaluate(() => { window.fail = 'light.basic'; });
      await command('off', null, online.map(id => [id, 'turn_off', {}]));
      assert.match(await panel.innerText(), /失败 1.*跳过 1/);
      await page.evaluate(() => { window.fail = null; });
      await command('on', null, online.map(id => [id, 'turn_on', {}]));
      await close('lights');
      await open('local', ['brightness', 'kelvin']);
      await command('brightness', 40, []);
      await command('kelvin', 3500, []);
      const local = await page.evaluate(async () => (await import('/js/state.js')).state.devices
        .filter(dev => dev.collectionId === 'local').map(dev => [dev.brightness, dev.kelvin]));
      assert.deepEqual(local, [[40, 3500], [40, 3500]], 'unbound lamps update locally without HA calls');
      await close('local');

      await mode('devices');
      await open('fans', ['speed']);
      await command('speed', 75, [['fan.variable', 'set_percentage', { percentage: 75 }]]);
      await page.evaluate(async () => {
        const { ha } = await import('/js/devices-panel.js');
        const id = 'fan.variable', previous = ha.states.get(id), next = { ...previous, state: 'unavailable' };
        ha.states.set(id, next);
        for (const listener of ha.listeners) listener(id, next, previous);
      });
      await control('speed').waitFor({ state: 'hidden' });
      await command('off', null, [['fan.basic', 'turn_off', {}]]);
      await close('fans');
      await open('blinds', ['position']);
      await command('position', 40, [['cover.sheer', 'set_cover_position', { position: 40 }]]);
      await command('stop', null, [['cover.sheer', 'stop_cover', {}]]);
      await close('blinds');
      await mode('env');
      await open('climate', ['temperature']);
      assert.deepEqual(await control('temperature').evaluate(el => [el.min, el.max, el.step]), ['18', '28', '0.5']);
      await command('temperature', 22.5, [
        ['climate.coarse', 'set_temperature', { temperature: 23 }],
        ['climate.fine', 'set_temperature', { temperature: 22.5 }],
      ]);
      await close('climate');
      await open('sensors', []);
      assert.equal(await panel.locator('[data-command]:visible:enabled').count(), 0, 'sensor groups are read-only');
      const groupBox = await host.boundingBox();
      await close('sensors', false);
      await tap(page.locator('#labels .device-label[data-id="d10"]'));
      await host.locator('#control-panel').waitFor({ state: 'visible' });
      assert.equal(await cluster('sensors').getAttribute('aria-expanded'), 'true', 'member tap keeps the collection expanded');
      assert.equal(await panel.isVisible(), false, 'individual member cards still open independently');
      const memberBox = await host.boundingBox();
      for (const key of ['x', 'y', 'width']) {
        assert.ok(Math.abs(groupBox[key] - memberBox[key]) < 1, 'collection and device cards share the rail: ' + key);
      }
      await tap(page.locator('#panel-close'));
      await host.waitFor({ state: 'hidden' });
      const blank = () => page.evaluate(() => {
        const scene = document.querySelector('#scene');
        for (let y = 125; y < innerHeight - 110; y += 45) {
          for (let x = innerWidth - 112; x > 85; x -= 45) {
            if ([0, 35, 70].every(dx => document.elementFromPoint(x + dx, y) === scene)) return { x, y };
          }
        }
        throw Error('No exposed canvas');
      });
      const tapBlank = async () => {
        const { x, y } = await blank();
        if (touch) await page.touchscreen.tap(x, y);
        else await page.mouse.click(x, y);
        await host.waitFor({ state: 'hidden' });
        assert.equal(await cluster('sensors').getAttribute('aria-expanded'), 'false');
        assert.equal(await page.locator('#labels .device-label.expanded-light:visible').count(), 0);
      };
      await tapBlank();
      await open('sensors', []);
      // Full-width mobile cards can leave no canvas exposed.
      if (width < 520) await close('sensors', false);
      const p = await blank();
      if (touch) {
        const session = await context.newCDPSession(page);
        const send = (type, ...touchPoints) => session.send('Input.dispatchTouchEvent', { type, touchPoints });
        await send('touchStart', p);
        await send('touchMove', { ...p, x: p.x + 35 });
        await send('touchEnd');
        assert.equal(await cluster('sensors').getAttribute('aria-expanded'), 'true', 'one-finger rotation');
        await send('touchStart', p);
        await send('touchStart', p, { ...p, x: p.x + 50 });
        await send('touchMove', p, { ...p, x: p.x + 70 });
        await send('touchEnd');
        await session.detach();
      } else {
        for (const button of ['left', 'right']) {
          await page.mouse.move(p.x, p.y);
          await page.mouse.down({ button });
          await page.mouse.move(p.x + 35, p.y, { steps: 4 });
          await page.mouse.move(p.x, p.y, { steps: 4 });
          await page.mouse.up({ button });
          assert.equal(await cluster('sensors').getAttribute('aria-expanded'), 'true', button + ' drag returning to origin');
        }
        await page.mouse.wheel(0, -80);
        await page.mouse.down();
        await page.mouse.wheel(0, 80);
        await page.mouse.up();
      }
      assert.equal(await cluster('sensors').getAttribute('aria-expanded'), 'true', 'zoom keeps the collection open');
      if (width >= 520) assert.ok(await panel.isVisible(), 'camera navigation keeps the control card open');
      await tapBlank();
      assert.deepEqual(await calls(), []);

      if (!touch) {
        // A hidden sidebar must not prevent canvas labels from opening the rail.
        const handle = page.locator('#room-deck-handle');
        if (await cluster('sensors').getAttribute('aria-expanded') === 'true') await tap(cluster('sensors'));
        await tap(handle);
        await deck.waitFor({ state: 'hidden' });
        await open('sensors', []);
        await tap(page.locator('#labels .device-label[data-id="d10"]'));
        await host.locator('#control-panel').waitFor({ state: 'visible' });
        assert.equal(await panel.isVisible(), false, 'a member replaces an open group card');
        // An expanded cluster intentionally hides every other group's anchor.
        await tap(cluster('sensors'));
        await open('climate', ['temperature']);
        await close('climate');
        assert.equal(await handle.getAttribute('aria-expanded'), 'false', 'closing a card preserves the collapsed deck');
        await tap(handle);
        await mode('lighting');
        const blocked = async mode => {
          await deck.waitFor({ state: 'hidden' });
          await staleCommand.evaluate(el => el.click());
          assert.equal(await panel.isVisible(), false, mode + ' cannot open stale controls');
          assert.equal(await page.evaluate(async () => (await import('/js/devices-panel.js'))
            .controlCollection('lights', 'brightness', 90)), false, mode + ' blocks group commands');
          assert.deepEqual(await calls(), []);
        };
        await page.locator('#btn-edit-toggle').click();
        await blocked('editing');
        await page.locator('#btn-edit-toggle').click();
        await cluster('lights').waitFor({ state: 'visible' });
        await page.locator('#floor-switcher .all-btn').click();
        await blocked('All');
      }
      assert.deepEqual(errors, [], 'no browser errors');
      passed = true;
    });
  }
});
