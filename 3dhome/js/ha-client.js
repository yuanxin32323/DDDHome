/**
 * Home Assistant WebSocket client (standalone token or authenticated add-on).
 * @see https://developers.home-assistant.io/docs/api/websocket
 */
import { metricSpecFor, metricTouchesEntity, primaryEntityId, refreshMetricDevices } from './metric-device.js';

export class HomeAssistantClient {
  constructor({ canCallService = null } = {}) {
    this.canCallService = canCallService;
    this.ws = null;
    this.url = "";
    this.token = "";
    this.managed = false;
    this.msgId = 1;
    this.pending = new Map();
    this.states = new Map();
    this.listeners = new Set();
    this.statusListeners = new Set();
    this.status = "disconnected"; // disconnected | connecting | connected | error
    this._reconnectTimer = null;
    this._wantConnect = false;
    this._initialEvents = null;
    this.ready = false;
  }

  onStatus(fn) {
    this.statusListeners.add(fn);
    return () => this.statusListeners.delete(fn);
  }

  onState(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _setStatus(s, detail = "") {
    if (s !== "connected") {
      this.ready = false;
      this._initialEvents = null;
    }
    this.status = s;
    for (const fn of this.statusListeners) {
      try {
        fn(s, detail);
      } catch {
        /* ignore */
      }
    }
  }

  /** Convert http(s) base URL to ws(s) websocket endpoint */
  static toWsUrl(base) {
    let u = String(base || "").trim().replace(/\/+$/, "");
    if (!u) throw new Error("请填写 Home Assistant 地址");
    if (u.startsWith("https://")) u = "wss://" + u.slice(8);
    else if (u.startsWith("http://")) u = "ws://" + u.slice(7);
    else if (!u.startsWith("ws://") && !u.startsWith("wss://")) {
      u = "ws://" + u;
    }
    if (!u.endsWith("/api/websocket")) {
      u = u.replace(/\/api\/websocket\/?$/, "") + "/api/websocket";
    }
    return u;
  }

  connect(baseUrl, token) {
    this.disconnect(false);
    this.managed = false;
    this.url = baseUrl;
    this.token = token;
    this._wantConnect = true;
    this._open();
  }

  connectManaged() {
    this.disconnect(false);
    const url = new URL('./api/ha/websocket', document.baseURI);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    this.managed = true;
    this.url = url.href;
    this.token = '';
    this._wantConnect = true;
    this._open();
  }

  _open() {
    clearTimeout(this._reconnectTimer);
    this._reconnectTimer = null;
    if (!this._wantConnect || this.ws) return;
    let wsUrl;
    try {
      wsUrl = this.managed ? this.url : HomeAssistantClient.toWsUrl(this.url);
    } catch (e) {
      this._setStatus("error", e.message);
      return;
    }
    if (!this.managed && !this.token) {
      this._setStatus("error", "请填写长期访问令牌");
      return;
    }

    this._setStatus("connecting");
    let ws;
    try {
      ws = new WebSocket(wsUrl);
    } catch (e) {
      this._setStatus("error", e.message || "无法创建连接");
      this._scheduleReconnect();
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      /* wait for auth_required */
    };

    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      this._handleMessage(msg);
    };

    ws.onerror = () => {
      /* onclose will fire */
    };

    ws.onclose = () => {
      // A close event from a replaced socket must not tear down the new one.
      if (this.ws !== ws) return;
      this.ws = null;
      this._rejectAll("连接已断开");
      if (this.status === "connected" || this.status === "connecting") {
        this._setStatus("disconnected", "连接已断开");
      }
      if (this._wantConnect) this._scheduleReconnect();
    };
  }

  _scheduleReconnect() {
    clearTimeout(this._reconnectTimer);
    if (!this._wantConnect) return;
    this._reconnectTimer = setTimeout(() => this._open(), 3000);
  }

  disconnect(clearWant = true) {
    if (clearWant) this._wantConnect = false;
    clearTimeout(this._reconnectTimer);
    this._reconnectTimer = null;
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        /* ignore */
      }
      this.ws = null;
    }
    this._rejectAll("已断开");
    this._setStatus("disconnected");
  }

  _rejectAll(reason) {
    for (const [, p] of this.pending) {
      clearTimeout(p.timeout);
      p.reject(new Error(reason));
    }
    this.pending.clear();
  }

  _handleMessage(msg) {
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "auth_required") {
      if (this.managed) return this.ws?.close();
      this.ws?.send(JSON.stringify({ type: "auth", access_token: this.token }));
      return;
    }
    if (msg.type === "auth_ok") {
      if (!this.ready && !this._initialEvents) void this._bootstrap(msg.ha_version || "");
      return;
    }
    if (msg.type === "auth_invalid") {
      this._wantConnect = false;
      this._setStatus("error", this.managed ? "插件认证失败，请检查 Home Assistant 插件权限" : msg.message || "令牌无效");
      this.ws?.close();
      return;
    }
    if (msg.type === "result") {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      clearTimeout(p.timeout);
      if (msg.success) p.resolve(msg.result);
      else {
        const error = new Error(msg.error?.message || "请求失败");
        error.code = msg.error?.code;
        error.haError = msg.error || null;
        p.reject(error);
      }
      return;
    }
    if (msg.type === "event" && msg.event?.event_type === "state_changed") {
      const data = msg.event.data;
      const st = data?.new_state;
      const entityId = st?.entity_id || data?.entity_id || data?.old_state?.entity_id;
      if (entityId) {
        if (this._initialEvents) {
          this._initialEvents.set(entityId, st || null);
          return;
        }
        if (st) this.states.set(entityId, st);
        else this.states.delete(entityId);
        for (const fn of this.listeners) {
          try {
            fn(entityId, st || null, data.old_state || null);
          } catch {
            /* ignore */
          }
        }
      }
      return;
    }
    if (msg.type === "pong") {
      const p = this.pending.get(msg.id);
      if (p) {
        this.pending.delete(msg.id);
        clearTimeout(p.timeout);
        p.resolve(true);
      }
    }
  }

  async _bootstrap(version) {
    const socket = this.ws;
    // Subscribe first so no changes are lost between snapshot and subscription.
    // Coalesce events per entity until the initial state can be published once.
    const changes = this._initialEvents = new Map();
    try {
      await this.send({ type: "subscribe_events", event_type: "state_changed" });
      if (this.ws !== socket) return;
      const list = await this.send({ type: "get_states" });
      if (this.ws !== socket) return;
      if (!Array.isArray(list)) throw new Error("Home Assistant 状态列表无效");
      this.states.clear();
      for (const s of list) {
        if (s?.entity_id) this.states.set(s.entity_id, s);
      }
      for (const [id, state] of changes) {
        if (state) this.states.set(id, state);
        else this.states.delete(id);
      }
      this._initialEvents = null;
      this.ready = true;
      this._setStatus("connected", version);
      if (this.ws !== socket) return;
      // notify full refresh
      for (const fn of this.listeners) {
        try {
          fn(null, null, null, { full: true });
        } catch {
          /* ignore */
        }
      }
    } catch (e) {
      if (this.ws !== socket) return;
      this._setStatus("error", e.message || "初始化失败");
      socket.close();
    }
  }

  send(payload) {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        reject(new Error("未连接到 Home Assistant"));
        return;
      }
      const id = this.msgId++;
      const pending = { resolve, reject, timeout: null };
      this.pending.set(id, pending);
      try {
        this.ws.send(JSON.stringify({ id, ...payload }));
      } catch (e) {
        this.pending.delete(id);
        reject(e);
        return;
      }
      // timeout
      pending.timeout = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error("请求超时"));
        }
      }, 15000);
    });
  }

  getState(entityId) {
    return this.states.get(entityId) || null;
  }

  listEntities(domains = null) {
    const out = [];
    for (const [id, st] of this.states) {
      const domain = id.split(".")[0];
      if (domains && !domains.includes(domain)) continue;
      out.push(st);
    }
    out.sort((a, b) => {
      const na = a.attributes?.friendly_name || a.entity_id;
      const nb = b.attributes?.friendly_name || b.entity_id;
      return na.localeCompare(nb, "zh");
    });
    return out;
  }

  async callService(domain, service, serviceData = {}, target = {}) {
    if (this.canCallService?.(domain, service, target) === false) {
      throw new Error('当前模式不允许发送设备控制指令');
    }
    const body = {
      type: "call_service",
      domain,
      service,
      service_data: serviceData,
    };
    if (target && Object.keys(target).length) body.target = target;
    return this.send(body);
  }

  /** Control a light entity from device-like fields */
  async setLight(entityId, { on, brightness, kelvin } = {}) {
    if (!entityId) throw new Error("未绑定实体");
    if (entityId.startsWith('switch.')) {
      if (typeof on !== 'boolean' || brightness != null || kelvin != null) throw new Error('通断器只支持开关');
      return this.setSwitch(entityId, on);
    }
    if (!entityId.startsWith('light.')) throw new Error('不支持的灯光实体');
    if (on === false) {
      return this.callService("light", "turn_off", {}, { entity_id: entityId });
    }
    const data = {};
    if (brightness != null) {
      // UI 0–100 → HA 0–255
      data.brightness = Math.round(Math.max(0, Math.min(100, brightness)) * 255 / 100);
    }
    if (kelvin != null && kelvin > 0) {
      data.color_temp_kelvin = Math.round(kelvin);
    }
    try {
      return await this.callService("light", "turn_on", data, { entity_id: entityId });
    } catch (e) {
      // fallback mired if kelvin unsupported
      if (kelvin != null && data.color_temp_kelvin && isKelvinParameterUnsupported(e)) {
        const mired = Math.round(1e6 / kelvin);
        delete data.color_temp_kelvin;
        data.color_temp = mired;
        return this.callService("light", "turn_on", data, { entity_id: entityId });
      }
      throw e;
    }
  }

  async setSwitch(entityId, on) {
    if (!entityId) throw new Error("未绑定实体");
    const domain = entityId.split(".")[0];
    if (domain !== "switch" && domain !== "input_boolean") {
      throw new Error(`实体 ${entityId} 不是开关`);
    }
    return this.callService(domain, on ? "turn_on" : "turn_off", {}, { entity_id: entityId });
  }

  async toggle(entityId) {
    if (!entityId) throw new Error("未绑定实体");
    const domain = entityId.split(".")[0];
    return this.callService(domain, "toggle", {}, { entity_id: entityId });
  }

  async setCoverPosition(entityId, position) {
    if (!entityId) throw new Error("未绑定实体");
    const pos = Math.round(Math.max(0, Math.min(100, Number(position) || 0)));
    return this.callService("cover", "set_cover_position", { position: pos }, { entity_id: entityId });
  }

  async setFan(entityId, { on, percentage } = {}) {
    if (!entityId) throw new Error("未绑定实体");
    if (on === false) {
      return this.callService("fan", "turn_off", {}, { entity_id: entityId });
    }
    const data = {};
    if (percentage != null) data.percentage = Math.round(Math.max(0, Math.min(100, percentage)));
    return this.callService("fan", "turn_on", data, { entity_id: entityId });
  }
}

function isKelvinParameterUnsupported(error) {
  const message = String(error?.message || "").toLowerCase();
  if (!message.includes("color_temp_kelvin")) return false;
  return /not supported|unsupported|extra keys|unknown|invalid/.test(message);
}

/** Map HA state → device cache fields */
export function applyHaStateToDevice(dev, state) {
  if (!dev || !state) return dev;
  const domain = state.entity_id.split(".")[0];
  if (['sensor', 'binary_sensor'].includes(dev.type) && ['sensor', 'binary_sensor'].includes(domain)) dev.type = domain;
  if (state.state === "unavailable" || (state.state === "unknown" && domain !== "scene")) {
    dev.haUnavailable = true;
    return dev;
  }
  dev.haUnavailable = false;
  if (dev.stateText === "unavailable") dev.stateText = "";
  const attrs = state.attributes || {};

  if (domain === "light") {
    dev.on = state.state === "on";
    if (attrs.brightness != null) {
      dev.brightness = Math.max(dev.on ? 1 : 0, Math.round((attrs.brightness / 255) * 100));
    } else if (!dev.on) {
      dev.brightness = 0;
    } else if (!dev.brightness) {
      dev.brightness = 100;
    }
    if (attrs.color_temp_kelvin != null) {
      dev.kelvin = Math.round(attrs.color_temp_kelvin);
    } else if (attrs.color_temp != null && attrs.color_temp > 0) {
      dev.kelvin = Math.round(1e6 / attrs.color_temp);
    }
    if (attrs.friendly_name && !dev.nameLocked) {
      dev.name = attrs.friendly_name;
    }
  } else if (domain === 'water_heater') {
    // HA uses the current operation mode as the primary state.
    dev.stateText = state.state;
    dev.on = state.state !== 'off';
    dev.temperature = Number.isFinite(attrs.temperature) ? attrs.temperature : null;
    if (attrs.friendly_name && !dev.nameLocked) dev.name = attrs.friendly_name;
  } else if (domain === "switch" || domain === "input_boolean") {
    dev.on = state.state === "on";
    if (dev.type === 'light' && domain === 'switch') dev.brightness = dev.on ? 100 : 0;
    if (attrs.friendly_name && !dev.nameLocked) dev.name = attrs.friendly_name;
  } else if (domain === "binary_sensor") {
    dev.on = state.state === "on";
    dev.stateText = state.state;
    if (attrs.device_class) dev.deviceClass = attrs.device_class;
    if (attrs.friendly_name && !dev.nameLocked) dev.name = attrs.friendly_name;
  } else if (domain === "cover") {
    dev.on = state.state !== "closed";
    if (attrs.current_position != null) dev.brightness = Math.round(Number(attrs.current_position));
    if (attrs.friendly_name && !dev.nameLocked) dev.name = attrs.friendly_name;
  } else if (domain === "fan") {
    dev.on = state.state === "on";
    if (attrs.percentage != null) dev.brightness = Math.round(Number(attrs.percentage));
    if (attrs.friendly_name && !dev.nameLocked) dev.name = attrs.friendly_name;
  } else if (domain === "vacuum") {
    // Vacuum states are lifecycle names. Keep the raw state for the card, and
    // mirror cleaning activity onto on/brightness so generic controls work.
    const running = ["cleaning", "returning"].includes(state.state);
    dev.on = running;
    dev.stateText = state.state;
    if (attrs.fan_speed != null) dev.brightness = Math.round(Number(attrs.fan_speed));
    else if (!running && state.state === "docked") dev.brightness = 0;
    if (Number.isFinite(attrs.battery_level)) dev.unit = "%";
    if (attrs.friendly_name && !dev.nameLocked) dev.name = attrs.friendly_name;
  } else if (domain === "media_player") {
    // Media players keep their own playback state. Mirror volume onto the
    // shared brightness rail and mute beside it so generic controls work.
    const playing = ["on", "playing"].includes(state.state);
    dev.on = playing || state.state === "paused";
    dev.stateText = state.state;
    if (attrs.volume_level != null) dev.brightness = Math.round(Math.min(100, Math.max(0, Number(attrs.volume_level) * 100)));
    else if (state.state === "off") dev.brightness = 0;
    dev.muted = attrs.is_volume_muted === true || state.state === "off";
    if (attrs.friendly_name && !dev.nameLocked) dev.name = attrs.friendly_name;
  } else if (domain === "sensor") {
    dev.stateText = state.state;
    dev.unit = attrs.unit_of_measurement || "";
    dev.on = true;
    if (attrs.friendly_name && !dev.nameLocked) dev.name = attrs.friendly_name;
  } else if (domain === 'climate') {
    dev.on = state.state !== 'off'; dev.hvacMode = state.state;
    dev.temperature = Number.isFinite(attrs.temperature) ? attrs.temperature : null;
    dev.stateText = state.state; dev.unit = attrs.temperature_unit || '°C';
    if (attrs.friendly_name && !dev.nameLocked) dev.name = attrs.friendly_name;
  } else if (domain === 'scene' || domain === 'script') {
    dev.stateText = state.state; dev.on = domain === 'script' && state.state === 'on';
  } else if (domain === 'camera') {
    // Cameras stream on their own; entity_picture snapshots are read from the
    // live attributes at render time and never persisted.
    dev.stateText = state.state;
    dev.on = state.state !== 'off';
  }
  return dev;
}

/** Reconcile a loaded floor with the latest cache without issuing HA writes. */
export function syncDevicesFromHa(devices, ha) {
  for (const dev of devices || []) {
    // Repair stale single bindings on import before reading the cache. Only
    // the configured power role owns a purifier's ordinary switch.
    if (metricSpecFor(dev)?.binding) dev.entityId = primaryEntityId(dev);
    if (!dev.entityId) continue;
    const remote = ha.getState(dev.entityId);
    if (remote) applyHaStateToDevice(dev, remote);
    else if (ha.ready) dev.haUnavailable = true;
  }
  // Multi-metric devices also read their secondary bound entities.
  refreshMetricDevices(devices, id => ha.getState(id));
  return devices;
}

const haDeviceStateVersions = new WeakMap();

export function getHaDeviceStateVersion(dev) {
  return haDeviceStateVersions.get(dev) || 0;
}

/** Apply one HA event to every local device bound to the entity. */
export function applyHaEventToDevices(devices, entityId, haState, getState = null) {
  const bound = (Array.isArray(devices) ? devices : []).filter(
    (dev) => dev?.entityId === entityId || metricTouchesEntity(dev, entityId));
  for (const dev of bound) {
    // Secondary role entities (e.g. filter life) must never overwrite the
    // primary fan/switch state, friendly name or in-flight write version.
    if (dev.entityId !== entityId) continue;
    if (haState) applyHaStateToDevice(dev, haState);
    else dev.haUnavailable = true;
    haDeviceStateVersions.set(dev, getHaDeviceStateVersion(dev) + 1);
  }
  if (getState) refreshMetricDevices(bound, getState);
  return bound;
}

export function deviceTypeFromEntity(entityId) {
  const domain = (entityId || "").split(".")[0];
  if (domain === "light") return "light";
  if (domain === "switch" || domain === "input_boolean") return "switch";
  if (domain === "binary_sensor") return "binary_sensor";
  if (domain === "sensor") return "sensor";
  if (domain === "cover") return "cover";
  if (domain === "fan") return "fan";
  if (domain === 'climate') return 'climate';
  if (domain === 'vacuum') return 'vacuum';
  if (domain === 'media_player') return 'media_player';
  if (domain === "scene" || domain === 'script') return "scene";
  if (domain === 'camera') return 'camera';
  return "switch";
}
