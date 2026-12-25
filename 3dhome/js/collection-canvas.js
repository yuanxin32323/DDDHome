import { MOUSE, Raycaster } from 'three';
import { state } from './state.js';
import { clearLocator, locateEditorDevice } from './editor-device-locate.js';
import { camera, canvas, furnitureGroup, orbit, requestRender, wrap } from './scene.js';
import { isFloorSceneReady } from './floors.js';
import { canEditKind, isCanvasItemVisible } from './canvas-layers.js';
import { syncOrbitMouseForTool } from './view.js';
import { deviceGlyph } from './device-glyphs.js';
import { deviceOverlayGeometry } from './plan-device-layout.js';
import { labelBox, nearestLabel } from './label-placement.js';

const pinSize = { width: 44, height: 44 };
let picker, press;

function editable() {
  return picker && picker.floor === state.activeFloorId && isFloorSceneReady() && canEditKind('device') && !state.viewTweening;
}

function toggle(id) {
  if (!editable() || !picker.pins.get(id)?.eligible) return;
  const next = new Set(picker.selected);
  if (!next.delete(id)) next.add(id);
  picker.onChange(next);
}

function createPin(device) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'collection-pin';
  button.dataset.id = device.id;
  button.innerHTML = '<i></i><svg viewBox="0 0 24 24" aria-hidden="true"><path/></svg><span></span>';
  button.querySelector('path').setAttribute('d', deviceGlyph(device));
  button.querySelector('span').textContent = device.name;
  button.setAttribute('aria-label', device.name);
  // Pointer releases are handled by the canvas. Keep native keyboard activation.
  button.addEventListener('click', e => { if (!e.detail) toggle(device.id); });
  picker.host.append(button);
  return { button, record: { ...device, kind: 'device', sourceId: device.id } };
}

export function refreshCollectionCanvas({ selected, layerId }) {
  if (!picker) return;
  picker.selected = selected;
  picker.layerId = layerId;
  for (const [id, pin] of picker.pins) {
    pin.eligible = !layerId || pin.record.layerId === layerId;
    pin.button.setAttribute('aria-pressed', String(selected.has(id)));
    pin.button.setAttribute('aria-disabled', String(!pin.eligible));
    pin.button.tabIndex = pin.eligible ? 0 : -1;
  }
  requestRender();
}

function stopPress() {
  press = null;
  if (picker) picker.marquee.hidden = true;
}

export function setCollectionBoxMode(on) {
  if (!picker) return;
  stopPress();
  picker.box = on && state.viewMode === 'plan';
  document.getElementById('collection-box')?.setAttribute('aria-pressed', String(picker.box));
  wrap.classList.toggle('collection-box-mode', picker.box);
  if (picker.box) {
    // Reserve only a primary drag. OrbitControls still owns capture, right-pan,
    // wheel zoom and two-finger navigation, just like the drawing tools.
    orbit.stopDamping();
    orbit.mouseButtons.LEFT = orbit.touches.ONE = -1;
    orbit.mouseButtons.RIGHT = MOUSE.PAN;
  } else syncOrbitMouseForTool();
}

function hitModel(event) {
  const rect = canvas.getBoundingClientRect(), ray = new Raycaster();
  ray.setFromCamera({ x: (event.clientX - rect.left) / rect.width * 2 - 1,
    y: 1 - (event.clientY - rect.top) / rect.height * 2 }, camera);
  const models = furnitureGroup.children.filter(root => root.visible && !root.userData.modelHidden && isCanvasItemVisible(root));
  let hit = ray.intersectObjects(models, true).find(item => item.object.isMesh)?.object;
  while (hit && hit.parent !== furnitureGroup) hit = hit.parent;
  return hit?.userData.deviceId;
}

function startPress(e) {
  if (!editable() || e.button !== 0 || !e.isPrimary) return;
  // Completing the plan camera transition restores the ordinary pan bindings.
  if (picker.box && state.viewMode === 'plan' && orbit.mouseButtons.LEFT !== -1) setCollectionBoxMode(true);
  const pin = document.elementFromPoint(e.clientX, e.clientY)?.closest('.collection-pin');
  press = { x: e.clientX, y: e.clientY, pointer: e.pointerId, id: pin?.dataset.id || hitModel(e),
    view: state.viewMode, box: picker.box && state.viewMode === 'plan', threshold: e.pointerType === 'mouse' ? 5 : 9 };
}

function movePress(e) {
  if (press?.pointer !== e.pointerId) return;
  press.dragged ||= Math.hypot(press.x - e.clientX, press.y - e.clientY) > press.threshold;
  if (!press.box || !press.dragged) return;
  const rect = wrap.getBoundingClientRect(), box = picker.marquee;
  const x = Math.min(press.x, e.clientX) - rect.left, y = Math.min(press.y, e.clientY) - rect.top;
  const w = Math.abs(press.x - e.clientX), h = Math.abs(press.y - e.clientY);
  press.bounds = { x, y, w, h };
  box.style.translate = `${x}px ${y}px`;
  box.style.width = w + 'px';
  box.style.height = h + 'px';
  box.hidden = false;
}

function endPress(e) {
  if (press?.pointer !== e.pointerId) return;
  movePress(e);
  const current = press;
  stopPress();
  if (!editable() || current.view !== state.viewMode || e.button !== 0) return;
  if (!current.dragged) return toggle(current.id);
  if (!current.bounds) return;
  const { x, y, w, h } = current.bounds;
  const next = new Set(picker.selected);
  let layer = picker.layerId;
  const rect = wrap.getBoundingClientRect();
  for (const [id, { point, record, eligible, button }] of picker.pins) {
    if (!eligible || !point || point.x < x || point.x > x + w || point.y < y || point.y > y + h) continue;
    // A captured drag can extend under the inspector. Never add its occluded pins.
    if (document.elementFromPoint(rect.left + point.x, rect.top + point.y) !== button) continue;
    layer ||= record.layerId;
    if (layer === record.layerId) next.add(id);
  }
  if (next.size !== picker.selected.size) picker.onChange(next);
}

function forwardNavigation(e) {
  // As in the selection frame, forward just the press, not the subsequent
  // captured events. A pinch or drag starting on a pin is still navigation.
  e.preventDefault();
  e.stopPropagation();
  if (e.type === 'wheel') return canvas.dispatchEvent(new WheelEvent(e.type, e));
  canvas.dispatchEvent(new PointerEvent(e.type, e));
  if (e.isTrusted) canvas.setPointerCapture(e.pointerId);
}

export function startCollectionCanvas({ selected, layerId, onChange }) {
  stopCollectionCanvas();
  const host = document.createElement('div'), marquee = document.createElement('div');
  host.id = 'collection-canvas';
  marquee.id = 'collection-marquee';
  marquee.hidden = true;
  host.append(marquee);
  const abort = new AbortController(), options = { capture: true, signal: abort.signal };
  picker = { host, marquee, abort, onChange, floor: state.activeFloorId, pins: new Map() };
  for (const device of state.devices) {
    if (isCanvasItemVisible(device)) picker.pins.set(device.id, createPin(device));
  }
  host.addEventListener('pointerdown', forwardNavigation);
  host.addEventListener('wheel', forwardNavigation, { passive: false });
  canvas.addEventListener('pointerdown', startPress, options);
  window.addEventListener('pointerdown', stopPress, options);
  window.addEventListener('pointermove', movePress, options);
  window.addEventListener('pointerup', endPress, options);
  window.addEventListener('pointercancel', stopPress, options);
  // A canvas press itself blurs the previously focused control. Cancel only
  // when the window loses focus, not on a descendant's capture-phase blur.
  window.addEventListener('blur', stopPress, { signal: abort.signal });
  document.addEventListener('visibilitychange', stopPress, options);
  wrap.append(host);
  refreshCollectionCanvas({ selected, layerId });
  projectCollectionCanvas();
}

export function stopCollectionCanvas() {
  clearLocator();
  if (!picker) return;
  setCollectionBoxMode(false);
  picker.abort.abort();
  picker.host.remove();
  picker = null;
  requestRender();
}

export function locateCollectionMember(id) {
  const device = state.devices.find(item => item.id === id);
  if (!device?.collectionId || device.collectionId !== state.selectedCollectionId || !canEditKind('device')) return clearLocator();
  locateEditorDevice({ ...device, kind: 'device', sourceId: id }, { member: true });
}

export function projectCollectionCanvas() {
  if (!picker) return;
  const rect = wrap.getBoundingClientRect();
  if (picker.box && state.viewMode !== 'plan') setCollectionBoxMode(false);
  const blocked = [];
  for (const el of document.querySelectorAll('#editor-topbar, #edit-toolbar, #panel-dock, #editor-library, #collection-pick-bar, #view-switcher')) {
    const b = el.getBoundingClientRect();
    if (b.width && b.height && getComputedStyle(el).visibility !== 'hidden') {
      blocked.push({ left: b.left - rect.left, top: b.top - rect.top, right: b.right - rect.left, bottom: b.bottom - rect.top });
    }
  }
  for (const pin of picker.pins.values()) {
    const center = deviceOverlayGeometry(pin.record, rect)?.center;
    const { button } = pin;
    if (button.hidden !== !center) button.hidden = !center;
    if (!center) { pin.point = null; continue; }
    const point = nearestLabel(center, pinSize, rect, blocked, 150, 2, 1.1) || center;
    blocked.push(labelBox(point, pinSize));
    const dx = center.x - point.x, dy = center.y - point.y;
    button.style.translate = `${point.x}px ${point.y}px`;
    button.firstChild.style.width = Math.hypot(dx, dy) + 'px';
    button.firstChild.style.rotate = Math.atan2(dy, dx) + 'rad';
    pin.point = point;
  }
}
