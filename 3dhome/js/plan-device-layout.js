import * as THREE from 'three';
import { state } from './state.js';
import { requestFrame } from './frame-loop.js';
import { camera, entities, wrap, requestRender } from './scene.js';
import { isFloorSceneReady } from './floors.js';
import { currentDeviceRecords } from './device-runtime.js';
import { getDeviceModel } from './device-models.js';
import { getDeviceDragPreview } from './device-drag.js';
import { labelSettings, DEVICE_TYPE_NAMES } from './device-presentation.js';
import { canvasLayerVisible, canEditKind, isCanvasItemVisible } from './canvas-layers.js';
import { forwardSelectionPress } from './selection-frame.js';
import { startCollectionSelection } from './device-collection-create.js';
import { stepLabelMotion } from './label-motion.js';
import { LABEL_GROUND } from './label-placement.js';

export const DEVICE_PLACEHOLDER_SIZE = 48;
export const markerPositions = new Map();
export const isPlanDeviceLayout = () => state.editMode && state.viewMode === 'plan' && !state.showAllFloors;
// Apply collection focus only to editor overlays, never to models or picker candidates.
export const isEditorOverlayVisible = record =>
  (!state.expandedCollectionId || record.collectionId === state.expandedCollectionId) && isCanvasItemVisible(record);
const GAP = 8, NAME_GAP = 4;
const SIDES = ['right', 'left', 'top', 'bottom'];
const names = new Map(), directions = new Map(), modelBounds = new WeakMap();
const point = new THREE.Vector3();
let host, hooks = {}, context = '';
let lastMotionTime = 0, animating = false;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

export function tickPlanLabelMotion(anchorsMoving) {
  if (isPlanDeviceLayout() && (animating || anchorsMoving)) projectPlanDeviceNames();
}

function project(x, y, z, rect) {
  point.set(x, y, z).project(camera);
  if (![point.x, point.y, point.z].every(Number.isFinite) || point.z < -1 || point.z > 1) return null;
  return { x: (point.x + 1) * rect.width / 2, y: (1 - point.y) * rect.height / 2 };
}

/** One projection for the edit-only marker and the name attached to it.
 * Models contribute their actual screen footprint; markers stay at ground X/Z. */
export function deviceOverlayGeometry(record, rect) {
  if (!rect.width || !rect.height) return null;
  const placeholder = record.kind === 'device' ? !record.modelId : record.modelHidden;
  if (placeholder) {
    const preview = record.kind === 'device' && getDeviceDragPreview({ kind: 'device', id: record.sourceId });
    const center = markerPositions.get(record.id)?.visual || project(preview?.x ?? record.x, LABEL_GROUND, preview?.z ?? record.z, rect);
    if (!center || center.x < 0 || center.x > rect.width || center.y < 0 || center.y > rect.height) return null;
    const half = DEVICE_PLACEHOLDER_SIZE / 2;
    return { center, placeholder: true, box: { left: center.x - half, top: center.y - half, right: center.x + half, bottom: center.y + half } };
  }
  const object = record.kind === 'device' ? getDeviceModel(record.sourceId) : record.object;
  if (!object?.parent || !object.visible) return null;
  object.updateWorldMatrix(true, false);
  let cached = modelBounds.get(object);
  // Internal fan/curtain animation must not make the caption change sides.
  if (!cached || !cached.matrix.equals(object.matrixWorld)) {
    cached = { matrix: object.matrixWorld.clone(), box: new THREE.Box3().setFromObject(object) };
    modelBounds.set(object, cached);
  }
  if (cached.box.isEmpty()) return null;
  const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const x of [cached.box.min.x, cached.box.max.x]) for (const y of [cached.box.min.y, cached.box.max.y]) for (const z of [cached.box.min.z, cached.box.max.z]) {
    const corner = project(x, y, z, rect);
    if (!corner) return null;
    box.left = Math.min(box.left, corner.x); box.right = Math.max(box.right, corner.x);
    box.top = Math.min(box.top, corner.y); box.bottom = Math.max(box.bottom, corner.y);
  }
  if (box.right < 0 || box.left > rect.width || box.bottom < 0 || box.top > rect.height) return null;
  return { box, placeholder: false, center: { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 } };
}

function clear() {
  for (const entry of names.values()) entry.element.remove();
  names.clear(); directions.clear();
}

export function initPlanDeviceNames(options) {
  hooks = options;
  host = document.createElement('div'); host.id = 'plan-device-names'; host.hidden = true;
  wrap.append(host);
  // DOM-only menus can open while the 3D scene is idle. Recompute occlusion on
  // interaction without observing our own per-frame name/marker style writes.
  const invalidate = () => { if (isPlanDeviceLayout()) requestRender(); };
  for (const event of ['pointerdown', 'click', 'toggle']) document.addEventListener(event, invalidate, true);
  document.addEventListener('keydown', event => { if (event.key === 'Escape') invalidate(); }, true);
  document.fonts?.ready.then(() => {
    for (const entry of names.values()) entry.width = 0;
    requestRender();
  });
}

function localBox(element, rect) {
  const box = element.getBoundingClientRect();
  return { left: box.left - rect.left, top: box.top - rect.top, right: box.right - rect.left, bottom: box.bottom - rect.top };
}

function overlaps(a, b, gap = NAME_GAP) {
  return a.left < b.right + gap && a.right > b.left - gap && a.top < b.bottom + gap && a.bottom > b.top - gap;
}

function createName({ id, kind, sourceId }) {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = 'plan-device-name';
  element.dataset.id = id;
  const select = event => {
    if (element.hidden || host.hidden || !isPlanDeviceLayout() || state.currentTool !== 'select'
        || !canEditKind(kind) || document.body.classList.contains('collection-picking')) return;
    if (kind === 'device' && event.shiftKey) return startCollectionSelection(sourceId);
    if (kind === 'device') hooks.open?.(sourceId);
    else hooks.select?.(entities.get(sourceId));
    state.selectionSource = 'label';
  };
  element.addEventListener('pointerdown', event => {
    if (event.button === 0 && event.isPrimary) forwardSelectionPress(event, select);
  });
  element.addEventListener('click', event => {
    event.stopPropagation();
    if (!event.detail) select(event);
  });
  host.append(element);
  return element;
}

function candidate(box, width, height, side, gap) {
  const x = (box.left + box.right - width) / 2, y = (box.top + box.bottom - height) / 2;
  const left = side === 'right' ? box.right + gap : side === 'left' ? box.left - gap - width : x;
  const top = side === 'bottom' ? box.bottom + gap : side === 'top' ? box.top - gap - height : y;
  return { left, top, right: left + width, bottom: top + height };
}

export function projectPlanDeviceNames() {
  animating = false;
  if (!host) return;
  const key = isPlanDeviceLayout() && isFloorSceneReady() ? state.activeFloorId : '';
  if (key !== context) { clear(); context = key; }
  host.hidden = !key || !canvasLayerVisible('models') || !canvasLayerVisible('labels');
  if (host.hidden) return;
  const rect = wrap.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const now = performance.now();
  const dt = (now - lastMotionTime) / 1000;
  lastMotionTime = now;
  const immediate = reducedMotion.matches || state.transformDragging || document.body.classList.contains('device-dragging');
  camera.updateMatrixWorld();
  const viewport = window.visualViewport;
  const left = viewport?.offsetLeft || 0, top = viewport?.offsetTop || 0;
  const bounds = { left: Math.max(0, left - rect.left) + 4, top: Math.max(0, top - rect.top) + 4,
    right: Math.min(rect.width, left + (viewport?.width || innerWidth) - rect.left) - 4,
    bottom: Math.min(rect.height, top + (viewport?.height || innerHeight) - rect.top) - 4 };
  const ui = [...document.querySelectorAll('#editor-topbar, #editor-floor-shortcuts, #edit-toolbar, #editor-library, #panel-dock, #floor-rail, #view-switcher, #mode-tabs, .top-bar, .title-bar, #selection-actions, #drawing-actions, #editor-layer-menu, #editor-floor-popup, #editor-transfer-items, .editor-more-items, #device-label-overflow, .device-label.cluster')]
    .filter(element => {
      if (!element.getClientRects().length || element.closest('details:not([open])')) return false;
      const style = getComputedStyle(element);
      return style.visibility !== 'hidden' && style.opacity !== '0';
    })
    .map(element => localBox(element, rect));
  const records = currentDeviceRecords().filter(isEditorOverlayVisible), keep = new Set();
  const recordKey = record => `${record.kind}:${record.sourceId}`;
  const allIds = new Set(records.map(recordKey));
  const deviceLabels = new Map((hooks.deviceLabels?.() || []).filter(item => item.kind === 'device').map(item => [item.id, item]));
  const occupied = [], pending = [];
  for (const record of records) {
    const geometry = deviceOverlayGeometry(record, rect);
    if (!geometry) continue;
    occupied.push(geometry.box);
    const settings = labelSettings(record.label);
    if (!settings.visible || !settings.showName) continue;
    // Use the existing label-item membership rules, including expanded collections.
    const label = record.kind === 'device' ? deviceLabels.get(record.id) : null;
    const name = record.kind === 'device' ? label?.name
      : hooks.furnitureInfo?.(record.object)?.name || record.name || DEVICE_TYPE_NAMES[record.type];
    if (!name) continue;
    const id = recordKey(record);
    keep.add(id);
    let entry = names.get(id);
    if (!entry) {
      entry = { element: createName(record), text: '', width: 0, height: 24 }; names.set(id, entry);
    }
    const interactive = state.currentTool === 'select' && canEditKind(record.kind);
    if (entry.element.dataset.deviceType !== record.type) entry.element.dataset.deviceType = record.type;
    if (entry.element.disabled === interactive) entry.element.disabled = !interactive;
    const text = String(name);
    if (entry.text !== text) { entry.text = text; entry.element.textContent = text; entry.width = 0; }
    const selected = record.kind === 'device' ? state.selectedDeviceId === record.sourceId : state.selected === record.object;
    entry.element.classList.toggle('selected', selected);
    entry.element.classList.toggle('expanded-light', !!label?.expandedMember);
    let anchor = geometry.box;
    const frame = selected && document.getElementById('selection-frame');
    if (frame && !frame.hidden && frame.dataset.entityId === record.sourceId) {
      const frameBox = localBox(frame.querySelector('.selection-frame-box'), rect);
      // A 44 px resize target straddles each edge of the frame.
      const margin = frame.dataset.transformMode === 'rotate' ? 0 : 22;
      anchor = { left: Math.min(anchor.left, frameBox.left - margin), top: Math.min(anchor.top, frameBox.top - margin),
        right: Math.max(anchor.right, frameBox.right + margin), bottom: Math.max(anchor.bottom, frameBox.bottom + margin) };
    }
    pending.push({ id, entry, anchor, selected, memberId: label?.expandedMember ? label.id : null });
    if (!entry.width) { entry.element.hidden = false; entry.element.style.visibility = 'hidden'; }
  }
  for (const [id, entry] of names) if (!keep.has(id)) { entry.element.remove(); names.delete(id); }
  for (const id of directions.keys()) if (!allIds.has(id)) directions.delete(id);
  // Batch measurements only for new/renamed captions. No per-frame DOM sizing
  // for every device while the camera moves or HA updates state values.
  for (const { entry } of pending) if (!entry.width) {
    entry.width = entry.element.offsetWidth; entry.height = entry.element.offsetHeight;
  }
  pending.sort((a, b) => Number(b.selected) - Number(a.selected) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const placed = [];
  for (const { id, entry, anchor, memberId, selected } of pending) {
    const previous = directions.get(id);
    const order = previous ? [previous, ...SIDES.filter(side => side !== previous)] : SIDES;
    let placement = null, detached = false;
    // Only an explicitly expanded member may reach beyond its immediate
    // footprint. Keep the gap bounded and connect displaced names to the icon.
    const steps = memberId ? 4 : 0;
    for (let step = 0; step <= steps && !placement && entry.width && entry.height; step++) {
      for (const side of order) {
        const next = candidate(anchor, entry.width, entry.height, side, GAP + step * (entry.height + GAP));
        if (next.left < bounds.left || next.right > bounds.right || next.top < bounds.top || next.bottom > bounds.bottom) continue;
        if (ui.some(box => overlaps(next, box)) || occupied.some(box => overlaps(next, box)) || placed.some(box => overlaps(next, box))) continue;
        placement = next;
        directions.set(id, side);
        detached = step > 0;
        break;
      }
    }
    entry.element.hidden = !placement;
    entry.element.style.visibility = '';
    if (!placement) {
      entry.motion = null;
      if (memberId) hooks.memberLeader?.(memberId, null, null);
      continue;
    }
    const center = { x: (anchor.left + anchor.right) / 2, y: (anchor.top + anchor.bottom) / 2 };
    const target = { x: placement.left - center.x, y: placement.top - center.y };
    const motion = stepLabelMotion(entry.motion, target, dt, immediate || selected);
    entry.motion = motion;
    animating ||= motion.moving;
    const point = { x: center.x + motion.x, y: center.y + motion.y };
    if (memberId) {
      const edge = detached || motion.moving ? {
        x: THREE.MathUtils.clamp(center.x, point.x, point.x + entry.width),
        y: THREE.MathUtils.clamp(center.y, point.y, point.y + entry.height),
      } : null;
      hooks.memberLeader?.(memberId, edge, center);
    }
    entry.element.style.translate = `${point.x}px ${point.y}px`;
    placed.push(placement);
  }
  if (animating) requestFrame();
}
