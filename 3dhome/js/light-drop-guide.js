import { Vector3 } from 'three';
import { state } from './state.js';
import { camera, wrap } from './scene.js';
import { canEditKind, isCanvasItemVisible } from './canvas-layers.js';
import { isFloorSceneReady } from './floors.js';
import { deviceLabelAnchor } from './device-models.js';
import { getDeviceDragPreview } from './device-drag.js';
import { LABEL_GROUND } from './label-placement.js';

const top = new Vector3(), foot = new Vector3();
let guide;

function clearGuide() {
  guide?.remove();
  guide = null;
}

// A hidden label (or a member of a folded collection) has no live label item,
// but selecting the device still needs an accurate plumb line.
function hiddenAnchor(device) {
  const anchor = deviceLabelAnchor(device);
  const position = getDeviceDragPreview({ kind: 'device', id: device.id }) || anchor;
  return { x: position.x, z: position.z, y: anchor.y };
}

export function projectLightDropGuide(items, width, height) {
  const id = state.selectedDeviceId;
  if (!id || !state.editMode || state.viewMode !== '3d' || !isFloorSceneReady() || !canEditKind('device')
      || document.body.classList.contains('collection-picking')) return clearGuide();
  const device = state.devices.find(item => item.id === id);
  if (device?.type !== 'light' || !isCanvasItemVisible(device)
      || (state.expandedCollectionId && device.collectionId !== state.expandedCollectionId)) return clearGuide();

  // Continue from the solid leader's physical endpoint. Starting the dashed
  // guide at the ceiling would draw both strokes on top of one another.
  const anchor = items.find(item => item.id === id && item.kind === 'device')?.devicePoint || hiddenAnchor(device);
  top.set(anchor.x, anchor.y, anchor.z).project(camera);
  foot.set(anchor.x, LABEL_GROUND, anchor.z).project(camera);
  if (Math.abs(top.z) > 1 || Math.abs(foot.z) > 1) return clearGuide();
  const dx = (foot.x - top.x) * width / 2, dy = (top.y - foot.y) * height / 2;
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return clearGuide();

  if (!guide) {
    guide = document.createElement('span');
    guide.id = 'light-drop-guide';
    guide.setAttribute('aria-hidden', 'true');
    wrap.append(guide);
  }
  if (guide.dataset.id !== id) guide.dataset.id = id;
  guide.style.left = (1 + top.x) * width / 2 + 'px';
  guide.style.top = (1 - top.y) * height / 2 + 'px';
  guide.style.width = Math.hypot(dx, dy) + 'px';
  guide.style.transform = `rotate(${Math.atan2(dy, dx)}rad)`;
}
