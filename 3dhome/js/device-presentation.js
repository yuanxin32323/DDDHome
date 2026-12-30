import { WALL_H } from './constants.js';
import { SENSOR_ICON_KEYS } from './glyph-paths.js';

const groups = [
  { id: 'ceiling-light', category: 'lighting', type: 'light', name: '吸顶灯', mount: 'ceiling', icon: '◉' },
  { id: 'downlight', category: 'lighting', type: 'light', name: '筒灯', mount: 'ceiling', icon: '◎' },
  { id: 'pendant-light', category: 'lighting', type: 'light', name: '吊灯', mount: 'ceiling', icon: '♧' },
  { id: 'light-strip', category: 'lighting', type: 'light', name: '灯带', mount: 'ceiling', icon: '━' },
  // Closed rectangular loop driven by a single light entity; width/depth are
  // resizable while the 6 cm strip cross-section stays fixed.
  { id: 'loop-light-strip', category: 'lighting', type: 'light', name: '回形灯带', mount: 'ceiling', icon: '▢' },
  { id: 'table-lamp', category: 'lighting', type: 'light', name: '台灯', mount: 'floor', height: .75, lightY: .28, icon: '☀' },
  { id: 'temperature-sensor', category: 'sensors', type: 'sensor', name: '温湿度传感器', height: 1.5, icon: '°' },
  { id: 'motion-sensor', category: 'sensors', type: 'binary_sensor', name: '人体传感器', height: 2.2, icon: '◔' },
  { id: 'contact-sensor', category: 'sensors', type: 'binary_sensor', name: '门磁传感器', height: 2, icon: '▯' },
  { id: 'smoke-sensor', category: 'sensors', type: 'binary_sensor', name: '烟雾传感器', mount: 'ceiling', icon: '◌' },
  // Utility meters read several HA entities each; see metric-device.js.
  { id: 'electricity-meter', category: 'sensors', type: 'sensor', name: '电费', height: 1.5, icon: '⚡' },
  { id: 'gas-meter', category: 'sensors', type: 'sensor', name: '燃气费', height: 1.5, icon: '⚱' },
  { id: 'air-quality-monitor', category: 'sensors', type: 'sensor', name: '空气质量', height: 1.5, icon: '≋' },
  { id: 'bath-heater', category: 'appliances', type: 'switch', name: '浴霸', mount: 'ceiling', icon: '▤' },
  // Kitchen/bathroom heaters hang on the wall; height is the bottom-edge
  // clearance above the floor, matching every other wall/floor appliance.
  { id: 'gas-water-heater', category: 'appliances', type: 'switch', name: '燃气热水器', mount: 'wall', height: 1.6, icon: '♨' },
  { id: 'electric-water-heater', category: 'appliances', type: 'switch', name: '电热水器', mount: 'wall', height: 1.75, icon: '♨' },
  { id: 'vertical-water-heater', category: 'appliances', type: 'switch', name: '立式电热水器', mount: 'wall', height: 1.5, icon: '♨' },
  // A desk speaker keeps its shell upright; the halo ring on top is an effect
  // layer element (see appliance-effects.js) so HA can start/stop the light show.
  // Speakers bind the media_player domain for volume and mute.
  { id: 'smart-speaker', category: 'appliances', type: 'media_player', name: '智能音箱', mount: 'floor', height: .75, icon: '♪' },
  // Countertop and floor appliances follow the water purifier's placement rules;
  // their installation height stays user-editable in the inspector.
  { id: 'coffee-machine', category: 'appliances', type: 'switch', name: '咖啡机', mount: 'floor', height: 0, icon: '☕' },
  // A monitor or TV can stand on a desk/cabinet or hang on the wall; the default
  // height keeps it at tabletop level and the inspector allows any custom one.
  // Displays bind media_player too: volume, mute and power all live there.
  { id: 'monitor-tv', category: 'appliances', type: 'media_player', name: '显示器/电视', mount: 'floor', height: .75, icon: '▭' },
  // Robot vacuums bind the vacuum domain; start/pause/return and fan speed all
  // live there (see device-capabilities.js). Consumable lives bind separately.
  { id: 'robot-vacuum', category: 'appliances', type: 'vacuum', name: '扫地机器人', mount: 'floor', height: 0, icon: '◍' },
  { id: 'air-purifier', category: 'appliances', type: 'fan', name: '空气净化器', mount: 'floor', height: 0, icon: '▧' },
  { id: 'exhaust-fan', category: 'appliances', type: 'fan', name: '换气扇', mount: 'ceiling', icon: '✣' },
  { id: 'smart-plug', category: 'appliances', type: 'switch', name: '智能插座', mount: 'wall', height: .3, icon: '⏻' },
  // Cameras bind the camera domain; doorbells are recognized by name.
  { id: 'camera', category: 'appliances', type: 'camera', name: '摄像头', mount: 'wall', height: 1.9, icon: '⦿' },
  // Countertop purifier: TDS/filter readings via metric bindings, power via switch.
  { id: 'water-purifier', category: 'appliances', type: 'switch', name: '净水器', mount: 'floor', height: 0, icon: '◆' },
  // Kitchen gas concentration plus an optional work-state entity.
  { id: 'gas-safety-sensor', category: 'sensors', type: 'sensor', name: '燃气安全', height: 1.5, icon: '⌁' },
  { id: 'water-leak-sensor', category: 'sensors', type: 'binary_sensor', name: '水浸传感器', mount: 'floor', height: 0, icon: '≈' },
  { id: 'climate-sensor', category: 'sensors', type: 'sensor', name: '温湿度一体', height: 1.5, icon: '∋' },
];

export const DEVICE_MODEL_Y_BOUNDS = Object.freeze({
  'ceiling-light-white': [-.09, 0], 'downlight-white': [-.055, 0],
  'pendant-light-white': [-.71, 0], 'light-strip-white': [-.053, 0],
  'loop-light-strip-white': [-.053, 0],
  'table-lamp-white': [0, .45],
  'temperature-sensor-white': [-.046, .046], 'motion-sensor-white': [-.048, .048],
  'contact-sensor-white': [-.045, .045], 'smoke-sensor-white': [-.062, 0],
  'bath-heater-white': [-.095, 0], 'air-purifier-white': [0, .64],
  // Wall-mounted heaters rest on y=0 at their bottom edge, so installation
  // height is the clearance above the floor (not the shell centre).
  // Gas: flue collar tops out at .55; flat electric tank + inlet stub .43;
  // vertical tank + drain stubs .78.
  'gas-water-heater-white': [0, .55], 'electric-water-heater-white': [0, .43],
  'vertical-water-heater-white': [0, .78],
  // Smart speaker: shell 0～.30 with the halo ring rim reaching .32 on top.
  'smart-speaker-white': [0, .32],
  // Coffee machine sits on a counter (base at y=0), topping out at .41.
  'coffee-machine-white': [0, .41],
  // Monitor/TV: stand foot rests on y=0, panel tops out at .64 above it.
  'monitor-tv-white': [0, .64],
  // Robot vacuum is a flat disc resting on the floor with its LDS turret above.
  'robot-vacuum-white': [0, .115],
  'exhaust-fan-white': [-.07, 0], 'smart-plug-white': [-.043, .043],
  'electricity-meter-white': [-.057, .052], 'gas-meter-white': [-.057, .057],
  'air-quality-monitor-white': [-.048, .048], 'camera-white': [-.042, .042],
  'gas-safety-sensor-white': [-.05, .05], 'water-leak-sensor-white': [0, .024],
  'climate-sensor-white': [-.045, .045], 'water-purifier-white': [0, .434],
});
export const DEVICE_MODELS = Object.freeze(groups.map(({ id: groupId, name: groupName, ...spec }) => {
  const id = groupId + '-white';
  const model = { ...spec, id, groupId, groupName, name: '基础白模' + groupName, variant: '基础白模' };
  // Ceiling lights cast down from the mounting point; table/floor lamps
  // declare their emitter height above the base via lightY.
  if (spec.type === 'light') {
    const [min, max] = DEVICE_MODEL_Y_BOUNDS[id];
    model.lightDrop = spec.lightY != null ? -spec.lightY : spec.mount === 'ceiling' ? .025 - min : .025 - max;
  }
  return model;
}));

// Only known legacy IDs are aliases. Never offer them as additional choices.
const byId = new Map(DEVICE_MODELS.flatMap(model => [[model.id, model], [model.groupId, model]]));
byId.set('pendant-light-oak', byId.get('pendant-light'));
byId.set('temperature-sensor-oak', byId.get('temperature-sensor'));
export const deviceModel = id => byId.get(id) ?? null;

export function isWaterHeater(device) {
  const group = deviceModel(device?.modelId)?.groupId;
  return ['gas-water-heater', 'electric-water-heater', 'vertical-water-heater'].includes(group);
}

// Remove arithmetic noise (e.g. 2.4 - .275 * 1.8) without rounding a
// scaled model's physical mounting limits to the nearest centimetre.
export const installationMetres = value => Number(value.toFixed(12));

export function deviceInstallationRange(device, floorHeight = WALL_H) {
  const bounds = DEVICE_MODEL_Y_BOUNDS[deviceModel(device.modelId)?.id] || [0, 0], scale = device.scale?.y || 1;
  return { min: installationMetres(Math.max(0, -bounds[0] * scale)),
    max: installationMetres(floorHeight - Math.max(0, bounds[1] * scale)) };
}

// Use the same installation planes as the inspector. Float32 mesh bounds can
// cross a flush floor or ceiling by ~1e-10 m, yielding a false zero scale limit.
export function deviceScaleYLimit(modelId, y, floorHeight = WALL_H) {
  const [bottom, top] = DEVICE_MODEL_Y_BOUNDS[deviceModel(modelId)?.id] || [0, 0];
  return Math.min(bottom < 0 ? y / -bottom : Infinity, top > 0 ? (floorHeight - y) / top : Infinity);
}

export const deviceCategory = device => device.type === 'light' ? 'lighting'
  : ['sensor', 'binary_sensor'].includes(device.type) ? 'sensors' : device.type === 'cover' ? 'furnish'
    : device.type === 'scene' ? 'scenes' : 'appliances';
// Sensor and binary-sensor bindings share the same shells. Do not accept category
// names such as "lighting" as entity types when validating imported layouts.
export function deviceModelCompatible(device, model) {
  return !!model && (model.type === device.type ||
    (model.category === 'sensors' && ['sensor', 'binary_sensor'].includes(device.type)));
}
export function compatibleDeviceModels(device) { return DEVICE_MODELS.filter(model => deviceModelCompatible(device, model)); }
export function labelSettings(value) {
  return { visible: value?.visible !== false, showName: value?.showName !== false, showState: value?.showState !== false,
    offsetY: Number.isFinite(value?.offsetY) ? Math.max(0, Math.min(5, value.offsetY)) : .3,
    ...(value?.useModelHeight === true && { useModelHeight: true }) };
}
export function normalizeDevicePresentation(device) {
  const model = deviceModel(device.modelId);
  // Reading an existing layout must not migrate its saved ID.
  return { ...device, modelId: deviceModelCompatible(device, model) ? device.modelId : null,
    rotY: Number.isFinite(device.rotY) ? device.rotY : 0,
    scale: Object.fromEntries(['x', 'y', 'z'].map(axis => [axis, Number.isFinite(device.scale?.[axis]) && device.scale[axis] > 0 ? device.scale[axis] : 1])),
    label: labelSettings(device.label) };
}
export function templateHeight(template, floorHeight) {
  const height = Number.isFinite(floorHeight) ? floorHeight : WALL_H;
  const model = deviceModel(template?.modelId);
  const range = deviceInstallationRange(template || {}, height);
  return Math.max(range.min, Math.min(range.max, model?.mount === 'ceiling' ? height - .05 : model?.height ?? 1.2));
}
// A relay drives a lamp's power without changing its model or lighting layer.
export const isRelayLight = device => device?.type === 'light' && device.entityId?.startsWith('switch.');

export function deviceBindingDomains(device) {
  if (device.type === 'switch' && isWaterHeater(device)) return ['water_heater', 'switch', 'input_boolean'];
  if (device.type === 'light') return ['light', 'switch'];
  if (['sensor', 'binary_sensor'].includes(device.type)) return ['sensor', 'binary_sensor'];
  return ({ switch: ['switch', 'input_boolean'], cover: ['cover'], fan: ['fan'], climate: ['climate'], scene: ['scene', 'script'], camera: ['camera'], vacuum: ['vacuum'], media_player: ['media_player'] })[device.type] || [];
}
export const DEVICE_TYPE_NAMES = { light: '灯光', sensor: '传感器', binary_sensor: '二元传感器', switch: '开关', cover: '窗帘', fan: '风扇', climate: '恒温器', scene: '场景', camera: '摄像头', vacuum: '扫地机器人', media_player: '媒体播放器' };
export const HVAC_MODE_NAMES = { off: '关闭', cool: '制冷', heat: '制热', auto: '自动', dry: '除湿', fan_only: '送风', heat_cool: '自动冷热' };
// Vacuum states are lifecycle names reported by HA, not on/off levels.
export const VACUUM_STATE_NAMES = { docked: '回充中', idle: '待机', paused: '暂停', cleaning: '清扫中', returning: '返回中', error: '故障' };
export function isFloorHeater(device, modes, friendlyName) {
  const name = [device.name, device.entityId, friendlyName].join(' ');
  if (/空调|空調|air[ _-]?con|\bac\b|[._-]ac(?:_|$)/i.test(name)) return false;
  return /地暖|地热|地板采暖|(?:under)?floor[ _-]?heat/i.test(name)
    || (Array.isArray(modes) && modes.includes('heat') && modes.every(mode => mode === 'off' || mode === 'heat'));
}

// HA reports the selected mode and what the unit is actually doing separately.
const activeHvacActions = new Map([['cooling', 'cool'], ['heating', 'heat'], ['drying', 'dry'], ['fan', 'fan_only']]);
export function climateActivity(mode, action) {
  if (!mode || ['off', 'unknown', 'unavailable'].includes(mode)) return null;
  if (!action) return mode;
  return activeHvacActions.get(action) || null;
}
export const DEVICE_TYPE_ICONS = { light: '☀', sensor: '°', binary_sensor: '◉', switch: '⏻', cover: '▥', fan: '✣', climate: '❄', scene: '▷', camera: '⦿', vacuum: '◍', media_player: '♪' };

/** Optional v5 presentation fields are validated without changing the wire format. */
export function validateDevicePresentation(item) {
  if (item.modelId != null) {
    const model = deviceModel(item.modelId);
    if (!model) throw new RangeError('未知的设备模型');
    if (!deviceModelCompatible(item, model)) throw new RangeError('设备模型与类型不兼容');
  }
  if (item.rotY !== undefined && !Number.isFinite(item.rotY)) throw new RangeError('设备旋转必须为有效数字');
  if (item.metricBindings !== undefined) {
    // Optional per-role entity map for multi-metric models (electricity, gas,
    // air quality). Unknown roles are ignored at runtime, so a model switch
    // or a hand-edited file must not brick the whole import.
    if (!item.metricBindings || typeof item.metricBindings !== 'object' || Array.isArray(item.metricBindings)) {
      throw new RangeError('计量绑定设置无效');
    }
    for (const [role, entityId] of Object.entries(item.metricBindings)) {
      if (!/^[a-z][A-Za-z0-9_]*$/.test(role)) throw new RangeError('计量绑定角色无效');
      if (entityId != null && (typeof entityId !== 'string' || !/^[a-z\d_]+\.[^\s]+$/i.test(entityId))) {
        throw new RangeError('计量绑定实体必须是合法的实体 ID');
      }
    }
  }
  if (item.scale !== undefined && (!item.scale || ['x', 'y', 'z'].some(axis => !Number.isFinite(item.scale[axis]) || item.scale[axis] <= 0))) throw new RangeError('设备缩放必须为正数');
  if (item.modelHidden !== undefined && typeof item.modelHidden !== 'boolean') throw new RangeError('模型显示设置无效');
  if (item.sensorIcon !== undefined) {
    // Optional custom glyph for sensors; unknown keys fall back to defaults at
    // runtime, but imports reject junk early.
    if (typeof item.sensorIcon !== 'string' || !SENSOR_ICON_KEYS.has(item.sensorIcon)) {
      throw new RangeError('传感器图标无效');
    }
  }
  if (item.label !== undefined) {
    if (!item.label || typeof item.label !== 'object' || Array.isArray(item.label)) throw new RangeError('标签设置无效');
    for (const key of ['visible', 'showName', 'showState', 'useModelHeight']) if (item.label[key] !== undefined && typeof item.label[key] !== 'boolean') throw new RangeError('标签开关必须为布尔值');
    if (item.label.offsetY !== undefined && (!Number.isFinite(item.label.offsetY) || item.label.offsetY < 0 || item.label.offsetY > 5)) throw new RangeError('标签间距必须为 0～5 米');
  }
}
