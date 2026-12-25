import * as THREE from 'three';
import { state } from './state.js';
import { furnitureBaseType } from './defaults.js';
import { camera, orbit, canvas, requestRender } from './scene.js';
import { interruptViewTransition, setViewMode, captureFloorView, setTemporaryViewGuard } from './view.js';
import { hidePanel } from './utils.js';
import { setSelectionScan, clearSelectionScan } from './selection-scan.js';
import { syncWorkspaceLayout } from './workspace-ui.js';

let focus = null;
let selected = null;
let selectedMode = null;
let previousView = null;
const limitKeys = ['minDistance', 'maxDistance', 'minZoom', 'maxZoom', 'minPolarAngle', 'maxPolarAngle'];
const limits = () => Object.fromEntries(limitKeys.map(key => [key, orbit[key]]));
function showReturn(show) {
  orbit.setInspection(show);
  const button = document.getElementById('model-focus-return');
  if (button) button.hidden = !show;
}
function startTransition(data) {
  focus = { ...data, camera, floorId: state.activeFloorId, mode: state.viewMode, start: performance.now(),
    from: camera.position.clone(), targetFrom: orbit.target.clone(), zoomFrom: camera.zoom, rotationFrom: camera.quaternion.clone() };
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) tickModelFocus(focus.start + 600);
  requestRender();
}
export function cancelModelFocus() {
  if (focus?.returning && previousView) showReturn(true);
  focus = null;
}

export function returnFromModelFocus() {
  if (!previousView || previousView.floorId !== state.activeFloorId || state.editMode || state.showAllFloors) return;
  const saved = previousView;
  cancelModelFocus(); clearSelectionScan(); showReturn(false);
  hidePanel('furniture-control-panel');
  if (selected?.userData.kind === 'device') hidePanel('control-panel');
  setViewMode(saved.mode, { instant: true, fit: false, silent: true });
  selectedMode = state.viewMode;
  camera.up.copy(saved.up);
  Object.assign(orbit, saved.limits);
  startTransition({ target: saved.target, to: saved.position, zoom: saved.zoom, rotation: saved.rotation, returning: true });
}

export function selectPreviewModel(root, { focusCamera = false } = {}) {
  if (state.editMode || state.showAllFloors || !root?.userData.entityId) return;
  setSelectionScan(root);
  // Opening a control card is not a request to inspect the model up close.
  if (!focusCamera) return;
  if (selected === root && selectedMode === state.viewMode) return;
  selected = root;
  selectedMode = state.viewMode;
  interruptViewTransition();
  if (!previousView) {
    const saved = { floorId: state.activeFloorId, mode: state.viewMode,
      position: camera.position.clone(), target: orbit.target.clone(), zoom: camera.zoom,
      rotation: camera.quaternion.clone(), up: camera.up.clone(), limits: limits() };
    // Commit the overview before inspection. Floor navigation must never cache
    // the panel-offset model target or an intermediate focus/return frame.
    captureFloorView();
    if (state.viewMode === 'plan') {
      setViewMode('3d', { instant: true, fit: false, silent: true });
      captureFloorView();
    }
    previousView = saved;
  }
  if (state.viewMode === 'plan') setViewMode('3d', { instant: true, fit: false, silent: true });
  selectedMode = state.viewMode;
  showReturn(true);
  // Inspect from 45 degrees above. Normal navigation limits are restored by Return.
  orbit.minPolarAngle = Math.min(orbit.minPolarAngle, Math.PI / 4);
  orbit.maxPolarAngle = Math.PI / 2;
  root.updateWorldMatrix(true, true);
  const box = new THREE.Box3();
  root.traverseVisible(mesh => {
    if (!mesh.isMesh || mesh.userData.selectionScan || mesh.userData.pickProxy) return;
    mesh.geometry.computeBoundingBox();
    box.union(mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld));
  });
  if (box.isEmpty()) return;
  const center = box.getCenter(new THREE.Vector3());
  // Selection can open a panel in this same event, before the queued layout frame.
  syncWorkspaceLayout();
  const rect = canvas.getBoundingClientRect();
  const safe = { left: 70, right: rect.width - 16, top: Math.min(145, rect.height * 0.25), bottom: rect.height - 90 };
  const dock = document.getElementById('panel-dock');
  if (dock && !dock.hidden && !dock.classList.contains('device-card-open')) {
    const d = dock.getBoundingClientRect();
    if (d.width < rect.width * 0.65) safe.right = Math.min(safe.right, d.left - rect.left - 16);
    else safe.bottom = Math.min(safe.bottom, d.top - rect.top - 16);
  }
  const width = Math.max(100, safe.right - safe.left), height = Math.max(100, safe.bottom - safe.top);
  const type = furnitureBaseType(root.userData.type);
  const outward = new THREE.Vector3(...(['curtain', 'rollerBlind', 'wardrobe', 'sideboard'].includes(type) ? [1, 0, 0] : [0, 0, 1]))
    .applyQuaternion(root.getWorldQuaternion(new THREE.Quaternion())).setY(0);
  // Keep the model's front direction, with equal horizontal and vertical offsets.
  if (outward.lengthSq() < 1e-8) outward.set(0, 0, 1);
  outward.normalize().setY(1).normalize();
  const rotation = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(outward, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)));
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(rotation);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(rotation);
  const offsets = [];
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
    const p = new THREE.Vector3(x, y, z).sub(center);
    offsets.push({ x: p.dot(right), y: p.dot(up), z: p.dot(outward) });
  }
  let halfH, distance, zoom = camera.zoom;
  if (camera.isPerspectiveCamera) {
    const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / camera.zoom;
    distance = Math.max(0.8, ...offsets.flatMap(p => [p.z + Math.abs(p.x) / (tan * camera.aspect * width / rect.width * 0.8), p.z + Math.abs(p.y) / (tan * height / rect.height * 0.8)]));
    halfH = distance * tan;
    orbit.minDistance = Math.min(orbit.minDistance, 0.5);
    orbit.maxDistance = Math.max(orbit.maxDistance, distance + 1);
  } else {
    halfH = Math.max(0.3, ...offsets.flatMap(p => [Math.abs(p.y) / (height / rect.height * 0.8), Math.abs(p.x) / (width / rect.height * 0.8)]));
    zoom = (camera.top - camera.bottom) / (2 * halfH);
    orbit.maxZoom = Math.max(orbit.maxZoom, zoom);
    distance = camera.position.distanceTo(orbit.target);
  }
  const ndcX = (safe.left + width / 2) / rect.width * 2 - 1;
  const ndcY = 1 - (safe.top + height / 2) / rect.height * 2;
  const target = center.clone().addScaledVector(right, -ndcX * halfH * rect.width / rect.height).addScaledVector(up, -ndcY * halfH);
  const to = target.clone().addScaledVector(outward, distance);
  startTransition({ root, target, to, zoom, rotation });
}

export function tickModelFocus(now = performance.now()) {
  if (previousView && (state.editMode || state.showAllFloors || previousView.floorId !== state.activeFloorId || !selected?.parent || state.viewMode !== selectedMode)) {
    if (state.editMode && !state.showAllFloors && state.viewMode === selectedMode && state.activeFloorId === previousView.floorId) Object.assign(orbit, previousView.limits);
    previousView = null; selected = null; showReturn(false); clearSelectionScan(); cancelModelFocus();
  }
  if (!focus) return false;
  if (state.editMode || state.showAllFloors || state.activeFloorId !== focus.floorId || state.viewMode !== focus.mode || camera !== focus.camera || (focus.root && !focus.root.parent)) { cancelModelFocus(); return false; }
  const t = Math.min(1, (now - focus.start) / 600), e = t * t * (3 - 2 * t);
  orbit.target.lerpVectors(focus.targetFrom, focus.target, e);
  camera.quaternion.slerpQuaternions(focus.rotationFrom, focus.rotation, e);
  const distance = THREE.MathUtils.lerp(focus.from.distanceTo(focus.targetFrom), focus.to.distanceTo(focus.target), e);
  camera.position.copy(orbit.target).add(new THREE.Vector3(0, 0, distance).applyQuaternion(camera.quaternion));
  camera.zoom = THREE.MathUtils.lerp(focus.zoomFrom, focus.zoom, e);
  camera.updateProjectionMatrix();
  if (t === 1) {
    camera.position.copy(focus.to);
    if (focus.returning) { previousView = null; selected = null; }
    focus = null; orbit.update();
  }
  return true;
}

export function initModelFocus() {
  setTemporaryViewGuard(() => !!previousView);
  document.addEventListener('panel-hiding', ({ detail }) => {
    if (detail.id === 'control-panel' && !previousView) clearSelectionScan();
  });
  const button = document.createElement('button'); button.id = 'model-focus-return'; button.type = 'button';
  button.className = 'view-btn';
  button.textContent = '← 返回视角'; button.hidden = true;
  button.addEventListener('click', returnFromModelFocus);
  document.getElementById('view-switcher').prepend(button);
  const interrupt = event => { if (!event.target.closest?.('dialog[open]')) cancelModelFocus(); };
  window.addEventListener('pointerdown', interrupt, { capture: true });
  window.addEventListener('wheel', interrupt, { passive: true, capture: true });
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !document.querySelector('dialog[open]')) returnFromModelFocus();
  });
}
