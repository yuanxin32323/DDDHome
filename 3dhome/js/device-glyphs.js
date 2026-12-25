import { deviceModel } from './device-presentation.js';

/** Shared 24-unit line icons for room cards and movable device markers. */
const glyphs = {
  light: 'M8 16c0-3-3-3-3-8a7 7 0 1 1 14 0c0 5-3 5-3 8Z M9 19h6m-5 3h4',
  pendant: 'M12 2v6M4 16l5-8h6l5 8H4ZM9 19a3 3 0 0 0 6 0',
  desk: 'M5 12 8 3h8l3 9H5Zm7 0v9m-5 0h10M16 13v4',
  strip: 'M3 6h18v5H3zM6 15l-2 4m8-4v5m6-5 2 4',
  cover: 'M2 4h20M4 4v16h5L7 14c2-2 3-6 3-10m10 0v16h-5l2-6c-2-2-3-6-3-10',
  sensor: 'M9 14V5a3 3 0 0 1 6 0v9a5 5 0 1 1-6 0M12 9v9m6-12h3m-3 4h2',
  binary_sensor: 'M12 2 4 5v6c0 5 5 9 8 11 3-2 8-6 8-11V5zM9 11l2 2 4-4',
  fan: 'M10 11C2 9 10 0 14 3c3 2-1 5-1 7M14 12c6-6 10 5 6 7-3 2-4-3-7-4M11 14c2 8-10 6-9 1 0-3 6-1 8-3M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  climate: 'M3 5h18v10H3zM6 11h12m-10 7-1 3m5-3v3m4-3 1 3',
  thermostat: 'M12 2a10 10 0 1 1 0 20 10 10 0 1 1 0-20M6 12a6 6 0 0 1 12 0m-6 1 3-4m-5 8h4',
  scene: 'M12 2 15 9l7 3-7 3-3 7-3-7-7-3 7-3z',
  power: 'M12 2v10M7 5a9 9 0 1 0 10 0',
};

export function deviceGlyph(device) {
  if (device.type === 'climate' && device.kind !== 'furniture') return glyphs.thermostat;
  if (device.type !== 'light') return glyphs[device.type] || glyphs.power;
  const group = deviceModel(device.modelId)?.groupId ?? device.modelId;
  if (group === 'light-strip' || /灯带|影音/.test(device.name)) return glyphs.strip;
  if (group === 'pendant-light' || /吊灯|餐厅/.test(device.name)) return glyphs.pendant;
  if (/沙发|床头|台灯|办公/.test(device.name)) return glyphs.desk;
  return glyphs.light;
}
