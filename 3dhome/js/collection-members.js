import { DEVICE_LAYERS } from './device-organization.js';

// Only compare the final selection. Removing the first of two members while
// drafting must never destroy the collection that the next pick will join.
export function planCollectionMembers(state, { id = null, floorId, layerId, selected, name }) {
  const plan = { error: '', changed: false, added: [], removed: [], transfers: [] };
  const reject = error => ({ ...plan, error });
  if (state.showAllFloors || (floorId != null && floorId !== state.activeFloorId)) {
    return reject('楼层已切换，请重新选择设备');
  }
  const groups = new Map(state.deviceCollections.map(group => [group.id, group]));
  const target = groups.get(id);
  if (id !== null && !target) return reject('合集已不存在，请重新选择');
  if (target && target.layerId !== layerId) return reject('合集分类已变化，请重新选择设备');
  if (name !== undefined && (typeof name !== 'string' || (target && !name.trim()))) return reject('请输入合集名称');
  if (!(selected instanceof Set) || selected.size < 2) return reject('请至少选择 2 台设备');
  if (!DEVICE_LAYERS.some(layer => layer.id === layerId)) return reject('请选择预览分类');

  const sources = new Map();
  const pending = new Set(selected);
  for (const device of state.devices) {
    const current = target && device.collectionId === id;
    if (!selected.has(device.id)) {
      if (current) plan.removed.push(device.id);
      continue;
    }
    if (!pending.delete(device.id)) return reject('设备标识重复，无法确认成员');
    if (device.layerId !== layerId) return reject('请选择相同预览分类的设备');
    if (current) continue;
    plan.added.push(device.id);
    if (!device.collectionId) continue;
    const source = groups.get(device.collectionId);
    if (!source || source.layerId !== layerId) return reject('设备归属已变化，请重新选择');
    if (!sources.has(source.id)) {
      sources.set(source.id, { id: source.id, name: source.name, moved: [], remaining: [] });
    }
    sources.get(source.id).moved.push(device.id);
  }
  if (pending.size) return reject('所选设备已不在本层，请重新选择');
  for (const device of state.devices) {
    const source = sources.get(device.collectionId);
    if (source && !selected.has(device.id)) source.remaining.push(device.id);
  }
  for (const source of sources.values()) {
    plan.transfers.push({ ...source, dissolves: source.remaining.length < 2 });
  }
  plan.changed = plan.added.length > 0 || plan.removed.length > 0 ||
    (!!target && name !== undefined && name.trim() !== target.name);
  return plan;
}

// Called inside one transactDeviceOrganization. Recheck the current floor at
// commit time, then touch only membership fields on the live device objects.
export function applyCollectionMembers(state, options) {
  const plan = planCollectionMembers(state, options);
  if (plan.error || !plan.changed) return false;
  const { id = null, newId, layerId, name, selected } = options;
  const targetId = id ?? newId;
  if (id === null) {
    if (typeof newId !== 'string' || !newId.trim() ||
        state.deviceCollections.some(group => group.id === newId) ||
        state.devices.some(device => device.id === newId || device.collectionId === newId)) return false;
    const members = state.devices.filter(device => selected.has(device.id));
    const group = { id: newId, layerId, name: name?.trim() || '新合集' };
    for (const axis of ['x', 'y', 'z']) {
      group[axis] = members.reduce((sum, device) => sum + (Number(device[axis]) || 0), 0) / members.length;
    }
    state.deviceCollections.push(group);
  } else if (name !== undefined) {
    state.deviceCollections.find(group => group.id === id).name = name.trim();
  }
  const dissolved = new Set(plan.transfers.filter(source => source.dissolves).map(source => source.id));
  for (const device of state.devices) {
    if (selected.has(device.id)) device.collectionId = targetId;
    else if (device.collectionId === targetId || dissolved.has(device.collectionId)) device.collectionId = null;
  }
  if (dissolved.size) state.deviceCollections = state.deviceCollections.filter(group => !dissolved.has(group.id));
  return true;
}
