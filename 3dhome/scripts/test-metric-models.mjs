/** Metric device models end to end: catalog, cards, labels and persistence. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { testApplication } from './server-test-helpers.mjs';

// Fixture entities mirror the shapes real integrations publish. No tokens.
const states = new Map([
  ['sensor.state_grid_5100999389168_balance', { state: '460.71', attributes: { unit_of_measurement: 'CNY', friendly_name: '电费余额' } }],
  ['sensor.state_grid_5100999389168_esti_amt', { state: '353.4', attributes: { unit_of_measurement: 'CNY' } }],
  ['sensor.state_grid_5100999389168_month_ele_num', { state: '608.74', attributes: { unit_of_measurement: 'kWh' } }],
  ['sensor.state_grid_5100999389168_year_ele_cost', { state: '4139.85', attributes: { unit_of_measurement: 'CNY' } }],
  ['sensor.state_grid_5100999389168_year_ele_num', { state: '7917.74', attributes: { unit_of_measurement: 'kWh' } }],
  ['sensor.cdgas_detail', { state: '498.03', attributes: {
    unit_of_measurement: 'CNY', friendly_name: '燃气费', arrears_amount: 0,
    records: [
      { month: '2026-11', usage: 24.5, usage_unit: 'm³', amount: 76.13, status: 'paid' },
      { month: '2026-12', usage: 18, usage_unit: 'm³', amount: 55.9, status: 'unpaid' },
    ],
    summary: { total_amount: 793.06, total_count: 24, unpaid_amount: 55.9, unpaid_count: 1 },
    tier_pricing: [{ name: '一档', range: '0-500 m³', price: 2.98 }],
  } }],
  ['sensor.cgllc_cgs2_5e74_co2_density', { state: '462', attributes: { device_class: 'carbon_dioxide', unit_of_measurement: 'ppm' } }],
  ['sensor.cgllc_cgs2_5e74_pm25_density', { state: '11.0', attributes: { device_class: 'pm25', unit_of_measurement: 'μg/m³' } }],
  ['sensor.cgllc_cgs2_5e74_pm10_density', { state: '12', attributes: { device_class: 'pm10', unit_of_measurement: 'μg/m³' } }],
  ['sensor.cgllc_cgs2_5e74_tvoc_density', { state: '24.0', attributes: {} }],
  ['sensor.cgllc_cgs2_5e74_temperature', { state: '19.8', attributes: { unit_of_measurement: '°C' } }],
  ['sensor.cgllc_cgs2_5e74_relative_humidity', { state: '39', attributes: { unit_of_measurement: '%' } }],
  ['sensor.cgllc_cgs2_5e74_noise_decibel', { state: '36', attributes: { unit_of_measurement: 'dB' } }],
  ['sensor.cgllc_cgs2_5e74_battery_level', { state: '100', attributes: { device_class: 'battery', unit_of_measurement: '%' } }],
  ['sensor.lumi_cn_708446634_mcn02_gas_concentration_p_2_2', { state: '2', attributes: { unit_of_measurement: '%LEL', friendly_name: '厨房天然气传感器' } }],
  ['binary_sensor.gas_alarm', { state: 'off', attributes: { device_class: 'gas', friendly_name: '燃气报警器状态' } }],
  ['binary_sensor.lumi_cn_blt_3_1hu5ovdrock00_bmcn01_submersion_state_p_2_1', { state: 'off', attributes: { device_class: 'moisture', friendly_name: '水浸传感器' } }],
  ['sensor.miaomiaoce_t9_temperature', { state: '19.8', attributes: { unit_of_measurement: '°C' } }],
  ['sensor.miaomiaoce_t9_humidity', { state: '39', attributes: { unit_of_measurement: '%' } }],
  ['sensor.miaomiaoce_t9_battery', { state: '87', attributes: { unit_of_measurement: '%', device_class: 'battery' } }],
  ['sensor.bedroom_temp', { state: '23.6', attributes: { unit_of_measurement: '°C', device_class: 'temperature', friendly_name: '卧室温度' } }],
  ['camera.chuangmi_026c02_7830_camera_control', { state: 'idle', attributes: { friendly_name: 'Mi 360° Camera (1080p) 摄像机控制' } }],
  ['camera.madv_dle3jz_280d_video_doorbell', { state: 'idle', attributes: { friendly_name: '智能门铃 可视门铃' } }],
  ['sensor.jing_shui_ji_out_tds', { state: '90', attributes: { unit_of_measurement: 'ppm' } }],
  ['sensor.jing_shui_ji_in_tds', { state: '106', attributes: { unit_of_measurement: 'ppm' } }],
  ['sensor.jing_shui_ji_water_consumption', { state: '4203', attributes: { unit_of_measurement: 'L' } }],
  ['sensor.jing_shui_ji_filter1_life_level', { state: '97', attributes: { unit_of_measurement: '%' } }],
  ['sensor.jing_shui_ji_filter2_life_level', { state: '17', attributes: { unit_of_measurement: '%' } }],
  ['binary_sensor.jing_shui_ji_filter_alarm', { state: 'off', attributes: { device_class: 'problem' } }],
  ['switch.jing_shui_ji_power', { state: 'on', attributes: {} }],
  ['switch.jing_shui_ji_filter_wash', { state: 'off', attributes: {} }],
  ['binary_sensor.jing_shui_ji_out_water', { state: 'off', attributes: {} }],
  // Real HA fans: supported_features 53 = speed(1) + direction(4) + off(16) + on(32).
  ['fan.living_purifier', { state: 'on', attributes: {
    supported_features: 53, percentage: 40, percentage_step: 25, direction: 'forward',
    friendly_name: '客厅空气净化器主控',
  } }],
  // Exhaust / fresh-air fan without direction or preset capabilities.
  ['fan.bath_fresh_air', { state: 'off', attributes: { supported_features: 49, percentage: 0, friendly_name: '卫生间新风机' } }],
  ['sensor.ap_filter1', { state: '88', attributes: { unit_of_measurement: '%', friendly_name: '初效滤网寿命' } }],
  ['sensor.ap_filter2', { state: '16', attributes: { unit_of_measurement: '%', friendly_name: 'HEPA滤网寿命' } }],
  ['sensor.ap_filter3', { state: '7', attributes: { unit_of_measurement: '%', friendly_name: '活性炭滤网寿命' } }],
  ['sensor.ef_filter1', { state: '64', attributes: { unit_of_measurement: '%', friendly_name: '新风滤网寿命' } }],
]);

const devices = [
  { id: 'bill', name: '电费', type: 'sensor', modelId: 'electricity-meter-white', x: -3, z: -1,
    metricBindings: {
      balance: 'sensor.state_grid_5100999389168_balance',
      monthCost: 'sensor.state_grid_5100999389168_esti_amt',
      monthUsage: 'sensor.state_grid_5100999389168_month_ele_num',
      yearCost: 'sensor.state_grid_5100999389168_year_ele_cost',
      yearUsage: 'sensor.state_grid_5100999389168_year_ele_num',
    },
    entityId: 'sensor.state_grid_5100999389168_balance' },
  { id: 'gas', name: '燃气费', type: 'sensor', modelId: 'gas-meter-white', x: 0, z: -1,
    metricBindings: { main: 'sensor.cdgas_detail' }, entityId: 'sensor.cdgas_detail' },
  { id: 'air', name: '空气质量', type: 'sensor', modelId: 'air-quality-monitor-white', x: 3, z: -1,
    metricBindings: {
      co2: 'sensor.cgllc_cgs2_5e74_co2_density', pm25: 'sensor.cgllc_cgs2_5e74_pm25_density',
      pm10: 'sensor.cgllc_cgs2_5e74_pm10_density', tvoc: 'sensor.cgllc_cgs2_5e74_tvoc_density',
      temperature: 'sensor.cgllc_cgs2_5e74_temperature', humidity: 'sensor.cgllc_cgs2_5e74_relative_humidity',
      noise: 'sensor.cgllc_cgs2_5e74_noise_decibel', battery: 'sensor.cgllc_cgs2_5e74_battery_level',
    },
    entityId: 'sensor.cgllc_cgs2_5e74_co2_density' },
  { id: 'gassafe', name: '燃气安全', type: 'sensor', modelId: 'gas-safety-sensor-white', x: -3, z: 1,
    metricBindings: {
      concentration: 'sensor.lumi_cn_708446634_mcn02_gas_concentration_p_2_2', status: 'binary_sensor.gas_alarm',
    },
    entityId: 'sensor.lumi_cn_708446634_mcn02_gas_concentration_p_2_2' },
  { id: 'leak', name: '水浸传感器', type: 'binary_sensor', modelId: 'water-leak-sensor-white', x: 0, z: 1,
    entityId: 'binary_sensor.lumi_cn_blt_3_1hu5ovdrock00_bmcn01_submersion_state_p_2_1' },
  { id: 'climate', name: '温湿度一体', type: 'sensor', modelId: 'climate-sensor-white', x: 3, z: 1,
    metricBindings: {
      temperature: 'sensor.miaomiaoce_t9_temperature', humidity: 'sensor.miaomiaoce_t9_humidity',
      battery: 'sensor.miaomiaoce_t9_battery',
    },
    entityId: 'sensor.miaomiaoce_t9_temperature' },
  { id: 'temp', name: '卧室温度', type: 'sensor', modelId: 'temperature-sensor-white', x: -3, z: 3,
    entityId: 'sensor.bedroom_temp' },
  { id: 'cam', name: '摄像机', type: 'camera', modelId: 'camera-white', x: -1, z: 3,
    entityId: 'camera.chuangmi_026c02_7830_camera_control' },
  { id: 'doorbell', name: '智能门铃 可视门铃', type: 'camera', modelId: 'camera-white', x: 1, z: 3,
    entityId: 'camera.madv_dle3jz_280d_video_doorbell' },
  { id: 'purifier', name: '净水器', type: 'switch', modelId: 'water-purifier-white', x: 3, z: 3,
    metricBindings: {
      outTds: 'sensor.jing_shui_ji_out_tds', inTds: 'sensor.jing_shui_ji_in_tds',
      consumption: 'sensor.jing_shui_ji_water_consumption',
      filter1: 'sensor.jing_shui_ji_filter1_life_level', filter2: 'sensor.jing_shui_ji_filter2_life_level',
      alarm: 'binary_sensor.jing_shui_ji_filter_alarm', power: 'switch.jing_shui_ji_power',
      wash: 'switch.jing_shui_ji_filter_wash', outWater: 'binary_sensor.jing_shui_ji_out_water',
    },
    entityId: 'switch.jing_shui_ji_power' },
  { id: 'purifierFan', name: '空气净化器', type: 'fan', modelId: 'air-purifier-white', x: -2, z: 5,
    entityId: 'fan.living_purifier',
    metricBindings: { filter1: 'sensor.ap_filter1', filter2: 'sensor.ap_filter2', filter3: 'sensor.ap_filter3' } },
  { id: 'exhaustFan', name: '新风机', type: 'fan', modelId: 'exhaust-fan-white', x: 1, z: 5,
    entityId: 'fan.bath_fresh_air', metricBindings: { filter1: 'sensor.ef_filter1' } },
  { id: 'custom', name: '自定义水质', type: 'sensor', modelId: null, x: -4.5, z: 5 },
];

async function seed(page) {
  await page.evaluate(async ({ devices }) => {
    const { ha } = await import('/js/devices-panel.js');
    const { applyLayout } = await import('/js/floors.js');
    window.cardCalls = [];
    ha.callService = async (domain, service, data, target) => {
      window.cardCalls.push({ service: domain + '.' + service, entity: target.entity_id, data });
    };
    for (const [entityId, entity] of Object.entries(window.__states)) {
      ha.states.set(entityId, { entity_id: entityId, ...entity });
    }
    ha.ready = true;
    ha._setStatus('connected');
    applyLayout({ version: 5, idSeq: 100, activeFloorId: 'demo', floors: [{
      id: 'demo', name: '计量层', walls: [], doors: [], windows: [], zones: [], deviceCollections: [],
      floorBounds: { minX: -6, maxX: 6, minZ: -4, maxZ: 6 },
      devices: devices.map(device => ({ ...device, room: '厨房', y: device.id === 'leak' ? 0 : 1.5, rotY: 0,
        scale: { x: 1, y: 1, z: 1 }, label: { visible: true, showName: true, showState: true, offsetY: .3 } })),
      furniture: [],
    }] });
  }, { devices });
}

test('metric and camera models render cards, labels and persist through export', async t => {
  const app = await testApplication(t);
  app.store.savePreferences({ guided: true });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  t.after(() => page.close());
  // Resolve the sample bill in the same month regardless of the host or browser time zone.
  await page.clock.setFixedTime('2026-12-15T12:00:00Z');
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.routeWebSocket(/.*/, ws => ws.close());
  await page.route('**/*', route => new URL(route.request().url()).origin === app.base ? route.continue() : route.abort());
  await page.route('**/api/camera_proxy/**', route => route.fulfill({ contentType: 'image/png',
    body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64') }));
  const flat = {};
  for (const [id, entity] of states) flat[id] = entity;
  await page.addInitScript(states => { window.__states = states; }, flat);
  await page.goto(app.base);
  await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 30000 });
  await seed(page);
  page.setDefaultTimeout(8000);

  const labelOf = id => page.locator(`.device-label[data-id="${id}"]`).textContent();
  const openMode = async mode => page.locator(`#mode-tabs [data-mode="${mode}"]`).click();
  await openMode('env');
  await page.waitForFunction(() => document.querySelectorAll('.device-label').length > 0);
  assert.match(await labelOf('bill'), /¥460\.71/);
  assert.match(await labelOf('gas'), /¥55\.9/);
  assert.match(await labelOf('air'), /462 ppm · 优/);
  assert.match(await labelOf('gassafe'), /2 %LEL/);
  assert.match(await labelOf('climate'), /19\.8 °C/);
  // Dedicated 温湿度 sensor model shows the combined glyph even for a pure temperature binding.
  await page.waitForFunction(() => !!document.querySelector('.device-label[data-id="temp"] .face-icon path'));
  assert.equal(await page.evaluate(async () => {
    const { glyphs } = await import('/js/glyph-paths.js');
    const path = document.querySelector('.device-label[data-id="temp"] .face-icon path')?.getAttribute('d');
    return path === glyphs.sensor && glyphs.sensor.includes('M17.5');
  }), true, 'temperature-sensor label uses the 温湿度 combo icon');
  await openMode('security');
  assert.match(await labelOf('cam'), /待机/);
  await openMode('env');

  const dialog = page.locator('#device-card-dialog');
  const control = dialog.locator('#control-panel');
  const openCard = async id => {
    await page.evaluate(async id => {
      const { openPanel } = await import('/js/devices-panel.js');
      openPanel(id);
    }, id);
    await dialog.locator('#panel-dock.device-card-open').waitFor();
    return dialog;
  };
  const closeCard = async () => {
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
  };
  const publishEntity = (id, state, attributes) => page.evaluate(async ([id, state, attributes]) => {
    const { ha } = await import('/js/devices-panel.js');
    const event = { entity_id: id, state, attributes };
    ha.states.set(id, event);
    for (const listener of ha.listeners) listener(id, event);
  }, [id, state, attributes]);
  const command = async (action, service, entity, data) => {
    const count = await page.evaluate(() => window.cardCalls.length);
    await action();
    await page.waitForFunction(n => window.cardCalls.length > n, count);
    const calls = await page.evaluate(() => window.cardCalls);
    assert.deepEqual(calls.slice(count), [{ service, entity, ...(data !== undefined ? { data } : {}) }].map(item =>
      data === undefined ? { service: item.service, entity: item.entity, data: {} } : item));
  };

  // 1. Electricity: hero + visible tiles + visible comparisons, no collapsed-only readings.
  await openCard('bill');
  assert.equal(await control.locator('.card-metric strong').innerText(), '¥460.71');
  assert.equal(await control.locator('.card-metric span').innerText(), '账户余额');
  assert.deepEqual(await control.locator('.card-metric-tile .card-metric-tile-label').allInnerTexts(),
    ['本月电费', '当月用电', '年度电费', '年度用电']);
  assert.equal(await control.locator('.card-metric-tile[data-metric-key="monthCost"] strong').innerText(), '¥353.4');
  assert.deepEqual(await control.locator('.card-comparison h4').allInnerTexts(), ['电费金额对比', '用电量对比']);
  assert.ok(await control.locator('.card-comparison[data-comparison-key="cost"]').isVisible());
  assert.equal(await control.locator('.card-extra').isVisible(), false, 'bill readings are all directly visible');
  assert.equal(await control.locator('#sensor-row').isVisible(), false, 'legacy single-value footer is hidden on metric cards');

  // 2. Gas: bill tiles, visible summary rows, visible ledger table and tier lines.
  await openCard('gas');
  assert.match(await control.locator('.card-metric strong').innerText(), /¥55\.9/);
  assert.deepEqual(await control.locator('.card-metric-tile .card-metric-tile-label').allInnerTexts(), ['本月用气量', '当前金额']);
  assert.match(await control.locator('.card-metric-meta').innerText(), /未缴账单/);
  assert.match(await control.locator('.card-metric-meta').innerText(), /1 期/);
  assert.ok(await control.locator('.card-meter-history').isVisible());
  assert.match(await control.locator('.card-meter-history').innerText(), /历史账单/);
  assert.match(await control.locator('.card-meter-history').innerText(), /未缴/);
  assert.match(await control.locator('.card-meter-tiers').innerText(), /一档/);
  assert.equal(await control.locator('.card-extra').isVisible(), false);

  // 3. Air quality: tiles, colored threshold scales, secondary meta all visible without expanding.
  await openCard('air');
  assert.equal(await control.locator('.card-meter-grade').innerText(), '空气质量 优');
  assert.deepEqual(await control.locator('.card-metric-tile strong').allInnerTexts(), ['462', '11', '12', '24']);
  assert.equal(await control.locator('.card-scale-meter').count(), 2);
  assert.equal(await control.locator('[data-meter-key="co2"] .card-scale-band').count(), 4);
  assert.equal(await control.locator('[data-meter-key="co2"] .card-scale-bar').getAttribute('aria-valuenow'), '462');
  assert.match(await control.locator('[data-meter-key="co2"] .card-scale-caption').innerText(), /差 >2000 ppm/);
  assert.ok(await control.locator('[data-meter-key="pm25"] .card-scale-marker').isVisible());
  assert.ok(await control.locator('.card-metric-meta').isVisible());
  assert.match(await control.locator('.card-metric-meta').innerText(), /19\.8 °C/);
  assert.match(await control.locator('.card-metric-meta').innerText(), /100 %/);

  // 4. Climate combo: two metric tiles + humidity comfort band + battery row.
  await openCard('climate');
  assert.equal(await control.locator('.card-metric strong').innerText(), '19.8 °C');
  assert.deepEqual(await control.locator('.card-metric-tile .card-metric-tile-label').allInnerTexts(), ['温度', '湿度']);
  assert.deepEqual(await control.locator('.card-metric-tile strong').allInnerTexts(), ['19.8', '39']);
  assert.match(await control.locator('[data-meter-key="humidity-comfort"]').innerText(), /偏干/);
  assert.match(await control.locator('[data-meter-key="humidity-comfort"]').innerText(), /40–60%/);
  assert.match(await control.locator('.card-metric-meta').innerText(), /87 %/);

  await openCard('gassafe');
  assert.equal(await control.locator('.card-meter-grade').innerText(), '燃气安全 正常');
  const gasStatus = control.locator('.card-metric-tile[data-metric-key="status"]');
  assert.ok(await gasStatus.isVisible());
  assert.match(await gasStatus.innerText(), /未报警/);
  const gasLevel = 'sensor.lumi_cn_708446634_mcn02_gas_concentration_p_2_2';
  await publishEntity(gasLevel, '0', states.get(gasLevel).attributes);
  await publishEntity('binary_sensor.gas_alarm', 'on', { device_class: 'gas' });
  assert.equal(await control.locator('.card-meter-grade').innerText(), '燃气安全 警报');
  assert.match(await gasStatus.innerText(), /警报/);
  assert.match(await labelOf('gassafe'), /0 %LEL · 警报/);
  await publishEntity('binary_sensor.gas_alarm', 'off', { device_class: 'gas' });
  await publishEntity(gasLevel, '0', { unit_of_measurement: 'unknown' });
  assert.equal(await control.locator('.card-meter-grade').innerText(), '燃气安全 未知');
  await publishEntity(gasLevel, '2', states.get(gasLevel).attributes);

  await openCard('leak');
  assert.equal(await control.locator('.card-metric strong').innerText(), '未检测到水');
  assert.ok(await control.locator('#sensor-row').isVisible(), 'ordinary sensors keep their classic sensor row');

  await openCard('temp');
  assert.equal(await control.locator('.card-metric strong').innerText(), '23.6');

  await openCard('cam');
  assert.equal(await control.locator('.card-metric strong').innerText(), '待机');
  assert.equal(await control.locator('.card-camera-placeholder span').innerText(), '摄像头暂无快照');
  assert.match(await control.locator('.card-camera-feed figcaption').innerText(), /摄像头 · 待机/);
  assert.equal(await control.locator('.card-metric-body').isVisible(), false, 'camera hides metric sections');

  await openCard('doorbell');
  assert.equal(await dialog.locator('#control-panel h3').first().innerText(), '可视门铃');
  assert.match(await dialog.locator('#control-panel .card-camera-feed figcaption').innerText(), /可视门铃/);

  // 5. Water purifier: filter life bars, visible TDS/meta, visible wash switch.
  await openCard('purifier');
  assert.equal(await control.locator('.card-metric strong').innerText(), '90 ppm');
  assert.equal(await control.locator('.card-meter-grade').innerText(), '净水 注意');
  assert.deepEqual(await control.locator('.card-filter-item .card-filter-head > span').allInnerTexts(),
    ['滤芯 1', '滤芯 2']);
  assert.equal(await control.locator('.card-filter-item[data-filter-key="filter2"]').getAttribute('data-level'), 'caution');
  assert.equal(await control.locator('.card-filter-item[data-filter-key="filter2"] [role="meter"]').getAttribute('aria-valuenow'), '17');
  assert.ok(await control.locator('.card-metric-tile[data-metric-key="inTds"]').isVisible());
  assert.match(await control.locator('.card-metric-meta').innerText(), /总耗水量/);
  assert.match(await control.locator('.card-metric-meta').innerText(), /出水状态/);
  assert.ok(!/热罐温度|出热水|加热/.test(await control.locator('.card-metric-body').innerText()));
  const wash = control.locator('[data-metric-control="wash"]');
  assert.ok(await wash.isVisible(), 'wash control is visible without expanding details');
  await command(() => wash.click(), 'switch.turn_on', 'switch.jing_shui_ji_filter_wash', {});

  // 6. Air purifier fan: real fan power + speed services, filter 1-3 bars and event isolation.
  await openCard('purifierFan');
  assert.equal(await control.getAttribute('data-card-kind'), 'air-purifier');
  assert.equal(await control.locator('.card-metric strong').innerText(), '40%');
  assert.equal(await control.locator('#entity-select').evaluate(select => !select.closest('.field').hidden), false,
    'fan binding picker stays hidden in preview');
  assert.deepEqual(await control.locator('.card-filter-item .card-filter-head > span').allInnerTexts(),
    ['滤芯 1', '滤芯 2', '滤芯 3']);
  assert.equal(await control.locator('.card-filter-item[data-filter-key="filter3"]').getAttribute('data-level'), 'alarm');
  assert.match(await control.locator('.card-meter-grade').innerText(), /滤芯 更换/);
  await command(() => control.locator('#power-row .switch').click(), 'fan.turn_off', 'fan.living_purifier', {});
  // Restore fan on in HA cache and card state.
  await publishEntity('fan.living_purifier', 'on', states.get('fan.living_purifier').attributes);
  await command(() => control.locator('#brightness').press('End'), 'fan.set_percentage', 'fan.living_purifier', { percentage: 100 });

  // A debounced fan speed write (input only, 200ms window) must survive a filter update.
  const beforeDebounce = await page.evaluate(() => {
    const input = document.getElementById('brightness');
    input.value = '75';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return window.cardCalls.length;
  });
  assert.equal(await page.evaluate(() => window.cardCalls.length), beforeDebounce, 'input alone stays debounced');
  await publishEntity('sensor.ap_filter1', '55', { unit_of_measurement: '%', friendly_name: '初效滤网寿命（改名）' });
  await page.waitForFunction(n => window.cardCalls.length > n, beforeDebounce);
  assert.deepEqual((await page.evaluate(() => window.cardCalls)).slice(beforeDebounce), [
    { service: 'fan.set_percentage', entity: 'fan.living_purifier', data: { percentage: 75 } },
  ], 'debounced fan write is not cancelled by a filter event');
  await control.locator('.card-filter-item[data-filter-key="filter1"] strong').filter({ hasText: '55' }).waitFor();
  assert.equal(await control.locator('.card-filter-item[data-filter-key="filter1"] strong').innerText(), '55 %');
  assert.equal(await page.evaluate(async () => {
    const { state } = await import('/js/state.js');
    const dev = state.devices.find(item => item.id === 'purifierFan');
    return dev.name;
  }), '客厅空气净化器主控', 'filter friendly_name never overwrites fan name');
  await publishEntity('fan.living_purifier', 'on', { ...states.get('fan.living_purifier').attributes, percentage: 100 });
  assert.equal(await control.locator('.card-metric strong').innerText(), '100%', 'fan hero still shows fan speed');

  // Fan direction select lives in extended attributes and is not wiped by metric sections.
  await control.locator('.card-extra summary').click();
  const direction = control.locator('[data-card-field="direction"]');
  assert.ok(await direction.isVisible(), 'fan direction field survives metric card rendering');
  await command(() => direction.selectOption('reverse'), 'fan.set_direction', 'fan.living_purifier', { direction: 'reverse' });
  await closeCard();

  // 7. Exhaust / fresh-air model: fan power + single bound filter, no invented climate capabilities.
  await openCard('exhaustFan');
  assert.equal(await control.getAttribute('data-card-kind'), 'exhaust-fan');
  assert.equal(await control.locator('.card-filter-item').count(), 1);
  assert.match(await control.locator('.card-filter-item[data-filter-key="filter1"]').innerText(), /64 %/);
  assert.equal(await control.locator('#device-climate-controls select:visible').count(), 0);
  await publishEntity('fan.bath_fresh_air', 'off', { supported_features: 48, percentage: 0, friendly_name: '卫生间新风机' });
  assert.equal(await control.locator('#brightness-row').isVisible(), false, 'fan without speed capability hides speed rail');
  assert.ok(await control.locator('.card-filter-item[data-filter-key="filter1"]').isVisible());
  await closeCard();

  // Camera snapshot flow.
  await page.evaluate(async () => {
    const { ha } = await import('/js/devices-panel.js');
    const entity = { entity_id: 'camera.chuangmi_026c02_7830_camera_control', state: 'streaming',
      attributes: { friendly_name: 'Mi 360° Camera (1080p) 摄像机控制', entity_picture: '/api/camera_proxy/camera.chuangmi_026c02_7830_camera_control?token=signed' } };
    ha.states.set(entity.entity_id, entity);
    for (const listener of ha.listeners) listener(entity.entity_id, entity);
  });
  await openCard('cam');
  assert.equal(await control.locator('.card-metric strong').innerText(), '直播中');
  assert.ok(await control.locator('.card-camera-feed img').isVisible());
  await control.locator('.card-camera-feed img').evaluate(img => img.dispatchEvent(new Event('error')));
  assert.equal(await control.locator('.card-camera-placeholder span').innerText(), '快照加载失败');
  await closeCard();

  // Narrow-screen preview layout: no horizontal overflow and visible sections.
  for (const viewport of [{ width: 390, height: 844 }, { width: 360, height: 740 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(viewport);
    for (const id of ['bill', 'gas', 'air', 'climate', 'purifier', 'purifierFan', 'exhaustFan']) {
      await openCard(id);
      const geometry = await control.evaluate(panel => {
        const card = panel.getBoundingClientRect();
        const body = panel.querySelector('.card-metric-body');
        return { cardLeft: card.left, cardRight: card.right, cardWidth: card.width,
          panelFits: panel.scrollWidth <= panel.clientWidth + 1,
          bodyFits: !body || body.scrollWidth <= body.clientWidth + 1,
          bodyVisible: !body || !body.hidden && body.getBoundingClientRect().height > 0,
          childOverflow: body ? [...body.querySelectorAll('.card-metric-tile, .card-scale-meter, .card-filter-item, .card-comparison, .card-meter-row')]
            .some(el => el.getBoundingClientRect().right > card.right + 1) : false };
      });
      assert.ok(geometry.cardLeft >= -1 && geometry.cardRight <= viewport.width + 1,
        `${id} card fits ${viewport.width}px: ${JSON.stringify(geometry)}`);
      assert.ok(geometry.panelFits && geometry.bodyFits && geometry.bodyVisible && !geometry.childOverflow,
        `${id} metric sections fit ${viewport.width}px without overflow: ${JSON.stringify(geometry)}`);
      await closeCard();
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  // Edit mode: auxiliary fan keeps classic fan binding and exposes 滤芯 1-3 pickers.
  await page.locator('#btn-edit-toggle').click();
  await page.waitForFunction(() => document.body.classList.contains('edit-mode'));
  await page.evaluate(async () => {
    const { openPanel } = await import('/js/devices-panel.js');
    openPanel('purifierFan');
  });
  await page.locator('.device-metric-fields').waitFor({ state: 'visible' });
  assert.ok(await page.locator('#entity-select').evaluate(select => {
    const field = select.closest('.field');
    return !field.hidden && field.getBoundingClientRect().height > 0;
  }), 'fan entity binding remains editable');
  assert.equal(await page.locator('.device-metric-fields legend').innerText(), '耗材绑定');
  assert.deepEqual(await page.locator('.device-metric-fields select[data-metric-role]').evaluateAll(
    selects => selects.map(select => [select.dataset.metricRole, select.value])), [
    ['filter1', 'sensor.ap_filter1'], ['filter2', 'sensor.ap_filter2'], ['filter3', 'sensor.ap_filter3'],
  ]);
  await page.locator('.device-metric-fields select[data-metric-role="filter3"]').evaluate(select => {
    select.value = '';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  assert.equal(await page.evaluate(async () => {
    const { state } = await import('/js/state.js');
    const dev = state.devices.find(item => item.id === 'purifierFan');
    return dev.entityId + '|' + (dev.metricBindings.filter3 || 'none');
  }), 'fan.living_purifier|none');
  await page.locator('#btn-undo').click();
  assert.equal(await page.evaluate(async () => {
    const { state } = await import('/js/state.js');
    return state.devices.find(item => item.id === 'purifierFan').metricBindings.filter3;
  }), 'sensor.ap_filter3');
  await page.locator('#btn-edit-toggle').click();
  await page.waitForFunction(() => !document.body.classList.contains('edit-mode'));

  // Custom sensor icon: pick, undo, re-pick, and one glyph everywhere.
  await page.locator('#btn-edit-toggle').click();
  await page.evaluate(async () => {
    const { openPanel } = await import('/js/devices-panel.js');
    openPanel('custom');
  });
  const picker = page.locator('.device-icon-fields');
  await picker.waitFor({ state: 'visible' });
  await page.locator('.device-icon-fields input[type=search]').fill('CO');
  await picker.locator('[data-icon="co2"]').click();
  assert.equal(await page.evaluate(async () =>
    (await import('/js/floors.js')).captureCurrentFloorData().devices.find(d => d.id === 'custom').sensorIcon), 'co2');
  await page.locator('#btn-undo').click();
  assert.equal(await page.evaluate(async () =>
    (await import('/js/floors.js')).captureCurrentFloorData().devices.find(d => d.id === 'custom').sensorIcon), undefined);
  await page.locator('.device-icon-fields input[type=search]').fill('水浸');
  await picker.locator('[data-icon="flood"]').click();
  assert.equal(await page.evaluate(async () =>
    (await import('/js/floors.js')).captureCurrentFloorData().devices.find(d => d.id === 'custom').sensorIcon), 'flood');
  await page.locator('#btn-edit-toggle').click();
  await openMode('env');
  await page.waitForFunction(() => document.querySelector('.device-label[data-id="custom"] .face-icon path'));
  assert.equal(await page.evaluate(async () => {
    const { glyphs } = await import('/js/glyph-paths.js');
    return document.querySelector('.device-label[data-id="custom"] .face-icon path').getAttribute('d') === glyphs.flood;
  }), true, 'the preview label shows the chosen glyph');

  // Export → validate → re-import keeps bindings; runtime caches never leak out.
  const roundTrip = await page.evaluate(async () => {
    const { serializeLayout } = await import('/js/floors.js');
    const { validateLayout } = await import('/js/layout-schema.js');
    const layout = serializeLayout();
    validateLayout(layout);
    return layout.floors[0].devices;
  });
  const byId = Object.fromEntries(roundTrip.map(device => [device.id, device]));
  assert.deepEqual(byId.bill.metricBindings, devices[0].metricBindings);
  assert.deepEqual(byId.purifierFan.metricBindings, devices.find(d => d.id === 'purifierFan').metricBindings);
  assert.equal(byId.purifierFan.entityId, 'fan.living_purifier');
  assert.equal(byId.purifierFan.type, 'fan');
  assert.equal(byId.cam.type, 'camera');
  assert.ok(!('metricView' in byId.bill), 'runtime metric view is not serialized');
  assert.ok(!('metricView' in byId.purifierFan), 'runtime filter view is not serialized');
  assert.ok(!JSON.stringify(roundTrip).includes('camera_proxy'), 'snapshot URLs stay out of layouts');
  assert.equal(byId.leak.modelId, 'water-leak-sensor-white');
  assert.equal(byId.custom.sensorIcon, 'flood', 'the chosen icon exports with the layout');

  // Reload from SQLite: models, bindings and the classic binding survive.
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/api/layout') && response.request().method() === 'PUT' && response.ok()),
    page.evaluate(async () => { await (await import('/js/floors.js')).saveLayout(); }),
  ]);
  await page.reload();
  await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 30000 });
  await page.locator('#floor-switcher').getByText('计量层').waitFor();
  await page.evaluate(async () => {
    const { ha } = await import('/js/devices-panel.js');
    for (const [entityId, entity] of Object.entries(window.__states)) {
      const event = { entity_id: entityId, ...entity };
      ha.states.set(entity.entity_id, event);
      ha.states.set(entityId, event);
    }
    ha.ready = true;
    ha._setStatus('connected');
    for (const [entityId, event] of ha.states) for (const listener of ha.listeners) listener(entityId, event, null, { full: true });
  });
  const restored = await page.evaluate(async () => {
    const { captureCurrentFloorData } = await import('/js/floors.js');
    return captureCurrentFloorData().devices;
  });
  const restoredBill = restored.find(device => device.id === 'bill');
  assert.deepEqual(restoredBill.metricBindings, devices[0].metricBindings);
  assert.deepEqual(restored.find(device => device.id === 'purifierFan').metricBindings,
    devices.find(d => d.id === 'purifierFan').metricBindings);
  assert.equal(restored.find(device => device.id === 'purifierFan').entityId, 'fan.living_purifier');
  assert.equal(restored.find(device => device.id === 'doorbell').modelId, 'camera-white');
  await openMode('env');
  await page.waitForFunction(() => (document.querySelector('.device-label[data-id="bill"]')?.textContent || '').includes('¥'));
  assert.match(await labelOf('bill'), /¥460\.71/);
  assert.deepEqual(errors, []);
});
