import { state } from './state.js';
import { toast } from './utils.js';
import { entities, wrap } from './scene.js';
import { canEditKind, isCanvasItemVisible } from './canvas-layers.js';
import { isFloorSceneReady } from './floors.js';
import { deviceGlyph } from './device-glyphs.js';
import { deviceOverlayGeometry } from './plan-device-layout.js';

let locator;

export function clearLocator() {
  if (!locator) return;
  clearTimeout(locator.timer);
  locator.node.remove();
  locator = null;
}

// One transient frame for both the floor list and the collection inspector.
// A lookup never changes selection, expands a collection or moves the camera.
export function locateEditorDevice(record, { member = false } = {}) {
  clearLocator();
  if (!state.editMode || !isFloorSceneReady() || !isCanvasItemVisible(record)) return;
  const target = record.object || state.devices.find(item => item.id === record.sourceId);
  if (!target) return;
  const node = document.createElement('span');
  node.id = member ? 'collection-member-locator' : 'editor-device-locator';
  node.dataset.id = record.id;
  node.setAttribute('aria-hidden', 'true');
  // A model with its label hidden has no on-screen icon. Show one just for this flash.
  node.innerHTML = '<svg viewBox="0 0 24 24"><path/></svg>';
  node.querySelector('path').setAttribute('d', deviceGlyph(record));
  wrap.append(node);
  locator = { node, floor: state.activeFloorId, expanded: state.expandedCollectionId, id: CSS.escape(record.id),
    member, record, target, timer: setTimeout(clearLocator, 2000) };
  projectEditorDeviceLocator();
}

function visibleBounds(element) {
  if (!element || element.hidden || getComputedStyle(element).visibility === 'hidden') return;
  const box = (element.querySelector('.editor-label-face') || element).getBoundingClientRect();
  if (box.width && box.height) return box;
}

// Read the final HUD position, including collision avoidance and label motion
// between WebGL draws. The 48px hit target is larger than the visible icon.
export function projectEditorDeviceLocator() {
  if (!locator) return;
  const { node, floor, expanded, record, target, id, member } = locator;
  if (!state.editMode || floor !== state.activeFloorId || !isFloorSceneReady() || !isCanvasItemVisible(record)
      || (record.object ? entities.get(record.sourceId) !== target : !state.devices.includes(target))) return clearLocator();
  if (member && (!canEditKind('device') || state.expandedCollectionId !== expanded
      || state.selectedCollectionId !== target.collectionId)) return clearLocator();
  if (!member && document.getElementById('editor-floor-devices').hidden) return clearLocator();
  const rect = wrap.getBoundingClientRect();
  const selector = state.viewMode === 'plan' ? '#plan-device-names .plan-device-name'
    : `#labels .device-label[data-kind=${record.kind}]:not([data-closing])`;
  const label = visibleBounds(document.querySelector(`${selector}[data-id="${id}"]`));
  const marker = !label && visibleBounds(document.querySelector(`#device-placeholders .device-placeholder[data-id="${id}"]`));
  const box = label || marker;
  const center = box ? { x: box.left + box.width / 2 - rect.left, y: box.top + box.height / 2 - rect.top }
    : deviceOverlayGeometry(record, rect)?.center;
  if (!center || center.x < 0 || center.y < 0 || center.x > rect.width || center.y > rect.height) {
    if (!node.style.translate) toast('设备不在当前视野内，请平移或缩小画布', 'warn');
    return clearLocator();
  }
  node.classList.toggle('show-icon', !box);
  node.style.translate = `${center.x}px ${center.y}px`;
  node.style.width = (label ? label.width + 12 : 40) + 'px';
  node.style.height = (label ? label.height + 12 : 40) + 'px';
}
