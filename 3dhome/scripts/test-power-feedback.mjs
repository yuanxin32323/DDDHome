import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';

test('只读电源来源：本层选择、撤销重做、重载、亮灭、单独复制与复制整层', async t => {
  const browser = await chromium.launch({ args: ['--enable-gpu'] });
  t.after(() => browser.close());
  const context = await newSQLiteContext(browser, { viewport: { width: 1440, height: 900 } });
  t.after(() => context.close());
  const floorBounds = { minX: -5, maxX: 5, minZ: -4, maxZ: 4 };
  const plug = { id: 'plug', type: 'switch', name: '电视插座', room: '客厅', x: 1, z: 1, on: true };
  seedSQLite(context, { version: 5, idSeq: 100, activeFloorId: 'ground', floors: [
    { id: 'ground', name: '一楼', floorBounds, furniture: [
      { id: 'tv', type: 'tvOak', x: 0, z: 0 },
      { id: 'fridge', type: 'fridgeWhite', x: 2, z: 1 },
      { id: 'run', type: 'treadmill', x: -2, z: -1, feedbackDeviceId: 'upstairs-plug' },
    ], devices: [plug, { id: 'lamp', type: 'light', name: '灯', x: -1, z: 1 }] },
    { id: 'upper', name: '二楼', floorBounds, devices: [{ ...plug, id: 'upstairs-plug' }] },
  ] });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(15000);
  const ready = () => page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 30000 });
  const select = id => page.evaluate(async id => {
    const { entities } = await import('/js/scene.js');
    (await import('/js/editor.js')).selectEntity(entities.get(id));
  }, id);
  const snapshot = () => page.evaluate(async () => (await import('/js/floors.js')).captureCurrentFloorData());
  const picker = page.locator('#ep-feedback-device');
  const source = async () => (await snapshot()).furniture.find(item => item.id === 'tv').feedbackDeviceId;
  await page.goto('/');
  await ready();
  await page.click('#btn-edit-toggle');
  await select('run');
  assert.match(await picker.locator('option:checked').innerText(), /失效/);
  await select('fridge');
  assert.equal(await picker.inputValue(), '');
  await select('tv');
  await picker.waitFor({ state: 'visible' });
  assert.deepEqual(await picker.evaluate(el => [...el.options].map(o => o.value)), ['', 'plug']);
  assert.equal(await page.locator('#ep-entity').count(), 0);
  await picker.selectOption('plug');
  assert.equal(await source(), 'plug');
  await page.click('#btn-undo');
  assert.equal(await source(), undefined);
  await page.click('#btn-redo');
  assert.equal(await source(), 'plug');
  await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/api/layout') && r.request().method() === 'PUT' && r.ok()),
    page.click('#btn-save'),
  ]);
  await page.reload();
  await ready();
  assert.equal(await source(), 'plug');
  const power = await page.evaluateHandle(async () => {
    const { home } = await import('/js/scene.js');
    return () => home.getObjectByName('appliance-effects')?.children
      .filter(effect => effect.userData.mode === 'power').map(effect => effect.userData.applianceId);
  });
  await page.waitForFunction(read => read()?.includes('tv'), power);
  assert.deepEqual(await page.evaluate(read => read(), power), ['tv'], '未关联或跨层开关不点亮模型');
  const toggle = () => page.evaluate(async () => (await import('/js/devices-panel.js')).toggleDevicePower('plug'));
  assert.equal(await toggle(), true);
  await page.waitForFunction(read => read()?.length === 0, power);
  assert.equal(await toggle(), true);
  await page.waitForFunction(read => read()?.includes('tv'), power);
  await page.click('#btn-edit-toggle');
  await select('tv');
  await page.waitForFunction(read => !read()?.length, power);
  assert.equal(await picker.inputValue(), 'plug');
  await picker.selectOption('');
  assert.equal(await source(), undefined);
  await page.click('#btn-undo');
  assert.equal(await source(), 'plug');
  await page.keyboard.press('Control+d');
  assert.equal(await picker.inputValue(), '');
  const original = await snapshot();
  assert.equal(original.devices.length, 2);
  assert.equal(original.furniture.length, 4);
  assert.deepEqual(original.furniture.filter(item => item.feedbackDeviceId === 'plug').map(item => item.id), ['tv']);
  const parse = floor => page.evaluate(async floor => {
    const { parseLayoutFile } = await import('/js/layout-transfer.js');
    return parseLayoutFile(JSON.stringify({ version: 5, floors: [{ ...floor, id: 'ground' }] }));
  }, floor);
  assert.equal((await parse(original)).floors[0].furniture.find(item => item.id === 'tv').feedbackDeviceId, 'plug');
  await assert.rejects(parse({ furniture: [{ id: 'bad-tv', type: 'tv', x: 0, z: 0, feedbackDeviceId: 42 }] }), /电源指示/);
  await page.click('#editor-floor-menu summary');
  await page.click('#btn-copy-floor');
  const copy = await snapshot();
  const switchId = copy.devices.find(d => d.type === 'switch').id;
  assert.notEqual(switchId, 'plug');
  assert.deepEqual(copy.furniture.filter(item => item.feedbackDeviceId).map(item => item.feedbackDeviceId), [switchId]);
  assert.ok(copy.furniture.every(item => !item.entityId));
  assert.deepEqual(errors, []);
});
