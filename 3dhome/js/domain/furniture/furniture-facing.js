import { furnitureBaseType } from './defaults.js';

// Clockwise in plan space: +X points right, +Z points down. These are the
// model axes after building the parts, not the rotated library thumbnails.
const right = new Set(['wardrobe', 'sideboard', 'rack']);
const down = new Set([
  'sofa', 'loungeChair', 'tv', 'bed', 'toilet', 'sink', 'desk', 'officeChair',
  'fridge', 'counter', 'fan', 'wallAc', 'treadmill', 'steamOven', 'dishwasher',
  'washer', 'dryer', 'washerDryer', 'island', 'barCounter', 'shower', 'showerScreen', 'aquarium', 'computer',
]);

export function frontOffset(type) {
  const base = furnitureBaseType(type);
  return right.has(base) ? 0 : down.has(base) ? 90 : null;
}

export function frontAngle(item) {
  const offset = frontOffset(item?.type), rotation = item?.rotation ?? 0;
  if (offset === null || !Number.isFinite(rotation)) return null;
  return ((rotation + offset) % 360 + 360) % 360;
}

// The user's idea of width is across the front, not necessarily local X.
export function widthAlongZ(type) {
  const base = furnitureBaseType(type);
  return right.has(base) || base === 'curtain' || base === 'rollerBlind';
}

const directions = ['右', '右下', '下', '左下', '左', '左上', '上', '右上'];
export function describeFront(item) {
  const angle = frontAngle(item);
  if (angle === null) return '';
  const type = furnitureBaseType(item.type);
  let part = '正面';
  if (['wardrobe', 'sideboard', 'counter', 'fridge'].includes(type)) part = '柜门';
  if (type === 'bed') part = '床尾';
  if (type === 'desk') part = '座椅侧';
  if (type === 'treadmill') part = '跑步方向';
  return part + '朝' + directions[Math.round(angle / 45) % 8];
}
