import { state } from './state.js';
import { FURNITURE_DEVICE_DOMAINS } from './defaults.js';
import { defaultDeviceLayer } from './device-organization.js';

const floors = new Map();
// Presentation only: never call setKindVisible for a temporary editing task.
let focus = '';
export function setCanvasFocus(value) { focus = value; }
export function compactCanvas() {
  return state.editMode && !state.showAllFloors && (focus === 'placement' || focus === 'drawing');
}
const defaults = () => ({
  structure: { visible: true, locked: false }, models: { visible: true, locked: false },
  labels: { visible: true, locked: true }, hidden: {}, frozen: {},
});
export const FREEZE_GROUPS = Object.freeze({
  wall: '墙体', opening: '门窗', zone: '区域', furniture: '家具与电器', device: '设备与合集',
});
const groups = { rect: 'wall', door: 'opening', window: 'opening', collection: 'device', 'zone-edge': 'zone' };
export function freezeGroup(kind) { return groups[kind] || kind; }
function parentLayer(group) {
  if (group === 'labels') return 'labels';
  return group === 'device' || group === 'furniture' ? 'models' : 'structure';
}
export function isKindVisible(kind) {
  if (!state.editMode || state.showAllFloors) return true;
  const group = freezeGroup(kind);
  return canvasLayerVisible(parentLayer(group)) && !canvasLayers().hidden[group];
}
export function isKindFrozen(kind) {
  if (!state.editMode || state.showAllFloors) return false;
  return kind === 'labels' ? canvasLayers().labels.locked : canvasLayers().frozen[freezeGroup(kind)] === true;
}
export function canEditKind(kind) {
  const group = freezeGroup(kind);
  return canvasLayerEditable(parentLayer(group)) && !canvasLayers().hidden[group] && !isKindFrozen(group);
}
// Wall freeze protects direct manipulation, not the floor-wide height setting.
export function floorHeightEditHint() {
  if (!isKindVisible('wall')) return '请在图层中显示墙体';
  return canvasLayerEditable('structure') ? '' : '请先解锁结构图层';
}
export function kindEditHint(kind) {
  const group = freezeGroup(kind);
  if (!state.editMode || !Object.hasOwn(FREEZE_GROUPS, group) || canEditKind(group)) return '';
  return '请在图层中' + (isKindVisible(group) ? '解冻' : '显示') + FREEZE_GROUPS[group];
}
export function hasFrozenLayers(floorId = state.activeFloorId) {
  // The label interaction lock does not protect floor data from deletion or undo.
  const frozen = floors.get(floorId)?.frozen;
  return state.editMode && !state.showAllFloors && Object.keys(FREEZE_GROUPS).some(kind => frozen?.[kind] === true);
}
function setKindSetting(kind, setting, value) {
  if (!state.editMode || state.showAllFloors || !state.activeFloorId) return;
  const group = freezeGroup(kind);
  const visibility = setting === 'visible';
  if (group === 'labels') {
    const key = visibility ? 'visible' : 'locked';
    if (canvasLayers().labels[key] !== value) setCanvasLayer('labels', { [key]: value });
    return;
  }
  if (!Object.hasOwn(FREEZE_GROUPS, group)) return;
  const settings = visibility ? canvasLayers().hidden : canvasLayers().frozen;
  const next = visibility ? !value : value;
  if (!!settings[group] === next) return;
  const detail = { kind: group, [setting]: value };
  document.dispatchEvent(new CustomEvent('canvas-layer-before-change', { detail }));
  settings[group] = next;
  document.dispatchEvent(new CustomEvent('canvas-layers-change', { detail }));
}
export function setKindFrozen(kind, frozen) { setKindSetting(kind, 'frozen', frozen); }
export function setKindVisible(kind, visible) { setKindSetting(kind, 'visible', visible); }
export function canvasLayers() {
  if (!floors.has(state.activeFloorId)) floors.set(state.activeFloorId, defaults());
  return floors.get(state.activeFloorId);
}
export function canvasLayerVisible(layer) { return !state.editMode || state.showAllFloors || canvasLayers()[layer].visible; }
export function matchesDeviceFilter(item) {
  const filter=state.editMode && !state.showAllFloors && canvasLayers().models.filter;
  if (!filter) return true;
  const data=item.object?.userData || item.userData || item;
  if (data.kind==='furniture') {
    const domain=FURNITURE_DEVICE_DOMAINS[data.type]?.[0];
    return !domain || defaultDeviceLayer(domain)===filter;
  }
  return (data.kind && data.kind!=='device') || (data.layerId || defaultDeviceLayer(data.type))===filter;
}
export function canvasLayerEditable(layer) { return state.editMode && !state.showAllFloors && canvasLayers()[layer].visible && !canvasLayers()[layer].locked; }
export function entityCanvasLayer(object) {
  return parentLayer(freezeGroup(object?.userData?.kind || object?.kind));
}
export function isCanvasItemVisible(item) {
  return isKindVisible(item.userData?.kind || item.kind || 'device') && matchesDeviceFilter(item);
}
export function setCanvasLayer(layer, patch) {
  if (!state.editMode || !['structure', 'models', 'labels'].includes(layer)) return;
  document.dispatchEvent(new CustomEvent('canvas-layer-before-change', { detail: { layer, ...patch } }));
  Object.assign(canvasLayers()[layer], patch);
  document.dispatchEvent(new CustomEvent('canvas-layers-change', { detail: { layer } }));
}
/** Visibility is scoped to the main draw and always restored before the mini preview. */
export function withCanvasLayers({ floorsGroup, wallsGroup, zonesGroup, furnitureGroup }, render) {
  if (!state.editMode || state.showAllFloors) return render();
  const hidden = [];
  const opacity = new Map();
  const hide = object => { if (object?.visible) { hidden.push(object); object.visible = false; } };
  if (!canvasLayerVisible('structure')) hide(floorsGroup);
  if (compactCanvas() && isKindVisible('zone')) {
    for (const zone of zonesGroup.children) {
      const data = zone.userData;
      if (data.occupied || data.zoneStacked || data.zoneId === state.selectedZoneId) continue;
      // Keep the plain edge for picking, but mute the editor's coloured outline.
      const material = zone.material;
      if (material && !opacity.has(material)) {
        opacity.set(material, material.opacity);
        material.opacity *= .24;
      }
      for (const child of zone.children) if (child.userData.kind === 'zone-outline') hide(child);
    }
  }
  if (!isKindVisible('zone')) hide(zonesGroup);
  else if (!canvasLayerVisible('labels') || (state.selectedZoneId && state.transformDragging)) {
    const labels = canvasLayerVisible('labels');
    for (const zone of zonesGroup.children) {
      for (const child of zone.children) {
        if (!labels && child.userData.kind === 'zone-name') hide(child);
        // The projected drag preview replaces the bright, stationary selection.
        if (state.transformDragging && child.userData.kind === 'zone-selection') hide(child);
      }
    }
  }
  const walls = isKindVisible('wall'), openings = isKindVisible('opening');
  if (!walls && !openings) hide(wallsGroup);
  else if (walls !== openings) {
    // Opening outlines use their host wall's local coordinates, not its visibility.
    for (const wall of wallsGroup.children) {
      if (!walls && !wall.children.some(child => child.userData.openingDetail)) hide(wall);
      else for (const child of wall.children) {
        if (child.userData.openingDetail ? !openings : !walls) hide(child);
      }
    }
  }
  for (const object of furnitureGroup.children) if (!isCanvasItemVisible(object)) hide(object);
  for (const object of furnitureGroup.parent?.children || []) {
    if (object.userData.canvasKind && !isKindVisible(object.userData.canvasKind)) hide(object);
  }
  try { return render(); } finally {
    for (const object of hidden) object.visible = true;
    for (const [material, value] of opacity) material.opacity = value;
  }
}
