/** QWeather backend integration: injected gateway responses + isolated SQLite, never real network calls. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { WeatherService, WeatherError, validateApiHost } from '../server/weather-service.mjs';
import { testApplication } from './server-test-helpers.mjs';

const settings = {
  apiHost: 'https://abc123.qweatherapi.com', apiKey: 'fixture-weather-key-only',
  locationName: '测试小区', latitude: 39.92, longitude: 116.41, enabled: true, refreshMinutes: 30,
};
const jsonResponse = (value, { status = 200 } = {}) => new Response(JSON.stringify(value),
  { status, headers: { 'content-type': 'application/json' } });

function currentPayload() {
  return {
    metadata: { tag: 'fixture-tag-current', attributions: ['https://developer.qweather.com/attribution.html'] },
    validTime: '2026-12-29T03:15Z',
    condition: { text: '少云', code: '102' },
    temperature: { value: 31.71, unit: '°C' },
    feelsLike: { value: 33.64, unit: '°C' },
    humidity: 0.69,
    wind: { direction: { degree: 226, compass: 'sw' }, speed: { value: 4.74, unit: 'm/s', scale: 3 } },
    windGust: { value: 7.07, unit: 'm/s' },
    precipitation: { amount: { value: 0, unit: 'mm' }, intensity: { value: 0, unit: 'mm/h', type: 'none' } },
    pressure: { value: 1001.5, unit: 'hPa' },
    cloudCover: 0.05,
    uvIndex: 3,
  };
}
function dayPayload(index) {
  const iso = day => `2026-12-${String(20 + index)}T${day}Z`;
  return {
    forecastStartTime: iso('22:00'), forecastEndTime: `2026-12-${String(21 + index)}T22:00Z`,
    astro: { sunrise: iso('04:22'), sunset: iso('19:34'), moonrise: iso('20:00'), moonset: iso('04:57'), moonPhase: 'waning-crescent' },
    temperatureMax: { value: 29.94 - index, unit: '°C' }, temperatureMin: { value: 20.93 - index, unit: '°C' },
    uvIndexMax: 6,
    daytime: { condition: { text: '小雨', code: '305' }, humidity: 0.52, cloudCover: 0.32,
      precipitation: { amount: { value: 0.75, unit: 'mm' }, probability: 0.64, type: 'rain' },
      wind: { direction: { degree: 270, compass: 'w' }, speed: { value: 1.87, unit: 'm/s', scale: 2 } } },
    nighttime: { condition: { text: '晴间多云', code: '103' }, humidity: 0.56, cloudCover: 0.34,
      precipitation: { amount: { value: 0, unit: 'mm' }, probability: 0, type: 'none' } },
  };
}
function dailyPayload() {
  return { metadata: { tag: 'fixture-tag-daily',
    attributions: ['https://developer.qweather.com/attribution.html', 'https://example.invalid/extra'] },
    days: [dayPayload(0), dayPayload(1), dayPayload(2), dayPayload(3), dayPayload(4), dayPayload(5), dayPayload(6)] };
}

// A replaceable upstream: each call returns a fresh Response, so several
// refreshes in one test never reuse a consumed body.
function gateway(calls) {
  const state = { current: currentPayload(), daily: dailyPayload(), currentOptions: {}, dailyOptions: {} };
  const fetchImpl = (url, init) => {
    calls.push({ url: String(url), init });
    const path = new URL(String(url)).pathname;
    if (path.startsWith('/weather/v1/current')) {
      if (typeof state.current === 'function') return state.current(url, init);
      return Promise.resolve(jsonResponse(state.current, state.currentOptions));
    }
    if (path.startsWith('/weather/v1/daily')) {
      if (typeof state.daily === 'function') return state.daily(url, init);
      return Promise.resolve(jsonResponse(state.daily, state.dailyOptions));
    }
    return Promise.reject(new Error('unexpected upstream path'));
  };
  return { fetch: fetchImpl, state };
}

function service(t, fetchImpl, options = {}) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  return new WeatherService({ db, fetch: fetchImpl, ...options });
}

test('API host accepts only HTTPS *.qweatherapi.com origins', () => {
  assert.equal(validateApiHost('https://abc123.qweatherapi.com'), 'https://abc123.qweatherapi.com');
  assert.equal(validateApiHost('https://abc123.qweatherapi.com/'), 'https://abc123.qweatherapi.com');
  assert.equal(validateApiHost(' https://a-b.qweatherapi.com/// '), 'https://a-b.qweatherapi.com');
  for (const bad of ['http://abc.qweatherapi.com', 'https://evil.example.com', 'https://abc.qweatherapi.com.evil.com',
    'https://abc.qweatherapi.com:8443', 'https://user:pass@abc.qweatherapi.com', 'https://abc.qweatherapi.com/api/v1',
    'https://abc.qweatherapi.com/?key=1', 'https://abc.qweatherapi.com#x', 'https://127.0.0.1', 'https://localhost',
    'ftp://abc.qweatherapi.com', 'https://1.2.3.4', '', 'not a url', 42, 'https://abc.qweatherapi.com:443:443']) {
    assert.throws(() => validateApiHost(bad), WeatherError, JSON.stringify(bad));
  }
});

test('weather settings are validated, blank keys retain and GET views never echo the key', async t => {
  const calls = [];
  const weather = service(t, gateway(calls).fetch);
  assert.equal(weather.saveSettings(settings).settings.hasApiKey, true);
  assert.ok(!JSON.stringify(weather.view()).includes(settings.apiKey));
  weather.saveSettings({ apiKey: '' });
  assert.equal(weather.view().configured, true);
  weather.saveSettings({ clearApiKey: true });
  assert.equal(weather.view().settings.hasApiKey, false);
  assert.equal(weather.view().configured, false);
  assert.deepEqual(weather.view().settings.apiHost, settings.apiHost);
  for (const bad of [{ apiHost: 'http://abc123.qweatherapi.com' }, { apiHost: 'https://api.example.com' },
    { latitude: 90.01 }, { longitude: -180.01 }, { latitude: 'x' }, { latitude: null }, { enabled: 'yes' },
    { refreshMinutes: 9 }, { refreshMinutes: 1441 }, { refreshMinutes: 'x' }, { locationName: 'x'.repeat(65) },
    { locationName: 42 }, { apiKey: 'key with spaces' }, { apiKey: 42 }]) {
    assert.throws(() => weather.saveSettings(bad), WeatherError, JSON.stringify(bad));
  }
  assert.equal(calls.length, 0, 'settings changes never contact the upstream');
});

test('refresh aggregates current and daily payloads with attribution and fresh URLs', async t => {
  const calls = [];
  const weather = service(t, gateway(calls).fetch);
  weather.saveSettings(settings);
  const view = await weather.refresh();
  assert.deepEqual(calls.map(call => call.url).sort(), [
    'https://abc123.qweatherapi.com/weather/v1/current/39.92/116.41',
    'https://abc123.qweatherapi.com/weather/v1/daily/39.92/116.41?days=7&localTime=true',
  ]);
  for (const call of calls) {
    assert.equal(call.init.redirect, 'manual', 'redirects are never followed');
    assert.equal(call.init.headers['X-QW-Api-Key'], settings.apiKey);
    assert.ok(call.init.signal, 'requests carry an abort signal');
    assert.ok(!call.url.includes(settings.apiKey), 'the key never rides in the URL');
  }
  assert.deepEqual(view.attribution, ['https://developer.qweather.com/attribution.html', 'https://example.invalid/extra']);
  const current = view.current;
  assert.equal(current.validTime, '2026-12-29T03:15Z');
  assert.deepEqual(current.condition, { text: '少云', code: '102' });
  assert.deepEqual(current.temperature, { value: 31.71, unit: '°C' });
  assert.deepEqual(current.feelsLike, { value: 33.64, unit: '°C' });
  assert.equal(current.humidity, 0.69);
  assert.deepEqual(current.wind.direction, { degree: 226, compass: 'sw' });
  assert.deepEqual(current.wind.speed, { value: 4.74, unit: 'm/s', scale: 3 });
  assert.deepEqual(current.wind.gust, { value: 7.07, unit: 'm/s' });
  assert.deepEqual(current.precipitation.amount, { value: 0, unit: 'mm' });
  assert.deepEqual(current.precipitation.intensity, { value: 0, unit: 'mm/h', type: 'none' });
  assert.equal(current.cloudCover, 0.05);
  const day = view.forecast[0];
  assert.equal(view.forecast.length, 7);
  assert.equal(day.forecastStartTime, '2026-12-20T22:00Z');
  assert.deepEqual(day.condition, { text: '小雨', code: '305' });
  assert.deepEqual(day.temperatureMax, { value: 29.94, unit: '°C' });
  assert.deepEqual(day.temperatureMin, { value: 20.93, unit: '°C' });
  assert.deepEqual(day.precipitation, { amount: { value: 0.75, unit: 'mm' }, probability: 0.64, type: 'rain' });
  assert.equal(day.cloudCover, 0.32);
  assert.equal(day.humidity, 0.52);
  assert.equal(day.astro.sunrise, '2026-12-20T04:22Z');
  assert.equal(day.astro.moonPhase, 'waning-crescent');
  assert.equal(view.error, null);
  assert.ok(!Number.isNaN(Date.parse(view.updatedAt)), 'updatedAt is a readable timestamp');
  // The aggregated GET view serves the same memory cache without new calls.
  assert.deepEqual(weather.view().current, current);
  assert.equal(weather.view().updatedAt, view.updatedAt);
  assert.equal(calls.length, 2);
});

test('unconfigured weather returns empty data and never sends upstream requests', async t => {
  const calls = [];
  const weather = service(t, gateway(calls).fetch);
  assert.deepEqual(weather.view(), {
    enabled: false, configured: false,
    settings: { apiHost: '', locationName: '', latitude: null, longitude: null, refreshMinutes: 30, hasApiKey: false },
    current: null, forecast: [], updatedAt: null, error: null, attribution: [],
  });
  await assert.rejects(() => weather.refresh(), { status: 400 });
  weather.saveSettings({ apiHost: settings.apiHost, latitude: 39.92, longitude: 116.41 });
  assert.equal(weather.view().enabled, false);
  assert.equal(weather.view().configured, false);
  await assert.rejects(() => weather.refresh(), { status: 400 });
  assert.equal(calls.length, 0);
});

test('upstream failures keep the last good data with safe messages only', async t => {
  const calls = [];
  const gw = gateway(calls);
  const weather = service(t, gw.fetch, { requestTimeoutMs: 80 });
  weather.saveSettings(settings);
  await weather.refresh();
  const good = weather.view();
  // Every leg is a fresh-response factory so consumed bodies never repeat.
  const leg = {
    status: code => () => jsonResponse({ error: 'DO_NOT_ECHO_UPSTREAM' }, { status: code }),
    redirect: () => () => new Response('', { status: 302, headers: { location: 'https://attacker.example.invalid/leak' } }),
    oversize: () => () => new Response('x'.repeat(600 * 1024)),
    raw: value => () => new Response(value),
    hang: () => (url, init) => new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    }),
    ignoreAbort: () => (url, init) => new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(new Error('aborted')));
    }),
    unreachable: () => () => Promise.reject(new Error('socket hang up DO_NOT_ECHO')),
  };
  const failures = [
    [leg.status(500), leg.status(500), /和风服务未接受请求/],
    [leg.status(401), leg.status(401), /和风密钥无效/],
    [leg.status(403), leg.status(403), /拒绝访问/],
    [leg.status(404), leg.status(404), /和风接口不可用/],
    [leg.status(429), leg.status(429), /限流或额度不足/],
    [leg.redirect(), leg.redirect(), /重定向/],
    [leg.oversize(), leg.oversize(), /数据过大/],
    [leg.raw('not json{'), leg.raw('nope'), /无法解析/],
    [leg.hang(), leg.hang(), /超时/],
    [leg.ignoreAbort(), leg.ignoreAbort(), /超时/],
    [leg.unreachable(), leg.unreachable(), /无法连接/],
  ];
  for (const [current, daily, pattern] of failures) {
    gw.state.current = current;
    gw.state.daily = daily;
    const view = await weather.refresh();
    assert.match(view.error, pattern, String(pattern));
    assert.equal(view.current, good.current, 'the last good current survives');
    assert.equal(view.forecast, good.forecast, 'the last good forecast survives');
    assert.equal(view.updatedAt, good.updatedAt);
    assert.ok(!JSON.stringify(view).includes('DO_NOT_ECHO'), 'raw upstream text never surfaces');
    assert.ok(!JSON.stringify(view).includes('attacker.example.invalid'), 'redirect targets stay private');
  }
});

test('one failed leg fails the whole refresh without partial data', async t => {
  const calls = [];
  const gw = gateway(calls);
  const weather = service(t, gw.fetch);
  weather.saveSettings(settings);
  await weather.refresh();
  const good = weather.view();
  gw.state.dailyOptions = { status: 500 };
  const view = await weather.refresh();
  assert.equal(view.current, good.current);
  assert.equal(view.forecast, good.forecast);
  assert.equal(view.updatedAt, good.updatedAt);
  assert.match(view.error, /和风服务未接受请求/);
});

test('hostile upstream payloads are neutralized field by field', async t => {
  const calls = [];
  const gw = gateway(calls);
  const weather = service(t, gw.fetch);
  weather.saveSettings(settings);
  gw.state.current = {
    metadata: { attributions: ['https://developer.qweather.com/attribution.html', 42, 'x'.repeat(300)] },
    validTime: 'not-a-date', condition: { text: 'x'.repeat(400), code: { evil: true } },
    temperature: { value: 'hot', unit: 42 }, feelsLike: 7, humidity: 5, cloudCover: -3,
    wind: { direction: { degree: 9999, compass: 'NORTH-EASTISH' }, speed: 'fast' },
    precipitation: { amount: { value: 1e999 }, intensity: { type: 'rain' } },
  };
  const view = await weather.refresh();
  assert.equal(view.current.validTime, null);
  assert.deepEqual(view.current.condition, { text: null, code: null });
  assert.deepEqual(view.current.temperature, { value: null, unit: null });
  assert.deepEqual(view.current.feelsLike, { value: null, unit: null });
  assert.equal(view.current.humidity, 1, '5 is clamped into the [0,1] range');
  assert.equal(view.current.cloudCover, 0, '-3 is clamped into the [0,1] range');
  assert.equal(view.current.wind.direction.degree, 359, 'degrees are clamped to [0,359]');
  assert.equal(view.current.wind.direction.compass, null, 'unknown compass words are dropped');
  assert.deepEqual(view.current.wind.speed, { value: null, unit: null, scale: null });
  assert.deepEqual(view.current.wind.gust, { value: null, unit: null });
  assert.deepEqual(view.current.precipitation.amount, { value: null, unit: null });
  assert.deepEqual(view.current.precipitation.intensity, { value: null, unit: null, type: 'rain' });
  assert.deepEqual(view.attribution, ['https://developer.qweather.com/attribution.html', 'https://example.invalid/extra'],
    'only well-formed links survive from both legs');
  gw.state.daily = { days: [dayPayload(0), 'not a day', [1, 2], dayPayload(2)] };
  const second = await weather.refresh();
  assert.equal(second.forecast.length, 2, 'non-object days are dropped, not the whole list');
});

test('concurrent refreshes share one upstream round trip', async t => {
  const calls = [];
  const weather = service(t, gateway(calls).fetch);
  weather.saveSettings(settings);
  const [a, b] = await Promise.all([weather.refresh(), weather.refresh()]);
  assert.equal(calls.length, 2);
  assert.equal(a.updatedAt, b.updatedAt);
  assert.deepEqual(a.forecast, b.forecast);
});

test('saving a new host, key or location drops the previous cache', async t => {
  const calls = [];
  const weather = service(t, gateway(calls).fetch);
  weather.saveSettings(settings);
  await weather.refresh();
  assert.ok(weather.view().current);
  weather.saveSettings({ locationName: '新位置' });
  assert.ok(weather.view().current, 'a display-only change keeps the data');
  weather.saveSettings({ latitude: 31.23, longitude: 121.47 });
  const view = weather.view();
  assert.deepEqual([view.current, view.forecast, view.updatedAt], [null, [], null]);
  assert.equal(view.error, null);
});

test('cached weather stays memory-only; a restart auto-refreshes a fresh round', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const calls = [];
  const gw = gateway(calls);
  const first = new WeatherService({ db, fetch: gw.fetch, requestTimeoutMs: 200 });
  first.saveSettings(settings);
  assert.equal(calls.length, 0, 'saving settings never contacts the upstream');
  await first.refresh();
  await first.close();
  const second = new WeatherService({ db, fetch: gw.fetch, requestTimeoutMs: 200 });
  await second.startup;
  const view = second.view();
  assert.equal(view.configured, true);
  assert.equal(view.settings.hasApiKey, true);
  assert.deepEqual(view.settings.apiHost, settings.apiHost);
  // The restart's data comes from its own startup round trip, never from a
  // persisted aggregate: SQLite keeps only the configuration.
  assert.equal(calls.length, 4, 'one manual round plus exactly one startup round');
  assert.ok(view.current, 'the startup round populated the cache without a manual refresh');
  assert.ok(view.updatedAt);
  assert.equal(view.forecast.length, 7);
  assert.deepEqual(view.attribution, ['https://developer.qweather.com/attribution.html', 'https://example.invalid/extra']);
  await second.close();
});

test('a disabled or incomplete service never calls upstream at startup', async t => {
  const calls = [];
  const gw = gateway(calls);
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  // Seed a configured-but-disabled row, then restart on the same database.
  const seed = new WeatherService({ db, fetch: gateway([]).fetch, requestTimeoutMs: 200 });
  seed.saveSettings({ ...settings, enabled: false });
  await seed.close();
  const disabled = new WeatherService({ db, fetch: gw.fetch, requestTimeoutMs: 200 });
  await disabled.startup;
  assert.equal(disabled.view().enabled, false);
  assert.equal(calls.length, 0, 'an enabled=false restart stays silent');
  // enabled=true without a key is still unconfigured and must stay silent.
  seed.saveSettings({ enabled: true, clearApiKey: true });
  const unkeyed = new WeatherService({ db, fetch: gateway([]).fetch, requestTimeoutMs: 200 });
  await unkeyed.startup;
  assert.equal(unkeyed.view().configured, false);
  assert.equal(calls.length, 0);
  await disabled.close();
  await unkeyed.close();
});

test('the startup round and a manual refresh share one upstream round trip', async t => {
  const calls = [];
  const gw = gateway(calls);
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const seed = new WeatherService({ db, fetch: gateway([]).fetch, requestTimeoutMs: 200 });
  seed.saveSettings(settings);
  await seed.close();
  const weather = new WeatherService({ db, fetch: gw.fetch, requestTimeoutMs: 200 });
  // The startup round is in flight; the manual refresh joins it rather than
  // sending a second pair of upstream requests.
  await Promise.all([weather.startup, weather.refresh()]);
  assert.equal(calls.length, 2);
  assert.ok(weather.view().current);
  await weather.close();
});

test('a failed startup round leaves the service usable for a later refresh', async t => {
  const calls = [];
  const gw = gateway(calls);
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const seed = new WeatherService({ db, fetch: gateway([]).fetch, requestTimeoutMs: 200 });
  seed.saveSettings(settings);
  await seed.close();
  gw.state.current = () => jsonResponse({ error: 'DO_NOT_ECHO_UPSTREAM' }, { status: 500 });
  gw.state.daily = () => jsonResponse({ error: 'DO_NOT_ECHO_UPSTREAM' }, { status: 500 });
  const weather = new WeatherService({ db, fetch: gw.fetch, requestTimeoutMs: 200 });
  await weather.startup;
  const failed = weather.view();
  assert.match(failed.error, /和风服务未接受请求/);
  assert.deepEqual([failed.current, failed.forecast], [null, []]);
  assert.ok(!JSON.stringify(failed).includes('DO_NOT_ECHO'), 'raw upstream text never surfaces');
  gw.state.current = currentPayload();
  gw.state.daily = dailyPayload();
  const view = await weather.refresh();
  assert.ok(view.current, 'a manual refresh still works after the failed startup');
  assert.equal(view.forecast.length, 7);
  assert.equal(view.error, null);
  assert.equal(calls.length, 4, 'startup round plus the successful manual round');
  await weather.close();
});

test('the HTTP weather API serves settings, refresh and never leaks the key', async t => {
  const calls = [];
  const gw = gateway(calls);
  const app = await testApplication(t, { weatherFetch: gw.fetch });
  const empty = await app.request('/api/weather');
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.json(), {
    enabled: false, configured: false,
    settings: { apiHost: '', locationName: '', latitude: null, longitude: null, refreshMinutes: 30, hasApiKey: false },
    current: null, forecast: [], updatedAt: null, error: null, attribution: [],
  });
  assert.equal(calls.length, 0);
  const saved = await app.request('/api/weather/settings', 'PUT', settings);
  assert.equal(saved.status, 200);
  assert.ok(!saved.text.includes(settings.apiKey), 'the PUT response hides the key');
  assert.equal(saved.json().settings.hasApiKey, true);
  const refreshed = await app.request('/api/weather/refresh', 'POST', {});
  assert.equal(refreshed.status, 200);
  assert.ok(!refreshed.text.includes(settings.apiKey));
  assert.equal(refreshed.json().forecast.length, 7);
  assert.deepEqual(refreshed.json().attribution, ['https://developer.qweather.com/attribution.html', 'https://example.invalid/extra']);
  const view = (await app.request('/api/weather')).json();
  assert.equal(view.updatedAt, refreshed.json().updatedAt);
  assert.equal(view.configured, true);
  assert.equal(calls.length, 2, 'the aggregate GET never refetches');
  // Settings live outside the layout: a reset keeps them, and the layout stays weather-free.
  assert.equal((await app.request('/api/layout', 'DELETE')).status, 200);
  const persisted = (await app.request('/api/weather')).json();
  assert.deepEqual([persisted.configured, persisted.settings.hasApiKey, persisted.settings.latitude], [true, true, 39.92]);
  const layout = (await app.request('/api/layout')).json();
  assert.ok(!JSON.stringify(layout).includes('qweatherapi') && !JSON.stringify(layout).includes('attribution'));
  assert.equal((await app.request('/api/weather/settings', 'PUT', settings)).status, 200);
});

test('family login reads weather but cannot configure or refresh', async t => {
  const calls = [];
  const app = await testApplication(t, {
    dbPath: ':memory:', password: 'admin-fixture', familyPassword: 'family-fixture', weatherFetch: gateway(calls).fetch,
  });
  const headers = { Authorization: 'Basic ' + Buffer.from('family:family-fixture').toString('base64') };
  const view = await app.request('/api/weather', 'GET', undefined, headers);
  assert.equal(view.status, 200);
  assert.equal(view.json().configured, false);
  assert.equal((await app.request('/api/weather/settings', 'PUT', settings, headers)).status, 403);
  assert.equal((await app.request('/api/weather/refresh', 'POST', {}, headers)).status, 403);
  assert.equal(calls.length, 0);
});

test('weather endpoints require authentication and same-origin requests', async t => {
  const calls = [];
  const app = await testApplication(t, { password: 'test-only-password', peerAddress: () => '192.0.2.10', weatherFetch: gateway(calls).fetch });
  for (const [route, method] of [['/api/weather', 'GET'], ['/api/weather/settings', 'PUT'], ['/api/weather/refresh', 'POST']]) {
    assert.equal((await app.request(route, method, method === 'GET' ? undefined : {})).status, 401, route);
  }
  const headers = { Authorization: 'Basic ' + Buffer.from('3dhome:test-only-password').toString('base64') };
  assert.equal((await app.request('/api/weather', 'GET', undefined, headers)).status, 200);
  assert.equal((await app.request('/api/weather/settings', 'PUT', settings, headers)).status, 200);
  assert.equal((await app.request('/api/weather/refresh', 'POST', {}, headers)).status, 200);
  // Authenticated but forged-origin requests stay rejected after the password check.
  assert.equal((await app.request('/api/weather', 'GET', undefined, { ...headers, Origin: 'https://attacker.invalid' })).status, 403);
});

test('Ingress serves weather to the Supervisor peer and rejects other sources', async t => {
  let peer = '192.0.2.10';
  const calls = [];
  const app = await testApplication(t, { addonIngress: true, peerAddress: () => peer, weatherFetch: gateway(calls).fetch });
  assert.equal((await app.request('/api/weather')).status, 403);
  peer = '172.30.32.2';
  assert.equal((await app.request('/api/weather')).status, 200);
  assert.equal((await app.request('/api/weather/settings', 'PUT', settings)).status, 200);
  const refreshed = await app.request('/api/weather/refresh', 'POST', {});
  assert.equal(refreshed.status, 200);
  assert.equal(refreshed.json().forecast.length, 7);
  assert.equal(calls.length, 2);
});

test('weather routes keep method limits, bounded bodies and the static whitelist', async t => {
  const app = await testApplication(t);
  assert.equal((await app.request('/server/weather-service.mjs')).status, 403);
  assert.equal((await app.request('/api/weather', 'POST', {})).status, 405);
  assert.equal((await app.request('/api/weather/settings', 'GET')).status, 405);
  assert.equal((await app.request('/api/weather/settings', 'DELETE', {})).status, 405);
  assert.equal((await app.request('/api/weather/other', 'GET')).status, 404);
  assert.equal((await app.request('/api/weather/settings', 'PUT', [])).status, 400);
  assert.equal((await app.request('/api/weather/settings', 'PUT')).status, 400);
  assert.equal((await app.request('/api/weather/refresh', 'POST')).status, 400);
  assert.equal((await app.request('/api/weather/settings', 'PUT', { ...settings, unknown: 1 })).status, 200);
});