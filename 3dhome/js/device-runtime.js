import { state } from './state.js';
import { entities } from './scene.js';
import { FURNITURE_DEVICE_DOMAINS } from './defaults.js';
import { defaultDeviceLayer } from './device-organization.js';
import { labelSettings } from './device-presentation.js';
import { deviceArea } from './areas.js';

function roomFields(item, zones) {
  const area = deviceArea(item, zones);
  return { areaId: area?.id ?? null, room: area?.name || '' };
}

/** Adapt smart furniture without making a second saved device record. */
export function furnitureDeviceRecord(object) {
  const data = object?.userData || object;
  const type = FURNITURE_DEVICE_DOMAINS[data?.type]?.[0];
  if (!type) return null;
  const position = object.position || object;
  return { kind: 'furniture', id: `model:${data.id}`, sourceId: data.id, name: data.name, type,
    ...roomFields(position, object.userData ? state.zones : []),
    x: position.x, y: position.y || 0, z: position.z, entityId: data.entityId || null,
    label: labelSettings(data.label), modelHidden: !!data.modelHidden, layerId: defaultDeviceLayer(type), object };
}
export function currentDeviceRecords() {
  return [...state.devices.map(device => ({ ...device, ...roomFields(device, state.zones), kind: 'device', sourceId: device.id })),
    ...[...entities.values()].filter(object => object.userData.kind === 'furniture').map(furnitureDeviceRecord).filter(Boolean)];
}

// A lift has temporary Three.js IDs. Keep the saved IDs and areas for the
// incoming cards, but use its actual models to read smart-furniture state.
export function slidingDeviceRecords(floor, lift) {
  const records = floor.devices.map(device => ({ ...device, ...roomFields(device, floor.zones),
    kind: 'device', sourceId: device.id }));
  for (const object of lift.children) {
    if (object.userData.kind !== 'furniture') continue;
    const record = furnitureDeviceRecord(object);
    if (!record) continue;
    const sourceId = object.userData.sourceId;
    records.push({ ...record, id: `model:${sourceId}`, sourceId, ...roomFields(object.position, floor.zones) });
  }
  return records;
}
