import { deviceModel } from './device-presentation.js';
import { glyphs } from './glyph-paths.js';

export { glyphs, SENSOR_ICON_CATALOG, SENSOR_ICON_KEYS } from './glyph-paths.js';

/** Default suggestions from device_class, unit or the friendly name. */
const SUGGESTION_RULES = [
  // A combined thermometer/hygrometer reads as 温湿度 before either word
  // alone matches the humidity rule below.
  [/温湿度|温湿/i, 'sensor'],
  [/^(?=.*temperature)(?=.*humidity)/i, 'sensor'],
  [/pm25|pm2\.?5|particulate|颗粒/i, 'pm25'],
  [/carbon_dioxide|co2|二氧化碳/i, 'co2'],
  [/tvoc|voc|甲醛|有机物/i, 'air'],
  [/illuminance|lux|照度|光感/i, 'brightness'],
  [/noise|sound_pressure|分贝|噪音/i, 'noise'],
  [/carbon_monoxide|煤气|一氧化碳/i, 'gas'],
  [/gas|天然气|燃气|可燃/i, 'gas'],
  [/smoke|烟/i, 'smoke'],
  [/moisture|water|leak|水浸|漏水|浸水/i, 'flood'],
  [/battery|电池/i, 'battery'],
  [/power|功率|瓦/i, 'power'],
  [/energy|electric|电费|用电|电量|电表|电能/i, 'electricity'],
  [/humidity|湿度|相对湿度/i, 'humidity'],
  [/temperature|温度/i, 'sensor'],
  [/motion|occupancy|presence|人体|存在/i, 'motion'],
  [/door|window|opening|lock|门磁|窗磁|入户门/i, 'contact'],
  [/水表|用水/i, 'water'],
  [/净水|滤芯|tds/i, 'filter'],
  [/空气质量/i, 'air'],
];

export function suggestSensorIcon(device = {}) {
  const text = [device.deviceClass, device.unit, device.name, device.entityId].filter(Boolean).join(' ');
  for (const [pattern, key] of SUGGESTION_RULES) if (pattern.test(text)) return key;
  return null;
}

/** Unselected default key: dedicated climate shells stay 温湿度 even after HA renames them. */
export function defaultSensorIconKey(device = {}) {
  const group = deviceModel(device.modelId)?.groupId ?? device.modelId;
  if (group === 'temperature-sensor' || group === 'climate-sensor') return 'sensor';
  return suggestSensorIcon(device);
}

/** Shared line icons for room cards, movable device markers and lists. */
export function deviceGlyph(device) {
  const model = deviceModel(device?.modelId);
  if (model?.groupId === 'table-lamp') return glyphs.desk;
  if (['gas-water-heater', 'electric-water-heater', 'vertical-water-heater'].includes(model?.groupId)) {
    return 'M8 2h8a3 3 0 0 1 3 3v11a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3ZM9 19v3m6-3v3M8 15h8M12 5q-5 7 0 7t0-7Z';
  }
  // New appliances get their own line icons instead of the generic power glyph.
  if (model?.groupId === 'smart-speaker') {
    return 'M9 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM7 8h10M7 12h10M12 3v2';
  }
  if (model?.groupId === 'coffee-machine') {
    return 'M5 3h11a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2Zm13 3h2a2.5 2.5 0 0 1 0 5h-2M4 21h16M9 18v-2m5 2v-2';
  }
  if (model?.groupId === 'monitor-tv') {
    return 'M3 4h18v12H3zM9 20h6m-3-4v4';
  }
  if (model?.groupId === 'robot-vacuum') {
    return 'M12 6a9 7 0 1 0 .01 0Zm0 3.4a3.2 2.5 0 1 0 .01 0Z';
  }
  if (device?.type === 'steamOven') return 'M3 3h18v18H3zM3 8h18M6 5.5h.4m11.2 0h.4M7 11h10M8 18c2-2-2-2 0-4m4 4c2-2-2-2 0-4m4 4c2-2-2-2 0-4';
  if (device?.type === 'dishwasher') return 'M4 3h16v18H4zM4 8h16M7 5.5h.3m6.7 0h3M7 14a5 5 0 0 0 10 0M9 14v-3m3 3v-3m3 3v-3';
  // An explicit choice always wins for sensors; other types keep their
  // dedicated artwork so every consumer stays in agreement.
  if (['sensor', 'binary_sensor'].includes(device?.type) && device?.sensorIcon && glyphs[device.sensorIcon]) {
    return glyphs[device.sensorIcon];
  }
  if (device?.type === 'climate' && device.kind !== 'furniture') return glyphs.thermostat;
  if (device?.type !== 'light') {
    if (['sensor', 'binary_sensor'].includes(device?.type)) {
      const key = defaultSensorIconKey(device);
      if (key && glyphs[key]) return glyphs[key];
    }
    const metricGroup = deviceModel(device.modelId)?.groupId ?? device.modelId;
    if (metricGroup === 'electricity-meter') return glyphs.electricity;
    if (metricGroup === 'gas-meter' || metricGroup === 'gas-safety-sensor') return glyphs.gas;
    if (metricGroup === 'air-quality-monitor') return glyphs.air;
    if (metricGroup === 'water-leak-sensor' || metricGroup === 'water-purifier') return glyphs.water;
    if (device?.type === 'camera') return glyphs.camera;
    return glyphs[device?.type] || glyphs.power;
  }
  const group = deviceModel(device.modelId)?.groupId ?? device.modelId;
  if (group === 'light-strip' || group === 'loop-light-strip' || /灯带|影音/.test(device.name)) return glyphs.strip;
  if (group === 'pendant-light' || /吊灯|餐厅/.test(device.name)) return glyphs.pendant;
  if (/沙发|床头|台灯|办公/.test(device.name)) return glyphs.desk;
  return glyphs.light;
}
