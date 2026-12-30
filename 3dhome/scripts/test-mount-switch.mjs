import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';

const ceiling = 'ceiling-light-white', table = 'table-lamp-white';
const gas = 'gas-water-heater-white', electric = 'electric-water-heater-white';
const devices = [
  { id: 'lamp', name: '阅读灯', type: 'light', modelId: ceiling, x: -2, y: 2.35, z: 0, entityId: 'switch.reading' },
  { id: 'gas', name: '燃气热水器', type: 'switch', modelId: gas, x: -1, y: 1.6, z: 0, entityId: 'water_heater.gas' },
  { id: 'electric', name: '电热水器', type: 'switch', modelId: electric, x: 0, y: 1.75, z: 0, entityId: 'input_boolean.tank' },
  { id: 'scaled', name: '放大', type: 'switch', modelId: gas, x: 1, y: 1.4, z: 0, scale: { x: 1, y: 1.8, z: 1 } },
  { id: 'fine', name: '自定义缩放', type: 'switch', modelId: gas, x: 2, y: 1.6, z: 0, scale: { x: 1, y: 1.05, z: 1 } },
];

test('灯具与热水器换型：默认安装面、自定义高度、精确边界与重载', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const [width, height, hasTouch] of [[1440, 900, false], [1024, 768, true]]) {
    await t.test(width + '×' + height, async t => {
      const context = await newSQLiteContext(browser, { viewport: { width, height }, hasTouch, reducedMotion: 'reduce' });
      t.after(() => context.close());
      seedSQLite(context, { version: 5, activeFloorId: 'mount', floors: [{
        id: 'mount', name: '样板间', floorHeight: 2.4, devices,
        floorBounds: { minX: -4, maxX: 4, minZ: -3, maxZ: 3 },
      }] });
      const page = await context.newPage(), errors = [], calls = [];
      page.on('pageerror', error => errors.push(error.message));
      page.setDefaultTimeout(12000);
      await page.exposeFunction('mockService', (...args) => { calls.push(args); });
      const press = selector => hasTouch ? page.tap(selector) : page.click(selector);
      const edit = async () => {
        await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 30000 });
        await page.evaluate(async () => {
          const { state } = await import('/js/state.js');
          const { getDeviceModel } = await import('/js/device-models.js');
          const { openPanel, ha } = await import('/js/devices-panel.js');
          window.qa = { state, getDeviceModel, openPanel };
          ha.ready = true; ha.status = 'connected'; ha.callService = window.mockService;
          for (const { entityId } of state.devices) if (entityId) {
            ha.states.set(entityId, { entity_id: entityId, state: 'off', attributes: {} });
          }
          for (const listener of ha.listeners) listener(null, null, null, { full: true });
        });
        await press('#btn-edit-toggle');
      };
      const open = id => page.evaluate(id => qa.openPanel(id), id);
      const change = modelId => page.selectOption('#device-model', modelId);
      const setHeight = async value => {
        await page.fill('#dev-y', String(value));
        await page.press('#dev-y', 'Tab');
      };
      const check = async (id, model, y, entityId = devices.find(d => d.id === id).entityId ?? null) => {
        const actual = await page.evaluate(id => {
          const item = qa.state.devices.find(d => d.id === id), root = qa.getDeviceModel(id);
          const input = document.querySelector('#dev-y');
          return [item.modelId, item.y, item.entityId ?? null, root.userData.modelId, root.position.y,
            document.querySelector('#device-model').value, input.valueAsNumber, input.validity.valid];
        }, id);
        assert.deepEqual(actual, [model, y, entityId, model, y, model, y, true], id);
      };
      await page.goto('/');
      await edit();
      await open('lamp');
      await check('lamp', ceiling, 2.35);
      await change(table);
      await check('lamp', table, .75);
      await press('#btn-undo');
      await check('lamp', ceiling, 2.35);
      await press('#btn-redo');
      await check('lamp', table, .75);
      await change(ceiling);
      await check('lamp', ceiling, 2.35);
      await change(table);
      await setHeight(.751);
      await change(ceiling);
      await check('lamp', ceiling, .751);
      await change(table);
      await check('lamp', table, .751);

      await open('gas');
      await check('gas', gas, 1.6);
      for (const other of ['smart-plug-white', 'bath-heater-white', '']) {
        await change(other);
        await check('gas', gas, 1.6);
      }
      await page.locator('#toast-container .toast-warn').filter({ hasText: '请先解除绑定' }).waitFor();
      await press('#entity-select-picker-button');
      await press('.entity-picker-dialog [data-action=unbind]');
      await change('smart-plug-white');
      await check('gas', 'smart-plug-white', .3, null);
      await press('#btn-undo');
      await check('gas', gas, 1.6, null);
      await press('#btn-undo');
      await check('gas', gas, 1.6);
      await change(electric);
      await check('gas', electric, 1.75);
      await change(gas);
      await check('gas', gas, 1.6);
      // Both heaters measure from their bottom edge: gas is .55 tall, so in a
      // 2.4 m room its installation height range is 0～1.85 m.
      await setHeight(1.851);
      assert.match(await page.innerText('#dev-y-error'), /0～1\.85 米/);
      await press('#dev-y-error button');
      await check('gas', gas, 1.6);
      await setHeight(0);
      await check('gas', gas, 0);
      await setHeight(1.85);
      await check('gas', gas, 1.85);
      await press('#btn-undo');
      await check('gas', gas, 0);
      await press('#btn-redo');
      await check('gas', gas, 1.85);
      // The flat tank is .43 tall, so the gas upper bound stays in range.
      await change(electric);
      await check('gas', electric, 1.85);
      await change(gas);
      await check('gas', gas, 1.85);

      await open('electric');
      await check('electric', electric, 1.75);
      await change('smart-plug-white');
      await check('electric', 'smart-plug-white', .3);
      await change(electric);
      await check('electric', electric, 1.75);
      // The flat tank tops out at .43, so in a 2.4 m room the range is 0～1.97 m.
      await setHeight(1.971);
      assert.match(await page.innerText('#dev-y-error'), /0～1\.97 米/);
      await setHeight(0);
      await check('electric', electric, 0);
      await setHeight(1.97);
      await check('electric', electric, 1.97);
      // Gas is taller, so a 1.9 m flat-tank height lies outside gas' range and
      // switching models must be refused rather than silently clamped.
      await setHeight(1.9);
      await change(gas);
      assert.match(await page.innerText('#device-model-error'), /超出本层高度范围/);
      await press('#device-model-error button');
      await check('electric', electric, 1.9);

      await open('scaled');
      // .55 * 1.8 = .99, so the ceiling leaves exactly 1.41 m of clearance.
      await setHeight(0);
      await check('scaled', gas, 0);
      await setHeight(1.41);
      await check('scaled', gas, 1.41);
      await open('fine');
      await check('fine', gas, 1.6);
      // .55 * 1.05 = .5775, so the ceiling leaves 1.8225 m of clearance.
      await setHeight(1.8225);
      await check('fine', gas, 1.8225);

      await Promise.all([
        page.waitForResponse(r => r.url().endsWith('/api/layout') && r.request().method() === 'PUT' && r.ok()),
        press('#btn-save'),
      ]);
      await page.reload();
      await edit();
      for (const [id, model, y] of [['lamp', table, .751], ['gas', gas, 1.85], ['electric', electric, 1.9],
        ['scaled', gas, 1.41], ['fine', gas, 1.8225]]) {
        await open(id);
        await check(id, model, y);
      }
      assert.deepEqual(calls, []);
      assert.deepEqual(errors, []);
    });
  }
});
