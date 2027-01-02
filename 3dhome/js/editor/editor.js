import * as THREE from 'three';
import { state } from '../core/state/state.js';
import { applyDaylight } from '../renderer/lighting/daylight.js';
import { pickStackedFloor } from '../features/floors/floor-callouts.js';
import { assignDeviceArea, captureAreas, hasBoundary, validAreaBoundary, dragAreaBoundary, setBoundary } from '../domain/areas/areas.js';
import { pickZoneHandle, projectZoneHandles, highlightZoneHandle } from './drawing/zone-handles.js';
import { toast, $, normalizeAngleRad, editedAngleRad, showPanel, hidePanel, openExclusivePanel } from '../ui/utils.js';
import { WALL_H, DRAW_TOOLS } from '../core/constants.js';
import { canvas, camera, orbit, transform, raycaster, pointer, previewLine, wallsGroup, furnitureGroup, entities, scene, zonesGroup, requestRender } from '../renderer/scene/scene.js';
import { createFurniture, createDoor, createWindow, rebuildWallGeometry, rebuildAllWallOpenings, rebuildOpeningsFor, queueOpeningRebuild, reindexWall, syncOpeningMarkers, refreshOpeningMarker, wallEndpoints, computeBoundsFromWalls, buildFloors } from '../renderer/scene/entities.js';
import { findOpeningOnSegments, polygonArea, hypot2 } from '../domain/layout/draw-geom.js';
import { setViewMode, interruptViewTransition } from '../renderer/camera/view.js';
import { centerPlacement, pointPlacement, furnitureSurfaceAt } from './placement/placement-space.js';
import { pushUndo, performUndo as undoEdit, performRedo as redoEdit, clearUndo } from '../core/history/undo.js';
import { FURNITURE_DEVICE_DOMAINS as furnitureDomains } from '../domain/furniture/defaults.js';
import { refreshAreas, syncAreaList, syncZoneFields, rebuildDeviceEditMarkers, getZone, openZonePanel, closeZonePanel, setPreviewCollection } from '../ui/labels/overlays.js';
import { captureCurrentFloorData, scheduleAutoSave, silentSave, interruptFloorTransition, isFloorSceneReady } from '../features/floors/floors.js';
import { createFloorTransaction, createEntityTransaction } from '../core/history/edit-history.js';
import { previewLayerId } from '../domain/devices/device-organization.js';
import { getDeviceModel, modelToDevice, constrainDeviceModel } from '../devices/device-models.js';
import { closeCollectionPanel } from './collections/collection-panel.js';
import { startCollectionSelection } from './collections/device-collection-create.js';
import { entityCanvasLayer, canEditKind, freezeGroup, kindEditHint } from './canvas-layers.js';
import { canSelectEditorEntity, isDeviceLayer } from './editor-layers.js';
import { rebuildZoneMeshes } from '../renderer/scene/zones.js';
import { animatedFurniture, setCurtainOpenness, buildFurnitureParts } from '../furniture/furniture.js';
import { createFurniturePlacementPreview } from './placement/furniture-placement-preview.js';
import { snapFurniture } from './snapping/furniture-snap.js';
import { furnitureMount, limitMountedScale } from '../domain/furniture/furniture-mount.js';
import { describeFront } from '../domain/furniture/furniture-facing.js';
import { planFacingEdit } from './transform/furniture-facing-edit.js';
import { initFurnitureCatalog } from '../furniture/furniture-catalog.js';
import { installAnchoredTransform } from './transform/anchored-transform.js';
import { createSelectionFrame, forwardSelectionPress } from './selection/selection-frame.js';
import { captureSelectionResize, applySelectionResize } from './transform/selection-resize.js';
import { refreshDeviceViews } from '../core/state/device-state.js';
import { hideDeviceCatalog, showDeviceCatalog } from '../devices/device-catalog.js';
import { planWallMove, applyWallMove, entitySnapshot, transformSnapshot, transformsDiffer } from './transform/wall-move.js';
import { findNearestWallAtScreen, magnetRadius, furnitureTargets, collectWallSegments, setPointerFromEvent, hitFloorRaw, hitFloor, applyFurnitureWallSnap, openingWidthOf } from './snapping/editor-snap.js';
import { createDeviceFromTemplate } from './placement/device-placement.js';
import { createEntityInspector } from './inspector/entity-inspector.js';
import { createDrawingTools } from './drawing/drawing-tools.js';
import { createSelectionCommands } from './selection/selection-commands.js';
import { installEditorHistory } from './editor-history.js';

// open device panel hook
let openDevicePanel = () => {};
export function setOpenDevicePanel(fn) {
  openDevicePanel = fn;
}
let openFurniturePanel = () => {};
let syncFurnitureBinding = () => {};
export function registerFurnitureControlHooks(hooks) {
  openFurniturePanel = hooks.open;
  syncFurnitureBinding = hooks.syncBinding;
}
let furniturePointer = null;
let previewFurnitureSelected = () => {};
export function setPreviewFurnitureSelectionHook(fn) { previewFurnitureSelected = fn; }
const anchoredTransform = installAnchoredTransform(transform, {
  snapEnabled: () => false,
  wallChanged: rebuildWallGeometry,
});

let zoneDrag = null;
let pointerDownInfo = null;
let lastZoneClickId = null;
let lastZoneClickAt = 0;
let lastZoneClickPoint = { x: 0, y: 0 };
let rightDownInfo = null;

const canvasTouches = new Set();
let touchNavigation = false;

let furnitureAddPending = false;
let toolRevision = 0;
let selectionFrame = null;

// Roll back only the active transform, never the addition that preceded it.
export function cancelEditorGesture() {
  drawing.drawPointer = null;
  zoneDrag = null;
  highlightZoneHandle(null);
  const before = entityDragBefore;
  entityDragBefore = null;
  selectionFrame?.cancel();
  anchoredTransform.cancel();
  if (before && state.selected?.userData.id === before.id) {
    const obj = state.selected;
    obj.position.set(before.x, before.y, before.z);
    obj.rotation.y = before.rotY;
    obj.scale.set(before.scale.x, before.scale.y, before.scale.z);
    for (const key of ['length', 'width', 'height', 'thickness', 'sillHeight', 'wallId']) {
      if (before[key] !== undefined) obj.userData[key] = before[key];
    }
    synchronizeEditedEntity(obj);
    syncEditPanelNumbers();
  }
  clearBubbleHold();
  if (pointerDownInfo?.stroke) setOriginMarker(drawing.wallChainOrigin || state.rectDrawStart);
  endWallTouch(pointerDownInfo);
  pointerDownInfo = null;
  furniturePointer = null;
  rightDownInfo = null;
  holdGizmoUntilPointerUp = false;
  xformDragStart = null;
  openingWallId = null;
  transform.dragging = false;
  document.body.classList.remove('ground-dragging', 'camera-panning');
  setOpeningPreview(null);
  setDrawMeasure(false);
  previewLine.visible = false;
  restoreOrbit();
  attachGizmoIfNeeded();
  requestRender();
}

export function performUndo() {
  if (!isFloorSceneReady()) return;
  if (!drawingDraft()) return undoEdit();
  if (state.currentTool === 'rect') {
    state.rectDrawStart = null;
    previewLine.visible = false;
    setOriginMarker(null);
    setDrawMeasure(false);
    syncDrawingActions();
    requestRender();
  } else $('drawing-actions').querySelector('[data-draw-action=back]').click();
}
export function performRedo() {
  if (isFloorSceneReady() && !drawingDraft()) redoEdit();
}

function addFurnitureAtPoint(type, hit, options, dropped = false) {
  if (!hit || !state.editMode || !isFloorSceneReady()) return null;
  if (!canEditKind('furniture')) { toast(kindEditHint('furniture'), 'warn'); return null; }
  const f = createFurniture(type, hit.x, hit.z, 0, Number.isFinite(hit.y) && hit.y > 0.001 ? { ...options, y: hit.y } : options);
  if (dropped && state.snapEnabled) {
    const contact = snapFurniture(hit.x, hit.z, furnitureTargets(f), magnetRadius());
    if (contact) f.position.set(contact.x, f.position.y, contact.z);
  }
  pushUndo({ type: 'addEntities', ids: [f.userData.id] });
  setTool('select');
  state.gizmoMode = 'translate';
  selectEntity(f, { properties: false });
  document.dispatchEvent(new Event('editor-object-placed'));
  scheduleAutoSave();
  toast(`已添加：${f.userData.name} · 拖动调整位置`);
  return f;
}

export async function addFurnitureAtCenter(type, options) {
  if (furnitureAddPending || !state.editMode || state.showAllFloors) return null;
  if (!isFloorSceneReady()) { toast('楼层切换中，请稍后添加', 'warn'); return null; }
  if (!canEditKind('furniture')) { toast(kindEditHint('furniture'), 'warn'); return null; }
  furnitureAddPending = true;
  const floorId = state.activeFloorId;
  const revision = toolRevision;
  try {
    const mount = furnitureMount(type, state.floorHeight, options?.scale?.y, options?.y);
    const hit = await centerPlacement({ height: mount?.y ?? 0 });
    if (floorId !== state.activeFloorId || revision !== toolRevision || !state.editMode) return null;
    if (!hit) { toast('无法定位地面，请调整视角后重试', 'warn'); return null; }
    return addFurnitureAtPoint(type, hit, options);
  } finally { furnitureAddPending = false; }
}

const furniturePlacementPreview = createFurniturePlacementPreview({
  buildParts: buildFurnitureParts, parent: scene, requestRender,
});
let furniturePlacementPointer = null;

function hideFurniturePlacementPreview({ clear = false } = {}) {
  furniturePlacementPointer = null;
  if (clear) furniturePlacementPreview.clear();
  else furniturePlacementPreview.hide();
}

function updateFurniturePlacementPreview(e = furniturePlacementPointer) {
  if (!e || !state.editMode || state.showAllFloors || state.currentTool !== 'furniture' || !state.pendingFurnitureType
      || state.transformDragging || e.buttons || document.elementFromPoint(e.clientX, e.clientY) !== canvas) {
    hideFurniturePlacementPreview();
    return;
  }
  furniturePlacementPointer = { clientX: e.clientX, clientY: e.clientY, buttons: 0 };
  // Use precisely the same plane intersection and grid rounding as click-to-place.
  const mount = furnitureMount(state.pendingFurnitureType, state.floorHeight);
  const hit = mount
    ? pointPlacement(e.clientX, e.clientY, { height: mount.y })
    : (furnitureSurfaceAt(e.clientX, e.clientY) || hitFloor(e));
  furniturePlacementPreview.show(state.pendingFurnitureType, hit);
}

let entityDragBefore = null;

function finishEntityEdit(obj, before, { refresh = true, resize } = {}) {
  if (!obj || !before) return false;
  const kind = obj.userData?.kind;
  if (kind === 'device') {
    const after = modelToDevice(obj);
    if (!after || !transformsDiffer({ x: before.x, y: before.y, z: before.z, rotY: before.rotY,
      sx: before.scale.x, sy: before.scale.y, sz: before.scale.z }, transformSnapshot(obj))) return false;
    assignDeviceArea(after, state.zones);
    pushUndo({ type: 'deviceOrganization', label: '调整设备', value: before.deviceOrganization });
    refreshDeviceViews({ rebuildLabels: true, save: true });
    if (refresh) openDevicePanel(after.id, { refreshOnly: true });
    return true;
  }
  if (kind === "door" || kind === "window") constrainOpeningToWall(obj);
  let previous;
  if (kind==='wall' && transformsDiffer(before, transformSnapshot(obj))) {
    const plan=planWallMove(obj,before);
    if (typeof plan==='string') {
      obj.position.set(before.x, before.y, before.z);
      obj.rotation.y = before.rotY;
      obj.userData.length = obj.userData._baseLength = before.length;
      synchronizeEditedEntity(obj);
      syncEditPanelNumbers();
      toast(plan, 'warn');
      return false;
    }
    previous=plan.previous;
    applyWallMove(plan);
    if (resize?.contact?.interior) {
      const end = wallEndpoints(obj), i = resize.contact.sign > 0 ? 2 : 1;
      if (maybeSplitWallsAt(end['x' + i], end['z' + i], obj.userData.id, resize.contact.wallId)) {
        previous = resize.floorBefore;
      }
    }
  }
  const action = previous ? createFloorTransaction(previous,captureCurrentFloorData(),'联动墙体端点')
    : createEntityTransaction(before, entitySnapshot(obj));
  if (!action) return false;
  synchronizeEditedEntity(obj);
  pushUndo(action);
  scheduleAutoSave();
  if (refresh && state.selected === obj) refreshEditPanel();
  else syncEditPanelNumbers();
  requestRender();
  return true;
}

function synchronizeEditedEntity(obj) {
  const kind = obj.userData?.kind;
  if (kind === 'device') { constrainDeviceModel(obj); modelToDevice(obj); }
  if (kind === "wall") {
    rebuildWallGeometry(obj);
    reindexWall(obj);
    rebuildOpeningsFor(obj);
    const bounds = computeBoundsFromWalls();
    if (bounds) { state.floorBounds = bounds; buildFloors(bounds); }
  } else if (kind === "door" || kind === "window") {
    refreshOpeningMarker(obj);
    rebuildAllWallOpenings();
  } else if (furnitureDomains[obj.userData?.type]?.[0] === "cover") {
    setCurtainOpenness(obj, obj.userData.openness || 0);
  }
  if (kind === 'furniture' && furnitureDomains[obj.userData.type]) syncFurnitureBinding(obj);
  if (kind === 'furniture') obj.visible = !obj.userData.modelHidden;
  obj.updateMatrixWorld(true);
}

export function editEntity(obj, apply, options) {
  if (!state.editMode || state.showAllFloors || !obj?.userData?.id) return false;
  if (!canEditKind(obj.userData.kind)) return false;
  if (selectionFrame?.active) cancelEditorGesture();
  const before = entitySnapshot(obj);
  apply(obj);
  return finishEntityEdit(obj, before, options);
}

export function rotateSelectedQuarterTurn(obj = state.selected) {
  if (!['furniture', 'device'].includes(obj?.userData?.kind)) return false;
  const changed = editEntity(obj, (target) => { target.rotation.y = normalizeAngleRad(target.rotation.y + Math.PI / 2); });
  if (changed) toast("已旋转 90°");
  return changed;
}

function adjustSelectedFacing(flip) {
  const obj = state.selected;
  if (obj?.userData.kind !== 'furniture' || !canEditKind('furniture')) return;
  if (selectionFrame?.active) cancelEditorGesture();
  const plan = planFacingEdit(obj, entities.values(), wallEndpoints, flip);
  if (!plan?.apply) return toast(plan?.warning || '没有明确的调整依据，已保留原朝向');
  if (editEntity(obj, plan.apply)) {
    toast(plan.warning || (flip ? '已翻转 180°' : '已校正家具朝向'), plan.warning ? 'warn' : 'success');
  }
}

function showFurnitureFacing() {
  const label = $('ep-facing'), obj = state.selected;
  if (label && obj?.userData.kind === 'furniture') {
    label.textContent = '按平面图：' + describeFront({ type: obj.userData.type, rotation: -THREE.MathUtils.radToDeg(obj.rotation.y) });
  }
}

function restoreEntity(s) {
  if (!s) return null;
  if (s.kind === "furniture") return createFurniture(s.type, s.x, s.z, s.rotY || 0, s);
  if (s.kind === "door") return createDoor(s.x, s.z, s.rotY || 0, s);
  if (s.kind === "window") return createWindow(s.x, s.z, s.rotY || 0, s);
  return null;
}

function removeEntity(id) {
  const obj = entities.get(id);
  if (!obj) return null;
  const snap = entitySnapshot(obj);
  obj.parent?.remove(obj);
  entities.delete(id);
  animatedFurniture.delete(obj);
  if (snap?.kind === "door" || snap?.kind === "window") rebuildAllWallOpenings();
  return snap;
}

function isDrawTool(tool = state.currentTool) {
  return DRAW_TOOLS.includes(tool);
}

/** Plan-view assist using screen pixels — robust when zoom/fit varies. */

export function setEntityHighlight(obj, on) {
  if (!obj) return;
  obj.traverse((c) => {
    if (!c.isMesh || !c.material) return;
    if (on) {
      if (c.userData._matBackup) return;
      c.userData._matBackup = c.material;
      const cloned = c.material.clone();
      if (cloned.emissive) {
        cloned.emissive.setHex(0xf5c518);
        cloned.emissiveIntensity = Math.max(cloned.emissiveIntensity || 0, 0.28);
      }
      if (cloned.transparent && cloned.opacity != null) {
        cloned.opacity = Math.min(1, (cloned.opacity || 0.22) + 0.18);
      }
      c.material = cloned;
    } else if (c.userData._matBackup) {
      const hi = c.material;
      c.material = c.userData._matBackup;
      delete c.userData._matBackup;
      if (hi !== c.material) hi.dispose?.();
    }
  });
}

const GIZMO_HINTS = {
  translate: "拖动选中框内部移动 · 拖动四周控制点缩放",
  rotate: "左右拖动选中框旋转 · 切回「移动」可移动和缩放",
  scale: "拖动四角等比缩放 · 拖动边点单向拉伸",
};

let holdGizmoUntilPointerUp = false;
let xformDragStart = null;
let openingWallId = null;
/** @type {null | { mode: string, pointerId: number, timer: number, dragged: boolean, grabDX: number, grabDZ: number, grabDY?: number, wallPlane?: THREE.Plane, startClientX: number, startClientY: number }} */
let bubbleHold = null;

function restoreOrbit() {
  orbit.enabled = true;
  state.transformDragging = false;
}

function gizmoHintText() {
  return GIZMO_HINTS[state.gizmoMode] || "";
}

export function setSnapEnabled(on, { toastMsg = false } = {}) {
  state.snapEnabled = !!on;
  syncDrawingActions();
  if (drawing.drawPointer) updateDrawingPreview(drawing.drawPointer);
  requestRender();
  if (toastMsg) toast(state.snapEnabled ? "自动吸附：开" : "自动吸附：关");
}

function applyLiveTransformConstraints() {
  const obj = state.selected;
  if (!obj) return;
  const mode = anchoredTransform.mode || bubbleHold?.mode || transform.mode;
  if (mode === 'anchored-scale') return;
  if (mode === 'rotate' && xformDragStart) obj.rotation.y = editedAngleRad(xformDragStart.rotY, obj.rotation.y);
  // Object transforms are free of the drawing grid, angle steps and axis locks.
  // Keep physical constraints such as openings staying attached to their wall.
  const kind = obj.userData?.kind;
  if (kind === 'door' || kind === 'window') {
    if (mode === 'scale') obj.scale.set(1, 1, 1);
    constrainOpeningToWall(obj);
    if (mode === 'translate') queueOpeningRebuild();
  }
  if (obj.userData?.kind === 'device') { constrainDeviceModel(obj); modelToDevice(obj); }
  else if (kind === 'furniture') {
    if (mode === 'scale') limitMountedScale(obj, state.floorHeight, true);
  } else obj.position.y = 0;
}

function attachGizmoIfNeeded() {
  // The dashed selection frame owns resizing. Never attach the legacy axis helper,
  // including after property edits, tool changes, or a canceled gesture.
  transform.detach();
  transform.axis = null;
  transform.visible = false;
  transform.enabled = false;
  transform.setTranslationSnap(null);
  transform.setRotationSnap(null);
  transform.setScaleSnap(null);
  requestRender();
}

export function setGizmoMode(mode, { toggle = true } = {}) {
  if (selectionFrame?.active || bubbleHold || state.transformDragging) cancelEditorGesture();
  if (mode && !state.selected) {
    toast("请先点击模型");
    return;
  }
  const previousMode = state.gizmoMode;
  if (!mode) state.gizmoMode = null;
  else if (toggle && state.gizmoMode === mode) state.gizmoMode = null;
  else state.gizmoMode = mode;

  if (state.gizmoMode && state.currentTool !== "select") setTool("select");
  const kind = state.selected?.userData?.kind;
  if ((kind === "door" || kind === "window") && state.gizmoMode === "rotate") {
    state.gizmoMode = "translate";
  }
  attachGizmoIfNeeded();
  // Update pointer targets before a press can land on the previous mode's handles.
  if (previousMode !== state.gizmoMode) selectionFrame?.update();
  if ($("hint")) {
    $("hint").textContent = state.gizmoMode
      ? gizmoHintText()
      : "先点选模型，再拖动选中框内部 · 框外拖动调整视角";
  }
}

export function projectGizmoBubble() {
  selectionFrame?.update();
  projectZoneHandles(editableZone(), zoneDrag);
  syncDrawingActions();
  // Copy the just-rendered WebGL frame before its drawing buffer is discarded.
  const touch = pointerDownInfo?.wallTouch;
  if (touch?.dirty) {
    touch.dirty = false;
    const lens = $('wall-start-lens'), image = lens.querySelector('canvas');
    const p = new THREE.Vector3(touch.point.x, 0, touch.point.z).project(camera);
    const w = 72 * canvas.width / canvas.clientWidth, h = 36 * canvas.height / canvas.clientHeight;
    const ctx = image.getContext('2d');
    ctx.clearRect(0, 0, image.width, image.height);
    ctx.drawImage(canvas, (1 + p.x) * canvas.width / 2 - w / 2, (1 - p.y) * canvas.height / 2 - h / 2,
      w, h, 0, 0, image.width, image.height);
  }
}

function clearBubbleHold() {
  if (bubbleHold?.timer) clearTimeout(bubbleHold.timer);
  if (bubbleHold?.targets) setDrawMeasure(false);
  bubbleHold = null;
}

function armEntityDrag(event, mode = 'translate') {
  if (state.currentTool !== 'select') return;
  bubbleHold = {
    mode, pointerId: event.pointerId, timer: 0, dragged: false,
    startClientX: event.clientX, startClientY: event.clientY, grabDX: 0, grabDZ: 0,
  };
  holdGizmoUntilPointerUp = true;
  orbit.enabled = false;
}

function hitDragPlane(event, object = state.selected, wallPlane = null) {
  const mounted = object?.userData.kind === 'furniture' && furnitureMount(object.userData.type);
  if (!wallPlane && object?.userData.kind !== 'device' && !mounted) return hitFloorRaw(event);
  setPointerFromEvent(event); raycaster.setFromCamera(pointer, camera);
  const plane = wallPlane || new THREE.Plane(new THREE.Vector3(0, 1, 0), -object.position.y);
  // Near-parallel rays would send the window to an end of the wall.
  if (wallPlane && Math.abs(raycaster.ray.direction.dot(plane.normal)) < .02) return null;
  return raycaster.ray.intersectPlane(plane, new THREE.Vector3());
}
function beginGroundDrag(mode, e) {
  if (!state.selected) return false;
  const k = state.selected.userData.kind;
  let wallPlane;
  if (k === 'window' && mode === 'translate' && state.viewMode === '3d') {
    const wall = entities.get(state.selected.userData.wallId) || state.selected;
    const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(wall.quaternion);
    wallPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, wall.position);
  }
  // Preserve the original grab point even if the first move crosses the drag threshold.
  const start = mode === 'translate' && bubbleHold ? { clientX: bubbleHold.startClientX, clientY: bubbleHold.startClientY } : e;
  const hit = hitDragPlane(start, state.selected, wallPlane);
  if (mode === "translate" && !hit) return false;
  holdGizmoUntilPointerUp = true;
  state.gizmoMode = mode;
  transform.detach();
  transform.visible = false;
  transform.enabled = false;
  state.transformDragging = true;
  orbit.enabled = false;
  xformDragStart = transformSnapshot(state.selected);
  entityDragBefore = entitySnapshot(state.selected);
  if (k === "door" || k === "window") {
    openingWallId = state.selected.userData.wallId || null;
    constrainOpeningToWall(state.selected);
    openingWallId = state.selected.userData.wallId || openingWallId;
  }
  if (k === "wall" && mode === "scale") {
    state.selected.userData._baseLength = state.selected.userData.length;
  }
  bubbleHold = {
    mode, pointerId: e.pointerId, timer: 0, dragged: true,
    grabDX: hit ? state.selected.position.x - hit.x : 0,
    grabDZ: hit ? state.selected.position.z - hit.z : 0,
    startClientX: start.clientX, startClientY: start.clientY,
    wallPlane, grabDY: wallPlane ? state.selected.userData.sillHeight - hit.y : 0,
    targets: k === 'furniture' && mode === 'translate' ? furnitureTargets(state.selected) : null,
  };
  document.body.classList.add("ground-dragging");
  requestRender();
  return true;
}

function applyGroundDrag(e) {
  const obj = state.selected;
  if (!obj || !bubbleHold?.dragged) return;
  if (bubbleHold.mode === "translate") {
    const hit = hitDragPlane(e, obj, bubbleHold.wallPlane);
    if (!hit) return;
    obj.position.x = hit.x + bubbleHold.grabDX;
    obj.position.z = hit.z + bubbleHold.grabDZ;
    if (bubbleHold.targets) {
      const contact = state.snapEnabled && snapFurniture(obj.position.x, obj.position.z, bubbleHold.targets, magnetRadius());
      if (contact) obj.position.set(contact.x, obj.position.y, contact.z);
      setDrawMeasure(!!contact, contact?.label, e.clientX, e.clientY);
    }
    if (bubbleHold.wallPlane) {
      // Window roots stay on the ground; the sill positions the cutout and its pick mesh.
      const u = obj.userData;
      const wallHeight = entities.get(u.wallId)?.userData.height ?? state.floorHeight ?? WALL_H;
      const sill = THREE.MathUtils.clamp(hit.y + bubbleHold.grabDY, 0, Math.max(0, wallHeight - u.height));
      if (Math.abs(sill - u.sillHeight) > 1e-6) {
        u.sillHeight = sill;
        refreshOpeningMarker(obj);
      }
    }
  } else if (bubbleHold.mode === "rotate") {
    const dx = e.clientX - bubbleHold.startClientX;
    obj.rotation.y = (xformDragStart?.rotY || 0) - dx * 0.012;
  } else if (bubbleHold.mode === "scale") {
    const dx = e.clientX - bubbleHold.startClientX;
    const s = Math.max(0.15, 1 + dx * 0.008);
    if (obj.userData?.kind === "wall") {
      const base = obj.userData._baseLength || obj.userData.length;
      obj.userData.length = Math.max(0.2, base * s);
      obj.scale.set(1, 1, 1);
      rebuildWallGeometry(obj);
    } else {
      obj.scale.set(
        (xformDragStart?.sx || 1) * s,
        (xformDragStart?.sy || 1) * s,
        (xformDragStart?.sz || 1) * s
      );
    }
  }
  applyLiveTransformConstraints();
  requestRender();
  syncEditPanelNumbers();
}

function endGroundDrag() {
  document.body.classList.remove("ground-dragging");
  if (!bubbleHold) return;
  const dragged = bubbleHold.dragged;
  const mode = bubbleHold.mode;
  clearBubbleHold();
  holdGizmoUntilPointerUp = false;
  state.transformDragging = false;
  if (state.selected) {
    if (dragged) finishEntityEdit(state.selected, entityDragBefore);
    setGizmoMode(mode, { toggle: false });
    refreshEditPanel();
  }
  restoreOrbit();
  openingWallId = null;
  xformDragStart = null;
  entityDragBefore = null;
  requestRender();
}

export function deselect(hidePnl = true, { keepExpanded = false } = {}) {
  cancelEditorGesture();
  clearBubbleHold();
  document.body.classList.remove("ground-dragging");
  if (state.selected) setEntityHighlight(state.selected, false);
  state.selected = null;
  state.selectedDeviceId = null;
  if (state.editMode && (state.selectedCollectionId || state.expandedCollectionId)) closeCollectionPanel({ keepExpanded });
  state.selectionSource = null;
  state.gizmoMode = null;
  transform.detach();
  transform.visible = false;
  transform.enabled = false;
  restoreOrbit();
  if (hidePnl) {
    hidePanel("edit-panel");
    closeZonePanel?.();
  } else refreshEditPanel();
  requestRender();
}

export function selectEntity(obj, { properties = true } = {}) {
  if (state.editMode && obj && !canSelectEditorEntity(obj, state.currentMode)) return;
  state.selectionSource = 'model';
  if (obj?.userData.kind === 'device') { selectDeviceObject(obj.userData.id); openDevicePanel(obj.userData.id); return; }
  lastZoneClickId = null;
  if (state.selected === obj) {
    if (!properties) hidePanel('edit-panel');
    // Re-clicking the same object keeps current mode; default to translate if none.
    if (obj && !state.gizmoMode && state.currentTool === "select") {
      state.gizmoMode = "translate";
      attachGizmoIfNeeded();
    }
    refreshEditPanel();
    return;
  }
  const keepMode = state.gizmoMode;
  deselect(false);
  state.selected = obj;
  state.selectionSource = 'model';
  state.selectedDeviceId = null;
  state.selectedCollectionId = null;
  // Direct movement is the default; the selection frame always exposes resizing.
  if (!obj) state.gizmoMode = null;
  else state.gizmoMode = keepMode || "translate";
  if (!obj) {
    refreshEditPanel();
    return;
  }
  if (obj.userData.kind === "wall") obj.userData._baseLength = obj.userData.length;
  const kind = obj.userData?.kind;
  if ((kind === "door" || kind === "window") && state.gizmoMode === "rotate") {
    state.gizmoMode = "translate";
  }
  setEntityHighlight(obj, true);
  requestRender();
  attachGizmoIfNeeded();
  closeZonePanel();
  if (properties) openExclusivePanel("edit-panel");
  else hidePanel('edit-panel');
  refreshEditPanel();
  if ($("hint")) {
    $("hint").textContent = state.gizmoMode
      ? gizmoHintText()
      : "拖动选中框内部移动 · 操作条切换旋转 · 控制点缩放";
  }
}

/** A model and its device record share one selection and one inspector. */
export function selectDeviceObject(id) {
  if (!canEditKind('device')) return;
  const root = getDeviceModel(id);
  const sameSelection = state.selectedDeviceId === id && state.selected === root;
  if (state.selected !== root || state.selectedCollectionId || state.expandedCollectionId) {
    // Switching inspectors inside the open group must not reveal other labels.
    const group = state.expandedCollectionId;
    const keepExpanded = !!group && state.devices.some(d => d.id === id && d.collectionId === group);
    deselect(false, { keepExpanded });
    state.selected = root;
    if (root) setEntityHighlight(root, true);
  }
  state.selectedDeviceId = id;
  if (!sameSelection) state.selectionSource = 'model';
  state.selectedCollectionId = null;
  closeZonePanel();
  state.gizmoMode = root ? (sameSelection && state.gizmoMode ? state.gizmoMode : 'translate') : null;
  hidePanel('edit-panel');
  requestRender();
}

export function beginPlaceholderEntityDrag(event, object) {
  if (!object || state.selected !== object || touchNavigation || !canEditKind('furniture') || state.currentTool !== 'select') return;
  armEntityDrag(event);
}

export function snapToNearestWall(obj = state.selected) {
  const changed = editEntity(obj, applyFurnitureWallSnap);
  if (changed) toast("已贴墙");
  return changed;
}

function applyOpeningSnap(obj, snap) {
  if (!obj || !snap) return false;
  obj.position.set(snap.x, 0, snap.z);
  obj.rotation.y = snap.rotY;
  obj.userData.wallId = snap.id || obj.userData.wallId || null;
  openingWallId = snap.id || openingWallId;
  return true;
}

export function snapOpeningToWall(obj, width = 0.85) {
  const snap = findOpeningOnSegments(
    obj.position.x,
    obj.position.z,
    collectWallSegments(),
    width,
    Infinity
  );
  return applyOpeningSnap(obj, snap);
}

function constrainOpeningToWall(obj) {
  const width = openingWidthOf(obj);
  const segs = collectWallSegments();
  if (!segs.length) {
    if (xformDragStart) obj.position.set(xformDragStart.x, 0, xformDragStart.z);
    return false;
  }
  const preferId = openingWallId || obj.userData.wallId;
  const preferred = preferId ? segs.filter((s) => s.id === preferId) : segs;
  let snap = findOpeningOnSegments(obj.position.x, obj.position.z, preferred, width, Infinity);
  if (!snap) snap = findOpeningOnSegments(obj.position.x, obj.position.z, segs, width, Infinity);
  if (snap) return applyOpeningSnap(obj, snap);
  if (xformDragStart) {
    obj.position.set(xformDragStart.x, 0, xformDragStart.z);
    if (Number.isFinite(xformDragStart.rotY)) obj.rotation.y = xformDragStart.rotY;
  }
  return false;
}

function findEntityRoot(obj) {
  let o = obj;
  while (o) {
    if (o.userData?.editable) return o;
    if (o.userData?.entityRoot) return o.userData.entityRoot;
    o = o.parent;
  }
  return null;
}

export function setEditorLayer(mode) {
  if (!state.editMode || (mode !== 'layout' && !isDeviceLayer(mode))) return false;
  if (state.currentMode === mode) return true;
  lastZoneClickId = null;
  document.dispatchEvent(new Event('device-layer-change'));
  state.currentMode = mode;
  state.selectedDeviceId = null;
  state.selectedCollectionId = null;
  state.expandedCollectionId = null;
  deselect();
  hidePanel('control-panel');
  hidePanel('collection-panel');
  hidePanel('furniture-control-panel');
  setTool('select');
  document.querySelectorAll('.mode-btn').forEach(button => button.classList.toggle('active', button.dataset.mode === mode));
  syncAreaList();
  rebuildDeviceEditMarkers();
  rebuildZoneMeshes();
  requestRender();
  return true;
}

export function setTool(tool, { boundary } = {}) {
  if (!isDrawTool(tool) && !['select', 'device', 'furniture'].includes(tool)) return;
  const hint = kindEditHint(tool);
  if (hint) { toast(hint, 'warn'); return; }
  toolRevision++;
  document.dispatchEvent(new Event('editor-tool-change'));
  cancelEditorGesture();
  if (state.editMode && isDrawTool(tool)) interruptViewTransition();
  if (!isDrawTool(tool)) drawing.drawingReturnFloor = null;
  if (state.editMode && isDrawTool(tool) && state.viewMode === '3d') {
    drawing.drawingReturnFloor = state.activeFloorId;
    setViewMode('plan', { instant: true, silent: true });
  }
  hideFurniturePlacementPreview({ clear: true });
  const prev = state.currentTool;
  state.currentTool = tool;
  document.querySelectorAll(".tool-btn[data-tool]").forEach((b) => {
    b.classList.toggle("active", b.dataset.tool === tool);
  });
  if (tool !== "select") state.gizmoMode = null;
  else if (state.selected && !state.gizmoMode) state.gizmoMode = "translate";
  if (prev === "wall" && tool !== "wall") finishWallChain();
  if (prev === "rect" && tool !== "rect") {
    state.rectDrawStart = null;
    previewLine.visible = false;
    setOriginMarker(null);
    setDrawMeasure(false);
  }
  if (prev === "zone" && tool !== "zone") finishZoneChain(false);
  if (tool !== "door" && tool !== "window") setOpeningPreview(null);

  if (tool === "furniture") showPanel("catalog-panel");
  else {
    hidePanel("catalog-panel");
    state.pendingFurnitureType = null;
    document.querySelectorAll(".catalog-item").forEach((el) => el.classList.remove("active"));
  }

  if (tool === "device") showDeviceCatalog();
  else hideDeviceCatalog({ clearSelection: true });

  if (tool === "wall" || tool === "rect") {
    finishWallChain();
    state.rectDrawStart = null;
    deselect();
    previewLine.visible = false;
  }
  if (tool === "device") deselect();
  if (tool === "door") {
    deselect();
    toast("门：在墙上按住预览，松手放置");
  }
  if (tool === "window") {
    deselect();
    toast("窗：在墙上按住预览，松手放置");
  }
  if (tool === "zone") {
    finishZoneChain(false);
    deselect();
    drawing.zoneBoundaryId = boundary?.id ?? null;
    toast((boundary ? `补画「${boundary.name}」` : '区域') + '：点击加点 · 接回已画边线自动闭合');
  }
  if (!isDrawTool(tool)) {
    setOpeningPreview(null);
    setOriginMarker(null);
  }
  syncDrawUi();
  syncDrawingActions();
  rebuildDeviceEditMarkers();

  attachGizmoIfNeeded();

  const hints = {
    select: "先点选，再拖动框内 · 框外拖动调整视角 · G/R/S 变换",
    wall: "点击加点 · 操作条完成/闭合/撤回 · 双指导航",
    rect: "点击对角两点生成矩形围墙",
    furniture: "点击目录添加一个家具，再拖动调整位置",
    device: "点击目录添加一个设备，再拖动调整位置",
    door: "靠近墙体点击放置门",
    window: "靠近墙体点击放置窗",
    zone: "点击加点 · 接回已画边线自动闭合 · 双指导航",
  };
  // Avoid toast spam when re-entering the same tool silently
  if ($("hint")) $("hint").textContent = (tool === "select" && state.gizmoMode ? gizmoHintText() : null) || hints[tool] || "";
  document.dispatchEvent(new Event('editor-tool-updated'));
}

/** @type {null | ((id: string) => void)} */
let switchToFloorHook = null;
export function setSwitchToFloorHook(fn) {
  switchToFloorHook = fn;
}

function syncEditToggleButton(on) {
  const btn = $("btn-edit-toggle");
  const label = $("edit-toggle-label");
  btn?.classList.toggle("active", on);
  if (label) label.textContent = on ? "完成" : "编辑";
  if (btn) {
    btn.title = on ? "完成并返回预览" : "编辑户型";
    btn.setAttribute("aria-label", on ? "完成并返回预览" : "编辑户型");
  }
}

function restorePreviewTab() {
  const layer = isDeviceLayer(state.currentMode) ? state.currentMode : state.lastPreviewMode;
  const mode = isDeviceLayer(layer) ? previewLayerId(layer) : 'lighting';
  state.currentMode = mode;
  document.querySelectorAll(".mode-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.mode === mode);
  });
}

export function setEditMode(on) {
  if (on && state.familyMode) return;
  interruptViewTransition();
  hideFurniturePlacementPreview({ clear: true });
  document.dispatchEvent(new Event('device-edit-mode-change'));
  if (on && state.showAllFloors) {
    const id = state.activeFloorId;
    if (id && switchToFloorHook) {
      switchToFloorHook(id);
    } else {
      toast("请先选择具体楼层");
      return;
    }
  }
  // Finish scene ownership before enabling creation. The transition's final
  // floor snapshot would otherwise replace objects and history added mid-flight.
  if (on) interruptFloorTransition({ preserveCamera: false });
  if (on && !state.editMode) {
    state.lastPreviewMode = state.currentMode || "lighting";
  }
  if (!on && state.editMode) {
    cancelEditorGesture();
    finishWallChain();
    state.rectDrawStart = null;
    finishZoneChain(false);
    void silentSave({ onlyChanges: true, notifyFailure: true });
  }
  if (state.editMode !== on) state.selectedCollectionId = state.expandedCollectionId = null;
  state.editMode = on;
  applyDaylight();
  document.body.classList.toggle("edit-mode", on);
  $("edit-toolbar")?.classList.toggle("hidden", !on);
  $("edit-badge")?.classList.toggle("hidden", true);
  syncEditToggleButton(on);
  hidePanel("control-panel");
  hidePanel("collection-panel");
  hidePanel("furniture-control-panel");
  syncOpeningMarkers();
  buildFloors(state.floorBounds);
  rebuildZoneMeshes();

  if (on) {
    // Ensure wall pick proxies exist (safe if walls loaded before this code)
    rebuildAllWallOpenings();
    showPanel("edit-panel");
    if ($("hint")) {
      $("hint").textContent =
        state.viewMode === "plan"
          ? "平面：先点选，再拖动框内 · 框外拖动平移"
          : "3D：先点选，再拖动框内 · 框外拖动旋转";
    }
    orbit.enabled = true;
    const keep = ["wall", "furniture", "device", "rect", "door", "window", "zone"].includes(state.currentTool)
      ? state.currentTool
      : "select";
    setTool(kindEditHint(keep) ? 'select' : keep);
    syncDrawUi();
    refreshEditPanel();
  } else {
    deselect();
    hidePanel("edit-panel");
    hidePanel("catalog-panel");
    finishWallChain();
    finishZoneChain(false);
    state.rectDrawStart = null;
    state.pendingFurnitureType = null;
    if ($("hint")) $("hint").textContent = "拖拽旋转 · 滚轮缩放 · 点击设备";
    state.gizmoMode = null;
    transform.detach();
    transform.visible = false;
    transform.enabled = false;
    orbit.enabled = true;
    setOpeningPreview(null);
    setOriginMarker(null);
    document.body.classList.remove("draw-tool");
    document.body.classList.remove('structure-drawing');
    if (state.viewMode === "plan") {
      orbit.mouseButtons.LEFT = -1;
    } else {
      orbit.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
    }
    restorePreviewTab();
  }
  rebuildDeviceEditMarkers();
  if (!on) hideDeviceCatalog({ clearSelection: true });
  requestRender();
}

function editableZone() {
  if (!state.selectedZoneId || state.currentTool !== 'select' || state.viewTweening
      || !canEditKind('zone') || !isFloorSceneReady() || document.querySelector('dialog[open], #modal-overlay:not(.hidden)')) return null;
  const zone = getZone(state.selectedZoneId);
  return zone && hasBoundary(zone) ? zone : null;
}

function beginZoneDrag(e) {
  const zone = editableZone();
  const handle = zone && pickZoneHandle(e, zone.points);
  const start = handle && hitFloorRaw(e);
  if (!start) return false;
  zoneDrag = {
    zone, handle, start, original: zone.points, view: state.viewMode,
    pointerId: e.pointerId, x: e.clientX, y: e.clientY,
  };
  lastZoneClickId = null;
  highlightZoneHandle(handle);
  orbit.enabled = false;
  orbit.stopDamping();
  state.transformDragging = true;
  return true;
}

function updateZoneDrag(e) {
  const drag = zoneDrag;
  if (editableZone() !== drag.zone || drag.zone.points !== drag.original || state.viewMode !== drag.view) {
    return cancelEditorGesture();
  }
  const hit = hitFloorRaw(e);
  if (!hit) return cancelEditorGesture();
  if (!drag.points && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < (e.pointerType === 'touch' ? 6 : 3)) return;
  if (!drag.points) requestRender();
  const points = dragAreaBoundary(drag.original, drag.handle, hit.x - drag.start.x, hit.z - drag.start.z);
  const area = polygonArea(points);
  drag.points = points;
  drag.valid = area * polygonArea(drag.original) > 0 && validAreaBoundary(points);
  setDrawMeasure(true, drag.valid ? Math.abs(area).toFixed(2) + ' m²' : '边界无效 · 松开还原', e.clientX, e.clientY);
  projectZoneHandles(drag.zone, drag);
}

function finishZoneDrag(e) {
  updateZoneDrag(e);
  const drag = zoneDrag;
  if (!drag) return;
  zoneDrag = null;
  restoreOrbit();
  highlightZoneHandle(null);
  setDrawMeasure(false);
  requestRender();
  if (!drag.points) return;
  if (!drag.valid) return toast('区域边界不能交叉、重合或翻转，已还原', 'warn');
  if (!drag.points.some((p, i) => Math.hypot(p.x - drag.original[i].x, p.z - drag.original[i].z) > 1e-6)) return;
  pushUndo({ type: 'areaTransaction', value: captureAreas(state) });
  setBoundary(drag.zone, drag.points);
  refreshAreas();
  if (!$('zone-panel').classList.contains('hidden')) syncZoneFields(drag.zone);
}

function onPointerDown(e) {
  if (document.body.classList.contains('collection-picking')) return;
  if (state.editMode && !isFloorSceneReady()) return;
  if (touchNavigation || (e.pointerType === 'touch' && !e.isPrimary)) return;
  hideFurniturePlacementPreview();
  if (!state.editMode && e.button === 0) {
    if (!e.isPrimary) { if (furniturePointer) furniturePointer.dragged = true; return; }
    furniturePointer = { x: e.clientX, y: e.clientY, pointerId: e.pointerId, dragged: false,
      all: state.showAllFloors, collectionId: state.expandedCollectionId };
    return;
  }
  if (!state.editMode || state.transformDragging) return;
  if (e.button === 2) {
    document.body.classList.add('camera-panning');
    return;
  }
  if (e.button !== 0) return;
  if (transform.axis || transform.dragging) return;

  if (isDrawTool()) {
    pointerDownInfo = { x: e.clientX, y: e.clientY, pointerId: e.pointerId, tool: state.currentTool, dragged: false };
    // Keep the press provisional: a second finger can still turn it into a
    // pan or zoom without changing geometry or adding a history entry.
    if (state.viewMode === 'plan' && (state.currentTool === 'wall' || state.currentTool === 'rect')) {
      const point = hitFloorRaw(e);
      if (point) {
        const start = constrainWallPoint(point, null);
        const last = state.wallDrawStart;
        pointerDownInfo.stroke = last && hypot2(start.x, start.z, last.x, last.z) < (state.snapEnabled ? .25 : 1e-6) ? last : start;
        if (e.pointerType === 'touch' && !last && start.host) beginWallTouch(pointerDownInfo);
      }
    }
    onPointerMove(e);
    return;
  }

  if (state.currentTool === "furniture") return;

  if (state.currentTool === "device") {
    return;
  }

  if (e.overlayTap) {
    pointerDownInfo = {
      x: e.clientX, y: e.clientY, pointerId: e.pointerId, tool: 'select-overlay',
      overlayTap: e.overlayTap, viewMode: state.viewMode, dragged: false,
    };
    return;
  }

  if (beginZoneDrag(e)) return;
  setPointerFromEvent(e);
  raycaster.setFromCamera(pointer, camera);
  // Pick order: furniture/doors first, then plan wall assist, wall meshes, zone dbl-click
  if (raycaster.params?.Line) raycaster.params.Line.threshold = state.viewMode === "plan" ? 0.25 : 0.08;
  const otherMeshes = [];
  const wallMeshes = [];
  for (const root of furnitureGroup.children) {
    if (!root.visible || root.userData.modelHidden || !canSelectEditorEntity(root, state.currentMode)) continue;
    root.traverse((c) => {
      if (c.isMesh) otherMeshes.push(c);
    });
  }
  for (const root of wallsGroup.children) {
    if (!canSelectEditorEntity(root, state.currentMode)) continue;
    root.traverse((c) => {
      if (c.isMesh) wallMeshes.push(c);
    });
  }

  const pressEntity = root => {
    const properties = e.pointerType !== 'touch' && e.pointerType !== 'pen';
    // A press on a new object may be the start of camera navigation. Only a
    // completed tap selects it; moving it requires a separate, subsequent drag.
    if (state.selected !== root) {
      pointerDownInfo = {
        x: e.clientX, y: e.clientY, pointerId: e.pointerId,
        tool: 'select-entity', entity: root, properties,
        viewMode: state.viewMode, dragged: false,
      };
      return;
    }
    selectEntity(root, { properties });
    armEntityDrag(e, state.gizmoMode === 'rotate' ? 'rotate' : 'translate');
  };

  // The whole visible selection frame belongs to the current object, even
  // over empty space or a nearer overlapping mesh. Do this before ray picking.
  if (state.selected && canSelectEditorEntity(state.selected, state.currentMode)
      && selectionFrame?.containsPoint(e.clientX, e.clientY)) {
    pressEntity(state.selected);
    return;
  }

  // 1) Furniture / doors / windows (easy targets)
  const otherHits = raycaster.intersectObjects(otherMeshes, false);
  if (otherHits.length) {
    const root = findEntityRoot(otherHits[0].object);
    if (root) {
      if (transform.axis || transform.dragging) return;
      if (["furniture", "device"].includes(state.currentTool)) setTool("select");
      pressEntity(root);
      return;
    }
  }

  // Tiny sensors still have a usable touch target in the 3D editing view.
  if (state.viewMode === '3d' && ['touch', 'pen'].includes(e.pointerType) && canEditKind('device')) {
    const rect = canvas.getBoundingClientRect(), center = new THREE.Vector3(), bounds = new THREE.Box3();
    let nearest = null, distance = 22 * 22;
    for (const root of furnitureGroup.children) {
      if (root.userData.kind !== 'device' || !root.visible) continue;
      bounds.setFromObject(root).getCenter(center); center.project(camera);
      if (center.z < -1 || center.z > 1) continue;
      const dx = rect.left + (center.x + 1) * rect.width / 2 - e.clientX;
      const dy = rect.top + (1 - center.y) * rect.height / 2 - e.clientY;
      if (dx * dx + dy * dy < distance) { distance = dx * dx + dy * dy; nearest = root; }
    }
    if (nearest) { pressEntity(nearest); return; }
  }

  // Plan footprint assistance follows exact model hits and precedes walls/zones.
  if (state.viewMode === 'plan') {
    // Thin curtains and gaps between furniture parts remain pickable from above.
    const tolerance = camera.isOrthographicCamera
      ? (camera.top - camera.bottom) / camera.zoom / Math.max(1, canvas.clientHeight) * 6 : 0.08;
    const box = new THREE.Box3();
    const hit = new THREE.Vector3();
    let nearest = null;
    let distance = Infinity;
    for (const root of furnitureGroup.children) {
      if (!['furniture', 'device'].includes(root.userData.kind) || !root.visible || root.userData.modelHidden || !canSelectEditorEntity(root, state.currentMode)) continue;
      box.setFromObject(root).expandByScalar(root.userData.kind === 'device' ? tolerance * 22 / 6 : tolerance);
      if (raycaster.ray.intersectBox(box, hit)) {
        const next = hit.distanceToSquared(raycaster.ray.origin);
        if (next < distance) { nearest = root; distance = next; }
      }
    }
    if (nearest) {
      pressEntity(nearest);
      return;
    }
  }
  // 2) A small screen-space allowance for thin walls. Mesh hits still cover their full thickness.
  if (state.viewMode === "plan" && canEditKind('wall')) {
    const near = findNearestWallAtScreen(e.clientX, e.clientY, e.pointerType === 'mouse' ? 7 : 12);
    if (near) {
      if (["furniture", "device"].includes(state.currentTool)) setTool("select");
      pressEntity(near);
      return;
    }
  }

  // 3) Wall meshes
  const wallHits = raycaster.intersectObjects(wallMeshes, false);
  if (wallHits.length) {
    const root = findEntityRoot(wallHits[0].object);
    if (root) {
      if (transform.axis || transform.dragging) return;
      if (["furniture", "device"].includes(state.currentTool)) setTool("select");
      pressEntity(root);
      return;
    }
  }

  // 4) Zone fills/edges are tested last; a completed click selects, a double click edits.
  zonesGroup.updateWorldMatrix(true, true);
  const prevLineTh = raycaster.params?.Line?.threshold;
  if (raycaster.params?.Line) raycaster.params.Line.threshold = 0.05;
  const zoneHits = raycaster.intersectObjects(
    zonesGroup.children.filter((c) => canEditKind('zone') && c.visible
      && ['zone', 'zone-edge'].includes(c.userData?.kind)),
    false
  );
  if (raycaster.params?.Line && prevLineTh != null) raycaster.params.Line.threshold = prevLineTh;
  if (zoneHits.length) {
    const zid = zoneHits[0].object.userData?.zoneId;
    if (zid) {
      pointerDownInfo = { x: e.clientX, y: e.clientY, pointerId: e.pointerId, tool: 'select-zone', zoneId: zid, dragged: false };
      return;
    }
  }

  // Defer deselect to pointerup so plan/3d empty-space drag can pan/orbit without clearing selection
  pointerDownInfo = { x: e.clientX, y: e.clientY, pointerId: e.pointerId, tool: "select-empty", dragged: false };
}

function markPointerDrag(e, info) {
  if (!info || info.dragged) return;
  if (info.pointerId != null && info.pointerId !== e.pointerId) return;
  const dx = e.clientX - info.x;
  const dy = e.clientY - info.y;
  if (dx * dx + dy * dy > 64) info.dragged = true;
}

function onPointerMove(e) {
  if (touchNavigation) return;
  if (zoneDrag) {
    if (e.pointerId !== zoneDrag.pointerId || (e.target === canvas && e.currentTarget === window)) return;
    if (e.pointerType === 'mouse' && !(e.buttons & 1)) return cancelEditorGesture();
    return updateZoneDrag(e);
  }
  if (state.selectedZoneId && e.currentTarget === canvas && e.pointerType !== 'touch' && !e.buttons) {
    const zone = editableZone();
    highlightZoneHandle(zone && pickZoneHandle(e, zone.points));
  }
  if (furniturePointer) markPointerDrag(e, furniturePointer);
  if (pointerDownInfo) markPointerDrag(e, pointerDownInfo);
  if (rightDownInfo) markPointerDrag(e, rightDownInfo);
  if (bubbleHold) {
    if (e.pointerId !== bubbleHold.pointerId) return;
    if (e.pointerType === 'mouse' && !(e.buttons & 1)) {
      if (bubbleHold.dragged) endGroundDrag();
      else { clearBubbleHold(); holdGizmoUntilPointerUp = false; restoreOrbit(); attachGizmoIfNeeded(); }
      return;
    }
    if (!bubbleHold.dragged) {
      const dx = e.clientX - bubbleHold.startClientX;
      const dy = e.clientY - bubbleHold.startClientY;
      if (dx * dx + dy * dy > 36) {
        if (bubbleHold.timer) {
          clearTimeout(bubbleHold.timer);
          bubbleHold.timer = 0;
        }
        beginGroundDrag(bubbleHold.mode, e);
      }
    }
    if (bubbleHold?.dragged) applyGroundDrag(e);
    return;
  }

  if (!state.editMode) {
    setDrawMeasure(false);
    setOpeningPreview(null);
    return;
  }
  if (!isDrawTool()) return;
  if (e.target !== canvas && !pointerDownInfo) {
    if (drawing.drawPointer) {
      drawing.drawPointer = null;
      setDrawMeasure(false);
      previewLine.visible = false;
      setOpeningPreview(null);
      requestRender();
    }
    return;
  }
  drawing.drawPointer = { clientX: e.clientX, clientY: e.clientY, pointerId: e.pointerId };
  updateDrawingPreview(drawing.drawPointer);
}

function onPointerUp(e) {
  if (touchNavigation) return;
  if (zoneDrag) {
    if (e.pointerId === zoneDrag.pointerId && e.button === 0) finishZoneDrag(e);
    return;
  }
  if (furniturePointer?.pointerId === e.pointerId) {
    const press = furniturePointer;
    furniturePointer = null;
    markPointerDrag(e, press);
    if (!state.editMode && !press.dragged && press.all === state.showAllFloors && e.target === canvas) {
      setPointerFromEvent(e);
      raycaster.setFromCamera(pointer, camera);
      if (press.all) {
        const floorId = pickStackedFloor(raycaster);
        if (floorId) switchToFloorHook?.(floorId);
        return;
      }
      const hits = raycaster.intersectObjects(furnitureGroup.children.filter(root => root.visible && !root.userData.modelHidden), true);
      const root = hits.length ? findEntityRoot(hits[0].object) : null;
      if (root?.userData?.kind === 'device') { openDevicePanel(root.userData.id); previewFurnitureSelected(root); }
      else if (root?.userData?.kind === 'furniture' && furnitureDomains[root.userData.type]?.length) {
        openFurniturePanel(root);
        previewFurnitureSelected(root);
      } else if (press.collectionId && press.collectionId === state.expandedCollectionId &&
          document.elementFromPoint(e.clientX, e.clientY) === canvas) {
        // The canvas captures pointers, so releasing over a label is not a blank tap.
        setPreviewCollection(null);
      }
    }
  }
  if (e.button === 0 && pointerDownInfo && pointerDownInfo.pointerId === e.pointerId) {
    const info = pointerDownInfo;
    const wallTouch = info.wallTouch;
    endWallTouch(info);
    pointerDownInfo = null;
    markPointerDrag(e, info);
    if (wallTouch && (wallTouch.adjusting || !info.dragged)) {
      if (state.currentTool !== 'wall' || !canEditKind('wall') || document.elementFromPoint(e.clientX, e.clientY) !== canvas) {
        return cancelEditorGesture();
      }
      return beginWallChain(wallTouch.point);
    }
    if (info.tool === 'select-entity' || info.tool === 'select-overlay') {
      const root = info.entity;
      if (!info.dragged && e.target === canvas && state.editMode && isFloorSceneReady()
          && state.currentTool === 'select' && state.viewMode === info.viewMode) {
        if (info.overlayTap) info.overlayTap(e);
        else if (entities.get(root.userData.id) === root && root.visible && !root.userData.modelHidden
            && canSelectEditorEntity(root, state.currentMode)) {
          if (root.userData.kind === 'device' && e.shiftKey) startCollectionSelection(root.userData.id);
          else selectEntity(root, { properties: info.properties });
        }
      }
    } else if (!info.dragged && info.tool === 'select-zone' && canEditKind('zone')) {
      const now = performance.now();
      if ((lastZoneClickId === info.zoneId && now - lastZoneClickAt < 450
        && Math.hypot(info.x - lastZoneClickPoint.x, info.y - lastZoneClickPoint.y) < 8)
        || !$("zone-panel")?.classList.contains('hidden')) {
        lastZoneClickId = null;
        lastZoneClickAt = 0;
        openZonePanel(info.zoneId);
      } else {
        deselect(false);
        state.selectedZoneId = info.zoneId;
        rebuildZoneMeshes();
        lastZoneClickId = info.zoneId;
        lastZoneClickAt = now;
        lastZoneClickPoint = { x: info.x, y: info.y };
      }
      restoreOrbit();
    } else if (!info.dragged && info.tool === "select-empty") {
      deselect(false);
      closeZonePanel();
      refreshEditPanel();
    } else if (info.tool === state.currentTool && (!info.dragged || info.stroke || (e.pointerType === 'touch' && isDrawTool(info.tool)))) {
      const stroke = info.dragged && info.stroke;
      if (stroke && (state.viewMode !== 'plan' || document.elementFromPoint(e.clientX, e.clientY) !== canvas)) {
        setOriginMarker(drawing.wallChainOrigin || state.rectDrawStart);
        return cancelEditorGesture();
      }
      if (info.tool === "wall") commitWallClick(e, stroke);
      else if (info.tool === "rect") commitRectClick(e, stroke);
      else if (info.tool === "door") commitOpeningClick(e, "door");
      else if (info.tool === "window") commitOpeningClick(e, "window");
      else if (info.tool === "zone") commitZoneClick(e);
    }
  }
  if (e.button === 2) {
    const info = rightDownInfo;
    rightDownInfo = null;
    document.body.classList.remove('camera-panning');
    if (info && info.pointerId === e.pointerId) {
      markPointerDrag(e, info);
      if (!info.dragged && state.editMode) {
        document.dispatchEvent(new Event('editor-operation-cancel'));
        setTool('select');
        deselect();
        state.selectedDeviceId = null;
        state.selectedCollectionId = null;
        hidePanel('control-panel');
        hidePanel('collection-panel');
        rebuildDeviceEditMarkers();
      }
    }
  }
  if (bubbleHold) {
    if (e.pointerId !== bubbleHold.pointerId) return;
    const hold = bubbleHold;
    if (hold.timer) {
      clearTimeout(hold.timer);
      hold.timer = 0;
    }
    if (hold.dragged) endGroundDrag();
    else {
      clearBubbleHold();
      holdGizmoUntilPointerUp = false;
      restoreOrbit();
      setGizmoMode(hold.mode, { toggle: false });
    }
    return;
  }
  if (holdGizmoUntilPointerUp) {
    holdGizmoUntilPointerUp = false;
    attachGizmoIfNeeded();
  }
  restoreOrbit();
}

export function initEditor() {
  document.addEventListener('entitybindingschange', ({ detail }) => {
    const furniture = detail.filter(entry => entry.kind === 'furniture');
    for (const { id } of furniture) syncFurnitureBinding(entities.get(id));
    if (furniture.some(entry => entry.id === state.selected?.userData.id)) queueMicrotask(refreshEditPanel);
  });
  // Keep the selection frame, but let a selected wall show the actual paint
  // while the palette is open. Restore the highlight using the latest finish.
  function syncSelectedWallFinish() {
    const wall = state.selected;
    if (wall?.userData.kind !== 'wall') return;
    setEntityHighlight(wall, false);
    if ($('preview-palette').hidden) setEntityHighlight(wall, true);
    requestRender();
  }
  document.addEventListener('model-palette-visibility', syncSelectedWallFinish);
  document.addEventListener('model-palette-change', syncSelectedWallFinish);
  document.addEventListener('floor-scene-ready', () => {
    // A floor can restore a different set of hidden or frozen categories.
    if (kindEditHint(state.currentTool)) setTool('select');
  });
  document.addEventListener('device-selection', event => { if (state.editMode) selectDeviceObject(event.detail.id); });
  document.addEventListener('device-models-change', () => {
    if (!state.editMode) return;
    const id = state.selectedDeviceId;
    if (id && state.devices.some(device => device.id === id)) selectDeviceObject(id);
    else if (state.selected?.userData.kind === 'device' || id) deselect();
  });
  document.addEventListener('canvas-layer-before-change', event => {
    if (event.detail.kind) {
      if (!event.detail.frozen && event.detail.visible !== false) return;
      const group = event.detail.kind;
      const drawing = freezeGroup(state.currentTool) === group;
      const selected = freezeGroup(state.selected?.userData.kind) === group
        || (group === 'device' && (state.selectedDeviceId || state.selectedCollectionId || state.expandedCollectionId))
        || (group === 'zone' && state.selectedZoneId);
      if (drawing || selected) {
        document.dispatchEvent(new Event('editor-operation-cancel'));
        cancelEditorGesture();
      }
      // The normal tool boundary keeps already placed wall segments and
      // discards only pending points/previews.
      if (drawing) setTool('select');
      if (selected) {
        deselect();
        hidePanel('control-panel');
      }
      return;
    }
    if (event.detail.visible !== false && event.detail.locked !== true && !('filter' in event.detail)) return;
    const layer = event.detail.layer;
    document.dispatchEvent(new Event('editor-operation-cancel'));
    cancelEditorGesture();
    if (layer === 'structure') { cancelWallChain(); finishZoneChain(false); state.rectDrawStart = null; setTool('select'); }
    if ((layer === 'labels' && event.detail.visible === false && ['label', 'collection'].includes(state.selectionSource))
        || (state.selected && entityCanvasLayer(state.selected) === layer)
        || (layer === 'models' && (state.selectedDeviceId || state.selectedCollectionId))) {
      deselect(); state.selectedCollectionId = null; hidePanel('control-panel'); hidePanel('collection-panel');
    }
    if (layer === 'structure') closeZonePanel();
  });
  document.addEventListener('canvas-layers-change', () => { rebuildDeviceEditMarkers(); syncAreaList(); rebuildZoneMeshes(); requestRender(); });
  selectionFrame = createSelectionFrame({
    canStart: () => !touchNavigation && !state.transformDragging && canEditKind(state.selected?.userData.kind),
    begin: object => {
      cancelEditorGesture();
      state.gizmoMode = 'translate';
      xformDragStart = transformSnapshot(object);
      entityDragBefore = entitySnapshot(object);
      openingWallId = object.userData.wallId || null;
      state.transformDragging = true;
      orbit.enabled = false;
      const start = captureSelectionResize(object, { plan: state.viewMode === 'plan', objects: [...entities.values()], floorHeight: state.floorHeight });
      if (start.kind === 'wall') {
        start.segments = collectWallSegments().filter(s => s.obj !== object);
        start.snapRadius = magnetRadius();
        start.floorBefore = captureCurrentFloorData();
      }
      return start;
    },
    change: (start, change) => {
      const snap = state.snapEnabled && start.kind === 'wall' && change.axis === 'x';
      if (!applySelectionResize(start, change, snap)) return;
      const object = start.object, kind = object.userData.kind;
      if (kind === 'device') { constrainDeviceModel(object); modelToDevice(object); }
      if (kind === 'wall') rebuildWallGeometry(object);
      else if (kind === 'door' || kind === 'window') {
        constrainOpeningToWall(object);
        refreshOpeningMarker(object);
        queueOpeningRebuild();
      }
      syncEditPanelNumbers();
      requestRender();
    },
    finish: (object, resize) => {
      const before = entityDragBefore;
      entityDragBefore = null;
      finishEntityEdit(object, before, { resize });
      xformDragStart = null; openingWallId = null;
      restoreOrbit();
      requestRender();
    },
    cancel: cancelEditorGesture,
  });
  document.addEventListener('editor-gesture-cancel', cancelEditorGesture);
  document.addEventListener('floor-edit-boundary', event => {
    toolRevision++;
    document.dispatchEvent(new Event('editor-operation-cancel'));
    cancelEditorGesture();
    finishWallChain();
    state.rectDrawStart = null;
    finishZoneChain(false);
    if (event.detail?.resetView) drawing.drawingReturnFloor = null;
    syncDrawingActions();
  });
  window.addEventListener('pointerdown', e => {
    // A pinch can keep its primary finger stationary over the model.
    if (document.body.classList.contains('collection-picking')) return;
    if (furniturePointer && e.pointerId !== furniturePointer.pointerId) furniturePointer.dragged = true;
    if (e.pointerType !== 'touch' || !state.editMode) return;
    if (e.target.closest?.('#editor-mini-preview')) return;
    const sceneTarget = e.target === canvas || e.target.closest?.('.device-label, .plan-device-name, .device-placeholder, #selection-frame');
    if ((!sceneTarget && !canvasTouches.size) || canvasTouches.has(e.pointerId)) return;
    canvasTouches.add(e.pointerId);
    if (canvasTouches.size > 1) {
      touchNavigation = true;
      cancelEditorGesture();
      document.dispatchEvent(new Event('editor-gesture-cancel'));
      // A second finger may also land on an overlay, including a selected
      // marker that would normally take capture to move its device.
      if (e.target.closest?.('.device-label, .plan-device-name, .device-placeholder')) return forwardSelectionPress(e);
      const frameInterior = e.target.closest?.('.selection-frame-box') && !e.target.closest?.('.selection-resize-handle');
      if (e.target !== canvas && !frameInterior) { e.preventDefault(); e.stopPropagation(); }
    }
  }, true);
  const releaseTouch = e => {
    canvasTouches.delete(e.pointerId);
    if (!canvasTouches.size) queueMicrotask(() => {
      if (!canvasTouches.size) { touchNavigation = false; attachGizmoIfNeeded(); }
    });
  };
  window.addEventListener('pointerup', releaseTouch, true);
  window.addEventListener('pointercancel', e => {
    if (e.target.closest?.('#editor-mini-preview')) return;
    cancelEditorGesture(); releaseTouch(e);
  }, true);
  window.addEventListener('blur', () => {
    cancelEditorGesture(); canvasTouches.clear(); touchNavigation = false;
  });
  document.addEventListener('pointerdown', e => {
    if (document.body.classList.contains('collection-picking')) return;
    if (state.editMode && e.button === 2 && !e.target.closest?.('#editor-mini-preview')) rightDownInfo = { x: e.clientX, y: e.clientY, dragged: false, pointerId: e.pointerId, tool: state.currentTool };
  }, true);
  document.addEventListener('pointermove', e => {
    if (rightDownInfo?.pointerId === e.pointerId) markPointerDrag(e, rightDownInfo);
  }, true);
  window.addEventListener('pointerup', e => {
    if (e.button === 2 && !e.target.closest?.('#editor-mini-preview')) onPointerUp(e);
  }, true);
  transform.addEventListener("objectChange", () => {
    if (!state.selected) return;
    applyLiveTransformConstraints();
    requestRender();
    if (!state.transformDragging) refreshEditPanel();
    else syncEditPanelNumbers();
  });
  transform.addEventListener("dragging-changed", (e) => {
    if (e.value && state.selected) {
      xformDragStart = transformSnapshot(state.selected);
      entityDragBefore = entitySnapshot(state.selected);
      const k = state.selected.userData?.kind;
      if (k === "door" || k === "window") {
        openingWallId = state.selected.userData.wallId || null;
        constrainOpeningToWall(state.selected);
        openingWallId = state.selected.userData.wallId || openingWallId;
      }
    }
    if (state.selected?.userData.kind === "wall" && e.value && transform.mode === "scale") {
      state.selected.userData._baseLength = state.selected.userData.length;
    }
    if (!e.value && state.selected) {
      finishEntityEdit(state.selected, entityDragBefore);
      refreshEditPanel();
      requestRender();
      xformDragStart = null;
      entityDragBefore = null;
      openingWallId = null;
    }
  });

  ensureDrawHelpers();
  $('drawing-actions').addEventListener('click', handleDrawingAction);
  syncDrawingActions();
  const cancelGizmoGesture = () => {
    if (!anchoredTransform.mode) return;
    entityDragBefore = null;
    anchoredTransform.cancel();
    restoreOrbit();
  };
  window.addEventListener('pointercancel', cancelGizmoGesture, true);
  window.addEventListener('blur', cancelGizmoGesture);
  document.addEventListener('keydown', e => {
    if (zoneDrag && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      return cancelEditorGesture();
    }
    if (e.key === 'Escape') cancelGizmoGesture();
  }, true);
  document.addEventListener('pointerdown', e => {
    if (e.button === 2) cancelGizmoGesture();
  }, true);
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener('wheel', () => {
    if (furniturePointer) furniturePointer.dragged = true;
  }, { passive: true });
  canvas.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener('pointermove', updateFurniturePlacementPreview);
  canvas.addEventListener('pointerleave', () => {
    if (!zoneDrag) highlightZoneHandle(null);
    hideFurniturePlacementPreview();
  });
  window.addEventListener('blur', () => hideFurniturePlacementPreview());
  canvas.addEventListener('pointercancel', () => hideFurniturePlacementPreview());
  orbit.addEventListener('change', () => updateFurniturePlacementPreview());
  window.addEventListener("pointerup", e => {
    if (e.button !== 2) onPointerUp(e);
  });
  const cancelRightPan = () => {
    if (bubbleHold?.dragged) cancelEditorGesture();
    else if (bubbleHold) {
      clearBubbleHold();
      holdGizmoUntilPointerUp = false;
      attachGizmoIfNeeded();
      restoreOrbit();
    }
    rightDownInfo = null;
    furniturePointer = null;
    document.body.classList.remove('camera-panning');
  };
  window.addEventListener('pointercancel', cancelRightPan);
  window.addEventListener('blur', cancelRightPan);
  document.addEventListener("contextmenu", (e) => {
    if (!state.editMode) return;
    e.preventDefault();
    // Decide click versus drag on pointerup; contextmenu can fire on pointerdown.
  });

  initFurnitureCatalog({
    onAdd: item => addFurnitureAtCenter(item.type, item),
    onDrop(item, x, y) {
      if (document.elementFromPoint(x, y) !== canvas) return;
      const mount = furnitureMount(item.type, state.floorHeight);
      // Non-mounted pieces may land on top of existing furniture.
      const hit = (mount ? null : furnitureSurfaceAt(x, y))
        || pointPlacement(x, y, { height: mount?.y ?? 0 });
      if (hit) addFurnitureAtPoint(item.type, hit, item, true);
      else toast('无法定位地面，请调整视角后重试', 'warn');
    },
  });

  installEditorHistory({
    beforeReplay: () => {
      if (selectionFrame?.active || state.transformDragging) cancelEditorGesture();
      if (drawing.zoneBoundaryId) setTool('select');
    },
    synchronizeEditedEntity,
    restoreEntity,
    removeEntity,
    deselect,
    refreshEditPanel,
  });

}

export { clearUndo };

const { refreshEditPanel, syncEditPanelNumbers } = createEntityInspector({
  openDevicePanel: (...args) => openDevicePanel(...args),
  openFurniturePanel: (...args) => openFurniturePanel(...args),
  finishEntityEdit,
  editEntity,
  adjustSelectedFacing,
  showFurnitureFacing,
  attachGizmoIfNeeded,
  constrainOpeningToWall,
});

const drawing = createDrawingTools({
  getPointer: () => pointerDownInfo,
  cancelEditorGesture,
  isDrawTool,
  setSnapEnabled,
  selectEntity,
  applyOpeningSnap,
  setTool,
});
const {
  drawingDraft, handleDrawingAction, syncDrawingActions, cancelWallChain, removeLastWallPoint,
  ensureDrawHelpers, setOriginMarker, setOpeningPreview, syncDrawUi, maybeSplitWallsAt,
  setDrawMeasure, startZoneBoundary, finishZoneChain, finishWallChain, tryCloseWallChain,
  constrainWallPoint, beginWallChain, commitWallClick, commitRectClick, commitZoneClick,
  commitOpeningClick, placeOpening, beginWallTouch, endWallTouch, updateDrawingPreview
} = drawing;

const { deleteSelected, duplicateSelected, arrayDuplicate } = createSelectionCommands({
  openDevicePanel: (...args) => openDevicePanel(...args),
  syncFurnitureBinding: (...args) => syncFurnitureBinding(...args),
  selectionActive: () => selectionFrame?.active,
  cancelEditorGesture,
  removeEntity,
  setEntityHighlight,
  restoreOrbit,
  deselect,
  selectEntity,
  refreshEditPanel,
});

export { cancelWallChain, removeLastWallPoint, setDrawMeasure, startZoneBoundary, finishZoneChain, finishWallChain, tryCloseWallChain, hitFloorRaw, hitFloor, constrainWallPoint, refreshEditPanel, deleteSelected, duplicateSelected, placeOpening, createDeviceFromTemplate, arrayDuplicate };
