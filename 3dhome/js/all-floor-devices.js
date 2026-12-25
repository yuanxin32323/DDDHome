import { floorStackOffset } from './floor-height.js';
/** Runtime-only identities keep equal local IDs on different floors separate. */
export function allFloorDeviceId(floorId, id) {
  return `all:${encodeURIComponent(floorId)}:${encodeURIComponent(id)}`;
}

export function buildAllFloorDevices(floors, floorHeight, offsetForFloor = (_, i) => floorStackOffset(floors, i, floorHeight)) {
  const devices = [];
  const collections = [];
  floors.forEach((floor, i) => {
    const offset = offsetForFloor(floor, i);
    const qualify = id => allFloorDeviceId(floor.id, id);
    const project = item => ({ ...item, id: qualify(item.id), sourceId: item.id,
      floorId: floor.id, floorName: floor.name, floorOffset: offset,
      y: (item.y ?? 1.2) + offset });
    for (const device of floor.devices || []) devices.push({ ...project(device),
      collectionId: device.collectionId ? qualify(device.collectionId) : null });
    for (const group of floor.deviceCollections || []) collections.push(project(group));
  });
  return { devices, collections };
}
