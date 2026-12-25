import { deviceBindingDomains, isFloorHeater } from './device-presentation.js';
import { lightCapabilities } from './light-color.js';

// Home Assistant's ClimateEntityFeature, FanEntityFeature and CoverEntityFeature
// are separate bit sets. The same bit can mean different things in each domain.
const CLIMATE = { temperature: 1, range: 2, humidity: 4, fan: 8, preset: 16, swing: 32, off: 128, on: 256, horizontal: 512 };
const FAN = { speed: 1, oscillate: 2, direction: 4, preset: 8, off: 16, on: 32 };
const COVER = { open: 1, close: 2, position: 4, stop: 8, tiltOpen: 16, tiltClose: 32, tiltStop: 64, tiltPosition: 128 };
const COVER_SPEED = 256;
const choices = values => Array.isArray(values) ? [...new Set(values.filter(v => typeof v === 'string' && v.trim()))] : [];
const within = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
const numberOr = (value, fallback) => Number.isFinite(value) ? value : fallback;

function featureMask(attrs) {
  const bits = Number(attrs?.supported_features);
  return Number.isSafeInteger(bits) && bits > 0 ? bits : 0;
}

// Like HA's fan slider, convert discrete speeds to integer percentages
// by truncating the step product. Three speeds are 33, 66 and 100.
export function snapFanPercentage(value, step) {
  return Math.round(value) === 100 ? 100 : Math.min(100, Math.floor(Math.round(value / step) * step));
}

export function isDeviceBindingCompatible(dev, entityId = dev?.entityId) {
  if (!entityId) return true;
  return deviceBindingDomains(dev || {}).includes(String(entityId).split('.')[0]);
}

export function deviceCapabilities(dev, entity = null) {
  // Unbound AC furniture requires HA; only standalone thermostats simulate.
  const local = !dev.entityId && !(dev.kind === 'furniture' && dev.type === 'climate');
  const attrs = entity?.attributes || {};
  const features = featureMask(attrs);
  const type = dev.type;
  const caps = {
    power: ['light', 'switch'].includes(type),
    temperature: false, hvacModes: [], speed: false,
    activate: type === 'scene',
    brightness: false, kelvin: false,
    open: false, close: false, position: false, stop: false,
    readOnly: ['sensor', 'binary_sensor'].includes(type),
    minKelvin: Number(attrs.min_color_temp_kelvin) || (attrs.max_mireds ? Math.round(1e6 / attrs.max_mireds) : 2000),
    maxKelvin: Number(attrs.max_color_temp_kelvin) || (attrs.min_mireds ? Math.round(1e6 / attrs.min_mireds) : 6500),
  };
  if (type === 'light') {
    Object.assign(caps, lightCapabilities(local ? { supported_color_modes: ['color_temp'] } : attrs));
  } else if (type === 'cover') {
    for (const [key, flag] of Object.entries(COVER)) caps[key] = local ? flag <= COVER.stop : !!(features & flag);
    caps.coverSpeeds = features & COVER_SPEED && (caps.open || caps.close || caps.position) ? choices(attrs.supported_speeds) : [];
  } else if (type === 'fan') {
    // Older HA fans did not report separate TURN_ON / TURN_OFF bits.
    const legacy = !(features & (FAN.on | FAN.off));
    caps.turnOn = legacy || !!(features & FAN.on);
    caps.turnOff = legacy || !!(features & FAN.off);
    caps.power = caps.turnOn && caps.turnOff;
    caps.speed = local || !!(features & FAN.speed);
    caps.percentageStep = within(attrs.percentage_step, 1, 100) ? attrs.percentage_step : 1;
    // A native range with step=33.333333333333336 cannot reach 100:
    // Chromium drops the last speed. Truncate only the HTML step.
    const speedCount = Math.round(100 / caps.percentageStep);
    caps.sliderStep = Math.floor(100 / speedCount * 1e6) / 1e6;
    caps.oscillate = !!(features & FAN.oscillate);
    caps.direction = !!(features & FAN.direction);
    caps.presetModes = features & (FAN.speed | FAN.preset) ? choices(attrs.preset_modes) : [];
  } else if (type === 'climate') {
    const hvac = local ? (isFloorHeater(dev) ? ['off', 'heat'] : ['off', 'cool', 'heat', 'auto']) : choices(attrs.hvac_modes);
    caps.hvacModes = caps.modes = hvac;
    caps.turnOn = !!(features & CLIMATE.on) || hvac.some(mode => mode !== 'off');
    caps.turnOff = !!(features & CLIMATE.off) || hvac.includes('off');
    caps.power = caps.turnOn && caps.turnOff;
    caps.unit = attrs.temperature_unit || dev.unit || '°C';
    const fahrenheit = ['°F', '℉'].includes(caps.unit);
    caps.min = numberOr(attrs.min_temp, fahrenheit ? 45 : 7);
    caps.max = numberOr(attrs.max_temp, fahrenheit ? 95 : 35);
    caps.step = Number.isFinite(attrs.target_temp_step) && attrs.target_temp_step > 0 ? attrs.target_temp_step : fahrenheit ? 1 : 0.5;
    // Dual-mode thermostats may expose both flags. Only offer one command
    // shape for the active mode, never a stray single target with a range.
    const single = local || !!(features & CLIMATE.temperature);
    const pair = Number.isFinite(attrs.target_temp_low) && Number.isFinite(attrs.target_temp_high);
    const mode = entity?.state || dev.hvacMode;
    caps.temperatureRange = caps.min < caps.max && !!(features & CLIMATE.range)
      && (!single || mode === 'heat_cool' || (pair && !Number.isFinite(attrs.temperature)));
    caps.temperature = caps.min < caps.max && single && !caps.temperatureRange;
    caps.minHumidity = numberOr(attrs.min_humidity, 30);
    caps.maxHumidity = numberOr(attrs.max_humidity, 99);
    caps.humidityStep = Number.isInteger(attrs.target_humidity_step) && attrs.target_humidity_step > 0 ? attrs.target_humidity_step : 1;
    caps.humidity = !!(features & CLIMATE.humidity) && caps.minHumidity >= 0
      && caps.minHumidity < caps.maxHumidity && caps.maxHumidity <= 100;
    caps.fanModes = features & CLIMATE.fan ? choices(attrs.fan_modes) : [];
    caps.presetModes = features & CLIMATE.preset ? choices(attrs.preset_modes) : [];
    caps.swingModes = features & CLIMATE.swing ? choices(attrs.swing_modes) : [];
    caps.swingHorizontalModes = features & CLIMATE.horizontal ? choices(attrs.swing_horizontal_modes) : [];
  }
  return caps;
}

// Recheck live features and options at dispatch time. No caller-supplied
// service names, targets or additional service data are forwarded to HA.
export function extraService(dev, entity, key, value) {
  if (!dev?.entityId || !isDeviceBindingCompatible(dev) || !entity ||
      (entity.entity_id && entity.entity_id !== dev.entityId) ||
      ['unknown', 'unavailable'].includes(entity.state)) return null;
  const caps = deviceCapabilities(dev, entity);
  const domain = dev.type;
  const call = (service, data = {}) => ({ domain, service, data });
  if (domain === 'cover') {
    if (['open', 'close', 'position'].includes(key) && caps[key]) {
      const data = {};
      if (value?.speed !== undefined) {
        if (!caps.coverSpeeds.includes(value.speed)) return null;
        data.speed = value.speed;
      }
      if (key !== 'position') return call(key + '_cover', data);
      const position = value?.position ?? value;
      return within(position, 0, 100) ? call('set_cover_position', { ...data, position: Math.round(position) }) : null;
    }
    if (key === 'stop' && caps.stop) return call('stop_cover');
    if (['tiltOpen', 'tiltClose', 'tiltStop'].includes(key) && caps[key]) return call(key.slice(4).toLowerCase() + '_cover_tilt');
    if (key === 'tiltPosition' && caps.tiltPosition && within(value, 0, 100)) return call('set_cover_tilt_position', { tilt_position: Math.round(value) });
  }
  if (domain !== 'fan' && domain !== 'climate') return null;
  if (key === 'presetMode' && caps.presetModes.includes(value)) return call('set_preset_mode', { preset_mode: value });
  if (key === 'power' && typeof value === 'boolean' && (value ? caps.turnOn : caps.turnOff)) {
    if (domain === 'fan' || (featureMask(entity.attributes) & (value ? CLIMATE.on : CLIMATE.off))) {
      return call(value ? 'turn_on' : 'turn_off');
    }
    const mode = caps.hvacModes.find(item => item !== 'off' && item === dev.hvacMode)
      || caps.hvacModes.find(item => item !== 'off');
    return call('set_hvac_mode', { hvac_mode: value ? mode : 'off' });
  }
  if (domain === 'fan') {
    if (key === 'speed' && caps.speed && within(value, 0, 100)) {
      const percentage = snapFanPercentage(value, caps.percentageStep);
      const start = entity.state === 'off' && percentage > 0 && caps.turnOn;
      return call(start ? 'turn_on' : 'set_percentage', { percentage });
    }
    if (key === 'oscillate' && caps.oscillate && typeof value === 'boolean') return call('oscillate', { oscillating: value });
    if (key === 'direction' && caps.direction && ['forward', 'reverse'].includes(value)) return call('set_direction', { direction: value });
  } else {
    if (key === 'hvacMode' && caps.hvacModes.includes(value)) return call('set_hvac_mode', { hvac_mode: value });
    if (key === 'fanMode' && caps.fanModes.includes(value)) return call('set_fan_mode', { fan_mode: value });
    if (key === 'swingMode' && caps.swingModes.includes(value)) return call('set_swing_mode', { swing_mode: value });
    if (key === 'swingHorizontalMode' && caps.swingHorizontalModes.includes(value)) return call('set_swing_horizontal_mode', { swing_horizontal_mode: value });
    if (key === 'humidity' && caps.humidity && Number.isInteger(value) && within(value, caps.minHumidity, caps.maxHumidity)
        && (value - caps.minHumidity) % caps.humidityStep === 0) {
      return call('set_humidity', { humidity: value });
    }
    const validTarget = t => within(t, caps.min, caps.max) &&
      Math.abs((t - caps.min) / caps.step - Math.round((t - caps.min) / caps.step)) < 1e-6;
    if (key === 'temperature' && caps.temperature && validTarget(value)) return call('set_temperature', { temperature: value });
    if (key === 'temperatureRange' && caps.temperatureRange && validTarget(value?.low) && validTarget(value?.high) && value.low <= value.high) {
      return call('set_temperature', { target_temp_low: value.low, target_temp_high: value.high });
    }
  }
  return null;
}

export function canControlDevice(dev, client) {
  if (!dev?.entityId) return true;
  if (!isDeviceBindingCompatible(dev)) return false;
  const entity = client?.getState(dev.entityId);
  // Never-run HA scenes legitimately have no last-executed timestamp.
  const neverRunScene = dev.type === 'scene' && dev.entityId.startsWith('scene.') && entity?.state === 'unknown';
  return client?.status === 'connected' && client.ready === true && !!entity &&
    (neverRunScene || !['unavailable', 'unknown'].includes(entity.state));
}
