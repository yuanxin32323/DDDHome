import * as THREE from 'three';
import { state } from './state.js';
import { entities, labelsEl, camera, wrap } from './scene.js';
import { furnitureEditorLayer } from './editor-layers.js';
import { matchesPreviewLayer } from './device-organization.js';
import { FURNITURE_DEVICE_DOMAINS } from './defaults.js';
import { labelSettings } from './device-presentation.js';
import { canvasLayerVisible, canEditKind, isKindVisible, matchesDeviceFilter } from './canvas-layers.js';
import { defaultWallHeight } from './floor-height.js';
import { isPlanDeviceLayout } from './plan-device-layout.js';
import { previewLabelStyle, paintLabelContent, measureSmartLabel } from './label-style.js';
import { LABEL_GROUND, clearModelPin } from './label-placement.js';
import { forwardSelectionPress } from './selection-frame.js';

const labels = new Map();
const bounds = new WeakMap();
const faces = new WeakMap();
const point = new THREE.Vector3();
const projected = new THREE.Vector3();
const box = new THREE.Box3();
let hooks = {};

export function initFurnitureLabels(options) { hooks = options; }

function canSelectFurniture() {
  return canEditKind('furniture') && state.currentTool === 'select';
}

// getWorldPosition has already updated matrixWorld. Ignore movement of fan
// blades and curtains until the furniture itself moves or changes visibility.
function furnitureTop(obj, position) {
  let cached = bounds.get(obj);
  if (!cached || !cached.matrix.equals(obj.matrixWorld) || cached.hidden !== obj.userData.modelHidden) {
    const anchor = position.clone();
    if (!obj.userData.modelHidden && !box.setFromObject(obj).isEmpty()) box.getCenter(anchor).y = box.max.y;
    cached = { matrix: obj.matrixWorld.clone(), anchor, hidden: obj.userData.modelHidden };
    bounds.set(obj, cached);
  }
  return cached.anchor;
}

function project(position, rect) {
  projected.copy(position).project(camera);
  if (Math.abs(projected.z) > 1) return null;
  return { x: (projected.x + 1) * rect.width / 2, y: (1 - projected.y) * rect.height / 2 };
}

export function projectFurnitureLabels(rect = wrap.getBoundingClientRect(), deviceItems = []) {
  const targets = [];
  if (isPlanDeviceLayout()) {
    for (const element of labels.values()) element.remove();
    labels.clear();
    return targets;
  }
  const active = new Set();
  const shown = new Set();
  if (!state.editMode) {
    for (const item of deviceItems) {
      if (item.entityId) shown.add(item.entityId);
      if (item.kind === 'collection') {
        for (const dev of state.devices) if (dev.collectionId === item.id && dev.entityId) shown.add(dev.entityId);
      }
    }
  }
  const style = previewLabelStyle();
  // Follow the visible face during the 3D/plan crossfade, not the destination.
  const spatial = style !== '';
  const height = spatial ? defaultWallHeight(state) : LABEL_GROUND;

  if (!state.showAllFloors && isKindVisible('furniture') && canvasLayerVisible('labels') && !state.expandedCollectionId && rect.width && rect.height) {
    for (const [id, obj] of entities) {
      if (!obj.parent || obj.userData.kind !== 'furniture') continue;
      if (!state.editMode && !matchesPreviewLayer(furnitureEditorLayer(obj.userData.type), state.currentMode)) continue;
      if (!matchesDeviceFilter(obj)) continue;
      const settings = labelSettings(obj.userData.label);
      if (shown.has(obj.userData.entityId)) continue;
      if (!settings.visible || (!settings.showName && !settings.showState)) continue;
      const info = hooks.describe?.(obj);
      if (!info) continue;
      if (!state.editMode && obj.userData.entityId) shown.add(obj.userData.entityId);
      active.add(id);
      let el = labels.get(id);
      if (!el) {
        el = document.createElement('button');
        el.type = 'button';
        el.className = 'device-label furniture-device-label bound';
        el.dataset.id = `model:${id}`;
        el.dataset.modelId = id;
        el.dataset.kind = 'furniture';
        el.addEventListener('pointerdown', event => {
          event.stopPropagation();
          if (state.editMode && event.button === 0 && canSelectFurniture()) forwardSelectionPress(event, () => el.click());
        });
        el.addEventListener('click', event => {
          event.stopPropagation();
          const current = entities.get(id);
          if (!current) return;
          if (state.editMode && !canSelectFurniture()) return;
          if (state.editMode) { hooks.select?.(current); state.selectionSource = 'label'; }
          else hooks.open?.(current);
        });
        labelsEl.append(el);
        labels.set(id, el);
      }
      const name = settings.showName ? info.name : '';
      const value = settings.showState ? info.value : '';
      const type = FURNITURE_DEVICE_DOMAINS[obj.userData.type]?.[0] || obj.userData.type;
      let face = faces.get(el);
      if (!face || face.style !== style || face.type !== type || face.on !== info.on ||
          face.name !== name || face.value !== value || face.narrow !== (rect.width <= 900)) {
        face = { style, type, name, value, on: info.on, narrow: rect.width <= 900 };
        paintLabelContent(el, style, { ...face, kind: 'furniture' });
        if (style === 'smart') face.size = measureSmartLabel(el);
        face.width = el.offsetWidth;
        face.height = el.offsetHeight;
        faces.set(el, face);
      }
      const interactive = !state.editMode || canSelectFurniture();
      el.style.pointerEvents = interactive ? '' : 'none';
      if (el.tabIndex !== (interactive ? 0 : -1)) el.tabIndex = interactive ? 0 : -1;
      const title = `${info.name} · ${info.value}`;
      if (el.title !== title) {
        el.title = title;
        el.setAttribute('aria-label', title);
      }
      el.classList.toggle('on', !!info.on);
      el.classList.toggle('off', !info.on);
      el.classList.toggle('selected', state.selected === obj);
      obj.getWorldPosition(point);
      const top = spatial || settings.useModelHeight ? furnitureTop(obj, point) : null;
      if (settings.useModelHeight) point.copy(top).y += settings.offsetY;
      else point.y = height;
      const label = project(point, rect);
      if (!label) { el.style.visibility = 'hidden'; continue; }
      if (settings.useModelHeight) label.y -= 24;
      const leaderTarget = spatial ? project(top, rect) : undefined;
      const center = settings.useModelHeight || obj.userData.modelHidden ? label : clearModelPin(label, leaderTarget);
      targets.push({ id: el.dataset.id, kind: 'furniture', type, name, value, el, ...center,
        leaderTarget, size: face.size || face });
    }
  }
  for (const [id, el] of labels) if (!active.has(id)) { el.remove(); labels.delete(id); }
  return targets;
}
