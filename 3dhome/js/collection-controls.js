import { canControlDevice, deviceCapabilities, snapFanPercentage } from './device-capabilities.js';
import { colorPayload, lightColorService, readLightColor, rgbFromHue } from './light-color.js';

// A collection's category controls where it is shown, not what it can do.
// Keep each field's targets independent, even within a single group of lights.
export function collectionFields(members, ha) {
  const available = [];
  for (const dev of members) {
    if (!canControlDevice(dev, ha)) continue;
    const entity = ha.getState(dev.entityId);
    const caps = deviceCapabilities(dev, entity);
    available.push({ dev, caps, attrs: entity?.attributes });
  }
  const fields = new Map();
  function add(key, label, read, options = {}) {
    const targets = available.filter(item => item.caps[key]);
    if (!targets.length) return;
    const values = targets.map(read).filter(Number.isFinite);
    const value = values[0] ?? 0;
    fields.set(key, { label, targets, min: 0, max: 100, step: 1, unit: '%',
      value, mixed: values.some(n => n !== value), ...options });
  }
  const level = ({ dev }) => dev.brightness;
  add('brightness', '亮度', ({ dev }) => dev.on ? dev.brightness : 0);
  add('kelvin', '色温', ({ dev }) => dev.kelvin ?? 4000, { unit: ' K' });
  add('color', '色彩', ({ attrs, caps }) => readLightColor(attrs, caps).hue);
  add('speed', '风量', ({ dev }) => dev.on ? dev.brightness : 0);
  add('position', '窗帘开度', level);
  add('stop', '停止窗帘', level);
  add('temperature', '设定温度', ({ dev }) => dev.temperature);

  const kelvin = fields.get('kelvin');
  if (kelvin) {
    const lows = kelvin.targets.map(t => t.caps.minKelvin);
    const highs = kelvin.targets.map(t => t.caps.maxKelvin);
    kelvin.min = Math.max(...lows);
    kelvin.max = Math.min(...highs);
    // With disjoint ranges the individual light controls clamp to each lamp.
    if (kelvin.min >= kelvin.max) {
      kelvin.min = Math.min(...lows);
      kelvin.max = Math.max(...highs);
      kelvin.label = '色温（按灯具范围）';
    }
  }
  const color = fields.get('color');
  if (color) {
    const colors = color.targets.map(({ attrs, caps }) => readLightColor(attrs, caps));
    const sample = colors.find(c => c.saturation > 0) || colors[0];
    color.hue = sample.hue;
    color.saturation = sample.saturation || 100;
    color.signature = JSON.stringify(colors.map(c => [c.hue, c.saturation, c.tab]));
  }
  const temperature = fields.get('temperature');
  if (temperature) {
    const { targets } = temperature;
    temperature.min = Math.max(...targets.map(t => t.caps.min));
    temperature.max = Math.min(...targets.map(t => t.caps.max));
    temperature.step = Math.min(...targets.map(t => t.caps.step));
    temperature.unit = targets[0].caps.unit;
    if (temperature.min >= temperature.max || targets.some(t => t.caps.unit !== temperature.unit)) {
      fields.delete('temperature');
    }
  }
  return fields;
}

// Rebuild the field with the latest HA capabilities before dispatch. Send
// only one attribute: changing brightness must not switch a light to white.
export function collectionAdjustment({ dev, caps, attrs }, key, value) {
  if (key === 'color') {
    const { hue, saturation } = value || {};
    if (!Number.isFinite(hue) || hue < 0 || hue > 360 ||
        !Number.isFinite(saturation) || saturation < 0 || saturation > 100) return null;
    const { format } = readLightColor(attrs, caps);
    const color = colorPayload({ format, hue, saturation, rgb: rgbFromHue(hue, saturation) });
    const data = lightColorService(attrs, color);
    return data && { color: data };
  }
  if (key === 'stop') return { command: key, patch: {} };
  if (!Number.isFinite(value)) return null;
  if (key === 'kelvin') return { command: key, patch: { on: true, kelvin: value } };
  if (key === 'temperature') {
    const step = Math.round((value - caps.min) / caps.step);
    const temperature = Number((caps.min + step * caps.step).toFixed(6));
    return { command: key, patch: { temperature } };
  }
  const brightness = key === 'speed' && dev.entityId ? snapFanPercentage(value, caps.percentageStep) : value;
  return { command: key, patch: { on: brightness > 0, brightness } };
}
