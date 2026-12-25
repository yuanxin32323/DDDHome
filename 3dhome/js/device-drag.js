import * as THREE from 'three';
import { state } from './state.js';
import { canvas, wrap, camera, orbit } from './scene.js';
import { defaultDeviceLayer, moveDeviceOrganization } from './device-organization.js';
import { transactDeviceOrganization } from './device-organization-history.js';
import { centerPlacement } from './placement-space.js';
import { hidePanel, toast } from './utils.js';
import { templateHeight } from './device-presentation.js';
import { canEditKind, kindEditHint } from './canvas-layers.js';
import { isFloorSceneReady } from './floors.js';
import { deviceAreaName } from './areas.js';
import { canMoveCollection, moveCollectionLabel } from './collection-position.js';

let hooks = {};
let drag = null;
let frame = 0;
let adding = false;
let addGeneration = 0;
const touches = new Set();
let touchBlocked = false;
const ray = new THREE.Raycaster();
const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const vector = new THREE.Vector3();
const refKey = ref => ref ? `${ref.kind}:${ref.id}` : '';
const resolve = ref => ref?.kind === 'collection'
  ? state.deviceCollections.find(item => item.id === ref.id)
  : state.devices.find(item => item.id === ref?.id);

function current() {
  return drag && isFloorSceneReady() && canEditKind('device') && state.activeFloorId === drag.floor;
}

function pointAt(x, y, { height = drag?.height ?? 1.2, projectionHeight = drag?.projectionHeight ?? height, offset = drag?.offset, snap = !drag?.ref } = {}) {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  ray.setFromCamera(new THREE.Vector2((x - rect.left) / rect.width * 2 - 1, 1 - (y - rect.top) / rect.height * 2), camera);
  plane.constant = -projectionHeight;
  const point = ray.ray.intersectPlane(plane, new THREE.Vector3());
  if (!point) return null;
  const quantize = value => snap && state.snapEnabled ? Math.round(value * 10) / 10 : value;
  return { x: quantize(point.x + (offset?.x || 0)), y: height, z: quantize(point.z + (offset?.z || 0)) };
}

function hitAt(x, y) {
  const rect = canvas.getBoundingClientRect();
  if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return { valid: false };
  const hit = document.elementFromPoint(x, y);
  // Labels never turn a placement or a move into an implicit collection merge.
  if (hit !== canvas && !hit?.closest('.device-label, .device-placeholder, .furniture-device-label, .selection-frame-box')) return { valid: false };
  const position = pointAt(x + (drag.grab?.x || 0), y + (drag.grab?.y || 0));
  if (drag.grab && position) {
    vector.set(position.x, drag.projectionHeight, position.z).project(camera);
    if (Math.abs(vector.z) > 1) return { valid: false };
  }
  return { valid: !!position, position };
}

function clearTarget() {
  document.querySelectorAll('.device-drop-target').forEach(el => el.classList.remove('device-drop-target'));
}

function keyboardHit(position) {
  const rect = canvas.getBoundingClientRect();
  vector.set(position.x, position.y + 0.15, position.z).project(camera);
  const x = rect.left + (vector.x + 1) * rect.width / 2;
  const y = rect.top + (1 - vector.y) * rect.height / 2;
  const valid = Number.isFinite(x) && Number.isFinite(y) && vector.z >= -1 && vector.z <= 1
    && x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom
    && document.elementFromPoint(x, y) === canvas;
  return { valid, position, x, y };
}

function positionGhost() {
  const bounds = drag.ghost.getBoundingClientRect();
  const viewport = window.visualViewport;
  const left = viewport?.offsetLeft || 0;
  const top = viewport?.offsetTop || 0;
  const width = viewport?.width || window.innerWidth;
  const height = viewport?.height || window.innerHeight;
  drag.ghost.style.left = `${Math.max(left + 4, Math.min(drag.x + 14, left + width - bounds.width - 4))}px`;
  drag.ghost.style.top = `${Math.max(top + 4, Math.min(drag.y - bounds.height / 2, top + height - bounds.height - 4))}px`;
}

function updateHover(now) {
  const hit = hitAt(drag.x, drag.y);
  const key = refKey(hit.ref);
  if (key !== drag.targetKey) {
    drag.targetKey = key;
    drag.targetSince = now;
  }
  clearTarget();
  const armed = !!hit.ref && now - drag.targetSince >= 250;
  if (armed) hit.label.classList.add('device-drop-target');
  drag.hit = hit;
  drag.armed = armed;
  drag.ghost.classList.toggle('is-valid', hit.valid && (!hit.ref || armed));
  drag.ghost.classList.toggle('is-merge', armed);
  drag.status.textContent = armed ? '加入合集' : hit.ref ? '等待合并' : hit.valid ? '放置' : '取消';
  updatePreview(hit.valid ? (hit.ref && !armed ? null : hit.position) : null);
}

export function getDeviceDragPreview(ref) {
  return drag?.started && refKey(ref) === refKey(drag.ref) ? drag.preview : null;
}

function updatePreview(position) {
  const changed = JSON.stringify(drag.preview) !== JSON.stringify(position);
  drag.preview = position;
  const marker = drag.marker;
  marker.hidden = !position;
  if (position) {
    const rect = canvas.getBoundingClientRect();
    vector.set(position.x, drag.projectionHeight ?? position.y, position.z).project(camera);
    marker.style.left = `${rect.left + (vector.x + 1) * rect.width / 2}px`;
    marker.style.top = `${rect.top + (1 - vector.y) * rect.height / 2}px`;
    for (const axis of ['x', 'y', 'z']) marker.dataset[axis] = String(position[axis]);
    marker.hidden = vector.z < -1 || vector.z > 1;
    const record = drag.template ? position : { ...resolve(drag.ref), ...position };
    const area = deviceAreaName(record, state.zones) || '未分区';
    drag.status.textContent += ` · ${area} · X ${position.x.toFixed(2)} Z ${position.z.toFixed(2)}`;
  }
  if (changed) hooks.onPreview?.();
}

function tick(now) {
  if (!current() || (drag.ref && !resolve(drag.ref))) return cancelDeviceDrag();
  if (drag.ref?.kind === 'collection' && (!canMoveCollection(drag.ref.id) || state.viewTweening)) return cancelDeviceDrag();
  if (drag.started) {
    if (drag.keyboard) {
      const hit = keyboardHit(drag.position);
      drag.x = hit.x;
      drag.y = hit.y;
      drag.ghost.classList.toggle('is-valid', hit.valid);
      drag.status.textContent = hit.valid ? '放置' : '不可放置';
      updatePreview(hit.valid ? drag.position : null);
    } else updateHover(now);
    positionGhost();
  }
  frame = requestAnimationFrame(tick);
}

function startVisual() {
  drag.started = true;
  drag.orbitEnabled = orbit.enabled;
  orbit.enabled = false;
  const ghost = document.createElement('div');
  ghost.className = 'device-drag-ghost';
  const name = document.createElement('strong');
  name.textContent = drag.template?.name || resolve(drag.ref)?.name || '合集';
  const status = document.createElement('span');
  ghost.append(name, status);
  document.body.append(ghost);
  drag.ghost = ghost;
  drag.status = status;
  const marker = document.createElement('span');
  marker.className = 'device-drag-position';
  marker.hidden = true;
  document.body.append(marker);
  drag.marker = marker;
  // The moving source must not intercept its own canvas drop hit-test.
  if (drag.source) {
    drag.previousPointerEvents = drag.source.style.pointerEvents;
    drag.source.style.pointerEvents = 'none';
  }
  document.body.classList.add('device-dragging');
  if (drag.template) {
    hidePanel('device-catalog-panel');
    hidePanel('catalog-panel');
  }
}

function pointerMove(event) {
  if (!drag || drag.keyboard || event.pointerId !== drag.pointerId) return;
  drag.x = event.clientX;
  drag.y = event.clientY;
  // A release within 8px still counts as a tap in touch-controls.
  const threshold = drag.ref?.kind === 'collection' && event.pointerType !== 'mouse' ? 8 : 6;
  if (!drag.started && Math.hypot(drag.x - drag.startX, drag.y - drag.startY) > threshold) startVisual();
  if (!drag.started) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  updateHover(performance.now());
}

function commit(hit) {
  if (!current() || !hit?.valid) return;
  if (drag.ref?.kind === 'collection') {
    if (!state.viewTweening) moveCollectionLabel(drag.ref.id, hit.position);
    return;
  }
  let placedId = null;
  const changed = transactDeviceOrganization(drag.template ? '添加设备' : '移动设备', () => {
    let source = drag.ref;
    if (drag.template) {
      const device = hooks.createDevice?.(drag.template, hit.position);
      if (!device) return;
      device.layerId = defaultDeviceLayer(device.type);
      device.collectionId = null;
      placedId = device.id;
      source = { kind: 'device', id: device.id };
    }
    if (!drag.template) moveDeviceOrganization(state, source, hit.position);
  });
  if (changed && placedId) hooks.onPlaced?.(state.devices.find(device => device.id === placedId));
}

function pointerUp(event) {
  if (!drag || drag.keyboard || event.pointerId !== drag.pointerId) return;
  if (drag.started) {
    event.preventDefault();
    event.stopImmediatePropagation();
    drag.x = event.clientX;
    drag.y = event.clientY;
    updateHover(performance.now());
    try {
      if (!drag.hit.ref || drag.armed) commit(drag.hit);
    } finally { cancelDeviceDrag(); }
  } else cancelDeviceDrag();
}

function keyDown(event) {
  if (!drag) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopImmediatePropagation();
    cancelDeviceDrag();
    return;
  }
  if (!drag.keyboard) return;
  if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter'].includes(event.key)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (event.key === 'Enter') {
    const hit = keyboardHit(drag.position);
    if (!hit.valid) return;
    try { commit(hit); }
    finally { cancelDeviceDrag(); }
    return;
  }
  const axis = event.key === 'ArrowLeft' || event.key === 'ArrowRight' ? 'x' : 'z';
  const amount = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -0.1 : 0.1;
  drag.position[axis] = Math.round((drag.position[axis] + amount) * 10) / 10;
}

function begin(event, ref, template, labelHeight) {
  if (!isFloorSceneReady() || !canEditKind('device') || event.button !== 0 || touchBlocked) return false;
  cancelDeviceDrag();
  event.stopPropagation();
  const source = event.currentTarget || event.target;
  if (source.dataset) delete source.dataset.suppressClick;
  const item = resolve(ref);
  const height = item?.y ?? templateHeight(template, state.floorHeight);
  // Bulb handles and collection labels move on their displayed plane.
  // Keep the installation height separate from the drag projection.
  const projectionHeight = labelHeight ?? ((item || template)?.modelId ? height : 0);
  // A displaced label can be far from its pin. Keep the grip in screen
  // pixels so perspective does not magnify the offset as the pointer moves.
  let grab;
  if (item && labelHeight != null) {
    const rect = canvas.getBoundingClientRect();
    vector.set(item.x, projectionHeight, item.z).project(camera);
    grab = { x: rect.left + (vector.x + 1) * rect.width / 2 - event.clientX,
      y: rect.top + (1 - vector.y) * rect.height / 2 - event.clientY };
  }
  const start = !grab && pointAt(event.clientX, event.clientY, { height, projectionHeight, offset: null, snap: false });
  drag = { ref, template, source, pointerId: event.pointerId, floor: state.activeFloorId, layer: state.currentMode,
    height, projectionHeight, grab, offset: item && start ? { x: item.x - start.x, z: item.z - start.z } : null,
    startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, started: false, targetKey: '', targetSince: performance.now() };
  try { source.setPointerCapture(event.pointerId); } catch { /* Document listeners cover disconnected targets. */ }
  frame = requestAnimationFrame(tick);
  return true;
}

export function beginLabelDrag(event, ref, labelHeight) {
  if (ref.kind === 'device' ? state.selectedDeviceId !== ref.id : !canMoveCollection(ref.id)) return false;
  return begin(event, ref, null, labelHeight);
}
export function beginCatalogDrag(event, template) { return begin(event, null, template); }

export async function addDeviceAtCenter(template) {
  if (adding || !state.editMode || state.showAllFloors || touchBlocked) return false;
  if (!isFloorSceneReady()) { toast('楼层切换中，请稍后添加', 'warn'); return false; }
  if (!canEditKind('device')) { toast(kindEditHint('device'), 'warn'); return false; }
  cancelDeviceDrag();
  const generation = ++addGeneration;
  const floor = state.activeFloorId;
  adding = true;
  try {
    const height = templateHeight(template, state.floorHeight);
    const position = await centerPlacement({ height: template.modelId ? height : 0, offset: 0 });
    if (generation !== addGeneration || !canEditKind('device') || floor !== state.activeFloorId) return false;
    if (!position) { toast('无法在当前视角添加，请调整视角或切换平面', 'warn'); return false; }
    position.y = height;
    let device;
    const changed = transactDeviceOrganization('添加设备', () => {
      device = hooks.createDevice?.(template, position);
      if (device) { device.layerId = defaultDeviceLayer(device.type); device.collectionId = null; }
    });
    if (changed && device) hooks.onPlaced?.(device);
    return changed;
  } finally { adding = false; }
}

export function beginKeyboardPlacement(template) {
  if (!isFloorSceneReady() || !canEditKind('device')) return false;
  cancelDeviceDrag();
  const rect = canvas.getBoundingClientRect();
  let position = null;
  for (const ry of [0.5, 0.35, 0.65, 0.2, 0.8]) {
    for (const rx of [0.5, 0.35, 0.65, 0.2, 0.8]) {
      const candidate = pointAt(rect.left + rect.width * rx, rect.top + rect.height * ry);
      if (candidate && keyboardHit(candidate).valid) { position = candidate; break; }
    }
    if (position) break;
  }
  if (!position) return false;
  drag = { template, keyboard: true, floor: state.activeFloorId, layer: state.currentMode, position, x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  startVisual();
  drag.status.textContent = '放置';
  drag.ghost.classList.add('is-valid');
  frame = requestAnimationFrame(tick);
  return true;
}

export function cancelDeviceDrag() {
  cancelAnimationFrame(frame);
  if (!drag) return;
  const sameContext = current();
  const previous = drag;
  drag = null;
  if (previous.started) {
    if (sameContext) orbit.enabled = previous.orbitEnabled;
    if (previous.source?.dataset) {
      previous.source.dataset.suppressClick = 'true';
      // A new pointerdown clears this. Keep it through the synthesized click.
    }
  }
  try { previous.source?.releasePointerCapture(previous.pointerId); } catch { /* The browser may already have released capture. */ }
  previous.ghost?.remove();
  previous.marker?.remove();
  if (previous.started && previous.source) previous.source.style.pointerEvents = previous.previousPointerEvents;
  clearTarget();
  document.body.classList.remove('device-dragging');
  hooks.onPreview?.();
}

let initialized = false;
export function initDeviceDrag(options = {}) {
  hooks = options;
  if (initialized) return;
  initialized = true;
  document.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'touch') return;
    touches.add(event.pointerId);
    if (touches.size > 1) { touchBlocked = true; addGeneration++; cancelDeviceDrag(); }
  }, true);
  const releaseTouch = event => {
    touches.delete(event.pointerId);
    if (!touches.size) queueMicrotask(() => { touchBlocked = false; });
  };
  // Resize handles consume the release at window capture, before document.
  window.addEventListener('pointerup', releaseTouch, true);
  window.addEventListener('pointercancel', releaseTouch, true);
  document.addEventListener('pointermove', pointerMove, { capture: true, passive: false });
  document.addEventListener('pointerup', pointerUp, true);
  document.addEventListener('pointercancel', cancelDeviceDrag, true);
  document.addEventListener('keydown', keyDown, true);
  window.addEventListener('blur', cancelDeviceDrag);
  document.addEventListener('deviceorganizationrestore', cancelDeviceDrag);
  document.addEventListener('canvas-layer-before-change', () => { addGeneration++; cancelDeviceDrag(); });
  document.addEventListener('device-layer-change', cancelDeviceDrag);
  document.addEventListener('device-edit-mode-change', cancelDeviceDrag);
  document.addEventListener('editor-operation-cancel', cancelDeviceDrag);
  document.addEventListener('editor-gesture-cancel', () => { addGeneration++; cancelDeviceDrag(); });
  document.addEventListener('editor-operation-cancel', () => { addGeneration++; });
  for (const event of ['editor-tool-change', 'floor-metadata-change', 'device-edit-mode-change', 'device-layer-change']) {
    document.addEventListener(event, () => { addGeneration++; cancelDeviceDrag(); });
  }
  window.addEventListener('blur', () => { touches.clear(); touchBlocked = false; addGeneration++; });
}
