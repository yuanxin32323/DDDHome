/**
 * Persistent clock-weather card + QWeather forecast/settings dialog.
 * Official-style icon via inline Meteocons fill (SMIL) and svg-static small icons;
 * card-internal Canvas background driven by weather-animation.js + weather-physics.js.
 * Clock uses a lightweight timer interval and pauses when hidden, non-env or in edit mode.
 * Uses relative ./api/weather endpoints only; API keys never stay in browser state.
 */
import { $, toast } from './utils.js';
import { state } from './state.js';
import { createWeatherCardAnimation } from './weather-animation.js';
import { meteoconIconMarkup, mapWeatherStateToIconFileName } from './weather-icons.js';
import {
  classifyWeather, mapQWeatherToWeatherState, isNightForWeather, windDriftForWind,
  WEATHER_META, normalizeWeatherData, buildWeatherSettingsPayload,
  formatTemp, formatPercent, formatPrecip, formatWind, formatForecastDay, formatAstro, clampRefreshMinutes,
} from './weather-model.js';

const API_URL = './api/weather';
const SETTINGS_URL = './api/weather/settings';
const REFRESH_URL = './api/weather/refresh';
const CLOCK_INTERVAL_MS = 1_000;

let initialized = false;
let data = null;
let httpStatus = 0;
let lastError = '';
let cardError = '';
let activeTab = 'forecast';
let loadingPromise = null;
let refreshing = false;
let saving = false;
let formDirty = false;
let pollTimer = null;
let clockTimer = null;
let clockTimerActive = false;
let cardLayoutTimer = null;
let cardResizeObserver = null;
let motionQuery = null;
let bgAnim = null;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

// Meteocons icons are embedded inline locally (weather-icons.js). Main card icon uses
// animated fill (SMIL), strip/dialog icons use svg-static (no SMIL animations).
const MAIN_ICON_CLASS = 'wx-svg weather-anim meteocon-icon';

// SMIL animations are paused via SVGSVGElement.pauseAnimations() for reduced motion
// and card lifecycle pauses (.is-paused), where CSS animation-play-state cannot reach.
function syncMainIconMotion() {
  const card = $('weather-panel-card');
  const svg = card?.querySelector('.weather-card-icon > svg');
  if (!card || !svg || typeof svg.pauseAnimations !== 'function' || typeof svg.animationsPaused !== 'function') return;
  const paused = Boolean(motionQuery?.matches) || card.classList.contains('is-paused');
  if (paused && !svg.animationsPaused()) svg.pauseAnimations();
  else if (!paused && svg.animationsPaused()) svg.unpauseAnimations();
}

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

function formatClockParts(date = new Date()) {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return {
    clockText: `${hh}:${mm}`,
    dateText: `${date.getMonth() + 1}月${date.getDate()}日 星期${WEEKDAYS[date.getDay()]}`,
  };
}

function updateClockDom() {
  const parts = formatClockParts();
  const clockEl = document.querySelector('#weather-panel-card .weather-card-clock');
  const dateEl = document.querySelector('#weather-panel-card .weather-card-date');
  if (clockEl && clockEl.textContent !== parts.clockText) clockEl.textContent = parts.clockText;
  if (dateEl && dateEl.textContent !== parts.dateText) dateEl.textContent = parts.dateText;
}

function startClock() {
  if (document.hidden || state.editMode) return;
  updateClockDom();
  if (clockTimer !== null) { clockTimerActive = true; return; }
  clockTimer = setInterval(updateClockDom, CLOCK_INTERVAL_MS);
  clockTimerActive = true;
}

function stopClock() {
  if (clockTimer !== null) clearInterval(clockTimer);
  clockTimer = null;
  clockTimerActive = false;
}

function shouldShowWeatherCard() {
  if (state.editMode || state.familyMode || state.controlOnly) return false;
  if (document.body.classList.contains('family-mode')) return false;
  if (state.currentMode !== 'env') return false;
  const sceneToggle = $('scene-deck-toggle');
  if (sceneToggle?.classList.contains('active')) return false;
  const sceneDeck = $('scene-deck');
  if (sceneDeck && sceneDeck.getClientRects().length > 0 && getComputedStyle(sceneDeck).visibility !== 'hidden') return false;
  return true;
}

function isCardBgAnimVisible() {
  const card = $('weather-panel-card');
  return Boolean(card && !card.hidden && shouldShowWeatherCard() && !document.hidden && !document.querySelector('dialog[open]'));
}

function syncCardVisibility() {
  const card = $('weather-panel-card');
  if (!card) return;
  const show = shouldShowWeatherCard();
  if (card.hidden !== !show) card.hidden = !show;
  syncClockLifecycle();
  if (show) positionWeatherCard();
  bgAnim?.sync();
}

function syncClockLifecycle() {
  const card = $('weather-panel-card');
  const paused = document.hidden || Boolean(card?.hidden) || state.editMode;
  if (card) {
    if (card.classList.contains('is-paused') !== paused) card.classList.toggle('is-paused', paused);
    const motion = motionQuery?.matches ? 'reduced' : 'normal';
    if (card.dataset.motion !== motion) card.dataset.motion = motion;
  }
  syncMainIconMotion();
  if (paused) stopClock();
  else startClock();
}

function formatCardTemp(value) {
  const t = formatTemp(value);
  return t === '—' ? '—' : `${t}C`;
}

function tempBarColor(temp) {
  if (temp === null || temp === undefined || !Number.isFinite(Number(temp))) return '#79d2b3';
  const t = Number(temp);
  if (t <= 0) return '#78a2cc';
  if (t < 10) return '#8fc7c9';
  if (t < 20) return '#79d2b3';
  if (t < 30) return '#f4d35e';
  return '#ff964f';
}

function renderTempStrip(days) {
  const section = el('div', 'weather-card-strip');
  section.setAttribute('aria-label', '每日预报横条');
  const lows = days.map(d => d.temperatureMin).filter(v => Number.isFinite(v));
  const highs = days.map(d => d.temperatureMax).filter(v => Number.isFinite(v));
  const axisMin = lows.length ? Math.min(...lows) : 0;
  const axisMax = highs.length ? Math.max(...highs) : 1;
  const span = Math.max(1, axisMax - axisMin);

  days.forEach((day, i) => {
    const { label } = formatForecastDay(day.forecastStartTime, i);
    const kind = classifyWeather(day.condition);
    const dayState = mapQWeatherToWeatherState(day.condition, day);
    const col = el('div', 'weather-strip-col');
    col.dataset.kind = kind;
    col.dataset.officialState = dayState;
    const icon = el('div', 'weather-strip-icon');
    icon.dataset.iconFile = mapWeatherStateToIconFileName(dayState, false, true);
    icon.innerHTML = meteoconIconMarkup(dayState, {
      isNight: false, animated: false, compact: true,
      className: 'wx-mini meteocon-icon meteocon-static', idPrefix: `wc-strip-${i}-`,
    });
    const temps = el('div', 'weather-strip-temps');
    temps.append(el('strong', 'strip-high', formatTemp(day.temperatureMax)), el('span', 'strip-low', formatTemp(day.temperatureMin)));
    const bar = el('div', 'weather-strip-bar');
    const seg = el('div', 'weather-strip-bar-seg');
    const lo = Number.isFinite(day.temperatureMin) ? day.temperatureMin : axisMin;
    const hi = Number.isFinite(day.temperatureMax) ? day.temperatureMax : lo;
    seg.style.left = `${Math.max(0, Math.min(92, ((lo - axisMin) / span) * 100))}%`;
    seg.style.width = `${Math.max(8, Math.min(100, ((hi - lo) / span) * 100))}%`;
    seg.style.background = tempBarColor(hi);
    bar.append(seg);
    col.append(el('span', 'weather-strip-label', label), icon, temps, bar);
    section.append(col);
  });
  return section;
}

function syncWeatherCard() {
  const card = $('weather-panel-card');
  if (!card) return;
  const current = data?.current || null;
  const showCurrent = Boolean(current && data?.configured);
  const cardKind = showCurrent ? classifyWeather(current.condition, current) : null;
  const officialState = showCurrent ? mapQWeatherToWeatherState(current.condition, current) : null;
  const night = showCurrent ? isNightForWeather(current, data?.forecast || []) : false;
  const windPx = showCurrent ? windDriftForWind(current.wind) : 0;
  const iconFile = mapWeatherStateToIconFileName(officialState || 'partlycloudy', night, false);
  const errMsg = data?.error || cardError || (!data && httpStatus >= 400 ? `HTTP ${httpStatus}` : '');
  // Only replace the inner content layer so the background canvas is never removed/recreated.
  let contentEl = card.querySelector(':scope > .weather-card-content');
  if (!contentEl) {
    contentEl = el('div', 'weather-card-content');
    card.append(contentEl);
  }
  contentEl.replaceChildren();

  const head = el('div', 'weather-card-head');
  if (showCurrent) {
    const left = el('div', 'weather-card-left');
    const tempRow = el('div', 'weather-card-temp-row');
    tempRow.append(el('span', 'weather-card-temp', formatCardTemp(current.temperature)), el('span', 'weather-card-condition', current.condition.text || WEATHER_META[cardKind].label));
    const parts = formatClockParts();
    left.append(tempRow, el('div', 'weather-card-clock', parts.clockText), el('div', 'weather-card-date', parts.dateText));
    const icon = el('div', 'weather-card-icon');
    icon.dataset.kind = cardKind;
    icon.dataset.officialState = officialState;
    icon.dataset.isNight = String(night);
    icon.dataset.iconFile = iconFile;
    icon.innerHTML = meteoconIconMarkup(officialState, { isNight: night, animated: true, compact: false, className: MAIN_ICON_CLASS, idPrefix: 'wc-main-' });
    head.append(left, icon);
    contentEl.append(head);

    const meta = el('div', 'weather-card-meta');
    meta.append(el('span', 'weather-card-loc', data.settings.locationName || '当前位置'), el('span', 'weather-card-hum', `湿度 ${formatPercent(current.humidity)}`));
    contentEl.append(meta);

    const days = data.forecast?.length ? data.forecast.slice(0, 4) : [];
    if (days.length) contentEl.append(renderTempStrip(days));
  } else {
    const left = el('div', 'weather-card-left');
    const parts = formatClockParts();
    left.append(el('div', 'weather-card-clock', parts.clockText), el('div', 'weather-card-date', parts.dateText));
    const icon = el('div', 'weather-card-icon');
    icon.dataset.iconFile = iconFile;
    icon.innerHTML = meteoconIconMarkup('partlycloudy', { isNight: false, animated: true, compact: false, className: MAIN_ICON_CLASS, idPrefix: 'wc-main-' });
    head.append(left, icon);
    contentEl.append(head);
    const hint = el('div', 'weather-card-empty-hint', data?.configured ? '暂无当前实况，点击刷新天气' : (httpStatus && httpStatus !== 200 ? '天气暂不可用，点击重试或设置' : '天气未配置 · 点击设置天气'));
    contentEl.append(hint);
  }

  if (errMsg) {
    const note = el('div', 'weather-card-error', showCurrent ? '更新异常，点击刷新' : '服务异常，点击重试');
    note.title = String(errMsg);
    contentEl.append(note);
    card.dataset.error = 'true';
  } else delete card.dataset.error;

  card.dataset.weatherState = data?.configured
    ? (errMsg ? 'error' : (data.enabled ? 'enabled' : 'disabled'))
    : (httpStatus && httpStatus !== 200 ? 'unavailable' : 'unconfigured');
  card.dataset.weatherKind = cardKind || 'off';
  card.dataset.officialState = officialState || 'off';
  card.dataset.isNight = String(showCurrent ? night : false);
  card.dataset.windDrift = String(windPx);
  const expanded = String(Boolean($('weather-dialog')?.open));
  if (card.getAttribute('aria-expanded') !== expanded) card.setAttribute('aria-expanded', expanded);
  card.setAttribute('aria-label', showCurrent
    ? `天气时钟卡片：${formatCardTemp(current.temperature)} ${current.condition.text || ''}，点击查看完整预报与设置`
    : `${titleTextForEmpty(card)}，点击查看天气设置`);
  card.title = showCurrent
    ? `${data.settings.locationName || '当前位置'} · 风速 ${formatWind(current.wind)} · 云量 ${formatPercent(current.cloudCover)}${errMsg ? ' · ' + errMsg : ''}（点击查看 7 天预报与设置）`
    : '点击打开天气设置与预报';
  syncCardVisibility();
  bgAnim?.setWeather({ state: officialState || 'partlycloudy', isNight: night, wind: windPx, kind: cardKind || 'cloudy' });
  syncMainIconMotion();
}

function titleTextForEmpty(card) {
  return card.querySelector('.weather-card-empty-hint')?.textContent || '天气设置';
}

function scheduleCardLayout() {
  if (cardLayoutTimer !== null) return;
  cardLayoutTimer = setTimeout(() => {
    cardLayoutTimer = null;
    positionWeatherCard();
  }, 16);
}

// Places the card in the right-hand environment area only (never shifts the
// left room-deck or touches scene layout). Left edge always stays in right half.
function positionWeatherCard() {
  const card = $('weather-panel-card');
  if (!card || card.hidden || state.editMode) return;
  const actionsEl = $('ui-stage-actions');
  const railEl = $('floor-rail');
  const dockEl = $('panel-dock');
  const navEl = $('mode-tabs');
  const actions = actionsEl?.getClientRects().length ? actionsEl.getBoundingClientRect() : null;
  const rail = railEl?.getClientRects().length ? railEl.getBoundingClientRect() : null;
  const nav = navEl?.getClientRects().length ? navEl.getBoundingClientRect() : null;
  const vw = window.innerWidth, vh = window.innerHeight;
  const cardW = card.offsetWidth || 260, cardH = card.offsetHeight || 90;
  const narrow = vw < 1024;
  const bottomLimit = nav ? nav.top - 12 : vh - 72;

  let rightGap = narrow ? 12 : 24;
  rightGap = Math.max(8, Math.min(rightGap, Math.floor(vw / 2 - cardW)));
  const overlapsHoriz = (a, l, w) => Boolean(a && a.right > l && a.left < l + w);

  // Compute top below any top controls that intersect our horizontal band.
  const bandLeft = vw - rightGap - cardW;
  const anchorBottoms = [actions?.bottom || 0];
  if (rail && overlapsHoriz(rail, bandLeft, cardW)) anchorBottoms.push(rail.bottom);
  let top = Math.round(Math.max(...anchorBottoms) + 10);

  const maxTop = Math.max(8, bottomLimit - cardH);
  top = Math.max(8, Math.min(maxTop, top));

  // Nudge away from visible panel dock on the right if one is open.
  const dock = dockEl && !dockEl.hidden && dockEl.getClientRects().length ? dockEl.getBoundingClientRect() : null;
  if (dock && dock.width > 0 && dock.left < bandLeft + cardW && dock.right > bandLeft && dock.top < top + cardH && dock.bottom > top) {
    const rightIfLeftOfDock = vw - dock.left + 10;
    const candidateLeft = vw - rightIfLeftOfDock - cardW;
    if (candidateLeft >= vw / 2 && candidateLeft >= 8) rightGap = Math.round(rightIfLeftOfDock);
  }

  const nextRight = `${rightGap}px`, nextTop = `${top}px`;
  if (card.style.left !== 'auto') card.style.left = 'auto';
  if (card.style.right !== nextRight) card.style.right = nextRight;
  if (card.style.top !== nextTop) card.style.top = nextTop;
}

function setTab(tab, { focus = false } = {}) {
  activeTab = tab === 'settings' ? 'settings' : 'forecast';
  for (const name of ['forecast', 'settings']) {
    const selected = name === activeTab;
    const button = $(`weather-tab-${name}`);
    const panel = $(`weather-panel-${name}`);
    if (button) {
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
      if (selected && focus) button.focus({ preventScroll: true });
    }
    if (panel) panel.hidden = !selected;
  }
  if (activeTab === 'settings' && !formDirty) syncSettingsForm();
}

function renderBanner() {
  const banner = $('weather-banner');
  if (!banner || !$('weather-dialog')?.open) return;
  banner.replaceChildren();
  banner.hidden = false;
  banner.classList.remove('is-error', 'is-warn');
  banner.removeAttribute('role');

  if (!data || !data.configured) {
    banner.classList.add('weather-onboarding-banner');
    const title = el('p', 'weather-banner-title', '尚未配置天气服务');
    const desc = el('p', 'weather-banner-desc', '填入和风天气 API Host、API Key 和位置名称/经纬度后，即可显示时钟天气卡片并提供实况与 7 天预报。');
    banner.append(title, desc);
    if (httpStatus && httpStatus !== 200) {
      banner.append(el('p', 'weather-banner-note', `当前天气接口暂不可用（HTTP ${httpStatus}），可稍后重试或先保存配置。`));
    }
    const btn = el('button', 'btn primary', data?.settings?.apiHost ? '继续完成天气配置' : '去配置天气');
    btn.type = 'button';
    btn.id = 'weather-goto-settings';
    btn.addEventListener('click', () => {
      formDirty = false;
      setTab('settings');
      const target = data?.settings?.apiHost && !data?.settings?.hasApiKey ? $('weather-api-key') : $('weather-api-host');
      target?.focus({ preventScroll: true });
    });
    banner.append(btn);
    return;
  }

  if (data.error) {
    banner.classList.add('is-warn');
    banner.setAttribute('role', 'alert');
    banner.append(el('p', null, `天气服务提示：${data.error}${data.current ? '（当前仍显示最近一次实况）' : ''}`));
  }

  if (!data.enabled) {
    const row = el('div', 'weather-enable-row');
    row.append(el('span', null, '天气服务已停用，卡片仍展示最近一次获取的天气数据。'));
    const btn = el('button', 'btn weather-inline-btn', saving ? '保存中…' : '启用天气');
    btn.type = 'button';
    btn.id = 'weather-enable-now';
    btn.disabled = saving;
    btn.addEventListener('click', enableSimulationNow);
    row.append(btn);
    banner.append(row);
  }

  if (!banner.childElementCount) banner.hidden = true;
}

async function enableSimulationNow() {
  if (saving || !data) return;
  saving = true;
  renderBanner();
  try {
    const s = data.settings;
    const result = buildWeatherSettingsPayload({
      apiHost: s.apiHost, apiKey: '', locationName: s.locationName,
      latitude: s.latitude ?? '', longitude: s.longitude ?? '', enabled: true, refreshMinutes: s.refreshMinutes,
    });
    if (result.error) throw new Error(result.error);
    const body = await putSettings(result.payload);
    const loaded = await loadWeather({ silent: true, force: true });
    if (!loaded && body && (body.current !== undefined || body.settings !== undefined)) applyPayload(body);
    if (loaded) toast('已启用天气服务', 'success');
  } catch (error) {
    cardError = error?.message || '启用失败';
    lastError = cardError;
    const settingsStatus = $('weather-settings-status');
    if (settingsStatus) { settingsStatus.textContent = lastError; settingsStatus.dataset.state = 'error'; }
  } finally {
    saving = false;
    renderAll();
  }
}

function renderCurrent() {
  const current = data?.current;
  const card = $('weather-current-card');
  const empty = $('weather-no-current');
  if (!card || !empty) return;
  card.hidden = !current;
  empty.hidden = Boolean(current);
  if (!current) return;
  const kind = classifyWeather(current.condition, current);
  const curState = mapQWeatherToWeatherState(current.condition, current);
  $('weather-current-icon').innerHTML = meteoconIconMarkup(curState, {
    isNight: isNightForWeather(current, data.forecast), animated: false, compact: false,
    className: 'meteocon-icon meteocon-static', idPrefix: 'wc-dlg-cur-',
  });
  $('weather-current-temp').textContent = formatTemp(current.temperature);
  $('weather-current-condition').textContent = current.condition.text || WEATHER_META[kind].label;
  $('weather-current-feels').textContent = formatTemp(current.feelsLike);
  $('weather-current-humidity').textContent = formatPercent(current.humidity);
  $('weather-current-wind').textContent = formatWind(current.wind);
  $('weather-current-precip').textContent = formatPrecip(current.precipitation);
  $('weather-current-cloud').textContent = formatPercent(current.cloudCover);
  const timeText = current.validTime ? String(current.validTime).replace('T', ' ').slice(0, 16) : (data.updatedAt ? String(data.updatedAt).slice(0, 16) : '');
  $('weather-current-time').textContent = timeText || '实况';
  const nameEl = $('weather-location-name-label');
  if (nameEl) nameEl.textContent = data.settings.locationName || '当前位置';
}

function renderForecast() {
  const list = $('weather-forecast-list');
  if (!list) return;
  list.replaceChildren();
  const items = data?.forecast || [];
  const wrap = $('weather-forecast-section');
  if (wrap) wrap.hidden = items.length === 0;
  items.slice(0, 7).forEach((item, index) => {
    const kind = classifyWeather(item.condition);
    const { label, sub } = formatForecastDay(item.forecastStartTime, index);
    const card = el('article', 'weather-day-card');
    card.dataset.conditionKind = kind;
    const head = el('div', 'weather-day-head');
    head.append(el('span', 'weather-day-label', label), el('span', 'weather-day-date', sub));
    const icon = el('div', 'weather-day-icon');
    icon.innerHTML = meteoconIconMarkup(mapQWeatherToWeatherState(item.condition, item), {
      isNight: false, animated: false, compact: false, className: 'meteocon-icon meteocon-static', idPrefix: `wc-dlg-d${index}-`,
    });
    const cond = el('p', 'weather-day-condition', item.condition.text || WEATHER_META[kind].label);
    const range = el('p', 'weather-day-range', `${formatTemp(item.temperatureMin)} ~ ${formatTemp(item.temperatureMax)}`);
    const metrics = el('dl', 'weather-day-metrics');
    for (const [term, value] of [['降水', formatPrecip(item.precipitation)], ['湿度', formatPercent(item.humidity)], ['云量', formatPercent(item.cloudCover)]]) {
      const row = el('div', 'weather-day-metric');
      row.append(el('dt', null, term), el('dd', null, value));
      metrics.append(row);
    }
    card.append(head, icon, cond, range, metrics);
    const astro = formatAstro(item.astro);
    if (astro) card.append(el('p', 'weather-day-astro', astro));
    list.append(card);
  });
}

function renderAttribution() {
  const host = $('weather-attribution');
  if (!host) return;
  host.replaceChildren();
  const attr = data?.attribution;
  if (!data || !attr?.text) { host.hidden = true; return; }
  host.hidden = false;
  const links = Array.isArray(attr.links) && attr.links.length ? attr.links : [{ text: attr.text, url: attr.url }];
  const line = el('span', null, '天气数据：');
  links.forEach((item, index) => {
    if (index > 0) line.append(document.createTextNode(' · '));
    if (item.url) {
      const a = el('a', null, item.text);
      a.href = item.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      line.append(a);
    } else line.append(el('strong', null, item.text));
  });
  host.append(line);
}

function renderAll() {
  syncWeatherCard();
  if (!$('weather-dialog')?.open) return;
  renderBanner();
  renderCurrent();
  renderForecast();
  renderAttribution();
  const sub = $('weather-dialog-subtitle');
  if (sub) sub.textContent = data?.settings?.locationName || (data?.configured ? '和风天气实况与 7 天预报' : '和风天气配置与预报');
  const refreshBtn = $('weather-refresh');
  if (refreshBtn) {
    refreshBtn.disabled = refreshing;
    refreshBtn.textContent = refreshing ? '刷新中…' : '刷新天气';
  }
}

function syncSettingsForm(force = false) {
  if (!force && formDirty) return;
  const s = data?.settings || {};
  const setVal = (id, value) => { const input = $(id); if (input) input.value = value ?? ''; };
  setVal('weather-api-host', s.apiHost || '');
  setVal('weather-location-name', s.locationName || '');
  setVal('weather-latitude', s.latitude ?? '');
  setVal('weather-longitude', s.longitude ?? '');
  setVal('weather-refresh-minutes', s.refreshMinutes || 30);
  const enabled = $('weather-enabled');
  if (enabled) enabled.checked = data?.configured ? Boolean(s.enabled) : true;
  const keyInput = $('weather-api-key');
  if (keyInput) {
    keyInput.value = '';
    keyInput.placeholder = s.hasApiKey ? '已保存密钥，留空保持不变' : '粘贴和风天气 API Key';
  }
  const keyHint = $('weather-api-key-hint');
  if (keyHint) keyHint.textContent = s.hasApiKey
    ? '密钥已保存在服务端（读取接口不回传明文）。留空保存将保留原密钥。'
    : '密钥仅通过服务端保存，不会写入浏览器存储。';
}

async function fetchJson(url, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: { Accept: 'application/json', ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) },
    });
    const text = await res.text();
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = null; }
    return { res, body };
  } finally {
    clearTimeout(timer);
  }
}

function applyPayload(raw) {
  data = normalizeWeatherData(raw);
  httpStatus = 200;
  lastError = data.error || '';
  cardError = data.error || '';
  schedulePoll();
  renderAll();
}

function schedulePoll() {
  if (pollTimer) clearTimeout(pollTimer);
  pollTimer = null;
  if (!data?.configured) return;
  const minutes = clampRefreshMinutes(data.settings.refreshMinutes);
  pollTimer = setTimeout(async () => {
    if (!document.hidden) await loadWeather({ silent: true });
    schedulePoll();
  }, minutes * 60000);
}

function loadWeather({ silent = false, force = false } = {}) {
  const start = async () => {
    if (loadingPromise) await loadingPromise.catch(() => {});
    const task = (async () => {
      try {
        const { res, body } = await fetchJson(API_URL);
        httpStatus = res.status;
        if (!res.ok) {
          cardError = body?.error || `天气读取失败（HTTP ${res.status}）`;
          if (!silent) lastError = cardError;
          syncWeatherCard();
          renderBanner();
          return false;
        }
        applyPayload(body || {});
        return true;
      } catch (error) {
        cardError = error?.name === 'AbortError' ? '天气请求超时，请稍后重试' : '无法连接天气服务，请检查网络后重试';
        if (!silent) lastError = cardError;
        syncWeatherCard();
        renderBanner();
        return false;
      } finally {
        if (loadingPromise === task) loadingPromise = null;
      }
    })();
    loadingPromise = task;
    return task;
  };
  if (loadingPromise && !force) return loadingPromise;
  return start();
}

async function refreshNow({ silentSuccess = false } = {}) {
  if (refreshing) return false;
  refreshing = true;
  lastError = '';
  renderAll();
  const status = $('weather-refresh-status');
  if (status) status.textContent = '正在从天气服务获取最新实况与预报…';
  let ok = false;
  try {
    const { res, body } = await fetchJson(REFRESH_URL, { method: 'POST', body: '{}' }, 20000);
    if (!res.ok) throw new Error(body?.error || body?.message || `刷新失败（HTTP ${res.status}）`);
    if (body && (body.current !== undefined || body.forecast !== undefined || body.settings !== undefined)) {
      applyPayload(body);
    } else {
      await loadWeather({ silent: false, force: true });
    }
    if (status) status.textContent = data?.configured ? '已更新为最新天气数据' : '';
    ok = true;
    if (!silentSuccess) toast('天气已刷新', 'success');
  } catch (error) {
    const message = error?.name === 'AbortError' ? '刷新超时，请稍后重试' : (error?.message || '刷新失败，请稍后重试');
    lastError = message;
    cardError = message;
    if (status) status.textContent = message;
    renderBanner();
  } finally {
    refreshing = false;
    renderAll();
    if (status) status.textContent = lastError || (data?.configured ? '已更新为最新天气数据' : status.textContent);
  }
  return ok;
}

async function putSettings(payload) {
  const { res, body } = await fetchJson(SETTINGS_URL, { method: 'PUT', body: JSON.stringify(payload) }, 15000);
  if (!res.ok || body?.ok === false) throw new Error(body?.error || body?.message || `保存失败（HTTP ${res.status}）`);
  return body;
}

async function onSettingsSubmit(event) {
  event.preventDefault();
  if (saving) return;
  const status = $('weather-settings-status');
  const result = buildWeatherSettingsPayload({
    apiHost: $('weather-api-host')?.value,
    apiKey: $('weather-api-key')?.value,
    locationName: $('weather-location-name')?.value,
    latitude: $('weather-latitude')?.value,
    longitude: $('weather-longitude')?.value,
    enabled: Boolean($('weather-enabled')?.checked),
    refreshMinutes: $('weather-refresh-minutes')?.value,
  });
  if (result.error) {
    if (status) { status.textContent = result.error; status.dataset.state = 'error'; }
    return;
  }
  saving = true;
  let savedOk = false;
  const saveBtn = $('weather-save-settings');
  if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = '保存中…'; }
  if (status) { status.textContent = '正在保存到服务端…'; status.dataset.state = ''; }
  try {
    const body = await putSettings(result.payload);
    const keyInput = $('weather-api-key');
    if (keyInput) keyInput.value = '';
    formDirty = false;
    const loaded = await loadWeather({ silent: true, force: true });
    if (!loaded && body && (body.current !== undefined || body.settings !== undefined)) applyPayload(body);
    else if (!loaded && data) {
      data = { ...data, settings: { ...data.settings, apiHost: result.payload.apiHost, locationName: result.payload.locationName, enabled: result.payload.enabled } };
      syncWeatherCard();
    }
    savedOk = true;
    if (status) { status.textContent = '天气设置已保存到 SQLite'; status.dataset.state = 'ok'; }
    syncSettingsForm(true);
    if (data?.configured && data?.enabled) await refreshNow({ silentSuccess: true });
    toast('天气设置已保存', 'success');
  } catch (error) {
    const message = error?.name === 'AbortError' ? '保存超时，请稍后重试' : (error?.message || '保存失败');
    if (status) { status.textContent = message; status.dataset.state = 'error'; }
  } finally {
    saving = false;
    if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = '保存天气设置'; }
    renderAll();
    if (savedOk && data?.configured) setTab('forecast');
  }
}

export function openWeatherDialog(tab) {
  const dialog = $('weather-dialog');
  if (!dialog) return;
  formDirty = false;
  lastError = '';
  const targetTab = tab || (!data?.configured ? 'settings' : 'forecast');
  setTab(targetTab);
  syncSettingsForm(true);
  if (!dialog.open) {
    try { dialog.showModal(); } catch { dialog.setAttribute('open', ''); }
  }
  renderAll();
  setTab(targetTab, { focus: true });
  if (data?.configured) loadWeather({ silent: true }).then(ok => { if (ok && dialog.open) renderAll(); });
}

export function getWeatherState() {
  const card = $('weather-panel-card');
  return {
    configured: Boolean(data?.configured),
    enabled: Boolean(data?.enabled),
    httpStatus,
    lastError,
    activeTab,
    dialogOpen: Boolean($('weather-dialog')?.open),
    cardVisible: Boolean(card && !card.hidden && card.getClientRects().length > 0),
    forecastCount: data?.forecast?.length || 0,
    attributionText: data?.attribution?.text || '',
    clockText: card?.querySelector('.weather-card-clock')?.textContent || '',
    dateText: card?.querySelector('.weather-card-date')?.textContent || '',
    clockTimerActive,
    motionReduced: Boolean(motionQuery?.matches),
    iconKind: card?.querySelector('.weather-card-icon')?.dataset.kind || card?.dataset.weatherKind || '',
    officialState: card?.dataset.officialState || '',
    isNight: card?.dataset.isNight === 'true',
    iconFile: card?.querySelector('.weather-card-icon')?.dataset.iconFile || '',
    windDrift: Number(card?.dataset.windDrift || 0),
    bgAnimation: bgAnim ? bgAnim.getState() : null,
  };
}

export function initWeather() {
  if (initialized) return;
  initialized = true;
  const dialog = $('weather-dialog');
  const card = $('weather-panel-card');
  if (!dialog || !card) return;

  motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  bgAnim = createWeatherCardAnimation({ card, isVisible: isCardBgAnimVisible });

  card.addEventListener('click', () => openWeatherDialog());
  window.addEventListener('resize', scheduleCardLayout, { passive: true });
  window.visualViewport?.addEventListener('resize', scheduleCardLayout, { passive: true });
  document.addEventListener('workspacelayoutchange', scheduleCardLayout);
  document.addEventListener('floor-metadata-change', scheduleCardLayout);
  document.addEventListener('floor-scene-ready', scheduleCardLayout);
  if (typeof ResizeObserver === 'function') {
    cardResizeObserver = new ResizeObserver(() => { if (!$('weather-panel-card')?.hidden) scheduleCardLayout(); });
    cardResizeObserver.observe(card);
    const head = document.querySelector('.ui-stage-head');
    if (head) cardResizeObserver.observe(head);
  }

  $('weather-dialog-close')?.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    card.setAttribute('aria-expanded', 'false');
    formDirty = false;
    syncWeatherCard();
  });
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close();
  });

  for (const name of ['forecast', 'settings']) {
    $(`weather-tab-${name}`)?.addEventListener('click', () => setTab(name));
  }
  $('weather-tabs')?.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const next = activeTab === 'forecast' ? 'settings' : 'forecast';
    setTab(next, { focus: true });
  });

  $('weather-refresh')?.addEventListener('click', () => refreshNow());
  $('weather-settings-form')?.addEventListener('submit', onSettingsSubmit);
  $('weather-settings-form')?.addEventListener('input', () => { formDirty = true; });

  motionQuery.addEventListener?.('change', () => { syncClockLifecycle(); bgAnim?.sync(); });
  document.addEventListener('visibilitychange', syncCardVisibility);
  new MutationObserver(() => bgAnim?.sync()).observe(document.body, { attributes: true, attributeFilter: ['open'] });
  // Mode tab clicks set state.currentMode in button handlers before document bubble.
  document.addEventListener('click', (event) => {
    if (event.target.closest?.('.mode-btn[data-mode], #scene-deck-toggle, #btn-edit-toggle')) {
      syncCardVisibility();
      setTimeout(syncCardVisibility, 0);
    }
  });
  document.addEventListener('device-layer-change', () => {
    syncCardVisibility();
    setTimeout(syncCardVisibility, 0);
  });
  document.addEventListener('device-edit-mode-change', () => setTimeout(syncCardVisibility, 0));
  for (const el of [$('scene-deck-toggle'), $('scene-deck')]) {
    if (el) new MutationObserver(syncCardVisibility).observe(el, { attributes: true, attributeFilter: ['class', 'hidden', 'style'] });
  }
  new MutationObserver(syncCardVisibility).observe(document.body, { attributes: true, attributeFilter: ['class'] });

  syncWeatherCard();
  loadWeather({ silent: true });
}
