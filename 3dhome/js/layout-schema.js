/** The v5 project format shared by JSON import, SQLite and AI floor append. */
import { validateModelPalette } from './model-palette.js';
import { validateDevicePresentation } from './device-presentation.js';
import { validPowerFeedback } from './defaults.js';
import { validateZoneEnvironment } from './zone-bindings.js';

export const LAYOUT_VERSION = 5;
export const LAYOUT_FORMAT_MESSAGE = '仅支持 v5 户型（floors / zones），请检查文件或数据库版本。';
export const MAX_FLOORS = 100;
const coordinates = {
  walls: ['x1', 'z1', 'x2', 'z2'], furniture: ['x', 'z'], doors: ['x', 'z'],
  windows: ['x', 'z'], devices: ['x', 'z'], deviceCollections: ['x', 'y', 'z'], zones: [],
};
export const FLOOR_ARRAY_FIELDS = Object.freeze(Object.keys(coordinates));
const floorOnly = [...FLOOR_ARRAY_FIELDS, 'rooms', 'sceneTags', 'floorBounds'];
const dimensions = ['height', 'width', 'depth', 'thickness', 'sillHeight', 'rotY', 'y'];
const record = value => !!value && typeof value === 'object' && !Array.isArray(value);
const validId = value => typeof value === 'string' && value.trim().length > 0;
const invalid = message => { throw new RangeError(message); };

// An empty floors array is the initial state of a new database, not a file to import.
export function isCurrentLayout(data) {
  return record(data) && data.version === LAYOUT_VERSION && Array.isArray(data.floors) &&
    !floorOnly.some(key => Object.hasOwn(data, key)) && data.floors.every(floor =>
      record(floor) && validId(floor.id) && !Object.hasOwn(floor, 'rooms'));
}

function validateEntities(items, field, ids, location) {
  if (items === undefined) return;
  if (!Array.isArray(items)) invalid(`${location} 必须是数组`);
  for (const [index, item] of items.entries()) {
    const path = `${location}[${index}]`;
    if (!record(item) || !validId(item.id)) invalid(`${path}.id 必须是非空字符串`);
    if (ids.has(item.id)) invalid(`${path}.id 对象标识重复`);
    ids.add(item.id);
    if (field === 'sceneTags') {
      if (!validId(item.name)) invalid(`${path}.name 场景名称不能为空`);
      if (item.zoneId != null && !validId(item.zoneId)) invalid(`${path}.zoneId 场景归属区域无效`);
      if (item.entityId != null && (typeof item.entityId !== 'string' || !/^(scene|script)\..+$/.test(item.entityId))) {
        invalid(`${path}.entityId 只能绑定场景或脚本`);
      }
      continue;
    }
    if (coordinates[field].some(key => !Number.isFinite(item[key]))) invalid(`${path} 坐标无效`);
    if (dimensions.some(key => key in item && !Number.isFinite(item[key]))) invalid(`${path} 对象尺寸无效`);
    if (field === 'devices' || field === 'furniture') validateDevicePresentation(item);
    if (field === 'furniture' && !validPowerFeedback(item)) invalid(`${path}.feedbackDeviceId 电源指示来源无效`);
    if (field === 'deviceCollections' && 'useAnchorHeight' in item && typeof item.useAnchorHeight !== 'boolean') {
      invalid(`${path}.useAnchorHeight 必须是布尔值`);
    }
    if (field === 'zones') {
      validateZoneEnvironment(item.environment);
      if (!Array.isArray(item.points) || item.points.some(p => !Number.isFinite(p?.x) || !Number.isFinite(p?.z))) {
        invalid(`${path}.points 区域坐标无效`);
      }
    }
  }
}

export function validateLayout(data) {
  if (!isCurrentLayout(data)) invalid(LAYOUT_FORMAT_MESSAGE);
  if (!data.floors.length) invalid('保存或导入的户型至少需要一个楼层');
  if (data.floors.length > MAX_FLOORS) invalid(`楼层数量不得超过 ${MAX_FLOORS}`);
  validateModelPalette(data.modelPalette);
  for (const key of ['idSeq', 'revision']) {
    if (key in data && (!Number.isSafeInteger(data[key]) || data[key] < 0)) invalid(`${key} 必须是非负整数`);
  }
  if ('showDims' in data && typeof data.showDims !== 'boolean') invalid('showDims 必须是布尔值');
  if (data.updatedAt != null && (typeof data.updatedAt !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}(?:[T ].*)?$/.test(data.updatedAt) || !Number.isFinite(Date.parse(data.updatedAt)))) {
    invalid('updatedAt 必须是 ISO-8601 时间');
  }

  const ids = new Set(), floorIds = new Set();
  for (const [index, floor] of data.floors.entries()) {
    const path = `floors[${index}]`;
    if (floorIds.has(floor.id)) invalid(`${path}.id 楼层标识重复`);
    floorIds.add(floor.id);
    if (floor.name != null && typeof floor.name !== 'string') invalid(`${path}.name 必须是字符串`);
    if (floor.floorHeight != null && (!Number.isFinite(floor.floorHeight) || floor.floorHeight < 1 || floor.floorHeight > 10)) {
      invalid(`${path}.floorHeight 必须在 1 到 10 米之间`);
    }
    const bounds = floor.floorBounds;
    if (bounds != null && (!record(bounds) ||
        ['minX', 'maxX', 'minZ', 'maxZ'].some(key => !Number.isFinite(bounds[key])) ||
        bounds.minX >= bounds.maxX || bounds.minZ >= bounds.maxZ)) {
      invalid(`${path}.floorBounds 楼板范围无效`);
    }
    for (const field of [...FLOOR_ARRAY_FIELDS, 'sceneTags']) {
      validateEntities(floor[field], field, ids, `${path}.${field}`);
    }
  }
  if (data.activeFloorId != null && !floorIds.has(data.activeFloorId)) invalid('activeFloorId 必须引用已有楼层');
}
