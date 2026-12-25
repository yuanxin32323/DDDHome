import { ENVIRONMENT_LABELS, summarizeReading } from './home-insights.js';
import { isZoneBindingId } from './zone-bindings.js';
import { zoneHeatingState } from './zone-heating.js';

export const ZONE_BINDING_NAMES = Object.freeze({
  ...ENVIRONMENT_LABELS, floorHeating: '地暖',
});

const sensorClasses = { temperature: 'temperature', humidity: 'humidity', pm25: 'pm25', co2: 'carbon_dioxide' };
const heatingLabels = { heating: '供暖中', idle: '待机', off: '关闭', unavailable: '离线' };

// Never average a sample with HA data or use it as an offline fallback.
// Use ids, not connection state: a bound sensor takes priority even before sync.
export function demoSamplesByArea(devices, areaId = device => device.areaId) {
  const samples = new Map(), bound = new Set();
  for (const device of devices) {
    if (device.type !== 'sensor' && device.type !== 'binary_sensor') continue;
    const id = areaId(device);
    if (!id || bound.has(id)) continue;
    if (device.entityId) {
      bound.add(id);
      samples.delete(id);
    } else if (device.demoReading === true) {
      if (!samples.has(id)) samples.set(id, []);
      samples.get(id).push({ state: device.stateText,
        attributes: { device_class: device.deviceClass, unit_of_measurement: device.unit } });
    }
  }
  return samples;
}

// Filter by metadata, not by the current value: a temporarily unavailable
// sensor can still be selected. Unit alone cannot distinguish e.g. % battery.
export function matchesZoneEntity(key, entity) {
  if (!isZoneBindingId(key, entity?.entity_id)) return false;
  const attrs = entity.attributes || {};
  if (key === 'floorHeating') {
    const modes = attrs.hvac_modes;
    return !Array.isArray(modes) || !modes.length || modes.some(mode => ['heat', 'auto', 'heat_cool'].includes(mode));
  }
  if (attrs.device_class) return attrs.device_class === sensorClasses[key];
  const name = entity.entity_id + ' ' + (attrs.friendly_name || '');
  const unit = attrs.unit_of_measurement || '';
  if (key === 'temperature') return /^(°C|℃|°F)$/.test(unit);
  if (key === 'humidity') return unit === '%' && /humidity|湿度|濕度/i.test(name)
    && !/battery|电量|電量|电池|電池/i.test(name);
  if (key === 'pm25') return /^[μµu]g\/m[³3]$/.test(unit) && /pm[ _-]?2[._]?5/i.test(name);
  return unit === 'ppm' && /co[2₂]|carbon[ _-]?dioxide|二氧化碳/i.test(name);
}

function boundReading(key, entity) {
  if (!matchesZoneEntity(key, entity)) return null;
  const sample = entity.attributes?.device_class ? entity :
    { ...entity, attributes: { ...entity.attributes, device_class: sensorClasses[key] } };
  return summarizeReading([sample], key);
}

function bindingValue(key, entity) {
  if (key === 'floorHeating') {
    const state = zoneHeatingState(entity?.entity_id, entity);
    return { text: heatingLabels[state], heating: state === 'heating' };
  }
  if (!entity || ['unknown', 'unavailable'].includes(entity.state)) return { text: '离线' };
  return { text: boundReading(key, entity) || '无数据' };
}

export function zoneBindingText(key, entity) {
  return bindingValue(key, entity).text;
}

export function zoneReadings(zone, ha, samples = []) {
  const entries = [];
  for (const [key, label] of Object.entries(ZONE_BINDING_NAMES)) {
    const id = zone.environment?.[key];
    if (!id) {
      if (samples.length && !zone.environment && key !== 'floorHeating') {
        const text = summarizeReading(samples, key);
        if (text) entries.push({ key, label, text, simulated: true });
      }
      continue;
    }
    const entity = ha.ready && ha.status === 'connected' ? ha.getState(id) : undefined;
    entries.push({ key, label, ...bindingValue(key, entity) });
  }
  return entries;
}
