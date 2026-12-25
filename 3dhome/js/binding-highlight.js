import * as THREE from 'three';
import { state } from './state.js';
import { home, furnitureGroup } from './scene.js';
import { entityEditorLayer } from './editor-layers.js';
import { matchesPreviewLayer } from './device-organization.js';
import { FURNITURE_DEVICE_DOMAINS } from './defaults.js';
import { isDeviceBindingCompatible } from './device-capabilities.js';
import { getSelectionScanState } from './selection-scan.js';

const root = new THREE.Group();
root.name = 'binding-highlights';
const active = new Map();
// Match the original selection yellow in sRGB. Only tint visible model samples.
const material = new THREE.MeshBasicMaterial({
  color: 0xffc706, transparent: true, opacity: .2,
  blending: THREE.AdditiveBlending, fog: false,
  depthFunc: THREE.EqualDepth, depthWrite: false, toneMapped: false,
});

function matches(object, selectedId) {
  const data = object.userData;
  // A selected model already owns its yellow highlight.
  if (data.id === selectedId) return false;
  if (!object.visible || data.modelHidden || typeof data.entityId !== 'string' ||
      !/^[^.\s]+\.[^.\s]+$/.test(data.entityId) || !matchesPreviewLayer(entityEditorLayer(object), state.currentMode)) return false;
  if (data.kind === 'device') return isDeviceBindingCompatible(data);
  return FURNITURE_DEVICE_DOMAINS[data.type]?.includes(data.entityId.split('.')[0]);
}

function highlight(object) {
  const group = new THREE.Group();
  group.userData.targetId = object.userData.id;
  object.traverseVisible(source => {
    if (!source.isMesh || source.userData.selectionScan || source.userData.pickProxy) return;
    // Borrow the live transform read-only, including curtain halves and fan
    // blades. Keep overlays outside the pickable, editable model hierarchy.
    const surface = new THREE.Mesh(source.geometry, material);
    surface.matrixAutoUpdate = surface.matrixWorldAutoUpdate = false;
    surface.matrixWorld = source.matrixWorld;
    surface.raycast = () => {};
    group.add(surface);
  });
  root.add(group);
  active.set(object, group);
}

export function syncBindingHighlights(ready) {
  const enabled = ready && !state.editMode && !state.showAllFloors && !state.viewTweening && furnitureGroup.visible
    && state.currentMode === 'devices';
  const selectedId = enabled ? getSelectionScanState().id : null;
  let changed = false;
  for (const [object, group] of active) {
    if (enabled && object.parent === furnitureGroup && matches(object, selectedId)) continue;
    group.removeFromParent();
    active.delete(object);
    changed = true;
  }
  if (enabled) for (const object of furnitureGroup.children) {
    if (active.has(object) || !matches(object, selectedId)) continue;
    highlight(object);
    changed = true;
  }
  if (!active.size) root.removeFromParent();
  else if (!root.parent) home.add(root);
  return changed;
}
