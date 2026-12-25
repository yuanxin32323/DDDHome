import { DEVICE_LAYERS, defaultDeviceLayer } from './device-organization.js';
import { canEditKind, isKindFrozen, matchesDeviceFilter } from './canvas-layers.js';
import { snapshotsEqual } from './edit-history.js';
import { FURNITURE_DEVICE_DOMAINS } from './defaults.js';
import { state } from './state.js';
import { followsPosition } from './areas.js';

export const isDeviceLayer = mode => DEVICE_LAYERS.some(layer => layer.id === mode);
export function furnitureEditorLayer(type) {
  const domain = FURNITURE_DEVICE_DOMAINS[type]?.[0];
  return domain ? defaultDeviceLayer(domain) : 'layout';
}
export function entityEditorLayer(entity) {
  const data = entity?.userData || entity || {};
  if (data.kind === 'furniture') return furnitureEditorLayer(data.type);
  if (data.kind === 'device') return isDeviceLayer(data.layerId) ? data.layerId : defaultDeviceLayer(data.type);
  return 'layout';
}
export function canSelectEditorEntity(entity, mode) {
  return !!entity && canEditKind(entity.userData?.kind || entity.kind) && matchesDeviceFilter(entity);
}

const historyKinds = {
  addWalls: 'wall', delWalls: 'wall',
  addDevices: 'device', delDevices: 'device', editDevice: 'device', deviceOrganization: 'device',
  areaTransaction: 'zone',
};

/** Leave blocked history entries on their original stack until thawed. */
export function historyTouchesFrozen(action, entities) {
  if (action.type === 'entityBindings') return action.value.some(entry => isKindFrozen(entry.kind));
  if (action.value?.openings?.length && isKindFrozen('opening')) return true;
  if (action.type === 'areaTransaction' && isKindFrozen('device')) {
    // Renaming/deleting a zone may also restore manual assignments. Derived
    // names of auto-assigned devices must not block unrelated zone edits.
    const manual = device => followsPosition(device) ? null : JSON.stringify([device.zoneId, device.room]);
    const live = new Map(state.devices.map(device => [device.id, manual(device)]));
    if (action.value.assignments.some(saved => live.has(saved.id) && live.get(saved.id) !== manual(saved))) return true;
  }
  if (action.type === 'addEntities') return action.ids.some(id => isKindFrozen(entities.get(id)?.userData.kind));
  if (action.type === 'delEntities') return action.entities.some(item => isKindFrozen(item.kind));
  if (action.type === 'editEntity' || action.type === 'transformEntity') return isKindFrozen(entities.get(action.id)?.userData.kind);
  return isKindFrozen(historyKinds[action.type]);
}

// Whole-floor transactions may affect just one category. Check the reconciled
// snapshot so live HA state does not block unrelated structural undo/redo.
const fieldsByKind = {
  wall: ['walls','floorHeight'], opening: ['doors','windows'], furniture: ['furniture'],
  device: ['devices','deviceCollections'], zone: ['zones'],
};
export function snapshotTouchesFrozen(current, next, action) {
  return Object.entries(fieldsByKind).some(([kind, fields]) => {
    if (!isKindFrozen(kind)) return false;
    if (kind === 'wall' && action?.scope === 'floorHeight') {
      // Replay only the elevation change, never a structural wall edit.
      const footprint = floor => (floor.walls || []).map(({ height, ...wall }) => wall);
      return !snapshotsEqual(footprint(current), footprint(next));
    }
    return fields.some(key => !snapshotsEqual(current[key], next[key]));
  });
}
