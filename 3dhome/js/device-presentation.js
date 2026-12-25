import { WALL_H } from './constants.js';

const groups = [
  { id: 'ceiling-light', category: 'lighting', type: 'light', name: '吸顶灯', mount: 'ceiling', icon: '◉' },
  { id: 'downlight', category: 'lighting', type: 'light', name: '筒灯', mount: 'ceiling', icon: '◎' },
  { id: 'pendant-light', category: 'lighting', type: 'light', name: '吊灯', mount: 'ceiling', icon: '♧' },
  { id: 'light-strip', category: 'lighting', type: 'light', name: '灯带', mount: 'ceiling', icon: '━' },
  { id: 'temperature-sensor', category: 'sensors', type: 'sensor', name: '温湿度传感器', height: 1.5, icon: '°' },
  { id: 'motion-sensor', category: 'sensors', type: 'binary_sensor', name: '人体传感器', height: 2.2, icon: '◔' },
  { id: 'contact-sensor', category: 'sensors', type: 'binary_sensor', name: '门磁传感器', height: 2, icon: '▯' },
  { id: 'smoke-sensor', category: 'sensors', type: 'binary_sensor', name: '烟雾传感器', mount: 'ceiling', icon: '◌' },
  { id: 'bath-heater', category: 'appliances', type: 'switch', name: '浴霸', mount: 'ceiling', icon: '▤' },
  { id: 'air-purifier', category: 'appliances', type: 'fan', name: '空气净化器', mount: 'floor', height: 0, icon: '▧' },
  { id: 'exhaust-fan', category: 'appliances', type: 'fan', name: '换气扇', mount: 'ceiling', icon: '✣' },
  { id: 'smart-plug', category: 'appliances', type: 'switch', name: '智能插座', mount: 'wall', height: .3, icon: '⏻' },
];

export const DEVICE_MODEL_Y_BOUNDS = Object.freeze({
  'ceiling-light-white': [-.09, 0], 'downlight-white': [-.055, 0],
  'pendant-light-white': [-.71, 0], 'light-strip-white': [-.053, 0],
  'temperature-sensor-white': [-.046, .046], 'motion-sensor-white': [-.048, .048],
  'contact-sensor-white': [-.045, .045], 'smoke-sensor-white': [-.062, 0],
  'bath-heater-white': [-.095, 0], 'air-purifier-white': [0, .64],
  'exhaust-fan-white': [-.07, 0], 'smart-plug-white': [-.043, .043],
});
export const DEVICE_MODELS = Object.freeze(groups.map(({ id: groupId, name: groupName, ...spec }) => {
  const id = groupId + '-white';
  const model = { ...spec, id, groupId, groupName, name: '基础白模' + groupName, variant: '基础白模' };
  if (spec.type === 'light') model.lightDrop = .025 - DEVICE_MODEL_Y_BOUNDS[id][0];
  return model;
}));

// Only known legacy IDs are aliases. Never offer them as additional choices.
const byId = new Map(DEVICE_MODELS.flatMap(model => [[model.id, model], [model.groupId, model]]));
byId.set('pendant-light-oak', byId.get('pendant-light'));
byId.set('temperature-sensor-oak', byId.get('temperature-sensor'));
export const deviceModel = id => byId.get(id) ?? null;

export function deviceInstallationRange(device, floorHeight = WALL_H) {
  const bounds = DEVICE_MODEL_Y_BOUNDS[deviceModel(device.modelId)?.id] || [0, 0], scale = device.scale?.y || 1;
  return { min: Math.max(0, -bounds[0] * scale), max: floorHeight - Math.max(0, bounds[1] * scale) };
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
export function deviceBindingDomains(device) {
  if (['sensor', 'binary_sensor'].includes(device.type)) return ['sensor', 'binary_sensor'];
  return ({ light: ['light'], switch: ['switch', 'input_boolean'], cover: ['cover'], fan: ['fan'], climate: ['climate'], scene: ['scene', 'script'] })[device.type] || [];
}
export const DEVICE_TYPE_NAMES = { light: '灯光', sensor: '传感器', binary_sensor: '二元传感器', switch: '开关', cover: '窗帘', fan: '风扇', climate: '恒温器', scene: '场景' };
export const HVAC_MODE_NAMES = { off: '关闭', cool: '制冷', heat: '制热', auto: '自动', dry: '除湿', fan_only: '送风', heat_cool: '自动冷热' };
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
export const DEVICE_TYPE_ICONS = { light: '☀', sensor: '°', binary_sensor: '◉', switch: '⏻', cover: '▥', fan: '✣', climate: '❄', scene: '▷' };

/** Optional v5 presentation fields are validated without changing the wire format. */
export function validateDevicePresentation(item) {
  if (item.modelId != null) {
    const model = deviceModel(item.modelId);
    if (!model) throw new RangeError('未知的设备模型');
    if (!deviceModelCompatible(item, model)) throw new RangeError('设备模型与类型不兼容');
  }
  if (item.rotY !== undefined && !Number.isFinite(item.rotY)) throw new RangeError('设备旋转必须为有效数字');
  if (item.scale !== undefined && (!item.scale || ['x', 'y', 'z'].some(axis => !Number.isFinite(item.scale[axis]) || item.scale[axis] <= 0))) throw new RangeError('设备缩放必须为正数');
  if (item.modelHidden !== undefined && typeof item.modelHidden !== 'boolean') throw new RangeError('模型显示设置无效');
  if (item.label !== undefined) {
    if (!item.label || typeof item.label !== 'object' || Array.isArray(item.label)) throw new RangeError('标签设置无效');
    for (const key of ['visible', 'showName', 'showState', 'useModelHeight']) if (item.label[key] !== undefined && typeof item.label[key] !== 'boolean') throw new RangeError('标签开关必须为布尔值');
    if (item.label.offsetY !== undefined && (!Number.isFinite(item.label.offsetY) || item.label.offsetY < 0 || item.label.offsetY > 5)) throw new RangeError('标签间距必须为 0～5 米');
  }
}
