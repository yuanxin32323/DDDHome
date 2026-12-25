import { entities } from './scene.js';
import { state } from './state.js';
import { canEditKind } from './canvas-layers.js';
import { refreshDeviceViews } from './device-state.js';
import { pushUndo } from './undo.js';
import { FURNITURE_DEVICE_DOMAINS } from './defaults.js';

// Scope ownership to the live floor. Do not build area/label data for each HA option.
export function bindingOwners(exclude) {
  const index = new Map();
  function add(kind, data) {
    if (!data.entityId || (kind === exclude.kind && data.id === exclude.id)) return;
    if (!index.has(data.entityId)) index.set(data.entityId, []);
    index.get(data.entityId).push({ kind, id: data.id, name: data.name, editable: canEditKind(kind) });
  }
  for (const dev of state.devices) add('device', dev);
  for (const { userData } of entities.values()) {
    if (userData.kind === 'furniture' && FURNITURE_DEVICE_DOMAINS[userData.type]) add('furniture', userData);
  }
  return index;
}

function targetData({ kind, id }) {
  return kind === 'device' ? state.devices.find(dev => dev.id === id) : entities.get(id)?.userData;
}

function snapshot({ kind, id }, data) {
  const entry = { kind, id, entityId: data.entityId || null };
  // A sensor's domain and a HA-derived name can change when attaching.
  if (kind === 'device') Object.assign(entry, { type: data.type, name: data.name });
  return entry;
}

// Transfer is a single history item, even across device and furniture layers.
// Never restore a whole floor or an old HA reading to undo a binding.
function applyBindings(entries) {
  const targets = entries.map(targetData);
  if (targets.some(data => !data)) return null;
  const inverse = entries.map((entry, i) => snapshot(entry, targets[i]));
  entries.forEach(({ kind, id, ...fields }, i) => Object.assign(targets[i], fields));
  document.dispatchEvent(new CustomEvent('entitybindingschange', { detail: entries }));
  refreshDeviceViews({ rebuildLabels: true, save: true });
  return { type: 'entityBindings', value: inverse };
}

export function changeBinding(target, entityId, choice) {
  if (!state.editMode || !canEditKind(target.kind) || !targetData(target)) return false;
  const owners = entityId ? bindingOwners(target).get(entityId) || [] : [];
  if (owners.length && !['share', 'transfer'].includes(choice?.mode)) return false;
  const changes = [{ ...target, entityId }];
  if (choice?.mode === 'transfer') {
    // A confirmation must not silently detach new or locked owners.
    if (owners.length !== choice.owners?.length || owners.some(({ kind, id, editable }, i) =>
      !editable || choice.owners[i].kind !== kind || choice.owners[i].id !== id)) return false;
    for (const { kind, id } of owners) changes.push({ kind, id, entityId: null });
  }
  const undo = applyBindings(changes);
  if (undo) pushUndo(undo);
  return !!undo;
}

export function applyBindingHistory(action) {
  return applyBindings(action.value);
}
