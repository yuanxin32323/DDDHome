import * as THREE from 'three';
import { state } from './state.js';
import { entities, furnitureGroup, requestRender } from './scene.js';
import { deviceModel, deviceScaleYLimit } from './device-presentation.js';
import { deviceArea, followsPosition } from './areas.js';
import { renderedLightRgb } from './light-color.js';
import { cachedModel } from './model-parts.js';
import { whiteDevices, updateLoopStrip } from './white-devices.js';
import { WALL_H } from './constants.js';

const models = new Map();
const anchors = new WeakMap();
const point = new THREE.Vector3(), box = new THREE.Box3();

/** Origin is the installation point, so ceiling models extend downwards. */
export function buildDeviceModel(modelId) {
  const build = whiteDevices.get(deviceModel(modelId)?.id);
  if (!build) return new THREE.Group();
  const root = cachedModel(build, { unbatched: modelId === 'loop-light-strip-white' });
  root.userData.modelId = modelId;
  return root;
}

export function disposeDeviceModel(root) {
  root.traverse(child => {
    if (child.geometry && !child.geometry.userData.shared) child.geometry.dispose();
    if (child.userData._matBackup) {
      child.material?.dispose(); child.material = child.userData._matBackup; delete child.userData._matBackup;
    }
    if (child.userData.ownMaterial) child.material?.dispose();
  });
  root.removeFromParent();
}
export function updateDeviceModel(root, device) {
  root.position.set(device.x, device.y ?? 1.2, device.z);
  root.rotation.y = device.rotY || 0;
  root.scale.set(device.scale?.x || 1, device.scale?.y || 1, device.scale?.z || 1);
  updateLoopStrip(root);
  root.userData.name = device.name; root.userData.entityId = device.entityId; root.userData.type = device.type;
  root.userData.label = device.label;
  root.userData.layerId = device.layerId;
  const rgb = device.type === 'light' && renderedLightRgb(device);
  root.traverse(child => {
    if (!child.userData.deviceEmitter) return;
    const material = child.userData._matBackup || child.material;
    material.emissiveIntensity = device.on && (device.brightness ?? 100) > 0 ? .3 + (device.brightness ?? 100) / 100 * .7 : 0;
    const warm = THREE.MathUtils.clamp((6500 - (device.kelvin || 4000)) / 4500, 0, 1);
    if (rgb) material.emissive.setRGB(...rgb, THREE.SRGBColorSpace);
    else material.emissive.setRGB(1, 1 - warm * .28, 1 - warm * .65);
    if (child.userData._matBackup) child.material.emissiveIntensity = Math.max(.28, material.emissiveIntensity);
  });
  root.updateMatrixWorld(true);
}
export function syncDeviceModels() {
  const keep = new Set();
  let changed = false;
  if (!state.showAllFloors) for (const device of state.devices) {
    const model = deviceModel(device.modelId);
    if (!model) continue;
    keep.add(device.id);
    let root = models.get(device.id);
    if (root && (!root.parent || root.userData.modelId !== model.id)) {
      if (entities.get(device.id) === root) entities.delete(device.id);
      disposeDeviceModel(root); models.delete(device.id); root = null;
      changed = true;
    }
    if (!root) {
      root = buildDeviceModel(model.id);
      root.userData = { kind: 'device', editable: true, type: device.type, id: device.id, deviceId: device.id, modelId: model.id, mount: model.mount || 'wall' };
      furnitureGroup.add(root); entities.set(device.id, root); models.set(device.id, root);
      changed = true;
    }
    updateDeviceModel(root, device);
  }
  for (const [id, root] of models) if (!keep.has(id)) {
    if (entities.get(id) === root) entities.delete(id);
    disposeDeviceModel(root); models.delete(id);
    changed = true;
  }
  if (changed) document.dispatchEvent(new Event('device-models-change'));
  requestRender();
}
export function constrainDeviceModel(root, floorHeight = state.floorHeight ?? WALL_H) {
  root.position.y = THREE.MathUtils.clamp(root.position.y, 0, floorHeight);
  const maxScale = deviceScaleYLimit(root.userData.modelId, root.position.y, floorHeight);
  root.scale.y = Math.min(root.scale.y, Math.max(.001, maxScale));
  updateLoopStrip(root);
  root.updateMatrixWorld(true);
}
export function getDeviceModel(id) { return models.get(id) || null; }
export function modelToDevice(root) {
  const device = state.devices.find(item => item.id === root?.userData.deviceId);
  if (!device) return null;
  const trackArea = followsPosition(device) && (device.x !== root.position.x || device.z !== root.position.z)
    && (device.type === 'binary_sensor' || deviceModel(device.modelId)?.groupId === 'gas-safety-sensor');
  const previous = trackArea && deviceArea(device, state.zones);
  device.x = root.position.x; device.y = root.position.y; device.z = root.position.z;
  device.rotY = root.rotation.y;
  device.scale = { x: root.scale.x, y: root.scale.y, z: root.scale.z };
  const areaChanged = trackArea && previous !== deviceArea(device, state.zones);
  document.dispatchEvent(new CustomEvent('device-model-transform', { detail: { id: device.id, areaChanged } }));
  return device;
}
export function deviceLabelAnchor(device) {
  const root = getDeviceModel(device.id);
  if (!root) return { x: device.x, y: device.y ?? 1.2, z: device.z };
  let anchor = anchors.get(root);
  root.updateWorldMatrix(true, false);
  if (!anchor || !anchor.matrix.equals(root.matrixWorld)) {
    box.setFromObject(root); box.getCenter(point); point.y = box.max.y;
    anchor = { matrix: root.matrixWorld.clone(), x: point.x, y: point.y, z: point.z }; anchors.set(root, anchor);
  }
  return { x: anchor.x, y: anchor.y, z: anchor.z };
}
