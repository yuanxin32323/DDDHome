/** Device categories and explicit collections, independent of canvas layers. */
import { normalizeDevicePresentation } from './device-presentation.js';
import { assignDeviceArea } from './areas.js';
export const DEVICE_LAYERS = Object.freeze([
  { id: 'lighting', name: '照明' },
  { id: 'curtains', name: '窗帘' },
  { id: 'env', name: '环境' },
  { id: 'security', name: '安防' },
  { id: 'devices', name: '设备' },
]);
const layerIds = new Set(DEVICE_LAYERS.map(layer => layer.id));
const editableFields = ['id', 'type', 'name', 'nameLocked', 'room', 'roomAuto', 'zoneId', 'x', 'y', 'z', 'entityId', 'layerId', 'collectionId', 'modelId', 'rotY', 'scale', 'label'];
const runtimeDevices = new WeakMap();
const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const coordinate = value => Number.isFinite(Number(value)) ? Number(value) : 0;
export const defaultDeviceLayer = type => ({ light: 'lighting', cover: 'curtains', sensor: 'env', climate: 'env', binary_sensor: 'security' }[type] || 'devices');

// Preview combines two categories without rewriting saved layers or editor filters.
export const previewLayerId = layerId => layerId === 'curtains' ? 'devices' : layerId;
export const matchesPreviewLayer = (layerId, mode) => previewLayerId(layerId) === mode;

// Only the built-in demo groups lights automatically. Saved v5 projects
// always use the explicit collection IDs chosen by their author.
export function demoDeviceOrganization(devices) {
  const groups = new Map();
  for (const device of devices) {
    if (device.type !== 'light') continue;
    if (!groups.has(device.room)) groups.set(device.room, []);
    groups.get(device.room).push(device);
  }
  const deviceCollections = [];
  for (const [name, members] of groups) {
    if (members.length < 2) continue;
    const id = 'demo-group-' + members[0].id;
    const mean = axis => members.reduce((sum, item) => sum + item[axis], 0) / members.length;
    deviceCollections.push({ id, name, layerId: 'lighting', x: mean('x'), y: mean('y'), z: mean('z') });
    for (const member of members) member.collectionId = id;
  }
  return normalizeDeviceOrganization({ devices, deviceCollections });
}

export function normalizeDeviceOrganization(floor) {
  const devices = (Array.isArray(floor.devices) ? floor.devices : []).filter(device => device && typeof device === 'object').map(device => normalizeDevicePresentation({
    ...device,
    layerId: layerIds.has(device.layerId) ? device.layerId : defaultDeviceLayer(device.type),
    collectionId: typeof device.collectionId === 'string' ? device.collectionId : null,
  }));
  const usedIds = new Set();
  let deviceCollections = (Array.isArray(floor.deviceCollections) ? floor.deviceCollections : []).filter(group => {
    if (!group || typeof group.id !== 'string' || !group.id || usedIds.has(group.id) || !layerIds.has(group.layerId)) return false;
    usedIds.add(group.id);
    return true;
  }).map(group => ({ id: group.id, layerId: group.layerId, name: String(group.name || '合集').trim() || '合集',
    x: coordinate(group.x), y: coordinate(group.y), z: coordinate(group.z),
    ...(group.useAnchorHeight === true && { useAnchorHeight: true }) }));
  const groups = new Map(deviceCollections.map(group => [group.id, group]));
  const counts = new Map();
  const seenMembers = new Set();
  for (const device of devices) {
    const group = groups.get(device.collectionId);
    if (!group || group.layerId !== device.layerId || seenMembers.has(device.id)) device.collectionId = null;
    if (device.collectionId) {
      counts.set(device.collectionId, (counts.get(device.collectionId) || 0) + 1);
      seenMembers.add(device.id);
    }
  }
  deviceCollections = deviceCollections.filter(group => counts.get(group.id) >= 2);
  const valid = new Set(deviceCollections.map(group => group.id));
  for (const device of devices) if (!valid.has(device.collectionId)) device.collectionId = null;
  return { ...floor, devices, deviceCollections };
}

export function captureDeviceOrganization(state) {
  let cache = runtimeDevices.get(state);
  if (!cache) runtimeDevices.set(state, cache = new Map());
  for (const device of state.devices || []) cache.set(device.id, device);
  return {
    devices: (state.devices || []).map(device => Object.fromEntries(editableFields.filter(key => Object.hasOwn(device, key)).map(key => [key, clone(device[key])]))),
    deviceCollections: clone(state.deviceCollections || []),
  };
}

export function restoreDeviceOrganization(state, snapshot) {
  // Keep deleted devices outside history snapshots so undo can restore their last
  // runtime state without serializing that state into structural edit history.
  const live = runtimeDevices.get(state) || new Map();
  for (const device of state.devices || []) live.set(device.id, device);
  runtimeDevices.set(state, live);
  state.devices = snapshot.devices.map(saved => {
    const device = { ...(live.get(saved.id) || { on: false, brightness: 0, kelvin: 4000 }) };
    for (const key of editableFields) delete device[key];
    return Object.assign(device, clone(saved));
  });
  state.deviceCollections = clone(snapshot.deviceCollections);
  for (const device of state.devices) live.set(device.id, device);
  return state;
}

function update(state, operation) {
  const before = JSON.stringify(captureDeviceOrganization(state));
  const draft = normalizeDeviceOrganization(state);
  operation(draft);
  const normalized = normalizeDeviceOrganization(draft);
  if (before === JSON.stringify(captureDeviceOrganization(normalized))) return false;
  state.devices = normalized.devices;
  state.deviceCollections = normalized.deviceCollections;
  return true;
}

function resolve(state, ref) {
  if (ref?.kind === 'collection') {
    const anchor = state.deviceCollections.find(group => group.id === ref.id);
    return anchor && { anchor, members: state.devices.filter(device => device.collectionId === ref.id) };
  }
  if (ref?.kind === 'device') {
    const anchor = state.devices.find(device => device.id === ref.id);
    return anchor && { anchor, members: [anchor] };
  }
  return null;
}

export function mergeDeviceOrganization(state, sourceRef, targetRef, { id } = {}) {
  if (sourceRef?.kind === targetRef?.kind && sourceRef?.id === targetRef?.id) return false;
  return update(state, draft => {
    const source = resolve(draft, sourceRef);
    let target = resolve(draft, targetRef);
    if (!source || !target || source.anchor.layerId !== target.anchor.layerId) return;
    // Dropping on an expanded member targets its whole existing collection.
    if (target.anchor.collectionId) target = resolve(draft, { kind: 'collection', id: target.anchor.collectionId });
    if (source.members.every(device => target.members.includes(device))) return;
    let group = draft.deviceCollections.find(item => item.id === target.anchor.id);
    if (!group) {
      let groupId = id || `collection-${target.anchor.id}`;
      const base = groupId;
      for (let suffix = 2; draft.deviceCollections.some(item => item.id === groupId); suffix++) groupId = `${base}-${suffix}`;
      group = { id: groupId, layerId: target.anchor.layerId, name: target.anchor.name || '合集', x: coordinate(target.anchor.x), y: coordinate(target.anchor.y), z: coordinate(target.anchor.z) };
      draft.deviceCollections.push(group);
    }
    for (const device of [...target.members, ...source.members]) device.collectionId = group.id;
  });
}

export function moveDeviceOrganization(state, ref, position) {
  return update(state, draft => {
    const selection = resolve(draft, ref);
    if (!selection) return;
    for (const axis of ['x', 'y', 'z']) if (Number.isFinite(position[axis])) selection.anchor[axis] = position[axis];
    if (ref.kind === 'device') assignDeviceArea(selection.anchor, draft.zones);
  });
}

export function changeDeviceOrganizationLayer(state, ref, layerId) {
  if (!layerIds.has(layerId)) return false;
  return update(state, draft => {
    const selection = resolve(draft, ref);
    if (!selection || selection.anchor.layerId === layerId) return;
    if (ref.kind === 'device') selection.anchor.collectionId = null;
    else selection.anchor.layerId = layerId;
    for (const device of selection.members) device.layerId = layerId;
  });
}

export function disbandDeviceCollection(state, collectionId) {
  return update(state, draft => { draft.deviceCollections = draft.deviceCollections.filter(group => group.id !== collectionId); });
}

export function removeDeviceOrganization(state, ref) {
  if (ref?.kind === 'collection') return disbandDeviceCollection(state, ref.id);
  return update(state, draft => { draft.devices = draft.devices.filter(device => device.id !== ref?.id); });
}
