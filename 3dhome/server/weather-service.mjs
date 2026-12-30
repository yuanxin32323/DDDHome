/** Server-owned QWeather credentials, upstream gateway and in-memory cache; Node.js only. */
const DEFAULT_TIMEOUT_MS = 15000;
export const MAX_WEATHER_RESPONSE = 512 * 1024;
export const DEFAULT_REFRESH_MINUTES = 30;
// QWeather only issues dedicated HTTPS API hosts per account; the key is
// forwarded nowhere else and never appears in URLs or stored layouts.
const API_HOST_PATTERN = /^(?:[a-z0-9-]+\.)+qweatherapi\.com$|^qweatherapi\.com$/;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const jsonText = value => JSON.stringify(value);

export class WeatherError extends Error {
  constructor(message, status = 400, code = 'invalid_request') { super(message); this.status = status; this.code = code; }
}

export function validateApiHost(value) {
  if (typeof value !== 'string' || value.length > 2000 || /[\x00-\x1f\x7f]/.test(value)) throw new WeatherError('API 主机格式无效');
  const trimmed = value.trim().replace(/\/+$/, '');
  let parsed;
  try { parsed = new URL(trimmed); } catch { throw new WeatherError('请填写有效的和风 API 主机，例如 https://abc123.qweatherapi.com'); }
  if (parsed.protocol !== 'https:' || !API_HOST_PATTERN.test(parsed.hostname.toLowerCase()) || parsed.username || parsed.password
    || parsed.search || parsed.hash || (parsed.port && parsed.port !== '443') || (parsed.pathname && parsed.pathname !== '/')) {
    throw new WeatherError('API 主机必须是 HTTPS 的和风域名（*.qweatherapi.com），不含路径、查询、凭据或端口');
  }
  return parsed.origin;
}

const COMPASS = /^[a-z]{1,4}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:\.\d{1,3})?(?:Z|[+-]\d{2}:?\d{2})?$/;
const text = (value, limit) => typeof value === 'string' && value.length <= limit ? value : null;
const number0 = value => typeof value === 'number' && Number.isFinite(value) ? value : null;
const fraction = value => { const n = number0(value); return n === null ? null : Math.min(1, Math.max(0, n)); };
const dateTime = value => typeof value === 'string' && value.length <= 40 && DATE_TIME.test(value) ? value : null;
const measured = value => { const v = record(value) ? value : {}; return { value: number0(v.value), unit: text(v.unit, 16) }; };
const condition = value => {
  const v = record(value) ? value : {};
  const code = typeof v.code === 'string' || typeof v.code === 'number' ? String(v.code) : null;
  return { text: text(v.text, 32), code: code !== null && code.length <= 16 ? code : null };
};

// Upstream payloads are untrusted input: every field is filtered through
// these shapers, so unknown keys, oversized strings and non-finite numbers
// never reach the aggregated response or the cache.
function shapeWind(value, gust) {
  const v = record(value) ? value : {}, direction = record(v.direction) ? v.direction : {}, speed = record(v.speed) ? v.speed : {};
  const degree = number0(direction.degree);
  const compass = text(direction.compass, 8);
  return {
    direction: { degree: degree === null ? null : Math.min(359, Math.max(0, Math.round(degree))),
      compass: compass !== null && COMPASS.test(compass) ? compass : null },
    speed: { value: number0(speed.value), unit: text(speed.unit, 16), scale: number0(speed.scale) },
    // windGust is a sibling of wind in the upstream payload.
    gust: measured(gust),
  };
}
function shapePrecipitation(value, { intensity = false, probability = false } = {}) {
  const v = record(value) ? value : {}, level = record(v.intensity) ? v.intensity : {};
  return {
    amount: measured(v.amount),
    ...(intensity ? { intensity: { value: number0(level.value), unit: text(level.unit, 16), type: text(level.type, 12) } } : {}),
    ...(probability ? { probability: fraction(v.probability) } : {}),
    type: text(v.type, 12),
  };
}
const ASTRO_KEYS = ['sunrise', 'sunset', 'astronomicalDawn', 'nauticalDawn', 'civilDawn', 'astronomicalDusk',
  'nauticalDusk', 'civilDusk', 'solarNoon', 'solarMidnight', 'moonrise', 'moonset', 'moonTransit', 'moonUnderfoot'];
function shapeAstro(value) {
  const v = record(value) ? value : {};
  return { ...Object.fromEntries(ASTRO_KEYS.map(key => [key, dateTime(v[key])])), moonPhase: text(v.moonPhase, 24) };
}
function shapeCurrent(payload) {
  return {
    validTime: dateTime(payload.validTime),
    condition: condition(payload.condition),
    temperature: measured(payload.temperature),
    feelsLike: measured(payload.feelsLike),
    humidity: fraction(payload.humidity),
    wind: shapeWind(payload.wind, payload.windGust),
    precipitation: shapePrecipitation(payload.precipitation, { intensity: true }),
    cloudCover: fraction(payload.cloudCover),
  };
}
function shapeDay(day) {
  const daytime = record(day.daytime) ? day.daytime : {};
  return {
    forecastStartTime: dateTime(day.forecastStartTime),
    condition: condition(daytime.condition),
    temperatureMax: measured(day.temperatureMax),
    temperatureMin: measured(day.temperatureMin),
    precipitation: shapePrecipitation(daytime.precipitation, { probability: true }),
    cloudCover: fraction(daytime.cloudCover),
    humidity: fraction(daytime.humidity),
    astro: shapeAstro(day.astro),
  };
}
function shapeAttribution(...payloads) {
  const links = payloads.flatMap(payload => {
    const metadata = record(payload?.metadata) ? payload.metadata : {};
    return Array.isArray(metadata.attributions) ? metadata.attributions : [];
  }).filter(link => typeof link === 'string' && link.length > 0 && link.length <= 200);
  return [...new Set(links)];
}

async function boundedBody(response, limit) {
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader(), chunks = []; let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.length > limit) { await reader.cancel(); throw new WeatherError('和风返回数据过大', 502, 'response_too_large'); }
      chunks.push(value); size += value.length;
    }
    return Buffer.concat(chunks);
  } finally { reader.releaseLock(); }
}

const EMPTY_CACHE = Object.freeze({ current: null, forecast: [], updatedAt: null, error: null, attribution: [] });

export class WeatherService {
  constructor({ db, fetch = globalThis.fetch, requestTimeoutMs = DEFAULT_TIMEOUT_MS }) {
    this.db = db;
    this.fetch = fetch;
    this.requestTimeoutMs = requestTimeoutMs;
    this.cache = { ...EMPTY_CACHE, forecast: [], attribution: [] };
    this.requests = new Set();
    this.timer = null;
    this.inflight = null;
    this.startup = null;
    this.closed = false;
    this.db.exec('CREATE TABLE IF NOT EXISTS weather_settings (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL)');
    this.armTimer();
    // A restart must not wait a full refreshMinutes for its first data. The
    // round lives here, not in armTimer: saveSettings re-arms the timer and
    // the frontend already refreshes explicitly after saving settings.
    const settings = this.loadSettings();
    this.startup = settings.enabled && this.isConfigured(settings) ? this.refresh().catch(() => {}) : null;
  }

  async close() {
    this.closed = true;
    clearInterval(this.timer);
    this.timer = null;
    for (const controller of this.requests) controller.abort();
    // The startup round shares this.inflight while running; this also settles
    // its outer promise so no constructor work outlives the service.
    await Promise.allSettled([this.inflight, this.startup]);
  }

  /** Auto refresh only runs for an enabled and fully configured service. */
  armTimer() {
    clearInterval(this.timer);
    this.timer = null;
    const settings = this.loadSettings();
    if (!settings.enabled || !this.isConfigured(settings)) return;
    this.timer = setInterval(() => { void this.refresh().catch(() => {}); }, settings.refreshMinutes * 60000);
    this.timer.unref();
  }

  loadSettings() {
    const row = this.db.prepare('SELECT value FROM weather_settings WHERE id=1').get();
    let saved = {};
    try { saved = JSON.parse(row?.value || '{}'); } catch { saved = {}; }
    if (!record(saved)) saved = {};
    const finiteOr = (value, fallback) => Number.isFinite(value) ? value : fallback;
    return {
      apiHost: typeof saved.apiHost === 'string' ? saved.apiHost : '',
      apiKey: typeof saved.apiKey === 'string' ? saved.apiKey : '',
      locationName: typeof saved.locationName === 'string' ? saved.locationName : '',
      latitude: finiteOr(saved.latitude, null),
      longitude: finiteOr(saved.longitude, null),
      enabled: saved.enabled === true,
      refreshMinutes: Number.isInteger(saved.refreshMinutes) ? saved.refreshMinutes : DEFAULT_REFRESH_MINUTES,
    };
  }

  isConfigured(settings = this.loadSettings()) {
    return !!settings.apiHost && !!settings.apiKey
      && Number.isFinite(settings.latitude) && Number.isFinite(settings.longitude);
  }

  saveSettings(body) {
    if (!record(body)) throw new WeatherError('天气设置格式无效');
    const previous = this.loadSettings();
    const next = { ...previous };
    if (Object.hasOwn(body, 'apiHost')) next.apiHost = validateApiHost(body.apiHost);
    if (Object.hasOwn(body, 'locationName')) {
      if (typeof body.locationName !== 'string' || body.locationName.length > 64 || /[\x00-\x1f\x7f]/.test(body.locationName)) {
        throw new WeatherError('位置名称无效');
      }
      next.locationName = body.locationName.trim();
    }
    for (const key of ['latitude', 'longitude']) {
      if (!Object.hasOwn(body, key)) continue;
      const value = body[key];
      if (typeof value !== 'number' || !Number.isFinite(value)
        || Math.abs(value) > (key === 'latitude' ? 90 : 180)) throw new WeatherError('经纬度必须是有效数字');
      next[key] = Math.round(value * 100) / 100;
    }
    if (Object.hasOwn(body, 'enabled')) {
      if (typeof body.enabled !== 'boolean') throw new WeatherError('enabled 必须是布尔值');
      next.enabled = body.enabled;
    }
    if (Object.hasOwn(body, 'refreshMinutes')) {
      if (!Number.isInteger(body.refreshMinutes) || body.refreshMinutes < 10 || body.refreshMinutes > 1440) {
        throw new WeatherError('刷新间隔必须是 10–1440 分钟');
      }
      next.refreshMinutes = body.refreshMinutes;
    }
    if (body.clearApiKey === true) next.apiKey = '';
    else if (Object.hasOwn(body, 'apiKey')) {
      if (typeof body.apiKey !== 'string') throw new WeatherError('和风密钥格式无效');
      const key = body.apiKey.trim();
      if (key) {
        if (key.length > 256 || /[\x00-\x1f\x7f\s]/.test(key)) throw new WeatherError('和风密钥格式无效');
        next.apiKey = key;
      }
      // A blank key keeps the stored one; removal goes through clearApiKey.
    }
    this.db.prepare('INSERT INTO weather_settings(id,value) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value')
      .run(jsonText(next));
    // Data from another host or place must never be presented as current.
    const moved = next.apiHost !== previous.apiHost || next.apiKey !== previous.apiKey
      || next.latitude !== previous.latitude || next.longitude !== previous.longitude;
    if (moved) this.cache = { ...EMPTY_CACHE, forecast: [], attribution: [] };
    this.armTimer();
    return this.view();
  }

  view() {
    const settings = this.loadSettings();
    return {
      enabled: settings.enabled,
      configured: this.isConfigured(settings),
      settings: {
        apiHost: settings.apiHost, locationName: settings.locationName,
        latitude: settings.latitude, longitude: settings.longitude,
        refreshMinutes: settings.refreshMinutes, hasApiKey: !!settings.apiKey,
      },
      current: this.cache.current,
      forecast: this.cache.forecast,
      updatedAt: this.cache.updatedAt,
      error: this.cache.error,
      attribution: this.cache.attribution,
    };
  }

  async upstream(settings, path) {
    if (this.closed) throw new WeatherError('服务已停止', 503, 'interrupted');
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, Math.max(1, this.requestTimeoutMs));
    timer.unref();
    this.requests.add(controller);
    try {
      // The key rides only in this header; the URL stays credential-free.
      const response = await this.fetch(settings.apiHost + path, { headers: { 'X-QW-Api-Key': settings.apiKey, Accept: 'application/json' },
        redirect: 'manual', signal: controller.signal });
      if (timedOut) throw new WeatherError('天气请求超时，请稍后重试', 504, 'timeout');
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel();
        throw new WeatherError('和风返回重定向，已停止请求并保留此前数据', 502, 'redirect_blocked');
      }
      if (!response.ok) {
        await response.body?.cancel();
        const messages = { 401: '和风密钥无效或已失效', 403: '和风服务拒绝访问，请检查密钥与权限',
          404: '和风接口不可用，请检查 API 主机', 429: '和风服务限流或额度不足，请稍后重试' };
        throw new WeatherError(messages[response.status] || '和风服务未接受请求，请稍后重试',
          502, response.status === 429 ? 'rate_limited' : 'upstream_error');
      }
      let data;
      try { data = JSON.parse((await boundedBody(response, MAX_WEATHER_RESPONSE)).toString('utf8')); }
      catch (error) {
        if (error instanceof WeatherError) throw error;
        if (error instanceof SyntaxError) throw new WeatherError('和风返回数据无法解析', 502, 'invalid_response');
        throw error;
      }
      if (!record(data)) throw new WeatherError('和风返回数据无法解析', 502, 'invalid_response');
      return data;
    } catch (error) {
      if (error instanceof WeatherError) throw error;
      if (timedOut) throw new WeatherError('天气请求超时，请稍后重试', 504, 'timeout');
      if (error.name === 'AbortError') throw new WeatherError('天气请求已取消', 409, 'cancelled');
      throw new WeatherError('无法连接和风天气服务，请检查网络与 API 主机', 502, 'connection_failed');
    } finally {
      clearTimeout(timer);
      this.requests.delete(controller);
    }
  }

  async fetchAggregate() {
    const settings = this.loadSettings();
    const coords = `${settings.latitude}/${settings.longitude}`;
    const [currentPayload, dailyPayload] = await Promise.all([
      this.upstream(settings, `/weather/v1/current/${coords}`),
      this.upstream(settings, `/weather/v1/daily/${coords}?days=7&localTime=true`),
    ]);
    const days = Array.isArray(dailyPayload.days) ? dailyPayload.days.slice(0, 30) : [];
    return {
      current: shapeCurrent(currentPayload),
      forecast: days.filter(record).map(shapeDay),
      updatedAt: new Date().toISOString(),
      error: null,
      attribution: shapeAttribution(currentPayload, dailyPayload),
    };
  }

  /** One refresh at a time; upstream failures keep the last good cache. */
  async refresh() {
    if (!this.isConfigured()) throw new WeatherError('请先保存并启用天气设置', 400, 'not_configured');
    if (this.closed) throw new WeatherError('服务已停止', 503, 'interrupted');
    if (!this.inflight) {
      this.inflight = this.fetchAggregate().then(aggregate => {
        this.cache = aggregate;
      }, error => {
        if (error instanceof WeatherError) this.cache = { ...this.cache, error: error.message };
        else this.cache = { ...this.cache, error: '天气服务暂时不可用，请稍后重试' };
      });
      try { await this.inflight; } finally { this.inflight = null; }
    } else await this.inflight;
    return this.view();
  }

  async handle(method, path, body = {}) {
    if (['PUT', 'POST'].includes(method) && !record(body)) throw new WeatherError('输入数据必须是 JSON 对象');
    if (path === '/api/weather') {
      if (['GET', 'HEAD'].includes(method)) return { status: 200, body: this.view() };
      throw new WeatherError('Method not allowed', 405, 'method_not_allowed');
    }
    if (path === '/api/weather/settings') {
      if (method === 'PUT') return { status: 200, body: this.saveSettings(body) };
      throw new WeatherError('Method not allowed', 405, 'method_not_allowed');
    }
    if (path === '/api/weather/refresh') {
      if (method === 'POST') return { status: 200, body: await this.refresh() };
      throw new WeatherError('Method not allowed', 405, 'method_not_allowed');
    }
    throw new WeatherError('天气接口不存在', 404, 'not_found');
  }
}