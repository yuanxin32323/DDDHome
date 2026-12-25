import { FLOOR_STORY_H, WALL_H } from './constants.js';
import { deviceModel, deviceInstallationRange } from './device-presentation.js';

export function validFloorHeight(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 1 && value <= 10;
}

/** All is an exploded view: saving a floor height must not shrink its display
 * slot. Allow another wall's worth of air above tall storeys or custom walls. */
export function floorStackOffset(floors, index, spacing = FLOOR_STORY_H) {
  const clearance = Math.max(0, Math.min(WALL_H, spacing - WALL_H));
  return floors.slice(0, Math.max(0, index)).reduce((sum, floor) =>
    sum + Math.max(spacing, floorFramingHeight(floor) + clearance), 0);
}

export function defaultWallHeight(floor) {
  return validFloorHeight(floor?.floorHeight) ? floor.floorHeight : WALL_H;
}

/** Framing needs the wall tops, not just the spacing between floor origins. */
export function floorFramingHeight(floor) {
  return Math.max(2.4, defaultWallHeight(floor), ...(floor?.walls || [])
    .map(wall => Number.isFinite(wall.height) ? wall.height : WALL_H));
}

export function stackedFramingHeight(floors) {
  // Every plate now clears the walls below it. No empty slot above the roof.
  return floorStackOffset(floors, floors.length - 1) + floorFramingHeight(floors.at(-1));
}

export function prepareFloorHeightChange(floor, height) {
  if (!validFloorHeight(height)) return { error: '请输入 1～10 米之间的层高' };
  // Old snapshots may contain a window taller than its rendered wall cut.
  // Keep the opening size where possible; lower only as far as necessary.
  let adjustedWindows = 0;
  const windows = (floor.windows || []).map(window => {
    const h = window.height ?? 1;
    if ((window.sillHeight ?? .9) + h <= height + 1e-6) return window;
    adjustedWindows++;
    return { ...window, height: Math.min(h, height), sillHeight: Math.max(0, height - h) };
  });
  const conflicts = openingHeightConflicts({ ...floor, windows }, height);
  if (conflicts.length) return { error: `层高低于门顶部：${conflicts.map(item => item.name || item.id).join('、')}`, conflicts };
  if (!adjustedWindows && floor.floorHeight === height && (floor.walls || []).every(wall => wall.height === height)) return { unchanged: true };
  const devices = (floor.devices || []).map(device => {
    const followsCeiling = deviceModel(device.modelId)?.mount === 'ceiling' && Math.abs(device.y - (defaultWallHeight(floor) - .05)) < .01;
    return { ...device, y: followsCeiling ? height - .05 : device.y };
  });
  const deviceConflicts = devices.filter(device => {
    const range = deviceInstallationRange(device, height);
    return device.modelId && ((device.y ?? 1.2) < range.min || (device.y ?? 1.2) > range.max);
  });
  if (deviceConflicts.length) return { error: `层高与设备安装位置冲突：${deviceConflicts.map(device => device.name || device.id).join('、')}` };
  return { adjustedWindows, floor: { ...floor, windows, devices, floorHeight: height, walls: (floor.walls || []).map(wall => ({ ...wall, height })) } };
}

/** Shared by floor-wide and individual wall inputs; other walls' openings do not block edits. */
export function openingHeightConflicts(floor, height, wallId) {
  const belongs = item => wallId === undefined || item.wallId === wallId;
  const conflicts = [
    ...(floor.doors || []).filter(item => belongs(item) && (item.height ?? WALL_H) > height + 1e-6),
    ...(floor.windows || []).filter(item => belongs(item) && (item.sillHeight ?? 0.9) + (item.height ?? 1.0) > height + 1e-6),
  ];
  return conflicts;
}
