import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { newSQLiteContext, seedSQLite } from './sqlite-browser-fixture.mjs';
import {
  classifyWeather, normalizeWeatherData, buildWeatherSettingsPayload,
  mapQWeatherToWeatherState, isNightForWeather, windDriftForWind,
} from '../js/weather-model.js';
import {
  BOLT_LIFE, BOUNCE, createScene, DROPLET_LIFE, effectsFor, GRAVITY,
  HAIL_BOUNCE, HAIL_BOUNCES, HAIL_TERMINAL, seededRandom, step, twinkle, windDrift,
} from '../js/weather-physics.js';
import {
  mapWeatherStateToIconFileName, meteoconIconMarkup, METEOCON_FILL_ICONS, METEOCON_STATIC_ICONS,
} from '../js/weather-icons.js';

const ROUTE_RE = /\/api\/weather(?:\/(settings|refresh))?(?:\?.*)?$/;
const SECRET_KEY = 'qweather-test-SECRET-key-9f27c41d';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(HERE, '..');
const ORIGINAL_DAYLIGHT_SHA256 = '6a9f516ee9ebe3f5e9a52c277d0eb3ca1e9329e250eec67521cfc381d47cda0b';
const launchBrowser = () => chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader'] });

const nonOverlap = (a, b) => !b || b.width === 0 || a.right <= b.left + 1 || b.right <= a.left + 1 || a.bottom <= b.top + 1 || b.bottom <= a.top + 1;

function makeLayout() {
  return {
    version: 5,
    revision: 1,
    activeFloorId: 'f1',
    floors: [
      {
        id: 'f1', name: '一层', displayOrder: 1, floorHeight: 2.4,
        floorBounds: { minX: -5.4, maxX: 5.4, minZ: -4.4, maxZ: 4.4 },
        walls: [
          { id: 'a1', x1: -5, z1: -4, x2: 5, z2: -4, height: 2.4 },
          { id: 'a2', x1: 5, z1: -4, x2: 5, z2: 4, height: 2.4 },
          { id: 'a3', x1: 5, z1: 4, x2: -5, z2: 4, height: 2.4 },
          { id: 'a4', x1: -5, z1: 4, x2: -5, z2: -4, height: 2.4 },
        ],
        zones: [], furniture: [], doors: [], windows: [],
        devices: [
          { id: 'l1', type: 'light', name: '右侧测试灯', x: 3, y: 1.5, z: 2, layerId: 'lighting' },
          { id: 'fan1', type: 'fan', modelId: 'exhaust-fan', name: '新风换气扇', x: -2, y: 2.2, z: -2, layerId: 'env', on: true },
        ],
        deviceCollections: [], sceneTags: [],
      },
      {
        id: 'f2', name: '二层', displayOrder: 2, floorHeight: 2.4,
        floorBounds: { minX: 12.6, maxX: 23.4, minZ: -0.4, maxZ: 8.4 },
        walls: [
          { id: 'b1', x1: 13, z1: 0, x2: 23, z2: 0, height: 2.4 },
          { id: 'b2', x1: 23, z1: 0, x2: 23, z2: 8, height: 2.4 },
          { id: 'b3', x1: 23, z1: 8, x2: 13, z2: 8, height: 2.4 },
          { id: 'b4', x1: 13, z1: 8, x2: 13, z2: 0, height: 2.4 },
        ],
        zones: [], furniture: [], doors: [], windows: [], devices: [], deviceCollections: [], sceneTags: [],
      },
    ],
  };
}

function currentOf(text, code, overrides = {}) {
  return {
    condition: { text, code },
    temperature: { value: 22.4, unit: '°C' },
    feelsLike: { value: 23.1, unit: '°C' },
    humidity: 0.78,
    wind: { direction: { degree: 180, compass: 's' }, speed: { value: 2.5, unit: 'm/s', scale: 2 } },
    precipitation: { amount: { value: code === '305' ? 0.4 : 0, unit: 'mm' } },
    cloudCover: code === '100' ? 0.12 : 0.85,
    validTime: '2026-12-30T10:00:00+08:00',
    ...overrides,
  };
}

function forecast7() {
  const conds = [['晴', '100'], ['多云', '101'], ['中雨', '306'], ['雷阵雨', '302'], ['小雪', '400'], ['阴', '104'], ['雾', '501']];
  return conds.map(([text, code], i) => ({
    forecastStartTime: new Date(Date.UTC(2026, 11, 30) + i * 86400000).toISOString(),
    condition: { text, code },
    temperatureMax: { value: 24 - i * 0.5, unit: '°C' }, temperatureMin: { value: 15 - i * 0.3, unit: '°C' },
    precipitation: { amount: { value: i === 2 ? 4.2 : 0, unit: 'mm' } },
    cloudCover: (30 + i * 8) / 100, humidity: (55 + i) / 100,
    astro: { sunrise: '2026-12-30T06:30:00+08:00', sunset: '2026-12-30T17:15:00+08:00' },
  }));
}

function weatherPayload(current = currentOf('小雨', '305'), extra = {}) {
  return {
    enabled: true, configured: true,
    settings: {
      apiHost: 'https://abc123.qweatherapi.com', locationName: '测试市 · 示范区',
      latitude: 30.25, longitude: 120.16, enabled: true, refreshMinutes: 30, hasApiKey: true,
    },
    current, forecast: forecast7(), updatedAt: '2026-12-30T10:05:00+08:00',
    error: null, attribution: ['https://developer.qweather.com/attribution.html'],
    ...extra,
  };
}

async function setupPage(t, browser, { payload, viewport = { width: 1440, height: 900 }, reducedMotion = 'no-preference', deviceScaleFactor = 1, hasTouch = false, getStatus = 200 } = {}) {
  const ctx = await newSQLiteContext(browser, { viewport, reducedMotion, deviceScaleFactor, hasTouch, guided: true });
  t.after(async () => { try { await ctx.close(); } catch { /* already closed */ } });
  seedSQLite(ctx, makeLayout());
  const ref = { payload, getStatus, refreshFail: false, putStatus: 200, requests: [], lastPut: null, savedKey: null };
  await ctx.route(ROUTE_RE, async (route) => {
    const req = route.request();
    const method = req.method();
    const url = new URL(req.url());
    let body = null;
    try { body = req.postData() ? JSON.parse(req.postData()) : null; } catch { body = null; }
    ref.requests.push({ method, path: url.pathname, body });
    const json = (status, data) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
    if (method === 'GET') {
      if (ref.getStatus !== 200) return json(ref.getStatus, { error: '模拟上游服务不可用' });
      const copy = structuredClone(ref.payload || {});
      if (copy.settings) delete copy.settings.apiKey;
      return json(200, copy);
    }
    if (method === 'PUT' && url.pathname.endsWith('/settings')) {
      ref.lastPut = body;
      if (ref.putStatus !== 200) return json(ref.putStatus, { error: 'API Key 校验失败（模拟）' });
      const { apiKey, ...rest } = body || {};
      if (apiKey) ref.savedKey = apiKey;
      ref.payload = {
        ...(ref.payload || {}), enabled: rest.enabled,
        configured: Boolean(rest.apiHost && ref.savedKey && Number.isFinite(rest.latitude) && Number.isFinite(rest.longitude)),
        settings: { ...(ref.payload?.settings || {}), ...rest, hasApiKey: Boolean(ref.savedKey) },
      };
      delete ref.payload.settings.enabled;
      const copy = structuredClone(ref.payload);
      delete copy.settings.apiKey;
      return json(200, { ...copy });
    }
    if (method === 'POST' && url.pathname.endsWith('/refresh')) {
      if (ref.refreshFail) return json(502, { error: '和风上游请求超时（模拟 502）' });
      if (ref.nextPayload) ref.payload = ref.nextPayload;
      else if (ref.payload?.configured && !ref.payload?.current) {
        ref.payload = { ...ref.payload, current: weatherPayload().current, forecast: forecast7() };
      }
      return json(200, ref.payload || {});
    }
    return route.fallback();
  });
  const externalRequests = [];
  const pageErrors = [];
  const sceneModuleRequests = [];
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', e => pageErrors.push(e.message));
  page.on('request', (request) => {
    const u = new URL(request.url());
    if (u.pathname.includes('weather-scene')) sceneModuleRequests.push(request.url());
    if ((u.protocol === 'http:' || u.protocol === 'https:') && u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') externalRequests.push(request.url());
  });
  t.after(() => {
    assert.deepEqual(pageErrors, [], `页面不得出现未捕获异常：${JSON.stringify(pageErrors)}`);
    assert.deepEqual(sceneModuleRequests, [], '浏览器绝不加载 weather-scene 模块');
  });
  await page.bringToFront();
  await page.goto('/');
  await page.bringToFront();
  await page.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 60000 });
  await page.evaluate(async () => {
    window.__weatherMod = await import('./js/weather.js');
    window.__stateMod = await import('./js/state.js');
    window.__floorsMod = await import('./js/floors.js');
  });
  return { ctx, page, ref, externalRequests };
}

async function enterEnv(page) {
  await page.locator('#mode-tabs .mode-btn[data-mode="env"]').click();
  await page.waitForFunction(() => window.__weatherMod.getWeatherState().cardVisible === true);
}

async function clickMode(page, mode) {
  await page.locator(`#mode-tabs .mode-btn[data-mode="${mode}"]`).click();
  await page.waitForFunction(m => window.__stateMod.state.currentMode === m && !window.__stateMod.state.editMode, mode);
}

async function assertCardVisibleRightHalf(page, label = '') {
  const box = await page.evaluate(() => {
    const el = document.getElementById('weather-panel-card');
    const b = el.getBoundingClientRect();
    const nav = document.getElementById('mode-tabs').getBoundingClientRect();
    return { x: b.x, y: b.y, width: b.width, height: b.height, left: b.left, right: b.right, top: b.top, bottom: b.bottom, vw: window.innerWidth, vh: window.innerHeight, hidden: el.hidden, navTop: nav.top };
  });
  assert.equal(box.hidden, false, `${label} 天气卡应显示`);
  assert.ok(box.width > 80 && box.height >= 44, `${label} 卡片尺寸合理：${JSON.stringify(box)}`);
  assert.ok(box.left >= box.vw * 0.5 - 0.5, `${label} 卡片位于视口右半区：left=${box.left} >= ${box.vw * 0.5}`);
  assert.ok(box.x >= 0 && box.y >= 0 && box.right <= box.vw + 0.5 && box.bottom <= box.vh + 0.5 && box.bottom <= box.navTop + 1, `${label} 卡片不出屏且不压底部导航：${JSON.stringify(box)}`);
  assert.ok((await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 1, `${label} 无横向溢出`);
}

async function assertCardHiddenNoLayout(page, label = '') {
  await page.waitForFunction(() => {
    const el = document.getElementById('weather-panel-card');
    return el.hidden && el.getClientRects().length === 0 && !window.__weatherMod.getWeatherState().cardVisible;
  }, null, { timeout: 8000 }).catch(async () => {
    const st = await page.evaluate(() => ({ hidden: document.getElementById('weather-panel-card').hidden, rects: document.getElementById('weather-panel-card').getClientRects().length, cur: window.__stateMod.state.currentMode, edit: window.__stateMod.state.editMode, sceneOpen: document.getElementById('scene-deck-toggle').classList.contains('active') }));
    assert.fail(`${label} 卡片未彻底隐藏：${JSON.stringify(st)}`);
  });
  assert.equal(await page.locator('#weather-panel-card').isVisible(), false, `${label} isVisible=false`);
  const state = await page.evaluate(() => ({
    bgRunning: window.__weatherMod.getWeatherState().bgAnimation?.running,
    bgRafs: window.__weatherMod.getWeatherState().bgAnimation?.pendingRafs,
    clockTimerActive: window.__weatherMod.getWeatherState().clockTimerActive,
    paused: document.getElementById('weather-panel-card').classList.contains('is-paused'),
    deckVar: document.body.style.getPropertyValue('--weather-deck-top'),
  }));
  assert.equal(state.clockTimerActive, false, `${label} 隐藏时时钟计时器暂停`);
  assert.equal(state.paused, true, `${label} 隐藏时图标 CSS 动画暂停`);
  assert.equal(state.deckVar, '', `${label} 不再使用设备栏让位变量`);
  assert.equal(state.bgRunning, false, `${label} 卡片背景动画 rAF 停止`);
  assert.equal(state.bgRafs, 0, `${label} 背景动画无残留 rAF 回调`);
}

test('纯逻辑/脱敏/无场景天气/daylight 原样/无左常驻与设备栏让位代码', () => {
  assert.equal(classifyWeather({ code: '100', text: '晴' }), 'sunny');
  assert.equal(classifyWeather({ code: '302', text: '雷阵雨' }), 'storm');
  const normalized = normalizeWeatherData({ enabled: true, configured: true, settings: { apiHost: 'https://abc123.qweatherapi.com', apiKey: SECRET_KEY, hasApiKey: true }, current: currentOf('小雨', '305'), forecast: forecast7() });
  assert.equal(normalized.settings.apiKey, undefined);
  assert.equal(normalized.current.humidity, 78);
  assert.ok(buildWeatherSettingsPayload({ apiHost: 'https://devapi.qweather.com', refreshMinutes: 30 }).error);

  assert.equal(fs.existsSync(path.join(APP_DIR, 'js/weather-scene.js')), false);
  assert.equal(fs.existsSync(path.join(APP_DIR, 'js/weather-animation.js')), true, '独立卡片背景动画模块存在');
  const read = rel => fs.readFileSync(path.join(APP_DIR, rel), 'utf8');
  const animJs = read('js/weather-animation.js');
  assert.equal(animJs.includes('scene.js') || animJs.includes('daylight.js') || animJs.includes('weather-perimeter-effects'), false, '背景动画模块与房屋场景零耦合');
  assert.ok(animJs.includes('rafPending'), '动画模块带单 pending rAF 守卫');
  assert.ok(animJs.includes('#a9cfff'), '夜间星点使用冷色星光绘制');
  assert.ok(animJs.includes('SOFT_CELL = 3') && animJs.includes("imageSmoothingQuality = 'high'"), '柔边云团/光束采用 SOFT_CELL=3 与高质量平滑放大');
  const weatherJs = read('js/weather.js');
  for (const forbidden of ['weather-scene', 'requestAnimationFrame', 'requestRender', 'requestFrame', 'daylight.js', 'scene.js', 'getContext(', '--weather-deck-top']) {
    assert.equal(weatherJs.includes(forbidden), false, `weather.js 不得包含 ${forbidden}`);
  }
  assert.ok(weatherJs.includes("./weather-animation.js"), 'weather.js 接入独立卡片背景动画模块');
  assert.equal(read('index.html').includes('weather-bg-canvas'), false, '背景 canvas 仅由 JS 在卡片内创建，不污染静态 HTML');
  assert.equal(read('css/weather.css').includes('--weather-deck-top'), false, 'CSS 无设备栏让位规则');
  assert.equal(read('index.html').includes('weather-canvas-2d'), false);
  const daylightHash = createHash('sha256').update(fs.readFileSync(path.join(APP_DIR, 'js/daylight.js'))).digest('hex');
  assert.equal(daylightHash, ORIGINAL_DAYLIGHT_SHA256, 'daylight.js 与原始日照逐字节一致');

  // Official clock-weather-card adaptation & inline Meteocons licensing / no runtime npm deps.
  assert.ok(fs.existsSync(path.join(APP_DIR, 'js/weather-physics.js')), '纯物理模块 weather-physics.js 存在');
  assert.ok(fs.existsSync(path.join(APP_DIR, 'js/weather-icons.js')), '内嵌图标模块 weather-icons.js 存在');
  const physicsJs = read('js/weather-physics.js');
  assert.equal(physicsJs.includes('window.') || physicsJs.includes('document.'), false, '物理模块保持纯 JS 无 DOM 依赖');
  assert.ok(physicsJs.includes('ba33e2cff1f63fff7eb8fb6e69cd418e48eee2a1'), '物理模块标注上游 commit');
  const iconsJs = read('js/weather-icons.js');
  assert.ok(iconsJs.includes('Copyright (c) 2020-present Bas Milius') && iconsJs.includes('3.0.0-next.10'), '图标模块标注 Meteocons MIT 版权与精确版本');
  const rootNotice = fs.readFileSync(path.resolve(APP_DIR, '..', 'THIRD_PARTY_NOTICES.md'), 'utf8');
  const appNotice = read('THIRD_PARTY_NOTICES.md');
  assert.equal(rootNotice, appNotice, '根目录与 3dhome 的 THIRD_PARTY_NOTICES.md 逐字节一致');
  assert.ok(rootNotice.includes('Patrick Kissling') && rootNotice.includes('Bas Milius'), '第三方许可声明包含 clock-weather-card 与 Meteocons 版权');
  const pkg = JSON.parse(read('package.json'));
  assert.equal(Boolean(pkg.dependencies['@meteocons/svg'] || pkg.dependencies['@meteocons/svg-static'] || pkg.devDependencies?.['@meteocons/svg']), false, '未新增 Meteocons 运行时 npm 依赖');
});

test('分类显隐矩阵：仅环境显示在右侧；照明/设备/安防/场景/编辑/家庭屏彻底隐藏且切回不重复请求', async (t) => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const { page, ref } = await setupPage(t, browser, { payload: weatherPayload() });
  await page.waitForFunction(() => document.getElementById('weather-panel-card').dataset.weatherState === 'enabled');
  // Initial category is lighting: weather card must already be hidden.
  await assertCardHiddenNoLayout(page, '初始照明分类');

  await enterEnv(page);
  await assertCardVisibleRightHalf(page, '环境分类');
  assert.equal(await page.evaluate(() => window.__weatherMod.getWeatherState().clockTimerActive), true, '环境显示时时钟运行');
  assert.equal(await page.locator('.weather-card-temp').textContent(), '22°C');

  // Environment left content tiles are visible and not overlapped by right card.
  const envLayout = await page.evaluate(() => {
    const box = el => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width }; };
    const tiles = [...document.querySelectorAll('#room-deck .room-tile')].filter(el => el.getClientRects().length).map(box);
    return { card: box(document.getElementById('weather-panel-card')), deck: box(document.getElementById('room-deck')), tiles, nav: box(document.getElementById('mode-tabs')), actions: box(document.getElementById('ui-stage-actions')) };
  });
  assert.ok(envLayout.tiles.length >= 1, '环境分组设备卡可见');
  assert.ok(nonOverlap(envLayout.card, envLayout.deck), '右侧天气卡与左侧环境设备栏不重叠');
  assert.ok(nonOverlap(envLayout.card, envLayout.nav), '不压底部导航');
  assert.ok(nonOverlap(envLayout.card, envLayout.actions), '不压顶部视图按钮');

  const reqCountAtEnv = ref.requests.length;
  for (const mode of ['lighting', 'devices', 'security']) {
    await clickMode(page, mode);
    await assertCardHiddenNoLayout(page, `分类 ${mode}`);
  }
  await clickMode(page, 'env');
  await page.waitForFunction(() => window.__weatherMod.getWeatherState().cardVisible && window.__weatherMod.getWeatherState().clockTimerActive);
  assert.equal(ref.requests.length, reqCountAtEnv, '在照明/设备/安防之间切换再回到环境不发起任何新天气请求');
  assert.equal(await page.locator('.weather-card-temp').textContent(), '22°C', '切回环境数据仍保持');

  // Scene deck open hides weather card even when currentMode is still env.
  await page.locator('#scene-deck-toggle').click();
  await assertCardHiddenNoLayout(page, '场景栏打开');
  await page.locator('#scene-deck-close').click();
  await page.waitForFunction(() => window.__weatherMod.getWeatherState().cardVisible && window.__weatherMod.getWeatherState().clockTimerActive);
  assert.equal(ref.requests.length, reqCountAtEnv, '场景栏开合切回不重复请求天气');

  // Edit mode hides; exiting edit returns to env card without weather refetch.
  await page.click('#btn-edit-toggle');
  await page.waitForFunction(() => window.__stateMod.state.editMode === true);
  await assertCardHiddenNoLayout(page, '编辑态');
  await page.click('#btn-edit-toggle');
  await page.waitForFunction(() => !window.__stateMod.state.editMode && window.__weatherMod.getWeatherState().cardVisible && window.__weatherMod.getWeatherState().clockTimerActive);
  assert.equal(ref.requests.length, reqCountAtEnv, '进出编辑态不重新请求天气');

  // Family screen hides card.
  await page.evaluate(() => { window.__stateMod.state.familyMode = true; document.body.classList.add('family-mode'); });
  await assertCardHiddenNoLayout(page, '家庭屏');
  await page.evaluate(() => { window.__stateMod.state.familyMode = false; document.body.classList.remove('family-mode'); });
  await page.waitForFunction(() => window.__weatherMod.getWeatherState().cardVisible && window.__weatherMod.getWeatherState().clockTimerActive);
});

test('无配置卡片、保存设置脱敏、停用状态与点击弹窗仅在环境分类出现', async (t) => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const unconfigured = {
    ...weatherPayload(), enabled: false, configured: false, current: null, forecast: [],
    settings: { apiHost: 'https://abc123.qweatherapi.com', locationName: '', latitude: null, longitude: null, enabled: false, refreshMinutes: 30, hasApiKey: false },
  };
  const { page, ref, externalRequests } = await setupPage(t, browser, { payload: unconfigured });
  await assertCardHiddenNoLayout(page, '未配置但在照明分类');
  await enterEnv(page);

  const card = page.locator('#weather-panel-card');
  assert.equal(await card.getAttribute('data-weather-state'), 'unconfigured');
  assert.match(await card.locator('.weather-card-clock').textContent(), /^\d{2}:\d{2}$/);
  assert.match(await card.innerText(), /天气未配置/);
  await assertCardVisibleRightHalf(page, '未配置环境卡');

  await card.click();
  await page.locator('#weather-dialog[open]').waitFor();
  await page.locator('#weather-banner').getByText('尚未配置天气服务').waitFor();
  await page.fill('#weather-api-host', 'https://abc123.qweatherapi.com');
  await page.fill('#weather-api-key', SECRET_KEY);
  await page.fill('#weather-location-name', '西湖测试点');
  await page.fill('#weather-latitude', '30.25');
  await page.fill('#weather-longitude', '120.16');
  await page.fill('#weather-refresh-minutes', '45');
  await page.locator('#weather-save-settings').click();
  await page.waitForFunction(() => document.getElementById('weather-settings-status')?.dataset.state === 'ok' && document.querySelector('#weather-panel-card .weather-card-temp')?.textContent === '22°C');
  assert.equal(ref.lastPut.apiKey, SECRET_KEY);
  assert.ok(ref.requests.filter(r => r.method === 'POST').every(r => r.body && Object.keys(r.body).length === 0));
  await page.locator('#weather-tab-settings').click();
  assert.equal(await page.locator('#weather-api-key').inputValue(), '');
  assert.match(await page.locator('#weather-api-key').getAttribute('placeholder'), /已保存密钥/);
  assert.equal(await page.evaluate(k => document.documentElement.outerHTML.includes(k), SECRET_KEY), false);
  assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
  assert.deepEqual(externalRequests, []);

  // Non-env hides configured card too.
  await page.click('#weather-dialog-close');
  await clickMode(page, 'lighting');
  await assertCardHiddenNoLayout(page, '配置完成后照明分类仍隐藏');
});

test('clock-weather-card 内容、CSS 动态图标、每日趋势、预报弹窗与日照不变（环境分类下）', async (t) => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const { page, ref, externalRequests } = await setupPage(t, browser, { payload: weatherPayload() });
  await enterEnv(page);
  const card = page.locator('#weather-panel-card');
  await assertCardVisibleRightHalf(page, '环境天气卡');

  const clockBefore = await page.evaluate(() => {
    const d = new Date();
    return { text: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`, weekday: `星期${'日一二三四五六'[d.getDay()]}` };
  });
  const shownClock = await card.locator('.weather-card-clock').textContent();
  const clockAfter = await page.evaluate(() => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; });
  assert.ok(shownClock === clockBefore.text || shownClock === clockAfter);
  assert.match(await card.locator('.weather-card-date').textContent(), new RegExp(clockBefore.weekday));
  assert.equal(await card.locator('.weather-card-temp').textContent(), '22°C');
  assert.equal(await card.locator('.weather-card-condition').textContent(), '小雨');
  assert.equal(await card.locator('.weather-card-icon svg.weather-anim').count(), 1);
  assert.equal(await card.locator('.weather-strip-col').count(), 4);
  assert.equal(await card.locator('.weather-strip-bar-seg').count(), 4);
  assert.equal((await card.innerText()).includes('AQI'), false);
  assert.equal(await card.locator('#weather-panel-card img').count(), 0, '图标为内嵌 SVG 而非外链 img');
  const iconStructure = await page.evaluate(() => {
    const main = document.querySelector('#weather-panel-card .weather-card-icon svg.weather-anim');
    const minis = [...document.querySelectorAll('#weather-panel-card .weather-strip-icon svg.wx-mini')];
    return {
      viewBox: main?.getAttribute('viewBox'),
      mainSmil: main ? main.querySelectorAll('animate, animateTransform').length : 0,
      iconFile: document.querySelector('#weather-panel-card .weather-card-icon')?.dataset.iconFile,
      miniCount: minis.length,
      miniSmil: minis.map(m => m.querySelectorAll('animate, animateTransform').length),
      miniFiles: minis.map(m => m.closest('.weather-strip-icon')?.dataset.iconFile),
    };
  });
  assert.equal(iconStructure.viewBox, '0 0 128 128');
  assert.ok(iconStructure.mainSmil > 0, '主图标为 Meteocons fill 带 SMIL 动画元素');
  assert.equal(iconStructure.iconFile, 'rain');
  assert.equal(iconStructure.miniCount, 4);
  assert.ok(iconStructure.miniSmil.every(n => n === 0), '预报小图标全部为 svg-static（无 SMIL 动画元素）');
  assert.deepEqual(iconStructure.miniFiles, ['clear-day', 'partly-cloudy-day', 'raindrop', 'thunderstorms-rain']);

  const lightSnapshot = () => page.evaluate(async () => {
    const s = await import('./js/scene.js');
    return { keyI: s.key.intensity, ambI: s.amb.intensity, hemiI: s.hemi.intensity, keyHex: s.key.color.getHexString(), bgCss: document.documentElement.style.getPropertyValue('--scene-background'), groups: s.scene.children.filter(c => (c.name || '').includes('weather')).length, canvases: document.querySelectorAll('#canvas-wrap canvas').length };
  });
  const beforeLights = await lightSnapshot();
  const cases = [
    ['snow', 'snowy', currentOf('大雪', '403'), 'snow'],
    ['sunny', 'sunny', currentOf('晴', '100'), 'clear-day'],
    ['storm', 'lightning-rainy', currentOf('雷阵雨', '302'), 'thunderstorms-rain'],
    ['fog', 'fog', currentOf('雾', '501'), 'fog-day'],
  ];
  for (const [expected, officialState, current, iconFile] of cases) {
    ref.nextPayload = weatherPayload(current);
    await card.click();
    await page.locator('#weather-dialog[open]').waitFor();
    assert.equal(await page.locator('.weather-day-card').count(), 7);
    assert.equal(await page.locator('#weather-dialog .weather-day-icon svg.meteocon-static').count(), 7, '弹窗预报卡同样使用静态 Meteocons SVG');
    await page.click('#weather-refresh');
    await page.waitForFunction(kind => document.querySelector('#weather-panel-card')?.dataset.weatherKind === kind, expected);
    assert.equal(await card.locator('.weather-card-icon').getAttribute('data-kind'), expected);
    const iconAnim = await page.evaluate(() => {
      const el = document.querySelector('#weather-panel-card .weather-card-icon');
      const svg = el?.querySelector('svg.weather-anim');
      return {
        officialState: el?.dataset.officialState, iconFile: el?.dataset.iconFile, viewBox: svg?.getAttribute('viewBox'),
        smil: svg ? svg.querySelectorAll('animate, animateTransform').length : 0,
        paused: svg?.animationsPaused?.(),
      };
    });
    assert.deepEqual(iconAnim, { officialState, iconFile, viewBox: '0 0 128 128', smil: iconAnim.smil, paused: false });
    assert.ok(iconAnim.smil > 0, `${officialState} 主图标含真实 SMIL 动画节点`);
    assert.equal(iconAnim.iconFile, iconFile);
    await page.locator('.weather-day-card').first().click();
    assert.equal(await card.locator('.weather-card-icon').getAttribute('data-kind'), expected, '点预报不覆盖卡片当前图标');
    await page.click('#weather-dialog-close');
    await page.locator('#weather-dialog').waitFor({ state: 'hidden' });
  }
  assert.deepEqual(await lightSnapshot(), beforeLights, '天气切换完全不改变场景灯光/背景，且无场景组或天气画布');
  assert.deepEqual(externalRequests, []);
});

test('卡片内部背景天气动画：六类像素差异/随时间变化、持久 canvas、单 rAF 生命周期与 reduced-motion 停帧', async (t) => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const { page, ref } = await setupPage(t, browser, { payload: weatherPayload() });
  await enterEnv(page);
  await page.waitForFunction(() => window.__weatherMod.getWeatherState().bgAnimation?.running === true);

  const meta = await page.evaluate(() => {
    const c = document.querySelector('#weather-panel-card .weather-bg-canvas');
    const content = document.querySelector('#weather-panel-card .weather-card-content');
    const cs = getComputedStyle(c), contentCs = getComputedStyle(content);
    window.__bgCanvasNode = c;
    return { inCard: document.getElementById('weather-panel-card').contains(c), position: cs.position, pe: cs.pointerEvents, zCanvas: Number(cs.zIndex || 0), zContent: Number(contentCs.zIndex || 0), radius: cs.borderRadius, overflow: getComputedStyle(document.getElementById('weather-panel-card')).overflow };
  });
  assert.equal(meta.inCard, true, '背景 canvas 位于卡片内部');
  assert.equal(meta.position, 'absolute');
  assert.equal(meta.pe, 'none', '背景 canvas pointer-events:none');
  assert.ok(meta.zContent > meta.zCanvas, '内容层在背景动画之上');
  assert.equal(meta.overflow, 'hidden', '卡片圆角裁切背景 canvas');
  assert.notEqual(meta.radius, '0px');

  // Six weather kinds through real weather refresh: distinct pixel hashes and time-varying frames.
  const kindSpecs = [['sunny', '晴', '100'], ['cloudy', '多云', '101'], ['rain', '小雨', '305'], ['snow', '大雪', '403'], ['storm', '雷阵雨', '302'], ['fog', '雾', '501']];
  const hashes = [];
  for (const [kind, text, code] of kindSpecs) {
    ref.nextPayload = weatherPayload(currentOf(text, code));
    await page.locator('#weather-panel-card').click();
    await page.locator('#weather-dialog[open]').waitFor();
    await page.click('#weather-refresh');
    await page.waitForFunction(k => document.querySelector('#weather-panel-card')?.dataset.weatherKind === k, kind);
    await page.click('#weather-dialog-close');
    await page.locator('#weather-dialog').waitFor({ state: 'hidden' });
    await page.waitForFunction(() => { const b = window.__weatherMod.getWeatherState().bgAnimation; return b.running === true && b.pendingRafs === 1; });
    const s0 = await page.evaluate(() => window.__weatherMod.getWeatherState().bgAnimation);
    assert.equal(s0.kind, kind);
    assert.equal(s0.inCard, true);
    const expectedOfficial = { sunny: 'sunny', cloudy: 'partlycloudy', rain: 'rainy', snow: 'snowy', storm: 'lightning-rainy', fog: 'fog' }[kind];
    assert.equal(s0.officialState, expectedOfficial, `${kind} 对应官方 weather state ${expectedOfficial}`);
    assert.equal(s0.scene.sun, expectedOfficial === 'sunny' || expectedOfficial === 'partlycloudy', `${kind}（官方 ${expectedOfficial}）场景 sun 标志符合官方效果`);
    if (kind === 'rain') assert.ok(s0.scene.drops > 0 && s0.scene.terminal === 700, 'rain 有官方 700 终端速度雨滴');
    if (kind === 'snow') assert.ok(s0.scene.flakes > 0 && s0.scene.stars === 0, 'snow 仍为下落白点雪花且无星点');
    if (kind === 'storm') assert.ok(s0.effects.lightning === true && s0.effects.rain === 55, 'storm 对应 lightning-rainy 雨+闪电参数');
    if (kind === 'fog') assert.equal(s0.scene.fog, 14, 'fog 保持官方固定 14 条雾带');
    assert.equal(s0.softCell, 3, `${kind} soften 离屏分辨率为 SOFT_CELL=3`);
    assert.deepEqual(s0.smoothing, { enabled: true, quality: 'high', offscreenEnabled: true, offscreenQuality: 'high' }, `${kind} 主/离屏 context 高质量 imageSmoothing 开启`);
    if (kind === 'cloudy') assert.ok(s0.scene.clouds === 4, '多云（partlycloudy）保留官方 4 朵云团几何');
    assert.equal(await page.evaluate(() => document.querySelector('#weather-panel-card .weather-bg-canvas') === window.__bgCanvasNode), true, '重渲染后仍是同一个 canvas 节点');
    await page.waitForFunction(h => window.__weatherMod.getWeatherState().bgAnimation.pixelHash !== h, s0.pixelHash, { timeout: 5000 });
    const s1 = await page.evaluate(() => window.__weatherMod.getWeatherState().bgAnimation);
    assert.notEqual(s1.pixelHash, s0.pixelHash, `${kind} 像素随时间变化`);
    assert.ok(s1.frameCount > s0.frameCount, `${kind} 帧计数推进`);
    assert.ok(s1.pendingRafs <= 1, '同时最多 1 个 pending rAF');
    hashes.push(s1.pixelHash);
  }
  assert.equal(new Set(hashes).size, kindSpecs.length, `六种天气背景像素特征各不相同：${hashes}`);

  // Dialog open stops background loop; close resumes single loop (open's own cache GET allowed once).
  await page.locator('#weather-panel-card').click();
  await page.locator('#weather-dialog[open]').waitFor();
  await page.waitForFunction(() => { const b = window.__weatherMod.getWeatherState().bgAnimation; return !b.running && b.pendingRafs === 0; });
  const frozenHash = await page.evaluate(() => window.__weatherMod.getWeatherState().bgAnimation.pixelHash);
  await page.waitForTimeout(260);
  assert.equal(await page.evaluate(() => window.__weatherMod.getWeatherState().bgAnimation.pixelHash), frozenHash, 'dialog 打开时像素冻结');
  await page.click('#weather-dialog-close');
  await page.locator('#weather-dialog').waitFor({ state: 'hidden' });
  await page.waitForFunction(() => window.__weatherMod.getWeatherState().bgAnimation.running && window.__weatherMod.getWeatherState().bgAnimation.pendingRafs === 1);
  await page.waitForTimeout(120); // drain dialog-open cache GET
  const reqBeforeLifecycle = ref.requests.length;

  // Rapid non-env/env switches: exact startCount per resume (no duplicate loops) and no weather refetch.
  const start0 = (await page.evaluate(() => window.__weatherMod.getWeatherState())).bgAnimation.startCount;
  let envReturns = 0;
  for (const mode of ['lighting', 'env', 'security', 'env', 'devices', 'env']) {
    await clickMode(page, mode);
    if (mode === 'env') {
      envReturns++;
      await page.waitForFunction(() => { const b = window.__weatherMod.getWeatherState().bgAnimation; return b.running && b.pendingRafs === 1; });
    } else {
      await assertCardHiddenNoLayout(page, mode);
    }
  }
  const startAfter = (await page.evaluate(() => window.__weatherMod.getWeatherState())).bgAnimation.startCount;
  assert.equal(startAfter - start0, envReturns, `每次回环境仅启动 1 个循环（预期 +${envReturns}，实际 +${startAfter - start0}）`);
  assert.equal(ref.requests.length, reqBeforeLifecycle, '生命周期/分类切换不增加天气 API 请求');

  // document.hidden pauses and resumes background rAF.
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
  await page.waitForFunction(() => !window.__weatherMod.getWeatherState().bgAnimation.running);
  await page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
  await page.waitForFunction(() => { const b = window.__weatherMod.getWeatherState().bgAnimation; return b.running && b.pendingRafs === 1; });

  // Reduced-motion context: zero running rAF, static pixels and zero frameCount growth.
  const rm = await setupPage(t, browser, { payload: weatherPayload(), reducedMotion: 'reduce' });
  await enterEnv(rm.page);
  await rm.page.waitForTimeout(120);
  const r0 = await rm.page.evaluate(() => window.__weatherMod.getWeatherState().bgAnimation);
  assert.equal(r0.running, false);
  assert.equal(r0.pendingRafs, 0);
  await rm.page.waitForTimeout(420);
  const r1 = await rm.page.evaluate(() => window.__weatherMod.getWeatherState().bgAnimation);
  assert.equal(r1.running, false);
  assert.equal(r1.pixelHash, r0.pixelHash, 'reduced-motion 像素完全静止');
  assert.equal(r1.frameCount, r0.frameCount, 'reduced-motion 无动画帧递增');
  await rm.ctx.close();

  // DPR=2 backing store sizing matches CSS size * dpr and survives resize.
  const hi = await setupPage(t, browser, { payload: weatherPayload(), viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, reducedMotion: 'reduce', hasTouch: true });
  await enterEnv(hi.page);
  const d0 = await hi.page.evaluate(() => window.__weatherMod.getWeatherState().bgAnimation);
  assert.equal(d0.dpr, 2);
  assert.equal(d0.width, Math.round(d0.cssWidth * 2));
  assert.equal(d0.height, Math.round(d0.cssHeight * 2));
  await hi.page.setViewportSize({ width: 340, height: 880 });
  await hi.page.waitForFunction(prevW => window.__weatherMod.getWeatherState().bgAnimation.cssWidth !== prevW, d0.cssWidth);
  const d1 = await hi.page.evaluate(() => window.__weatherMod.getWeatherState().bgAnimation);
  assert.equal(d1.width, Math.round(d1.cssWidth * 2), 'resize 后 backing store 按 DPR=2 重算');
  assert.equal(d1.running, false, 'reduced-motion resize 后不启动 rAF');
  await hi.ctx.close();
});

test('reduced-motion 关图标动画；隐藏/编辑暂停生命周期；多视口环境分类右半区完整显示', async (t) => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const { page } = await setupPage(t, browser, { payload: weatherPayload(currentOf('晴', '100')), reducedMotion: 'reduce' });
  await assertCardHiddenNoLayout(page, 'reduced 初始照明');
  await enterEnv(page);
  assert.equal(await page.evaluate(() => window.__weatherMod.getWeatherState().motionReduced), true);
  const reducedSmil = await page.evaluate(async () => {
    const svg = document.querySelector('#weather-panel-card .weather-card-icon svg.weather-anim');
    if (!svg || typeof svg.animationsPaused !== 'function') return { ok: false };
    const t0 = svg.getCurrentTime();
    await new Promise(r => setTimeout(r, 240));
    const t1 = svg.getCurrentTime();
    return { ok: svg.animationsPaused() === true && t0 === t1, t0, t1, paused: svg.animationsPaused() };
  });
  assert.equal(reducedSmil.ok, true, `reduced-motion 下 Meteocons SMIL 暂停且时间轴不走：${JSON.stringify(reducedSmil)}`);
  assert.equal(await page.evaluate(() => 'tickWeather' in window.__weatherMod), false);

  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
  await page.waitForFunction(() => window.__weatherMod.getWeatherState().clockTimerActive === false);
  assert.equal(await page.evaluate(() => document.getElementById('weather-panel-card').classList.contains('is-paused')), true);
  await page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
  await page.waitForFunction(() => window.__weatherMod.getWeatherState().clockTimerActive === true);

  for (const vp of [{ width: 1492, height: 1440 }, { width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1024, height: 768 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(vp);
    await page.waitForTimeout(120);
    await assertCardVisibleRightHalf(page, `DPR1 ${vp.width}x${vp.height} 环境卡`);
    await clickMode(page, 'lighting');
    await assertCardHiddenNoLayout(page, `DPR1 ${vp.width}x${vp.height} 照明隐藏`);
    await enterEnv(page);
  }

  for (const vp of [{ width: 390, height: 844, dpr: 2 }, { width: 768, height: 1024, dpr: 2 }]) {
    const ctx = await newSQLiteContext(browser, { viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: vp.dpr, reducedMotion: 'reduce', guided: true });
    t.after(async () => { try { await ctx.close(); } catch {} });
    seedSQLite(ctx, makeLayout());
    await ctx.route(ROUTE_RE, route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(weatherPayload()) }));
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', e => errs.push(e.message));
    await p.bringToFront();
    await p.goto('/');
    await p.locator('#boot-loader').waitFor({ state: 'hidden', timeout: 35000 });
    await p.locator('#mode-tabs .mode-btn[data-mode="env"]').click();
    await p.waitForFunction(() => !document.getElementById('weather-panel-card').hidden && document.getElementById('weather-panel-card').getClientRects().length > 0);
    const box = await p.evaluate(() => {
      const b = document.getElementById('weather-panel-card').getBoundingClientRect();
      return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height, vw: innerWidth, vh: innerHeight };
    });
    assert.ok(box.left >= box.vw * 0.5 && box.right <= box.vw && box.height >= 44, `DPR2 右半区紧凑卡：${JSON.stringify(box)}`);
    assert.equal(await p.locator('#weather-panel-card .weather-card-strip').isVisible(), false, '窄屏紧凑版隐藏横条');
    const img = await p.screenshot({ timeout: 40000 });
    assert.equal(img.readUInt32BE(16), Math.round(vp.width * vp.dpr));
    assert.deepEqual(errs, []);
    await ctx.close();
  }
});

test('错误态（刷新 502、PUT 400、初始 502/404）在环境分类下正确显示', async (t) => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const { page, ref, ctx: mobileCtx } = await setupPage(t, browser, { payload: weatherPayload(), viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', hasTouch: true });
  await enterEnv(page);
  await assertCardVisibleRightHalf(page, '手机环境卡');

  ref.refreshFail = true;
  await page.locator('#weather-panel-card').click();
  await page.locator('#weather-dialog[open]').waitFor();
  await page.click('#weather-refresh');
  await page.locator('#weather-refresh-status').getByText(/和风上游请求超时/).waitFor();
  await page.click('#weather-dialog-close');
  await page.locator('#weather-dialog').waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.getElementById('weather-panel-card')?.dataset.error === 'true');
  assert.match(await page.locator('.weather-card-error').textContent(), /更新异常/);
  assert.equal(await page.locator('.weather-card-temp').textContent(), '22°C');

  await page.locator('#weather-panel-card').click();
  await page.click('#weather-tab-settings');
  ref.putStatus = 400;
  await page.fill('#weather-api-key', 'bad-key');
  await page.click('#weather-save-settings');
  await page.locator('#weather-settings-status').getByText(/API Key 校验失败/).waitFor();
  await mobileCtx.close();

  const errState = await setupPage(t, browser, { payload: weatherPayload(), getStatus: 502 });
  await enterEnv(errState.page);
  assert.equal(await errState.page.locator('#weather-panel-card').getAttribute('data-weather-state'), 'unavailable');
  assert.equal(await errState.page.locator('#weather-panel-card .weather-card-error').count(), 1);
  await errState.page.locator('#weather-panel-card').click();
  await errState.page.locator('#weather-dialog[open]').waitFor();
  assert.match(await errState.page.locator('#weather-banner').innerText(), /HTTP 502/);
  await errState.ctx.close();

  const notFound = await setupPage(t, browser, { payload: null, getStatus: 404 });
  await enterEnv(notFound.page);
  assert.match(await notFound.page.locator('#weather-panel-card').innerText(), /天气暂不可用/);
});

const closeEnough = (actual, expected, eps = 1e-6) => assert.ok(Math.abs(actual - expected) <= eps, `期望 ${expected}（±${eps}），实际 ${actual}`);
const starNightSample = (scene, i) => scene.stars[i];

test('官方 weather-scene 物理移植：effects/windDrift/雨滴溅落反弹/冰雹两跳/风雪云移/闪电生命周期与 QWeather 映射、Meteocons 映射', () => {
  // effectsFor (ported from upstream test/unit/utils/weather-scene.test.ts).
  for (const state of ['sunny', 'clear', 'clear-night']) {
    assert.deepEqual(effectsFor(state, false), { sun: true });
    assert.deepEqual(effectsFor(state, true), { stars: 60 });
  }
  assert.deepEqual(effectsFor('partlycloudy', false), { sun: true, clouds: 4 });
  assert.deepEqual(effectsFor('partlycloudy', true), { stars: 40, clouds: 4 });
  const fixedEffects = [
    ['cloudy', { clouds: 10 }], ['fog', { fog: 14 }], ['hail', { hail: 30 }], ['lightning', { lightning: true }],
    ['lightning-rainy', { rain: 55, terminal: 800, lightning: true }], ['pouring', { rain: 90, terminal: 950 }],
    ['rainy', { rain: 40, terminal: 700 }], ['snowy', { snow: 60 }], ['snowy-rainy', { rain: 20, terminal: 650, snow: 35 }],
    ['windy', { gusts: 10 }], ['windy-variant', { gusts: 10 }], ['windy-exceptional', { gusts: 22 }],
  ];
  for (const [state, eff] of fixedEffects) {
    assert.deepEqual(effectsFor(state, false), eff);
    assert.deepEqual(effectsFor(state, true), eff);
  }
  for (const state of [null, 'exceptional', 'unknown', 'partlycloudy-night', 'constructor']) {
    assert.equal(effectsFor(state, false), undefined);
  }

  // windDrift unit conversion, caps and unknown handling + QWeather wind wrapper.
  closeEnough(windDrift(10, 'm/s'), 250);
  closeEnough(windDrift(36, 'km/h'), 250);
  closeEnough(windDrift(10, 'mph'), 111.76);
  closeEnough(windDrift(-4, 'm/s'), -100);
  assert.equal(windDrift(200, 'km/h'), 400);
  assert.equal(windDrift(-200, 'km/h'), -400);
  for (const [s, u] of [[undefined, 'km/h'], [null, 'km/h'], ['calm', 'km/h'], [10, undefined], [10, 'Bft']]) assert.equal(windDrift(s, u), 0);
  assert.equal(windDriftForWind({ speed: { value: 36, unit: 'km/h' } }), 250);
  assert.equal(windDriftForWind({ speed: { value: 5, unit: '米/秒' } }), 125);
  assert.equal(windDriftForWind(null), 0);

  // seededRandom & twinkle.
  assert.deepEqual(Array.from({ length: 100 }, seededRandom(1)), Array.from({ length: 100 }, seededRandom(1)));
  assert.ok(Array.from({ length: 50 }, seededRandom(7)).every(v => v >= 0 && v < 1));
  const star = { x: 0, y: 0, r: 1, phase: 0, speed: 1 };
  closeEnough(twinkle(star, -Math.PI / 2), 0.25);
  closeEnough(twinkle(star, Math.PI / 2), 0.85);

  // Night star physics stays static in x/y across steps (no fall/drift), while twinkle varies with time.
  const nightStars = createScene(effectsFor('sunny', true), 400, 300, 0, seededRandom(1));
  assert.ok(nightStars.stars.length > 0);
  const starBefore = nightStars.stars.map(s => ({ x: s.x, y: s.y, r: s.r }));
  for (let i = 0; i < 60; i++) step(nightStars, 1 / 30);
  assert.deepEqual(nightStars.stars.map(s => ({ x: s.x, y: s.y, r: s.r })), starBefore, '夜间星点 step 后 x/y/r 完全不变');
  assert.ok(nightStars.time > 1.9);
  const twSamples = [0, 0.3, 0.6, 0.9, 1.2].map(t => twinkle(starNightSample(nightStars, 0), t));
  assert.ok(new Set(twSamples.map(v => v.toFixed(4))).size >= 3 && twSamples.every(v => v >= 0.25 - 1e-9 && v <= 0.85 + 1e-9), 'twinkle 随时间产生不同明暗值');
  const snowOnly = createScene(effectsFor('snowy', false), 400, 300, 0, seededRandom(1));
  assert.ok(snowOnly.flakes.length > 0 && snowOnly.stars.length === 0, 'snow 场景只有雪花无星星');

  const constant = value => () => value;
  const emptyScene = (overrides = {}) => ({
    width: 400, height: 200, wind: 0, terminal: 700, random: constant(0.5),
    drops: [], droplets: [], flakes: [], hail: [], clouds: [], fog: [], stars: [], gusts: [],
    sun: false, sunAngle: 0, lightning: false, nextStrike: 10, flash: 0, bolt: null, time: 0, ...overrides,
  });

  // createScene scaling / fixed cloud counts / upwind spawn.
  assert.equal(createScene({ rain: 40 }, 400, 200, 0, seededRandom(1)).drops.length, 40);
  const wide = createScene({ rain: 90, stars: 60, gusts: 10, hail: 30 }, 800, 200, 0, seededRandom(1));
  assert.deepEqual([wide.drops.length, wide.stars.length, wide.gusts.length, wide.hail.length], [180, 120, 20, 60]);
  const wideClouds = createScene({ clouds: 4, fog: 6 }, 1200, 200, 0, seededRandom(1));
  assert.deepEqual([wideClouds.clouds.length, wideClouds.fog.length], [4, 6]);
  const emptyCreated = createScene({}, 400, 200, 0, seededRandom(1));
  assert.ok([emptyCreated.drops, emptyCreated.flakes, emptyCreated.hail, emptyCreated.clouds, emptyCreated.fog, emptyCreated.stars, emptyCreated.gusts].every(l => !l.length));
  assert.deepEqual([emptyCreated.sun, emptyCreated.lightning], [false, false]);
  const spread = createScene({ clouds: 6, stars: 60 }, 400, 400, 0, seededRandom(1));
  assert.ok(Math.max(...spread.clouds.map(c => c.y)) > 200 && Math.max(...spread.stars.map(s => s.y)) > 300);
  const upwind = createScene({ rain: 40, terminal: 700 }, 400, 700, 350, seededRandom(1));
  assert.ok(Math.min(...upwind.drops.map(d => d.x)) < -100);

  // Rain gravity -> terminal + wind drift.
  const rainScene = emptyScene({ wind: 100, drops: [{ x: 50, y: 0, vy: 0 }] });
  step(rainScene, 0.1);
  closeEnough(rainScene.drops[0].x, 60);
  closeEnough(rainScene.drops[0].y, GRAVITY * 0.1 * 0.1);
  closeEnough(rainScene.drops[0].vy, GRAVITY * 0.1);
  step(rainScene, 0.5);
  assert.equal(rainScene.drops[0].vy, 700);

  // Splash & droplet single bounce then removal.
  const splashScene = emptyScene({ drops: [{ x: 50, y: 195, vy: 700 }], random: constant(0.1) });
  step(splashScene, 0.01);
  assert.ok(splashScene.drops[0].y <= 0 && splashScene.droplets.length >= 2 && splashScene.droplets.every(d => Math.abs(d.x - 50) < 2 && d.vy < 0));
  const dryScene = emptyScene({ drops: [{ x: 50, y: 195, vy: 700 }], random: constant(0.9) });
  step(dryScene, 0.01);
  assert.equal(dryScene.droplets.length, 0);
  const bounceScene = emptyScene({ droplets: [{ x: 100, y: 199, vx: 50, vy: 100, life: DROPLET_LIFE, bounced: false }] });
  step(bounceScene, 0.01);
  assert.equal(bounceScene.droplets[0].bounced, true);
  closeEnough(bounceScene.droplets[0].vy, -(100 + GRAVITY * 0.01) * BOUNCE);
  closeEnough(bounceScene.droplets[0].vx, 50 * BOUNCE);
  bounceScene.droplets = [{ x: 100, y: 199, vx: 0, vy: 100, life: 0.6, bounced: true }];
  step(bounceScene, 0.01);
  assert.equal(bounceScene.droplets.length, 0);
  const lifeScene = emptyScene({ droplets: [{ x: 100, y: 50, vx: 0, vy: 100, life: 0.005, bounced: false }] });
  step(lifeScene, 0.01);
  assert.equal(lifeScene.droplets.length, 0);

  // Hail two bounces with sideways kick, recycle above after HAIL_BOUNCES, gravity slows rise.
  const hailScene = emptyScene({ hail: [{ x: 100, y: 197, vx: 0, vy: HAIL_TERMINAL, r: 2, bounces: 0 }], random: constant(1) });
  step(hailScene, 0.01);
  assert.equal(hailScene.hail[0].bounces, 1);
  closeEnough(hailScene.hail[0].vy, -HAIL_TERMINAL * HAIL_BOUNCE);
  assert.equal(hailScene.hail[0].vx, 60);
  assert.equal(hailScene.hail[0].y, 198);
  hailScene.hail = [{ x: 100, y: 197, vx: 30, vy: HAIL_TERMINAL, r: 2, bounces: HAIL_BOUNCES }];
  step(hailScene, 0.01);
  assert.deepEqual({ vx: hailScene.hail[0].vx, vy: hailScene.hail[0].vy, bounces: hailScene.hail[0].bounces }, { vx: 0, vy: HAIL_TERMINAL, bounces: 0 });
  assert.ok(hailScene.hail[0].y <= 0);
  const riseScene = emptyScene({ hail: [{ x: 100, y: 100, vx: 0, vy: -300, r: 2, bounces: 0 }] });
  step(riseScene, 0.1);
  closeEnough(riseScene.hail[0].vy, -300 + GRAVITY * 0.1);

  // Snow recycle + wind wrap; clouds/fog wind; gusts direction & strength.
  const snowScene = emptyScene({ flakes: [{ x: 100, y: 202, vy: 40, r: 2, phase: 0 }] });
  step(snowScene, 0.01);
  assert.equal(snowScene.flakes[0].y, -2);
  snowScene.wind = 400;
  snowScene.flakes[0].x = 401.9;
  step(snowScene, 0.01);
  assert.ok(snowScene.flakes[0].x < 10);
  snowScene.wind = -400;
  snowScene.flakes[0].x = -1.9;
  step(snowScene, 0.01);
  assert.ok(snowScene.flakes[0].x > 390);
  const cloudScene = emptyScene({ clouds: [{ x: 100, y: 20, r: 10, speed: 10 }], fog: [{ x: 0, y: 100, w: 600, h: 40, speed: 10 }] });
  step(cloudScene, 1);
  assert.deepEqual([cloudScene.clouds[0].x, cloudScene.fog[0].x], [110, 10]);
  cloudScene.clouds[0].x = 421;
  step(cloudScene, 1);
  assert.equal(cloudScene.clouds[0].x, -13);
  const windCloudScene = emptyScene({ wind: -100, clouds: [{ x: 100, y: 20, r: 10, speed: 10 }] });
  step(windCloudScene, 1);
  assert.equal(windCloudScene.clouds[0].x, 100 - 10 - 20);
  const gustScene = emptyScene({ gusts: [{ x: 100, y: 50, len: 50, speed: 400, phase: 0 }], random: constant(0.5) });
  step(gustScene, 0.1);
  assert.equal(gustScene.gusts[0].x, 140);
  gustScene.gusts[0].x = 449;
  step(gustScene, 0.01);
  assert.deepEqual({ x: gustScene.gusts[0].x, y: gustScene.gusts[0].y }, { x: -100, y: 100 });
  const westGust = emptyScene({ wind: -100, gusts: [{ x: 100, y: 50, len: 50, speed: 400, phase: 0 }] });
  step(westGust, 0.1);
  assert.equal(westGust.gusts[0].x, 50);
  westGust.gusts[0].x = -49;
  step(westGust, 0.01);
  assert.equal(westGust.gusts[0].x, 500);

  // Sun spin and lightning strike/flash decay/bolt lifetime/no-strike guard.
  const sunScene = emptyScene({ sun: true });
  step(sunScene, 10);
  closeEnough(sunScene.sunAngle, 0.8);
  const strikeScene = emptyScene({ lightning: true, nextStrike: 0.01, random: seededRandom(3) });
  step(strikeScene, 0.02);
  assert.equal(strikeScene.flash, 1);
  assert.equal(strikeScene.bolt.life, BOLT_LIFE);
  assert.equal(strikeScene.bolt.points[0][1], 0);
  assert.ok(strikeScene.bolt.points.at(-1)[1] >= 0.55 * 200);
  assert.ok(strikeScene.nextStrike >= 3);
  const fadeScene = emptyScene({ lightning: true, flash: 1, bolt: { points: [[0, 0]], life: BOLT_LIFE } });
  step(fadeScene, 0.1);
  closeEnough(fadeScene.flash, 0.6);
  closeEnough(fadeScene.bolt.life, BOLT_LIFE - 0.1);
  step(fadeScene, 0.3);
  assert.equal(fadeScene.flash, 0);
  assert.equal(fadeScene.bolt, null);
  const noStorm = emptyScene({ nextStrike: 0 });
  step(noStorm, 1);
  assert.equal(noStorm.bolt, null);

  // QWeather -> official weather state mapping (independent from legacy six-class classifyWeather).
  const stateCases = [
    ['100', '晴', 'sunny'], ['150', '晴', 'sunny'], ['101', '多云', 'partlycloudy'], ['103', '晴间多云', 'partlycloudy'],
    ['152', '少云', 'partlycloudy'], ['104', '阴', 'cloudy'], ['305', '小雨', 'rainy'], ['306', '中雨', 'rainy'],
    ['310', '暴雨', 'pouring'], ['311', '大暴雨', 'pouring'], ['317', '暴雨到大暴雨', 'pouring'],
    ['302', '雷阵雨', 'lightning-rainy'], ['400', '小雪', 'snowy'], ['403', '暴雪', 'snowy'], ['404', '雨夹雪', 'snowy-rainy'],
    ['501', '雾', 'fog'], ['502', '霾', 'fog'],
  ];
  for (const [code, text, expected] of stateCases) assert.equal(mapQWeatherToWeatherState({ code, text }), expected, `${code} ${text} -> ${expected}`);
  assert.equal(mapQWeatherToWeatherState({ code: '999', text: '雷电' }), 'lightning');
  assert.equal(mapQWeatherToWeatherState({ code: '304', text: '冰雹' }), 'hail');
  assert.equal(mapQWeatherToWeatherState({ code: '', text: '冰雹' }), 'hail');
  assert.equal(mapQWeatherToWeatherState({ code: '', text: '大风' }), 'windy');
  assert.equal(mapQWeatherToWeatherState({ code: '', text: '台风' }), 'windy-exceptional');
  assert.equal(mapQWeatherToWeatherState({ code: 'windy-exceptional', text: '' }), 'windy-exceptional');
  assert.equal(classifyWeather({ code: '101', text: '多云' }), 'cloudy', 'legacy classifyWeather 六类保持不变');

  // Day/night via current.validTime vs day astro sunrise/sunset + night-code fallback.
  const fc = forecast7();
  const curAt = (t, code = '100') => currentOf('晴', code, { validTime: `2026-12-30T${t}:00+08:00` });
  assert.equal(isNightForWeather(curAt('10:00'), fc), false);
  assert.equal(isNightForWeather(curAt('06:45'), fc), false);
  assert.equal(isNightForWeather(curAt('05:30'), fc), true);
  assert.equal(isNightForWeather(curAt('22:00'), fc), true);
  assert.equal(isNightForWeather(curAt('22:00', '150'), []), true);
  assert.equal(isNightForWeather(curAt('11:00', '150'), []), false);

  // Upstream icon mapping & embedded Meteocons fill vs svg-static integrity.
  assert.equal(mapWeatherStateToIconFileName('sunny', false), 'clear-day');
  assert.equal(mapWeatherStateToIconFileName('sunny', true), 'clear-night');
  assert.equal(mapWeatherStateToIconFileName('partlycloudy', false), 'partly-cloudy-day');
  assert.equal(mapWeatherStateToIconFileName('partlycloudy', true), 'partly-cloudy-night');
  assert.equal(mapWeatherStateToIconFileName('fog', true), 'fog-night');
  assert.equal(mapWeatherStateToIconFileName('lightning', false), 'thunderstorms');
  assert.equal(mapWeatherStateToIconFileName('lightning-rainy', false), 'thunderstorms-rain');
  assert.equal(mapWeatherStateToIconFileName('pouring', false, false), 'extreme-rain');
  assert.equal(mapWeatherStateToIconFileName('pouring', false, true), 'raindrops');
  assert.equal(mapWeatherStateToIconFileName('rainy', false, false), 'rain');
  assert.equal(mapWeatherStateToIconFileName('rainy', false, true), 'raindrop');
  assert.equal(mapWeatherStateToIconFileName('snowy-rainy', false), 'sleet');
  assert.equal(mapWeatherStateToIconFileName('hail', false), 'hail');
  assert.equal(mapWeatherStateToIconFileName('windy', false), 'wind');
  assert.equal(mapWeatherStateToIconFileName('windy-exceptional', false), 'wind-alert');
  assert.equal(mapWeatherStateToIconFileName('exceptional', false), 'weather-alert');
  assert.equal(mapWeatherStateToIconFileName('unknown-state', false), 'not-available');
  assert.ok(Object.keys(METEOCON_FILL_ICONS).length >= 20 && Object.keys(METEOCON_STATIC_ICONS).length >= 20);
  const animSvg = meteoconIconMarkup('rainy', { animated: true, idPrefix: 'wc-main-' });
  const statSvg = meteoconIconMarkup('rainy', { animated: false, compact: true, idPrefix: 'wc-s0-' });
  assert.ok(animSvg.includes('<animate') && animSvg.includes('class="wx-svg weather-anim meteocon-icon"'));
  assert.equal(statSvg.includes('<animate'), false);
  assert.equal(animSvg.includes('url(#wc-main-') || !animSvg.includes('url(#'), true);
  assert.equal(/url\(#(?!wc-main-)/.test(animSvg), false, '所有 url(#) 引用均已加前缀避免渐变/裁剪冲突');
  assert.ok(!animSvg.includes('href="http') && !statSvg.includes('<img'));
});

async function pushWeather(page, ref, current, expect = {}) {
  ref.nextPayload = weatherPayload(current);
  await page.locator('#weather-panel-card').click();
  await page.locator('#weather-dialog[open]').waitFor();
  await page.click('#weather-refresh');
  await page.waitForFunction(e => {
    const card = document.querySelector('#weather-panel-card');
    const bg = window.__weatherMod.getWeatherState().bgAnimation;
    if (!card || !bg) return false;
    if (e.kind !== undefined && card.dataset.weatherKind !== e.kind) return false;
    if (e.official !== undefined && (card.dataset.officialState !== e.official || bg.officialState !== e.official)) return false;
    if (e.night !== undefined && bg.isNight !== e.night) return false;
    if (e.wind !== undefined && Math.abs(bg.wind - e.wind) > 1e-6) return false;
    return true;
  }, expect, { polling: 100, timeout: 20000 });
  await page.click('#weather-dialog-close');
  await page.locator('#weather-dialog').waitFor({ state: 'hidden' });
}

test('官方 Meteocons SMIL 与风值入场景：日夜 clear/partlycloudy effects、hail/pouring/雨雪/windy 粒子及隐藏停 SMIL', async (t) => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const initial = currentOf('小雨', '305', { wind: { speed: { value: 2.5, unit: 'm/s' } } });
  const { page, ref, externalRequests } = await setupPage(t, browser, { payload: weatherPayload(initial) });
  await enterEnv(page);
  await page.waitForFunction(() => window.__weatherMod.getWeatherState().bgAnimation?.running === true, null, { polling: 100 });

  // Wind from current.wind.speed {value, unit} -> windDrift px/s enters physics scene.
  let st = await page.evaluate(() => window.__weatherMod.getWeatherState());
  assert.equal(st.windDrift, 62.5);
  assert.equal(st.bgAnimation.wind, 62.5);
  assert.equal(st.bgAnimation.scene.wind, 62.5);
  assert.ok(st.bgAnimation.scene.time >= 1.9, '场景经过官方 2 秒 prewarm');
  assert.equal(st.iconFile, 'rain');

  // SMIL timeline advances when visible, and unpaused.
  const smilAdvance = await page.evaluate(async () => {
    const svg = document.querySelector('#weather-panel-card .weather-card-icon > svg');
    const t0 = svg.getCurrentTime();
    await new Promise(r => setTimeout(r, 160));
    const t1 = svg.getCurrentTime();
    return { paused: svg.animationsPaused(), advanced: t1 > t0, t0, t1 };
  });
  assert.deepEqual({ paused: smilAdvance.paused, advanced: smilAdvance.advanced }, { paused: false, advanced: true });

  // Clear day: official sunny + sun:true, clear-day animated Meteocons, sunAngle advances.
  await pushWeather(page, ref, currentOf('晴', '100', { wind: { speed: { value: 0, unit: 'm/s' } } }), { kind: 'sunny', official: 'sunny', night: false });
  st = await page.evaluate(() => window.__weatherMod.getWeatherState());
  assert.equal(st.iconFile, 'clear-day');
  assert.equal(st.bgAnimation.scene.sun, true);
  assert.equal(st.bgAnimation.scene.stars, 0);
  const angle0 = st.bgAnimation.scene.sunAngle;
  await page.waitForFunction(a => window.__weatherMod.getWeatherState().bgAnimation.scene.sunAngle !== a, angle0, { polling: 100, timeout: 5000 });
  assert.ok((await page.evaluate(() => window.__weatherMod.getWeatherState().bgAnimation.scene.sunAngle)) > angle0, '太阳光束角度随时间旋转');

  // Clear night via validTime + astro sunset: official sunny night -> stars only, clear-night icon.
  await pushWeather(page, ref, currentOf('晴', '150', { validTime: '2026-12-30T22:00:00+08:00' }), { kind: 'sunny', official: 'sunny', night: true });
  st = await page.evaluate(() => window.__weatherMod.getWeatherState());
  assert.equal(st.iconFile, 'clear-night');
  assert.equal(st.bgAnimation.scene.sun, false);
  assert.ok(st.bgAnimation.scene.stars > 0 && st.bgAnimation.effects.stars === 60, `晴夜星空效果：stars=${st.bgAnimation.scene.stars}`);
  assert.ok(await page.evaluate(() => document.querySelector('#weather-panel-card .weather-card-icon svg').animationsPaused() === false), '晴夜 SMIL 运行');
  // Renderer sky band + twinkle brightness variation with static star positions.
  assert.equal(st.bgAnimation.scene.starSkyRatio, 0.7, '星点主要绘制在卡片上部 70% 天空区');
  assert.ok(st.bgAnimation.scene.starMaxDrawnY <= st.bgAnimation.scene.height * 0.7, '绘制星点全部位于上部 70% 内');
  const tw0 = { hash: st.bgAnimation.pixelHash, xy: st.bgAnimation.scene.starXyHash, frame: st.bgAnimation.frameCount };
  await page.waitForFunction(h => window.__weatherMod.getWeatherState().bgAnimation.pixelHash !== h, tw0.hash, { polling: 100, timeout: 5000 });
  const tw1 = await page.evaluate(() => window.__weatherMod.getWeatherState().bgAnimation);
  assert.equal(tw1.scene.starXyHash, tw0.xy, '实时渲染中星点物理 x/y 保持不变（无下落）');
  assert.ok(tw1.scene.time > 0 && tw1.frameCount > tw0.frame && tw1.pixelHash !== tw0.hash, '星点 twinkle 使画面像素随时间明暗变化');
  assert.equal(tw1.scene.flakes, 0, '晴夜无下落雪花粒子');

  // Partly cloudy night: clouds + fewer stars and partly-cloudy-night icon.
  await pushWeather(page, ref, currentOf('多云', '151', { validTime: '2026-12-30T22:00:00+08:00' }), { kind: 'cloudy', official: 'partlycloudy', night: true });
  st = await page.evaluate(() => window.__weatherMod.getWeatherState());
  assert.equal(st.iconFile, 'partly-cloudy-night');
  assert.deepEqual({ clouds: st.bgAnimation.scene.clouds, starsEff: st.bgAnimation.effects.stars, stars: st.bgAnimation.scene.stars > 0 }, { clouds: 4, starsEff: 40, stars: true });

  // Hail: official hail particles present, hail icon has SMIL.
  await pushWeather(page, ref, currentOf('冰雹', '304'), { official: 'hail' });
  st = await page.evaluate(() => window.__weatherMod.getWeatherState());
  assert.ok(st.bgAnimation.scene.hail > 0 && st.bgAnimation.effects.hail === 30);
  assert.equal(st.iconFile, 'hail');

  // Pouring rain: more drops and higher terminal velocity than normal rainy.
  await pushWeather(page, ref, currentOf('小雨', '305'), { kind: 'rain', official: 'rainy' });
  const normalDrops = (await page.evaluate(() => window.__weatherMod.getWeatherState())).bgAnimation.scene.drops;
  await pushWeather(page, ref, currentOf('暴雨', '310'), { kind: 'rain', official: 'pouring' });
  st = await page.evaluate(() => window.__weatherMod.getWeatherState());
  assert.ok(st.bgAnimation.scene.drops > normalDrops && st.bgAnimation.scene.terminal === 950, '暴雨 pouring 雨滴更密、终端速度 950');
  assert.equal(st.iconFile, 'extreme-rain');

  // Snowy-rainy sleet: both rain drops and snow flakes in scene, sleet icon.
  await pushWeather(page, ref, currentOf('雨夹雪', '404'), { kind: 'snow', official: 'snowy-rainy' });
  st = await page.evaluate(() => window.__weatherMod.getWeatherState());
  assert.ok(st.bgAnimation.scene.drops > 0 && st.bgAnimation.scene.flakes > 0);
  assert.equal(st.iconFile, 'sleet');

  // Windy gusts + wind value in scene updated in place when only wind speed changes.
  await pushWeather(page, ref, currentOf('大风', '', { wind: { speed: { value: 10, unit: 'm/s' } } }), { official: 'windy', wind: 250 });
  st = await page.evaluate(() => window.__weatherMod.getWeatherState());
  assert.ok(st.bgAnimation.scene.gusts > 0 && st.bgAnimation.effects.gusts === 10);
  assert.equal(st.iconFile, 'wind');
  await pushWeather(page, ref, currentOf('大风', '', { wind: { speed: { value: 4, unit: 'm/s' } } }), { official: 'windy', wind: 100 });
  st = await page.evaluate(() => window.__weatherMod.getWeatherState());
  assert.equal(st.bgAnimation.scene.wind, 100, '仅风速变化时实时更新场景 wind');

  await pushWeather(page, ref, currentOf('台风', 'windy-exceptional', { wind: { speed: { value: 30, unit: 'm/s' } } }), { official: 'windy-exceptional', wind: 400 });
  st = await page.evaluate(() => window.__weatherMod.getWeatherState());
  assert.equal(st.bgAnimation.effects.gusts, 22);
  assert.equal(st.iconFile, 'wind-alert');
  assert.equal(st.bgAnimation.scene.wind, 400, '强风 windDrift 封顶 400 px/s 进入场景');

  // Card leaving env pauses SMIL timeline and background rAF without layout footprint; returning resumes SMIL.
  const reqBefore = ref.requests.length;
  await clickMode(page, 'lighting');
  await assertCardHiddenNoLayout(page, '切照明隐藏');
  const smilPausedHidden = await page.evaluate(async () => {
    const svg = document.querySelector('#weather-panel-card .weather-card-icon > svg');
    const t0 = svg.getCurrentTime();
    await new Promise(r => setTimeout(r, 200));
    return { paused: svg.animationsPaused(), frozen: svg.getCurrentTime() === t0 };
  });
  assert.deepEqual(smilPausedHidden, { paused: true, frozen: true }, '非环境隐藏时 SMIL 动画暂停且时间不前进');

  await enterEnv(page);
  await page.waitForFunction(() => {
    const svg = document.querySelector('#weather-panel-card .weather-card-icon > svg');
    return svg && svg.animationsPaused() === false;
  }, null, { polling: 100 });
  assert.equal(ref.requests.length, reqBefore, '切换隐藏/恢复不增加天气 API 请求');
  assert.deepEqual(externalRequests, [], '无外链 SVG/Meteocons 网络请求');
});
