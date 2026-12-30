/** Pure weather mapping, validation and redaction helpers (browser + Node). */
import { windDrift } from './weather-physics.js';

export const WEATHER_KINDS = Object.freeze(['sunny', 'cloudy', 'rain', 'snow', 'storm', 'fog']);

export const WEATHER_META = Object.freeze({
  sunny: { label: '晴', icon: 'sun' },
  cloudy: { label: '多云 / 阴', icon: 'cloud' },
  rain: { label: '降雨', icon: 'rain' },
  snow: { label: '降雪', icon: 'snow' },
  storm: { label: '雷雨', icon: 'storm' },
  fog: { label: '雾 / 霾', icon: 'fog' },
});

const num = (value) => {
  const raw = value && typeof value === 'object' && 'value' in value ? value.value : value;
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
};

// Upstream QWeather fractions (0–1) become 0–100 percentages internally.
const percent = (value) => {
  const n = num(value);
  if (n === null) return null;
  return Math.min(100, Math.max(0, Math.round((Math.abs(n) <= 1 ? n * 100 : n) * 10) / 10));
};

export function classifyWeather(condition, current = {}) {
  const code = String(condition?.code ?? condition?.icon ?? '').trim();
  const text = String(condition?.text ?? (typeof condition === 'string' ? condition : '') ?? '').trim();
  if (/雷/.test(text) || ['302', '303', '304', '316', '317', '318'].includes(code)) return 'storm';
  if (code.startsWith('4') || /雪/.test(text)) return 'snow';
  if (code.startsWith('3') || /雨|冰雹/.test(text)) return 'rain';
  if (code.startsWith('5') || /雾|霾|沙|尘/.test(text)) return 'fog';
  if (/^1(0[1-9]|1\d|5[1-3])$/.test(code) || /云|阴/.test(text)) return 'cloudy';
  if (/^(100|150)$/.test(code) || /晴/.test(text)) return 'sunny';
  const cover = num(current.cloudCover);
  return cover !== null && cover >= 65 ? 'cloudy' : 'sunny';
}

export function iconForCondition(condition, kind) {
  if (kind) return kind;
  const code = String(condition?.code ?? '').trim();
  if (code.startsWith('3')) return 'rain';
  if (code.startsWith('4')) return 'snow';
  if (code.startsWith('5')) return 'fog';
  return classifyWeather(condition);
}

// Legacy six-class kind -> default official weather state (for setKind/demo compatibility).
export const LEGACY_KIND_TO_STATE = Object.freeze({
  sunny: 'sunny',
  cloudy: 'partlycloudy',
  rain: 'rainy',
  snow: 'snowy',
  storm: 'lightning-rainy',
  fog: 'fog',
});

export const OFFICIAL_WEATHER_STATES = Object.freeze([
  'sunny', 'partlycloudy', 'cloudy', 'rainy', 'pouring', 'lightning', 'lightning-rainy',
  'snowy', 'snowy-rainy', 'hail', 'fog', 'windy', 'windy-variant', 'windy-exceptional', 'exceptional',
]);
const OFFICIAL_STATE_SET = new Set(OFFICIAL_WEATHER_STATES);

// Explicit QWeather condition (code + text) -> Home Assistant / clock-weather-card weather state.
// Kept separate from classifyWeather so the legacy six UI kinds stay untouched.
export function mapQWeatherToWeatherState(condition, current = {}) {
  const code = String(condition?.code ?? condition?.icon ?? (typeof condition === 'string' ? condition : '') ?? '').trim();
  const lower = code.toLowerCase();
  const text = String(condition?.text ?? (typeof condition === 'string' ? condition : '') ?? '').trim();
  if (OFFICIAL_STATE_SET.has(lower)) return lower;
  if (text.includes('冰雹')) return 'hail';
  if (code === '100' || code === '150' || text === '晴') return 'sunny';
  if (['101', '102', '103', '151', '152', '153'].includes(code) || /少云|多云|晴间多云/.test(text)) return 'partlycloudy';
  if (code === '104' || code === '154' || text === '阴') return 'cloudy';
  if (['404', '405', '406'].includes(code) || /雨夹雪|雨雪天气|阵雨夹雪/.test(text)) return 'snowy-rainy';
  if (/雷/.test(text) || code === '302' || code === '303') {
    const precip = num(current.precipitation?.amount ?? current.precipitation);
    return /雨/.test(text) || code === '302' || code === '303' || (precip !== null && precip > 0) ? 'lightning-rainy' : 'lightning';
  }
  if (/台风|飓风|暴风/.test(text)) return 'windy-exceptional';
  if (/大风|狂风|强风/.test(text)) return 'windy';
  if (['310', '311', '312', '316', '317', '318'].includes(code) || /暴雨|极端降雨/.test(text)) return 'pouring';
  if (/雪/.test(text) || code.startsWith('4')) return 'snowy';
  if (code.startsWith('3') || /雨|阵雨|毛毛雨/.test(text)) return 'rainy';
  if (code.startsWith('5') || /雾|霾|沙|尘/.test(text)) return 'fog';
  const cover = percent(current.cloudCover);
  return cover !== null && cover >= 65 ? 'cloudy' : cover !== null && cover >= 30 ? 'partlycloudy' : 'sunny';
}

const hhmmMinutes = (value) => {
  if (typeof value !== 'string' || !value) return null;
  const m = value.match(/T(\d{1,2}):(\d{2})/) || value.match(/^\s*(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2]);
  return h >= 0 && h < 24 && min >= 0 && min < 60 ? h * 60 + min : null;
};

// Day/night for the official clear / partly-cloudy / fog effects: compares current.validTime
// against the matching day's sunrise/sunset (falling back to forecast[0] or 06:00–18:00).
// Uses the ISO strings' own HH:mm so browser container timezone never shifts the result.
export function isNightForWeather(current, forecast = [], nowMs = Date.now()) {
  const valid = typeof current?.validTime === 'string' ? current.validTime : '';
  let tMin = hhmmMinutes(valid);
  if (tMin === null) {
    const d = valid && Number.isFinite(Date.parse(valid)) ? new Date(valid) : new Date(nowMs);
    tMin = d.getHours() * 60 + d.getMinutes();
  }
  const code = String(current?.condition?.code ?? '').trim();
  const list = Array.isArray(forecast) ? forecast : [];
  const day = (valid && list.find(item => typeof item?.forecastStartTime === 'string' && item.forecastStartTime.slice(0, 10) === valid.slice(0, 10))) || list[0] || null;
  const rise = hhmmMinutes(day?.astro?.sunrise);
  const set = hhmmMinutes(day?.astro?.sunset);
  if (rise !== null && set !== null) {
    return set > rise ? (tMin < rise || tMin >= set) : (tMin < rise && tMin >= set);
  }
  if (rise !== null) return tMin < rise || tMin >= 1080;
  if (set !== null) return tMin < 360 || tMin >= set;
  const nightCode = ['150', '151', '152', '153'].includes(code);
  return nightCode ? (tMin < 480 || tMin >= 1020) : (tMin < 360 || tMin >= 1080);
}

const WIND_UNIT_ALIAS = {
  '米/秒': 'm/s', 'm/s': 'm/s', '公里/小时': 'km/h', '千米/小时': 'km/h', 'km/h': 'km/h',
  '英里/小时': 'mph', 'mph': 'mph', '节': 'kn', 'kn': 'kn', 'ft/s': 'ft/s', '英尺/秒': 'ft/s',
};

// Extracts {speed, unit} from normalized current.wind and applies official windDrift.
export function windDriftForWind(wind) {
  if (!wind || typeof wind !== 'object') return 0;
  const raw = wind.speed ?? wind.windSpeed ?? wind;
  const value = raw && typeof raw === 'object' ? raw.value : raw;
  const rawUnit = (raw && typeof raw === 'object' && raw.unit) || wind.speedUnit || 'm/s';
  const unit = WIND_UNIT_ALIAS[String(rawUnit).trim()] || String(rawUnit).trim();
  return windDrift(value, unit);
}

export function formatTemp(value, digits = 0) {
  const n = num(value);
  return n === null ? '—' : `${n.toFixed(digits).replace(/\.0$/, '')}°`;
}

export function formatPercent(value) {
  const n = num(value);
  return n === null ? '—' : `${Math.round(n)}%`;
}

export function formatPrecip(value) {
  if (value && typeof value === 'object') {
    const amount = value.amount && typeof value.amount === 'object' ? value.amount.value : (value.amount ?? value.value);
    const n = num(amount);
    const unit = value.amount?.unit || value.unit || 'mm';
    return n === null ? '—' : `${Number(n.toFixed(1))} ${unit}`;
  }
  const n = num(value);
  return n === null ? '—' : `${Number(n.toFixed(1))} mm`;
}

export function formatWind(value) {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'object') {
    const rawSpeed = value.speed ?? value.windSpeed;
    const speed = num(rawSpeed);
    const unit = (rawSpeed && typeof rawSpeed === 'object' && rawSpeed.unit) || 'm/s';
    const scale = (rawSpeed && typeof rawSpeed === 'object' ? rawSpeed.scale : null) ?? value.scale ?? value.windScale;
    if (speed !== null) return `${Number(speed.toFixed(1))} ${unit}${scale !== null && scale !== undefined ? `（${scale}级）` : ''}`;
    if (scale !== undefined && scale !== null) return `${scale} 级`;
    return '—';
  }
  const n = num(value);
  return n !== null ? `${Number(n.toFixed(1))} m/s` : String(value);
}

export function formatForecastDay(value, index) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return { label: index === 0 ? '今天' : `第 ${index + 1} 天`, sub: '' };
  const now = new Date();
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const targetStart = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diff = Math.round((targetStart - dayStart) / 86400000);
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const label = diff === 0 ? '今天' : diff === 1 ? '明天' : weekdays[date.getDay()];
  return { label, sub: `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}` };
}

export function formatAstro(astro) {
  if (!astro || typeof astro !== 'object') return '';
  const rise = astro.sunrise ?? astro.sunRise ?? astro.sunriseTime;
  const set = astro.sunset ?? astro.sunSet ?? astro.sunsetTime;
  const time = (v) => {
    if (!v) return '';
    const str = String(v);
    const match = str.match(/(\d{2}:\d{2})/);
    return match ? match[1] : '';
  };
  const r = time(rise), s = time(set);
  if (r && s) return `日出 ${r} · 日落 ${s}`;
  if (r) return `日出 ${r}`;
  if (s) return `日落 ${s}`;
  return '';
}

function normalizeCondition(condition) {
  if (condition && typeof condition === 'object') {
    return { text: String(condition.text ?? '').slice(0, 40), code: String(condition.code ?? '').slice(0, 12) };
  }
  return { text: String(condition ?? '').slice(0, 40), code: '' };
}

function normalizeCurrent(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    condition: normalizeCondition(raw.condition),
    temperature: num(raw.temperature),
    feelsLike: num(raw.feelsLike),
    humidity: percent(raw.humidity),
    wind: raw.wind ?? null,
    precipitation: raw.precipitation && typeof raw.precipitation === 'object' ? raw.precipitation : num(raw.precipitation),
    cloudCover: percent(raw.cloudCover),
    validTime: typeof raw.validTime === 'string' ? raw.validTime : '',
  };
}

function normalizeForecastItem(raw) {
  const astro = raw?.astro && typeof raw.astro === 'object' ? {
    sunrise: String(raw.astro.sunrise ?? raw.astro.sunRise ?? ''),
    sunset: String(raw.astro.sunset ?? raw.astro.sunSet ?? ''),
  } : null;
  return {
    forecastStartTime: String(raw?.forecastStartTime ?? ''),
    condition: normalizeCondition(raw?.condition),
    temperatureMax: num(raw?.temperatureMax),
    temperatureMin: num(raw?.temperatureMin),
    precipitation: raw?.precipitation && typeof raw.precipitation === 'object' ? raw.precipitation : num(raw?.precipitation),
    cloudCover: percent(raw?.cloudCover),
    humidity: percent(raw?.humidity),
    astro,
  };
}

function attributionEntry(raw) {
  if (typeof raw === 'string') {
    const value = raw.trim().slice(0, 200);
    if (!value) return null;
    if (/^https?:\/\//i.test(value)) {
      try {
        const host = new URL(value).hostname;
        return { text: host.includes('qweather') ? '和风天气' : host.slice(0, 60), url: value };
      } catch { return { text: value.slice(0, 120), url: null }; }
    }
    return { text: value.slice(0, 120), url: null };
  }
  if (raw && typeof raw === 'object') {
    const text = String(raw.text ?? raw.name ?? raw.label ?? '').trim().slice(0, 120);
    const url = typeof raw.url === 'string' && /^https?:\/\//i.test(raw.url) ? raw.url : null;
    if (text) return { text, url };
  }
  return null;
}

function normalizeAttribution(raw) {
  const list = (Array.isArray(raw) ? raw : [raw]).map(attributionEntry).filter(Boolean);
  const unique = list.filter((item, i) => list.findIndex(other => other.text === item.text && other.url === item.url) === i).slice(0, 6);
  if (unique.length) return { text: unique[0].text, url: unique[0].url, links: unique };
  return { text: '', url: null, links: [] };
}

export function normalizeWeatherData(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const s = data.settings && typeof data.settings === 'object' ? data.settings : {};
  const enabled = data.enabled !== undefined ? Boolean(data.enabled) : s.enabled !== undefined ? Boolean(s.enabled) : true;
  const hasApiKey = Boolean(s.hasApiKey ?? s.apiKeyConfigured ?? data.hasApiKey ?? data.configured);
  const settings = {
    apiHost: typeof s.apiHost === 'string' ? s.apiHost : '',
    locationName: typeof s.locationName === 'string' ? s.locationName : '',
    latitude: num(s.latitude),
    longitude: num(s.longitude),
    enabled: s.enabled !== undefined ? Boolean(s.enabled) : enabled,
    refreshMinutes: num(s.refreshMinutes) ?? 30,
    hasApiKey: Boolean(hasApiKey && !s.clearApiKey),
  };
  // Explicitly drop settings.apiKey so a key can never persist in frontend state or DOM.
  const configured = Boolean(data.configured ?? Boolean(settings.apiHost && (settings.hasApiKey || settings.latitude !== null)));
  const attribution = normalizeAttribution(data.attribution);
  return {
    enabled: Boolean(enabled),
    configured,
    settings,
    current: normalizeCurrent(data.current),
    forecast: Array.isArray(data.forecast) ? data.forecast.slice(0, 7).map(normalizeForecastItem) : [],
    updatedAt: typeof data.updatedAt === 'string' || typeof data.updatedAt === 'number' ? data.updatedAt : null,
    error: typeof data.error === 'string' && data.error.trim() ? data.error.trim().slice(0, 200) : '',
    attribution: attribution.text ? attribution : { text: '和风天气', url: 'https://www.qweather.com/', links: [{ text: '和风天气', url: 'https://www.qweather.com/' }] },
  };
}

export function buildWeatherSettingsPayload(values = {}) {
  const rawHost = String(values.apiHost ?? '').trim();
  const apiHost = rawHost.replace(/\/+$/, '');
  const apiKey = String(values.apiKey ?? '').trim();
  const locationName = String(values.locationName ?? '').trim();
  if (locationName.length > 64) return { error: '位置名称不能超过 64 个字符' };
  const latitude = values.latitude === '' || values.latitude === null || values.latitude === undefined ? null : Number(values.latitude);
  const longitude = values.longitude === '' || values.longitude === null || values.longitude === undefined ? null : Number(values.longitude);
  if (apiHost) {
    let parsed = null;
    try { parsed = new URL(apiHost); } catch { parsed = null; }
    if (!parsed || parsed.protocol !== 'https:' || !/^(?:[a-z0-9-]+\.)+qweatherapi\.com$/i.test(parsed.hostname)
      || parsed.username || parsed.password || parsed.port || (parsed.pathname && parsed.pathname !== '/') || parsed.search || parsed.hash) {
      return { error: 'API Host 需为 HTTPS 和风域名（如 https://abc123.qweatherapi.com），不含路径、端口或参数' };
    }
  }
  if ((latitude === null) !== (longitude === null)) return { error: '请同时填写纬度和经度' };
  if (latitude !== null && (!Number.isFinite(latitude) || latitude < -90 || latitude > 90)) return { error: '纬度需在 -90 到 90 之间' };
  if (longitude !== null && (!Number.isFinite(longitude) || longitude < -180 || longitude > 180)) return { error: '经度需在 -180 到 180 之间' };
  const refreshMinutes = Math.round(Number(values.refreshMinutes));
  if (!Number.isInteger(refreshMinutes) || refreshMinutes < 10 || refreshMinutes > 1440) {
    return { error: '刷新间隔需在 10 到 1440 分钟之间' };
  }
  const payload = {
    apiHost,
    locationName,
    latitude,
    longitude,
    enabled: Boolean(values.enabled),
    refreshMinutes,
  };
  if (apiKey) payload.apiKey = apiKey;
  return { payload };
}

export function clampRefreshMinutes(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(1440, Math.max(10, Math.round(n))) : 30;
}
