import * as THREE from 'three';
import { canvas, camera, orbit, requestRender, entities } from '../../renderer/scene/scene.js';
import { state } from '../../core/state/state.js';
import { areaCenter, hasBoundary } from '../../domain/areas/areas.js';
import { syncWorkspaceLayout } from '../../ui/workspace-ui.js';
import { interruptViewTransition } from '../../renderer/camera/view.js';

// Keep projection in canvas coordinates: panels cover the canvas, not resize it.
export function visibleEditingRect() {
  const rect = canvas.getBoundingClientRect();
  const viewport = window.visualViewport;
  const left = Math.max(rect.left, viewport?.offsetLeft || 0);
  const top = Math.max(rect.top, viewport?.offsetTop || 0);
  const right = Math.min(rect.right, (viewport?.offsetLeft || 0) + (viewport?.width || innerWidth));
  const bottom = Math.min(rect.bottom, (viewport?.offsetTop || 0) + (viewport?.height || innerHeight));
  let regions = [{ left, top, right, bottom }];
  for (const el of document.querySelectorAll('#editor-topbar, #editor-floor-shortcuts, #edit-toolbar, #editor-library, #floor-rail, #view-switcher, #mode-tabs, #panel-dock, .top-bar, .title-bar')) {
    if (!el.getClientRects().length || getComputedStyle(el).visibility === 'hidden' || el.closest('details:not([open])')) continue;
    const b = el.getBoundingClientRect();
    regions = regions.flatMap(a => {
      const x1 = Math.max(a.left, b.left - 8), x2 = Math.min(a.right, b.right + 8);
      const y1 = Math.max(a.top, b.top - 8), y2 = Math.min(a.bottom, b.bottom + 8);
      if (x1 >= x2 || y1 >= y2) return [a];
      return [
        { ...a, right: x1 }, { ...a, left: x2 },
        { ...a, bottom: y1 }, { ...a, top: y2 },
      ].filter(r => r.right - r.left >= 44 && r.bottom - r.top >= 44);
    });
    // Discard contained rectangles to bound the small UI obstacle search.
    regions = regions.filter((a, i) => !regions.some((b, j) => j !== i &&
      b.left <= a.left && b.right >= a.right && b.top <= a.top && b.bottom >= a.bottom &&
      (j < i || b.left < a.left || b.right > a.right || b.top < a.top || b.bottom > a.bottom)));
  }
  regions.sort((a, b) => (b.right - b.left) * (b.bottom - b.top) - (a.right - a.left) * (a.bottom - a.top));
  return regions[0] || null;
}

// Pieces that are not safe to stack on: floor coverings and tall wall-mounted
// units whose "top" is far above any usable surface.
const noStack = new Set(['curtain', 'rollerBlind', 'wallCabinet', 'ceilingLight', 'ceilingFan', 'ceilingAC']);
const stackMinTop = .12;
const stackMaxTop = 1.45;
const stackRay = new THREE.Raycaster();
const stackPointer = new THREE.Vector2();
const stackBox = new THREE.Box3();

// A ray through the pointer that stops on existing furniture and returns the
// top of that piece, so a new object can be dropped onto a desk or cabinet
// instead of vanishing into the floor underneath it.
export function furnitureSurfaceAt(clientX, clientY, { ignoreId } = {}) {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height || clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) return null;
  const roots = [];
  for (const [, obj] of entities) {
    const u = obj?.userData;
    if (u?.kind !== 'furniture' || !obj.visible || u.modelHidden || noStack.has(u.type) || u.id === ignoreId) continue;
    roots.push(obj);
  }
  if (!roots.length) return null;
  camera.updateMatrixWorld();
  stackPointer.set((clientX - rect.left) / rect.width * 2 - 1, 1 - (clientY - rect.top) / rect.height * 2);
  stackRay.setFromCamera(stackPointer, camera);
  for (const hit of stackRay.intersectObjects(roots, true)) {
    let node = hit.object;
    while (node && node.userData?.kind !== 'furniture') node = node.parent;
    if (!node) continue;
    stackBox.setFromObject(node);
    const top = stackBox.max.y;
    if (!Number.isFinite(top) || top < stackMinTop || top > stackMaxTop) continue;
    const snap = value => state.snapEnabled ? Math.round(value * 10) / 10 : value;
    return { x: snap(hit.point.x), y: Math.round(top * 1000) / 1000, z: snap(hit.point.z), stackedOn: node.userData.id };
  }
  return null;
}

export function pointPlacement(clientX, clientY, { height = 0, offset = 0 } = {}) {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height || clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) return null;
  const ray = new THREE.Raycaster();
  camera.updateMatrixWorld();
  ray.setFromCamera(new THREE.Vector2((clientX - rect.left) / rect.width * 2 - 1, 1 - (clientY - rect.top) / rect.height * 2), camera);
  const point = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -(height + offset)), new THREE.Vector3());
  if (!point || ![point.x, point.z].every(Number.isFinite)) return null;
  const projected = point.clone().project(camera);
  if (projected.z < -1 || projected.z > 1) return null;
  const snap = value => state.snapEnabled ? Math.round(value * 10) / 10 : value;
  return { x: snap(point.x), y: height, z: snap(point.z) };
}

export async function centerPlacement(options = {}) {
  interruptViewTransition();
  syncWorkspaceLayout();
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const rect = visibleEditingRect();
  if (!rect) return null;
  const x = (rect.left + rect.right) / 2, y = (rect.top + rect.bottom) / 2;
  const hit = document.elementFromPoint(x, y);
  // Labels may occupy the center; creating here must never implicitly merge.
  if (hit !== canvas && !hit?.closest('#labels, #device-placeholders, #selection-actions, #gizmo-bubble, #selection-frame')) return null;
  // Free-standing pieces prefer a furniture top under the view center.
  if (!options.height) {
    const surface = furnitureSurfaceAt(x, y);
    if (surface) return surface;
  }
  return pointPlacement(x, y, options);
}

let lastSpace = '';
let visibilityFrame = 0;
export function keepSelectionVisible() {
  cancelAnimationFrame(visibilityFrame);
  visibilityFrame = requestAnimationFrame(() => {
    const space = visibleEditingRect();
    const key = JSON.stringify([space, state.activeFloorId, state.selected?.userData.id, state.selectedDeviceId, state.selectedCollectionId, state.selectedZoneId]);
    if (key === lastSpace) return;
    lastSpace = key;
    if (!space || !state.editMode || state.showAllFloors || state.currentTool !== 'select' || state.transformDragging || document.body.classList.contains('device-dragging') || document.body.classList.contains('editor-library-open')) return;
    let world;
    if (state.selected?.userData.modelHidden) world = new THREE.Vector3(state.selected.position.x, .04, state.selected.position.z);
    else if (state.selected) world = new THREE.Box3().setFromObject(state.selected).getCenter(new THREE.Vector3());
    else {
      const anchor = state.devices.find(item => item.id === state.selectedDeviceId)
        || state.deviceCollections.find(item => item.id === state.selectedCollectionId);
      if (anchor) world = new THREE.Vector3(anchor.x, state.selectedDeviceId && !anchor.modelId ? .04 : (anchor.y || 0) + .15, anchor.z);
      else {
        const zone = state.zones.find(item => item.id === state.selectedZoneId && hasBoundary(item));
        if (zone) {
          const { x, z } = areaCenter(zone.points);
          world = new THREE.Vector3(x, .04, z);
        }
      }
    }
    if (!world) return;
    const rect = canvas.getBoundingClientRect(), projected = world.clone().project(camera);
    if (!Number.isFinite(projected.x) || projected.z < -1 || projected.z > 1) return;
    const x = rect.left + (projected.x + 1) * rect.width / 2, y = rect.top + (1 - projected.y) * rect.height / 2;
    const viewport = window.visualViewport;
    const left = viewport?.offsetLeft || 0, top = viewport?.offsetTop || 0;
    const right = left + (viewport?.width || innerWidth), bottom = top + (viewport?.height || innerHeight);
    // A panel can split the free canvas into several regions. Keep a visible
    // selection where it is, even if it is outside the largest placement area.
    const exposed = [[0, 0], [-24, -24], [24, -24], [-24, 24], [24, 24]].every(([dx, dy]) => {
      if (x + dx < left || x + dx > right || y + dy < top || y + dy > bottom) return false;
      const hit = document.elementFromPoint(x + dx, y + dy);
      return hit === canvas || !!hit?.closest('#labels, #device-placeholders, #selection-frame');
    });
    if (exposed) return;
    const targetX = THREE.MathUtils.clamp(x, space.left + 32, space.right - 32);
    let targetY = THREE.MathUtils.clamp(y, space.top + 32, space.bottom - 32);
    for (const control of document.querySelectorAll('#selection-actions, #gizmo-bubble, #drawing-actions')) {
      if (!control.getClientRects().length || getComputedStyle(control).visibility === 'hidden') continue;
      const box = control.getBoundingClientRect();
      if (targetX + 24 <= box.left || targetX - 24 >= box.right || targetY + 24 <= box.top || targetY - 24 >= box.bottom) continue;
      const positions = [box.top - 32, box.bottom + 32].filter(value => value >= space.top + 32 && value <= space.bottom - 32);
      positions.sort((a, b) => Math.abs(a - y) - Math.abs(b - y));
      if (positions.length) targetY = positions[0];
    }
    if (Math.hypot(targetX - x, targetY - y) < 1) return;
    interruptViewTransition();
    // Uncover the selection without moving the house's orbit axis in world space.
    if (camera.isPerspectiveCamera) {
      orbit.shiftProjection(targetX - x, targetY - y);
      return;
    }
    const target = new THREE.Vector3((targetX - rect.left) / rect.width * 2 - 1, 1 - (targetY - rect.top) / rect.height * 2, projected.z).unproject(camera);
    const delta = world.sub(target);
    camera.position.add(delta); orbit.target.add(delta); camera.updateMatrixWorld(); orbit.update();
    requestRender();
  });
}
