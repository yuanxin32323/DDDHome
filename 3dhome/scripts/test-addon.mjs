import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chromium } from 'playwright';
import WebSocket, { WebSocketServer } from 'ws';
import { testApplication } from './server-test-helpers.mjs';

const token = 'fixture-supervisor-only';
const prefix = '/api/hassio_ingress/test-session/';
const ingress = { addonIngress: true, peerAddress: () => '172.30.32.2' };

async function fixture(t) {
  const core = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(core, 'listening');
  t.after(() => {
    for (const socket of core.clients) socket.terminate();
    core.close();
  });
  const calls = [];
  const entities = [
    ...['a', 'b', 'c'].map(key => ({ entity_id: 'light.' + key, state: 'off', attributes: { supported_color_modes: ['onoff'] } })),
    { entity_id: 'sensor.t', state: '23', attributes: { device_class: 'temperature', unit_of_measurement: '°C' } },
    { entity_id: 'sensor.rh', state: '48', attributes: { device_class: 'humidity', unit_of_measurement: '%' } },
    { entity_id: 'switch.plug', state: 'off', attributes: {} },
  ];
  let connections = 0, update;
  core.on('connection', socket => {
    const send = message => socket.send(JSON.stringify(message));
    send({ type: 'auth_required' });
    socket.on('message', raw => {
      const msg = JSON.parse(raw);
      if (msg.type === 'auth') {
        if (msg.access_token !== token) return send({ type: 'auth_invalid', message: 'bad test authentication' });
        connections++;
        return send({ type: 'auth_ok', ha_version: 'test' });
      }
      calls.push(msg);
      let result = null;
      if (msg.type === 'auth/current_user') result = { id: 'private-test-user' };
      if (msg.type === 'get_states') result = entities;
      if (msg.type === 'subscribe_events') update = (id, value) => {
        const entity = entities.find(e => e.entity_id === id);
        entity.state = value;
        send({ id: msg.id, type: 'event', event: { event_type: 'state_changed', data: { entity_id: id, new_state: entity } } });
      };
      if (msg.type === 'call_service') update(msg.target.entity_id, msg.service === 'turn_on' ? 'on' : 'off');
      send({ id: msg.id, type: 'result', success: true, result });
    });
  });
  const app = await testApplication(t, { ...ingress, supervisorToken: token, connectCore(url) {
    assert.equal(url, 'ws://supervisor/core/websocket');
    return new WebSocket('ws://127.0.0.1:' + core.address().port);
  } });
  return { ...app, calls, core, connections: () => connections, update: (...args) => update(...args) };
}

test('the HA bridge accepts only authenticated Ingress upgrades and bounded commands', async t => {
  const app = await fixture(t);
  const wsUrl = base => base.replace('http:', 'ws:') + '/api/ha/websocket';
  const untrusted = await testApplication(t, { addonIngress: true });
  for (const [url, headers] of [[wsUrl(untrusted.base), { 'X-Forwarded-For': '172.30.32.2' }],
    [wsUrl(app.base), { 'Sec-Fetch-Site': 'cross-site' }]]) {
    const denied = new WebSocket(url, { headers });
    assert.match((await once(denied, 'error'))[0].message, /403/);
  }
  const client = new WebSocket(wsUrl(app.base));
  const read = async () => JSON.parse((await once(client, 'message'))[0]);
  assert.deepEqual(await read(), { type: 'auth_ok' });
  let id = 0;
  for (const request of [
    { type: 'auth/current_user' }, { type: 'config/area_registry/list' },
    { type: 'subscribe_events', event_type: 'all' },
    { type: 'call_service', domain: 'homeassistant', service: 'restart', service_data: {} },
    { type: 'call_service', domain: 'light', service: 'turn_on', target: { entity_id: 'light.a' }, service_data: { entity_id: 'all' } },
    { type: 'call_service', domain: 'light', service: 'turn_on', target: { area_id: 'all' }, service_data: {} },
  ]) {
    client.send(JSON.stringify({ id: ++id, ...request }));
    assert.equal((await read()).success, false);
  }
  assert.deepEqual(app.calls.map(m => m.type), ['auth/current_user']);
  client.close();
  await once(client, 'close');
});

test('missing add-on credentials fail closed without offering manual credentials', async t => {
  const app = await testApplication(t, { ...ingress, connectCore() { assert.fail('no credentials'); } });
  const client = new WebSocket(app.base.replace('http:', 'ws:') + '/api/ha/websocket');
  const closed = once(client, 'close');
  assert.deepEqual(JSON.parse((await once(client, 'message'))[0]), { type: 'auth_invalid' });
  await closed;
  assert.equal((await app.request('/api/settings')).json().managed, true);
});

test('add-on connects through prefixed Ingress, updates room metrics and isolates room controls', async t => {
  const app = await fixture(t);
  const previous = { haUrl: 'https://example.invalid', token: 'old-test-token', autoConnect: false };
  app.store.saveSettings(previous);
  assert.deepEqual((await app.request('/api/settings')).json(), { managed: true, autoConnect: true });
  assert.equal((await app.request('/api/settings', 'PUT', previous)).status, 405);
  app.store.savePreferences({ guided: true });
  const zone = (id, x, environment) => ({ id, name: '客厅', environment, points: [
    {x,z:-1}, {x:x+2,z:-1}, {x:x+2,z:1}, {x,z:1},
  ] });
  const lamp = (id, x) => ({ id, name: id, type: 'light', x, y: 1, z: 0, entityId: 'light.' + id });
  app.store.saveLayout({ version: 5, activeFloorId: 'f1', floors: [
    { id: 'f1', name: '一楼', walls: [], zones: [zone('left', -2, { temperature: 'sensor.t', humidity: 'sensor.rh' }), zone('right', 0)],
      devices: [lamp('a', -1), lamp('b', 1), lamp('offline', -1.2),
        { id: 'plug', name: '插座', type: 'switch', x: -1, z: 0, entityId: 'switch.plug' }] },
    { id: 'f2', name: '二楼', walls: [], zones: [zone('other', -2)], devices: [lamp('c', -1)] },
  ] });
  // Simulate Supervisor stripping the session prefix for both HTTP and WS.
  for (const event of ['request', 'upgrade']) app.server.prependListener(event, req => {
    if (req.url.startsWith(prefix)) req.url = '/' + req.url.slice(prefix.length);
  });
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(12000);
  const errors = [], frames = [], paths = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('websocket', ws => {
    paths.push(new URL(ws.url()).pathname);
    for (const event of ['framesent', 'framereceived']) ws.on(event, frame => frames.push(String(frame.payload)));
  });
  await page.goto(app.base + prefix);
  const connected = () => page.locator('#ui-stage-eyebrow').filter({ hasText: 'HA 在线' }).waitFor();
  await connected();
  const room = id => page.locator('#room-deck section:has([data-device="' + id + '"]) h2');
  await room('a').locator('small').filter({ hasText: '23℃ · 48%' }).waitFor();
  assert.equal(await room('b').locator('small').textContent(), '1 台');
  app.update('sensor.t', '25');
  await room('a').locator('small').filter({ hasText: '25℃ · 48%' }).waitFor();
  await room('a').press('Enter');
  for (const [label, result] of [['全开','开启'], ['全关','关闭']]) {
    await page.getByRole('button', { name: label, exact: true }).click();
    await page.locator('#room-power p').filter({ hasText: result + ' 1 台 · 跳过 1' }).waitFor();
  }
  await page.keyboard.press('Escape');
  assert.deepEqual(app.calls.filter(m => m.type === 'call_service').map(m => [m.target.entity_id, m.service]),
    [['light.a', 'turn_on'], ['light.a', 'turn_off']]);
  for (const socket of app.core.clients) socket.terminate();
  await page.locator('#ui-stage-eyebrow').filter({ hasText: 'HA 离线' }).waitFor();
  await connected();
  await page.click('#btn-edit-toggle');
  await page.click('#btn-settings');
  await page.locator('#editor-settings-dialog #ha-managed').waitFor();
  assert.equal(await page.locator('[data-ha-manual]:visible').count(), 0);
  await page.click('#btn-ha-connect');
  await page.locator('#ha-connection-detail').filter({ hasText: '未连接' }).waitFor();
  await page.click('#btn-ha-connect');
  await page.locator('#ha-connection-detail').filter({ hasText: '已连接' }).waitFor();
  assert.equal(app.connections(), 3);
  assert.deepEqual(paths, Array(3).fill(prefix + 'api/ha/websocket'));
  assert.ok(!frames.some(text => [token, previous.token, 'private-test-user'].some(secret => text.includes(secret))));
  assert.deepEqual(app.store.loadSettings(), previous);
  assert.deepEqual(errors, []);
});
