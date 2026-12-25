/**
 * Edit mode: tools, selection frame, wall/rect drawing, and direct transforms.
 */
import * as THREE from "three";
import { state, nextId } from "./state.js";
import { applyDaylight } from "./daylight.js";
import { pickStackedFloor } from './floor-callouts.js';
import { addArea, areaCenter, assignDeviceArea, captureAreas, restoreAreas, containsPoint, hasBoundary, validAreaBoundary, dragAreaBoundary, setBoundary, closingAreaLoop } from './areas.js';
import { pickZoneHandle, projectZoneHandles, highlightZoneHandle } from './zone-handles.js';
import { toast, $, escapeHtml, snap as snapVal, showPanel, hidePanel, openExclusivePanel, showConfirm } from "./utils.js";
import {
  GRID,
  WALL_H,
  WALL_T,
  DRAW_TOOLS,
  WALL_CLOSE_SNAP,
  OPENING_SNAP_DIST,
} from "./constants.js";
import {
  canvas,
  camera,
  orbit,
  transform,
  raycaster,
  pointer,
  floorPlane,
  previewGeom,
  previewLine,
  wallsGroup,
  furnitureGroup,
  entities,
  scene,
  zonesGroup,
  applyModelPalette,
  requestRender,
} from "./scene.js";
import {
  createWall,
  createFurniture,
  createRectangleWalls,
  createDoor,
  createWindow,
  setWallLength,
  removeWallById,
  rebuildWallGeometry,
  rebuildAllWallOpenings,
  rebuildOpeningsFor,
  queueOpeningRebuild,
  reindexWall,
  syncOpeningMarkers,
  refreshOpeningMarker,
  wallEndpoints,
  computeBoundsFromWalls,
  buildFloors,
  splitWallAtPoint,
} from "./entities.js";
import {
  projectPointToSegment,
  canCloseChain,
  resolveDrawingPoint,
  wallStartOnSegment,
  alignParallelEndpoint,
  findOpeningOnSegments,
  findClosedLoops,
  polygonArea,
  hypot2,
} from "./draw-geom.js";
import { syncOrbitMouseForTool, setViewMode, interruptViewTransition } from "./view.js";
import { centerPlacement, pointPlacement, visibleEditingRect } from './placement-space.js';
import { attachEntityPicker } from './entity-picker.js';
import { syncEditorField, commitEditorField, showFieldError } from './editor-drafts.js';
import { pushUndo, performUndo as undoEdit, performRedo as redoEdit, clearUndo, setUndoApplier, historyState } from "./undo.js";
import { furnitureModel, supportsPowerFeedback, FURNITURE_DEVICE_DOMAINS as furnitureDomains } from "./defaults.js";
import { refreshAreas, syncAreaList, syncZoneFields, rebuildDeviceEditMarkers, getZone, openZonePanel, closeZonePanel, setPreviewCollection } from "./overlays.js";
import { clearDeviceLights } from "./floors.js";
import { applyFloorSnapshot, applyFloorNameHistory, captureCurrentFloorData, scheduleAutoSave, silentSave, interruptFloorTransition, isFloorSceneReady } from "./floors.js";
import { createFloorTransaction, swapFloorTransaction, createEntityTransaction, parseFiniteInput } from "./edit-history.js";
import { applyDeviceOrganizationHistory, transactDeviceOrganization } from './device-organization-history.js';
import { removeDeviceOrganization, captureDeviceOrganization, defaultDeviceLayer, previewLayerId } from './device-organization.js';
import { normalizeDevicePresentation, labelSettings, deviceModel } from './device-presentation.js';
import { getDeviceModel, modelToDevice, constrainDeviceModel } from './device-models.js';
import { closeCollectionPanel } from './collection-panel.js';
import { startCollectionSelection } from './device-collection-create.js';
import { entityCanvasLayer, canEditKind, isKindVisible, freezeGroup, kindEditHint } from './canvas-layers.js';
import { createLabelFields } from './device-label-fields.js';
import { bindingOwners, changeBinding, applyBindingHistory } from './entity-bindings.js';
import { canSelectEditorEntity, furnitureEditorLayer, isDeviceLayer, historyTouchesFrozen, snapshotTouchesFrozen } from './editor-layers.js';
import { rebuildZoneMeshes } from "./zones.js";
import { animatedFurniture, setCurtainOpenness, buildFurnitureParts } from "./furniture.js";
import { createFurniturePlacementPreview } from "./furniture-placement-preview.js";
import { furnitureSnapTargets, snapFurniture } from './furniture-snap.js';
import { describeFront, frontOffset } from './furniture-facing.js';
import { canOrient } from './furniture-orientation.js';
import { planFacingEdit } from './furniture-facing-edit.js';
import { initFurnitureCatalog, furnitureGroupName } from './furniture-catalog.js';
import { installAnchoredTransform } from './anchored-transform.js';
import { createSelectionFrame, forwardSelectionPress } from './selection-frame.js';
import { captureSelectionResize, applySelectionResize } from './selection-resize.js';
import { openingHeightConflicts } from './floor-height.js';
import { defaultOpeningSize } from './wall-openings.js';
import { nextDeviceName, refreshDeviceViews, removeDevice } from "./device-state.js";
import { ha } from "./devices-panel.js";
import { applyHaStateToDevice } from "./ha-client.js";
import {
  clearDeviceCatalogSelection,
  hideDeviceCatalog,
  refreshDeviceCatalog,
  showDeviceCatalog,
} from "./device-catalog.js";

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

let wallChainOrigin = null;
let wallChainCount = 0;
let wallChainPoints = [];
let lastWallClickAt = 0;
let lastWallClickPos = null;
let zoneChainPoints = [];
let zoneBoundaryId = null;
let zoneDrag = null;
let pointerDownInfo = null;
let lastZoneClickId = null;
let lastZoneClickAt = 0;
let lastZoneClickPoint = { x: 0, y: 0 };
let rightDownInfo = null;
let originMarker = null;
let snapMarker, alignmentGuide, zoneDraft;
let openingPreview = null;
let wallTransactionBefore = null;
let wallPointSnapshots = [];
const canvasTouches = new Set();
let touchNavigation = false;
let drawingReturnFloor = null;
let furnitureAddPending = false;
let toolRevision = 0;
let selectionFrame = null;

// Roll back only the active transform, never the addition that preceded it.
export function cancelEditorGesture() {
  drawPointer = null;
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
  if (pointerDownInfo?.stroke) setOriginMarker(wallChainOrigin || state.rectDrawStart);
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

let drawingUiKey = '';
let drawPointer = null;
function drawingDraft() {
  return state.currentTool === 'wall' && !!state.wallDrawStart ||
    state.currentTool === 'zone' && zoneChainPoints.length > 0 ||
    state.currentTool === 'rect' && !!state.rectDrawStart;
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
function handleDrawingAction(event) {
  const button = event.target.closest('[data-draw-action]');
  if (!button || button.disabled || button.hidden) return;
  const action = button.dataset.drawAction;
  if (action === 'snap') setSnapEnabled(!state.snapEnabled);
  if (action === 'finish') { finishWallChain(); scheduleAutoSave(); setTool('select'); }
  if (action === 'close') {
    if (state.currentTool === 'zone') finishZoneChain(true);
    else if (!tryCloseWallChain()) toast('至少绘制两段墙才能闭合', 'warn');
  }
  if (action === 'back') {
    if (state.currentTool === 'zone') {
      zoneChainPoints.pop();
      syncZoneDraft();
      setOriginMarker(zoneChainPoints[0] || null);
      previewLine.visible = false;
      setDrawMeasure(false);
      requestRender();
    } else removeLastWallPoint();
  }
  if (action === 'cancel') {
    if (state.currentTool === 'wall') cancelWallChain();
    setTool('select');
  }
  if (action === '3d') {
    setTool('select');
    setViewMode('3d', { instant: true });
  }
  syncDrawingActions();
}

function syncDrawingActions() {
  const tool = state.currentTool;
  const key = [state.editMode, tool, state.viewMode, state.activeFloorId, drawingReturnFloor,
    wallChainCount, !!state.wallDrawStart, !!state.rectDrawStart, zoneChainPoints.length,
    state.snapEnabled].join('|');
  if (key === drawingUiKey) return;
  drawingUiKey = key;
  $('plan-snap-toggle')?.setAttribute('aria-pressed', String(state.snapEnabled));
  $('btn-undo').disabled = !drawingDraft() && !historyState().undo;
  $('btn-redo').disabled = drawingDraft() || !historyState().redo;
  const bar = $('drawing-actions');
  const drawing = state.editMode && isDrawTool();
  bar.classList.toggle('hidden', !drawing);
  if (!drawing) return;
  const zone = tool === 'zone';
  const current = $('drawing-current');
  if (current.dataset.tool !== tool) {
    const icon = document.querySelector('.tool-btn[data-tool="' + tool + '"] svg');
    current.dataset.tool = tool;
    current.replaceChildren(icon.cloneNode(true), { wall: '画墙', rect: '矩形', door: '画门', window: '画窗', zone: '区域' }[tool]);
  }
  const actions = bar.querySelectorAll('[data-draw-action]');
  for (const button of actions) {
    const action = button.dataset.drawAction;
    if (action === 'snap') {
      button.setAttribute('aria-pressed', String(state.snapEnabled));
      button.title = tool === 'door' || tool === 'window'
        ? '沿墙每 10 厘米吸附，关闭后可沿墙自由放置 (N)'
        : zone ? '接近水平或垂直时自动对齐，近距离吸附墙身、端点和网格 (N)'
        : tool === 'wall' ? '接近水平或垂直时自动对齐，吸附墙端、直角、T 形交点和网格 (N)'
        : '吸附到网格和墙体 (N)';
    } else if (action === '3d') {
      button.hidden = state.viewMode !== 'plan' || drawingReturnFloor !== state.activeFloorId;
    } else if (action === 'finish') {
      button.hidden = tool !== 'wall';
      button.disabled = !wallChainCount;
    } else if (action === 'back' || action === 'close') {
      button.hidden = tool !== 'wall' && !zone;
      button.disabled = action === 'back' ? !drawingDraft() : zone ? zoneChainPoints.length < 3 : wallChainCount < 2;
    }
  }
}

function applyDrawingSnapshot(snapshot) {
  const swapped = swapFloorTransaction({ type: 'floorTransaction', value: snapshot }, captureCurrentFloorData());
  if (swapped) applyFloorSnapshot(swapped.next, { clearHistory: false });
}

export function cancelWallChain() {
  const before = wallTransactionBefore;
  wallTransactionBefore = null;
  finishWallChain();
  if (before) { applyDrawingSnapshot(before); scheduleAutoSave(); }
  syncDrawingActions();
}

export function removeLastWallPoint() {
  if (!state.wallDrawStart) return;
  if (wallChainPoints.length < 2) { cancelWallChain(); return; }
  const points = wallChainPoints.slice(0, -1);
  const snapshots = wallPointSnapshots.slice();
  const restore = snapshots.pop();
  const before = wallTransactionBefore;
  wallTransactionBefore = null;
  applyDrawingSnapshot(restore);
  wallTransactionBefore = before;
  wallPointSnapshots = snapshots;
  wallChainPoints = points;
  wallChainOrigin = points[0];
  wallChainCount = points.length - 1;
  state.wallDrawStart = points.at(-1);
  lastWallClickAt = 0;
  setWallPreview(state.wallDrawStart, state.wallDrawStart);
  setOriginMarker(wallChainOrigin);
  scheduleAutoSave();
  syncDrawingActions();
}

function addFurnitureAtPoint(type, hit, options, dropped = false) {
  if (!hit || !state.editMode || !isFloorSceneReady()) return null;
  if (!canEditKind('furniture')) { toast(kindEditHint('furniture'), 'warn'); return null; }
  const f = createFurniture(type, hit.x, hit.z, 0, options);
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
    const hit = await centerPlacement({ height: 0 });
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
  furniturePlacementPreview.show(state.pendingFurnitureType, hitFloor(e));
}

function attachedOpenings(id) {
  return [...entities.values()].filter(o => ['door','window'].includes(o.userData.kind) && o.userData.wallId === id);
}

function positionOpenings(openings) {
  for (const { id, x, z, rotY } of openings || []) {
    const obj = entities.get(id);
    if (!obj) continue;
    obj.position.x = x;
    obj.position.z = z;
    obj.rotation.y = rotY;
    obj.updateMatrixWorld(true);
  }
}

// Keep offsets in wall space. Anchored resizes move the wall centre but
// should not drag its doors along the wall if the fixed end hasn't moved.
function openingPositions({ x,z,rotY:angle,length }, before) {
  const dx = Math.cos(angle), dz = -Math.sin(angle);
  const shift = length === before.length ? 0 : (x - before.x) * dx + (z - before.z) * dz;
  const next = [];
  for (const o of before.openings) {
    const at = (o.x - before.x) * Math.cos(before.rotY) - (o.z - before.z) * Math.sin(before.rotY) - shift;
    if (Math.abs(at) + o.width / 2 + .04 > length / 2 + 1e-6) return false;
    next.push({ id: o.id, x: x + at * dx, z: z + at * dz, rotY: o.rotY + angle - before.rotY });
  }
  return next;
}

// Compute and validate the entire junction before moving any other object.
// An endpoint is shared only if it coincides, not just because a wall is close.
function planWallMove(wall, before) {
  const pose=transformSnapshot(wall);
  const changes=[{ object:wall, pose, before }];
  const areas=[];
  let previous;
  if (state.linkWallEnds) {
    const old=wallEndpoints({position:before,rotation:{y:before.rotY},userData:before});
    const end=wallEndpoints(wall);
    const remap=(x,z)=>{
      for (const i of [1,2]) {
        const a=old['x'+i], b=old['z'+i], p=end['x'+i], q=end['z'+i];
        if (Math.hypot(a-x,b-z)<.001 && Math.hypot(p-a,q-b)>.000001) return {x:p,z:q};
      }
    };
    for (const other of entities.values()) {
      if (other===wall || other.userData.kind!=='wall') continue;
      const {x1,z1,x2,z2}=wallEndpoints(other);
      const first=remap(x1,z1), second=remap(x2,z2);
      if (!first && !second) continue;
      const a=first || {x:x1,z:z1}, b=second || {x:x2,z:z2};
      const length=Math.hypot(b.x-a.x,b.z-a.z);
      if (length<.2) return '联动后相邻墙过短';
      changes.push({object:other,before:entitySnapshot(other),pose:{
        x:(a.x+b.x)/2,z:(a.z+b.z)/2,rotY:-Math.atan2(b.z-a.z,b.x-a.x),length
      }});
    }
    for (const zone of state.zones) {
      if (!hasBoundary(zone)) continue;
      const points=zone.points.map(p=>remap(p.x,p.z) || p);
      if (!points.some((p,i)=>p!==zone.points[i])) continue;
      if (!canEditKind('zone')) return '墙体移动会联动区域，' + kindEditHint('zone');
      if (!validAreaBoundary(points)) return '联动后区域边界交叉或重叠';
      areas.push({zone,points});
    }
    if (changes.length>1 || areas.length) {
      previous=captureCurrentFloorData();
      Object.assign(previous.walls.find(w=>w.id===before.id),old);
    }
  }
  for (const change of changes) {
    if (change.before.openings.length && !canEditKind('door')) return '墙体移动会联动门窗，' + kindEditHint('door');
    change.openings=openingPositions(change.pose,change.before);
    if (!change.openings) return '墙长不足以容纳门窗，请先调整门窗位置';
  }
  return {changes,areas,previous};
}

function applyWallMove({changes,areas}) {
  for (const {object,pose,openings} of changes) {
    object.position.x=pose.x;object.position.z=pose.z;
    object.rotation.y=pose.rotY;
    object.userData.length=object.userData._baseLength=pose.length;
    positionOpenings(openings);
    reindexWall(object);
  }
  for (const {object} of changes.slice(1)) rebuildWallGeometry(object);
  for (const {zone,points} of areas) {
    zone.points=points;
    if (!containsPoint(points,zone)) Object.assign(zone,areaCenter(points));
  }
  if (areas.length) refreshAreas();
}

function entitySnapshot(obj) {
  if (!obj?.userData?.id) return null;
  const u = obj.userData;
  return {
    id: u.id, kind: u.kind, type: u.type, name: u.name,
    x: obj.position.x, y: obj.position.y, z: obj.position.z, rotY: obj.rotation.y,
    scale: { x: obj.scale.x, y: obj.scale.y, z: obj.scale.z },
    width: u.width, height: u.height, thickness: u.thickness, length: u.length,
    openAngle: u.openAngle, sillHeight: u.sillHeight, wallId: u.wallId,
    entityId: u.entityId, feedbackDeviceId: u.feedbackDeviceId,
    openness: u.openness, running: u.running, fanSpeed: u.fanSpeed,
    label: u.label ? { ...u.label } : undefined, modelHidden: !!u.modelHidden,
    ...(u.kind === 'device' ? { deviceOrganization: captureDeviceOrganization(state) } : {}),
    ...(u.kind === 'wall' ? { openings: attachedOpenings(u.id).map(entitySnapshot) } : {}),
  };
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
  const changed = editEntity(obj, (target) => { target.rotation.y += Math.PI / 2; });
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

function transformSnapshot(obj) {
  return obj ? {
    x: obj.position.x, y: obj.position.y, z: obj.position.z, rotY: obj.rotation.y,
    sx: obj.scale.x, sy: obj.scale.y, sz: obj.scale.z,
    length: obj.userData?.length,
  } : null;
}

function transformsDiffer(a, b) {
  if (!a || !b) return false;
  return ["x", "y", "z", "rotY", "sx", "sy", "sz", "length"].some((k) =>
    Number.isFinite(a[k]) && Number.isFinite(b[k]) && Math.abs(a[k] - b[k]) > 1e-6
  );
}

function isDrawTool(tool = state.currentTool) {
  return DRAW_TOOLS.includes(tool);
}

/** Plan-view assist using screen pixels — robust when zoom/fit varies. */
function findNearestWallAtScreen(clientX, clientY, maxPx) {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  let best = null;
  let bestD = maxPx;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  for (const [, obj] of entities) {
    if (obj.userData?.kind !== "wall") continue;
    const ep = wallEndpoints(obj);
    a.set(ep.x1, 0.05, ep.z1).project(camera);
    b.set(ep.x2, 0.05, ep.z2).project(camera);
    // skip if both behind camera
    if (a.z > 1 && b.z > 1) continue;
    const ax = (a.x * 0.5 + 0.5) * rect.width + rect.left;
    const ay = (-a.y * 0.5 + 0.5) * rect.height + rect.top;
    const bx = (b.x * 0.5 + 0.5) * rect.width + rect.left;
    const by = (-b.y * 0.5 + 0.5) * rect.height + rect.top;
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    let t = 0;
    if (lenSq > 1e-6) {
      t = ((clientX - ax) * dx + (clientY - ay) * dy) / lenSq;
      t = Math.max(0, Math.min(1, t));
    }
    const px = ax + dx * t;
    const py = ay + dy * t;
    const d = Math.hypot(clientX - px, clientY - py);
    if (d < bestD) {
      bestD = d;
      best = obj;
    }
  }
  return best;
}

// About ten screen pixels in plan view, bounded so zooming out never pulls
// a wall or piece of furniture across a distant gap.
function planPixelSize() {
  if (!camera.isOrthographicCamera) return .014;
  // The editor uses camera view offsets to fit the area between the panels.
  return 2 / (camera.projectionMatrix.elements[5] * Math.max(1, canvas.clientHeight));
}

function magnetRadius() {
  return THREE.MathUtils.clamp(planPixelSize() * 10, .065, .18);
}

function furnitureTargets(object) {
  const walls = isKindVisible('wall') ? collectWallSegments() : [];
  return furnitureSnapTargets(object, walls, entities.values());
}

function collectWallSegments() {
  const segs = [];
  for (const [, obj] of entities) {
    if (obj.userData?.kind !== "wall") continue;
    const ep = wallEndpoints(obj);
    segs.push({
      id: obj.userData.id,
      x1: ep.x1,
      z1: ep.z1,
      x2: ep.x2,
      z2: ep.z2,
      thickness: obj.userData.thickness,
      obj,
    });
  }
  return segs;
}

function ensureDrawHelpers() {
  if (!alignmentGuide) {
    const overlay = { color: 0xffbe56, transparent: true, depthTest: false, depthWrite: false, toneMapped: false };
    alignmentGuide = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
      new THREE.LineDashedMaterial({ ...overlay, dashSize: 6, gapSize: 4 })
    );
    alignmentGuide.name = 'drawing-alignment';
    alignmentGuide.geometry.setAttribute('lineDistance', new THREE.Float32BufferAttribute([0, 0], 1));
    snapMarker = new THREE.Mesh(new THREE.RingGeometry(3, 5, 24),
      new THREE.MeshBasicMaterial({ ...overlay, side: THREE.DoubleSide }));
    snapMarker.name = 'drawing-snap';
    snapMarker.rotation.x = -Math.PI / 2;
    for (const helper of [alignmentGuide, snapMarker]) {
      helper.frustumCulled = false;
      helper.renderOrder = 4;
      helper.visible = false;
      previewLine.add(helper);
    }
  }
  if (!originMarker) {
    originMarker = new THREE.Mesh(
      new THREE.RingGeometry(0.09, 0.16, 28),
      new THREE.MeshBasicMaterial({ color: 0x8de8c3, side: THREE.DoubleSide, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false })
    );
    originMarker.rotation.x = -Math.PI / 2;
    originMarker.position.y = 0.04;
    originMarker.visible = false;
    originMarker.renderOrder = 2;
    scene.add(originMarker);
  }
  if (!openingPreview) {
    openingPreview = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 0.12),
      new THREE.MeshBasicMaterial({ color: 0x8de8c3, transparent: true, opacity: 0.45, depthWrite: false })
    );
    openingPreview.visible = false;
    openingPreview.renderOrder = 2;
    scene.add(openingPreview);
  }
}

function setOriginMarker(pos, closing = false) {
  ensureDrawHelpers();
  if (!pos) {
    originMarker.visible = false;
    requestRender();
    return;
  }
  originMarker.visible = true;
  originMarker.position.set(pos.x, 0.04, pos.z);
  originMarker.scale.setScalar(closing ? 1.35 : 1);
  originMarker.material.color.setHex(closing ? 0xffffff : 0x8de8c3);
  requestRender();
}

function setOpeningPreview(snap, kind) {
  ensureDrawHelpers();
  if (!snap) {
    if (openingPreview.visible) requestRender();
    openingPreview.visible = false;
    return;
  }
  const y = (kind === "window" ? 0.9 : 0) + snap.height / 2;
  openingPreview.visible = true;
  openingPreview.scale.set(snap.width, snap.height, 1);
  openingPreview.position.set(snap.x, y, snap.z);
  openingPreview.rotation.set(0, snap.rotY, 0);
  requestRender();
}

function setPreviewColor(closing) {
  if (previewLine?.material?.color) {
    previewLine.material.color.setHex(closing ? 0xffffff : 0x8de8c3);
  }
}

function syncDrawUi() {
  const placeTools = ["furniture", "device"];
  const drawing =
    state.editMode && (isDrawTool() || placeTools.includes(state.currentTool));
  document.body.classList.toggle("draw-tool", drawing);
  document.body.classList.toggle('structure-drawing', state.editMode && isDrawTool());
  syncOrbitMouseForTool();
}

function maybeSplitWallsAt(x, z, excludeId = null, targetId = null) {
  for (const s of collectWallSegments()) {
    if (targetId && s.id !== targetId) continue;
    if (excludeId && s.id === excludeId) continue;
    const proj = projectPointToSegment(x, z, s.x1, s.z1, s.x2, s.z2);
    // Proximity belongs to the snap resolver. Only a real contact may split a wall.
    if (proj.dist > 1e-6) continue;
    const d1 = hypot2(x, z, s.x1, s.z1);
    const d2 = hypot2(x, z, s.x2, s.z2);
    if (d1 < 0.15 || d2 < 0.15) continue;
    if (!canEditKind('opening') && attachedOpenings(s.id).length) continue;
    if (splitWallAtPoint(s.obj, proj.x, proj.z)) return true;
  }
  return false;
}

function addZoneForClosedPoints(points, { recordUndo = true } = {}) {
  if (!points || points.length < 3) return false;
  const segs = [];
  for (let i = 0; i < points.length - 1; i++) {
    segs.push({ x1: points[i].x, z1: points[i].z, x2: points[i + 1].x, z2: points[i + 1].z });
  }
  const first = points[0];
  const last = points[points.length - 1];
  if (hypot2(first.x, first.z, last.x, last.z) > 0.05) {
    segs.push({ x1: last.x, z1: last.z, x2: first.x, z2: first.z });
  }
  return applyLoopsAsZones(findClosedLoops(segs), { recordUndo });
}

function applyLoopsAsZones(loops, { recordUndo = true } = {}) {
  if (!canEditKind('zone')) return false;
  const before = recordUndo && captureAreas(state);
  let added = false;
  for (const loop of loops) {
    // Walls and the area they enclose are committed as one floor transaction.
    if (state.zones.some(zone => hasBoundary(zone) && zone.points.every(p => containsPoint(loop.points, p)))) continue;
    if (!validAreaBoundary(loop.points)) continue;
    addArea(state, loop.points, nextId('zone'));
    added = true;
  }
  if (added) {
    if (before) pushUndo({ type: 'areaTransaction', value: before });
    refreshAreas();
  }
  return added;
}

function syncZonesFromAllWalls(options) {
  return applyLoopsAsZones(findClosedLoops(collectWallSegments()), options);
}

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
  if (drawPointer) updateDrawingPreview(drawPointer);
  requestRender();
  if (toastMsg) toast(state.snapEnabled ? "自动吸附：开" : "自动吸附：关");
}


function applyLiveTransformConstraints() {
  const obj = state.selected;
  if (!obj) return;
  const mode = anchoredTransform.mode || bubbleHold?.mode || transform.mode;
  if (mode === 'anchored-scale') return;
  // Object transforms are free of the drawing grid, angle steps and axis locks.
  // Keep physical constraints such as openings staying attached to their wall.
  const kind = obj.userData?.kind;
  if (kind === 'door' || kind === 'window') {
    if (mode === 'scale') obj.scale.set(1, 1, 1);
    constrainOpeningToWall(obj);
    if (mode === 'translate') queueOpeningRebuild();
  }
  if (obj.userData?.kind === 'device') { constrainDeviceModel(obj); modelToDevice(obj); }
  else if (obj.userData?.kind !== 'furniture') obj.position.y = 0;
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
  if (!wallPlane && object?.userData.kind !== 'device') return hitFloorRaw(event);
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

export function setDrawMeasure(visible, text = "", clientX = 0, clientY = 0) {
  const el = $("draw-measure");
  if (!el) return;
  if (!visible) {
    el.classList.add("hidden");
    return;
  }
  el.textContent = text;
  el.classList.remove("hidden");
  const area = visibleEditingRect() || { left: 0, right: innerWidth, top: 0, bottom: innerHeight };
  const touch = document.body.classList.contains('touch-input');
  el.style.left = `${Math.max(area.left + 8, Math.min(clientX + 18, area.right - el.offsetWidth - 8))}px`;
  el.style.top = `${Math.max(area.top + 8, Math.min(touch ? clientY - el.offsetHeight - 36 : clientY + 18, area.bottom - el.offsetHeight - 8))}px`;
}

export function startZoneBoundary(id) {
  if (!isFloorSceneReady() || !canEditKind('zone')) return false;
  const zone = getZone(id);
  if (!zone || hasBoundary(zone)) return false;
  setTool('zone', { boundary: zone });
  return zoneBoundaryId === id;
}

// Keep the already placed sides visible as references for the next guide.
// These are editor helpers only, never actual wall or area geometry.
function syncZoneDraft() {
  if (zoneDraft) {
    scene.remove(zoneDraft);
    zoneDraft.geometry.dispose();
    zoneDraft = null;
  }
  if (zoneChainPoints.length >= 2) {
    const points = zoneChainPoints.map(p => new THREE.Vector3(p.x, .05, p.z));
    zoneDraft = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), previewLine.material);
    zoneDraft.renderOrder = previewLine.renderOrder;
    zoneDraft.name = 'drawing-area-draft';
    scene.add(zoneDraft);
  }
  requestRender();
}

export function finishZoneChain(commit = false, boundary = zoneChainPoints) {
  let zone;
  if (commit && boundary.length >= 3 && canEditKind('zone')) {
    if (!validAreaBoundary(boundary)) {
      toast('区域边界不能交叉或重叠，请撤回上一点后重画', 'warn');
      return;
    }
    const area = Math.abs(polygonArea(boundary));
    const existing = state.zones.find(item => hasBoundary(item) && Math.abs(Math.abs(polygonArea(item.points)) - area) < 1e-6
      && boundary.every(p => containsPoint(item.points, p)) && item.points.every(p => containsPoint(boundary, p)));
    if (existing && zoneBoundaryId) {
      toast(`该边界已属于「${existing.name}」，请撤回上一点后重画`, 'warn');
      return;
    }
    if (existing) {
      zone = existing;
      toast('该范围已有区域，可直接改名');
    } else {
      const before = captureAreas(state);
      zone = addArea(state, boundary, nextId('zone'), zoneBoundaryId);
      if (!zone) {
        toast('待补画区域已变更，请重新选择', 'warn');
        setTool('select');
        return;
      }
      pushUndo({ type: 'areaTransaction', value: before });
      refreshAreas();
      const completed = before.zones.some(item => item.id === zone.id);
      toast(completed ? `已补画「${zone.name}」的边界` : '已创建区域，可在右侧命名', 'success');
    }
  }
  zoneChainPoints = [];
  syncZoneDraft();
  zoneBoundaryId = null;
  previewLine.visible = false;
  setOriginMarker(null);
  setDrawMeasure(false);
  if (zone) {
    setTool('select');
    openZonePanel(zone.id);
  }
  syncDrawingActions();
}

export function finishWallChain() {
  cancelEditorGesture();
  const transactionBefore = wallTransactionBefore;
  const hasSegments = wallChainCount > 0;
  state.wallDrawStart = null;
  wallChainOrigin = null;
  wallChainCount = 0;
  wallChainPoints = [];
  wallPointSnapshots = [];
  lastWallClickAt = 0;
  lastWallClickPos = null;
  previewLine.visible = false;
  setPreviewColor(false);
  setOriginMarker(null);
  setDrawMeasure(false);
  if (state.currentTool === "wall") {
    const hint = $("hint");
    if (hint) hint.textContent = "点击加点 · 绘制操作条完成或闭合 · 双指平移和缩放";
  }
  const b = computeBoundsFromWalls();
  if (b) {
    state.floorBounds = b;
    buildFloors(state.floorBounds);
  }
  if (transactionBefore) {
    const action = hasSegments ? createFloorTransaction(transactionBefore, captureCurrentFloorData()) : null;
    wallTransactionBefore = null;
    if (action) pushUndo(action);
  }
  syncDrawingActions();
}

export function tryCloseWallChain() {
  if (!state.wallDrawStart || !wallChainOrigin || wallChainCount < 2) return false;
  const o = wallChainOrigin;
  const s = state.wallDrawStart;
  const len = hypot2(s.x, s.z, o.x, o.z);
  if (len >= 0.15) {
    const wall = createWall(s.x, s.z, o.x, o.z, { recordUndo: false });
    maybeSplitWallsAt(s.x, s.z, wall.userData.id);
    maybeSplitWallsAt(o.x, o.z, wall.userData.id);
  }
  const pts = [...wallChainPoints, { x: o.x, z: o.z }];
  const named = addZoneForClosedPoints(pts, { recordUndo: false });
  if (!named) syncZonesFromAllWalls({ recordUndo: false });
  finishWallChain();
  scheduleAutoSave();
  toast(named ? "墙体已闭合 · 已划分区域" : "墙体已闭合", "success");
  return true;
}

function setPointerFromEvent(e) {
  const rect = canvas.getBoundingClientRect();
  pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
}

export function hitFloorRaw(e) {
  setPointerFromEvent(e);
  raycaster.setFromCamera(pointer, camera);
  const hit = new THREE.Vector3();
  if (raycaster.ray.intersectPlane(floorPlane, hit)) {
    hit.y = 0;
    return hit;
  }
  return null;
}

export function hitFloor(e) {
  const hit = hitFloorRaw(e);
  if (!hit) return null;
  if (state.snapEnabled) {
    hit.x = snapVal(hit.x, GRID);
    hit.z = snapVal(hit.z, GRID);
  }
  return hit;
}

/** Snap object to nearest wall if within 0.3m */
function projectedFurnitureExtent(obj, nx, nz, side) {
  let extent = 0;
  obj.updateWorldMatrix(true, true);
  const point = new THREE.Vector3();
  const origin = obj.getWorldPosition(new THREE.Vector3());
  obj.traverseVisible((part) => {
    if (!part.isMesh || !part.geometry || part.userData?.pickProxy) return;
    if (!part.geometry.boundingBox) part.geometry.computeBoundingBox();
    const box = part.geometry.boundingBox;
    if (!box || box.isEmpty()) return;
    for (const x of [box.min.x, box.max.x]) {
      for (const y of [box.min.y, box.max.y]) {
        for (const z of [box.min.z, box.max.z]) {
          point.set(x, y, z).applyMatrix4(part.matrixWorld).sub(origin);
          extent = Math.max(extent, -(point.x * nx + point.z * nz) * side);
        }
      }
    }
  });
  return extent;
}

function applyFurnitureWallSnap(obj) {
  if (obj?.userData?.kind !== "furniture") return false;
  const px = obj.position.x;
  const pz = obj.position.z;
  const SNAP_DIST = 0.3;
  let bestDist = SNAP_DIST;
  let bestX = null;
  let bestZ = null;

  for (const [, wall] of entities) {
    if (wall.userData?.kind !== "wall") continue;
    const ep = wallEndpoints(wall);
    const dx = ep.x2 - ep.x1;
    const dz = ep.z2 - ep.z1;
    const lenSq = dx * dx + dz * dz;
    if (lenSq < 1e-6) continue;
    let t = ((px - ep.x1) * dx + (pz - ep.z1) * dz) / lenSq;
    t = Math.max(0, Math.min(1, t));
    const cx = ep.x1 + t * dx;
    const cz = ep.z1 + t * dz;
    const nx = -dz / Math.sqrt(lenSq);
    const nz = dx / Math.sqrt(lenSq);
    const side = (px - cx) * nx + (pz - cz) * nz >= 0 ? 1 : -1;
    const clearance = projectedFurnitureExtent(obj, nx, nz, side) + WALL_T / 2 + 0.05;
    const gap = Math.max(0, Math.hypot(px - cx, pz - cz) - clearance);
    if (gap < bestDist) {
      bestDist = gap;
      bestX = cx + nx * clearance * side;
      bestZ = cz + nz * clearance * side;
    }
  }
  if (bestX !== null) {
    obj.position.x = bestX;
    obj.position.z = bestZ;
    return true;
  }
  return false;
}

export function snapToNearestWall(obj = state.selected) {
  const changed = editEntity(obj, applyFurnitureWallSnap);
  if (changed) toast("已贴墙");
  return changed;
}

function openingWidthOf(obj) {
  const k = obj?.userData?.kind;
  if (k === "window") return obj.userData.width || 1.2;
  return obj?.userData?.width || 0.85;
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

export function constrainWallPoint(hit, start) {
  const zone = state.currentTool === 'zone';
  const wall = state.currentTool === 'wall';
  const segments = state.snapEnabled && isKindVisible('wall') ? collectWallSegments() : [];
  const radius = Math.min(.1, 6 * planPixelSize());
  const origin = zone ? zoneChainPoints.length >= 3 && zoneChainPoints[0]
    : start && start === state.wallDrawStart && wallChainCount >= 2 && wallChainOrigin;
  const point = resolveDrawingPoint(hit, {
    start, origin, snap: state.snapEnabled,
    wallRadius: wall ? magnetRadius() : undefined,
    zoneRadius: zone ? radius : undefined, segments,
  });
  if (!start || !(wall || zone)) return point;
  const aligned = state.snapEnabled ? alignDrawingEndpoint(start, hit, point, segments, radius, zone) : point;
  if (zone) {
    const boundary = closingAreaLoop(zoneChainPoints, aligned, state.snapEnabled ? radius : 0);
    if (boundary) return { ...boundary[0], y: 0, close: true, boundary, magnet: '闭合' };
  }
  return aligned;
}

function alignDrawingEndpoint(start, hit, point, segments, radius, zone) {
  // Completed wall strokes are already in segments. An open area has no
  // implicit closing edge until the user actually closes the contour.
  function addEdges(points, closed) {
    for (let i = closed ? 0 : 1; i < points.length; i++) {
      const a = points[i - 1] || points.at(-1), b = points[i];
      segments.push({ x1: a.x, z1: a.z, x2: b.x, z2: b.z });
    }
  }
  if (isKindVisible('zone')) {
    for (const area of state.zones) if (hasBoundary(area)) addEdges(area.points, true);
    if (zone) addEdges(zoneChainPoints, false);
  }
  return alignParallelEndpoint(start, hit, point, segments, radius);
}

function openingPoint(raw, kind) {
  if (!raw) return null;
  const { width } = defaultOpeningSize(kind);
  const snap = findOpeningOnSegments(raw.x, raw.z, collectWallSegments(), width, OPENING_SNAP_DIST, state.snapEnabled ? GRID : 0);
  if (!snap) return null;
  const size = defaultOpeningSize(kind, entities.get(snap.id).userData.height);
  return size && { ...snap, ...size };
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
  if (!isDrawTool(tool)) drawingReturnFloor = null;
  if (state.editMode && isDrawTool(tool) && state.viewMode === '3d') {
    drawingReturnFloor = state.activeFloorId;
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
    zoneBoundaryId = boundary?.id ?? null;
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

export function refreshEditPanel() {
  if (state.selected?.userData.kind === 'device') { openDevicePanel(state.selected.userData.id, { refreshOnly: true }); return; }
  const title = $("edit-panel-title");
  const typeEl = $("edit-panel-type");
  const body = $("edit-panel-body");
  if (!title || !body) return;
  if (!state.selected) {
    title.textContent = "属性";
    if (typeEl) typeEl.textContent = "未选中";
    body.innerHTML = '<p class="empty-hint">开启吸附后，接近水平或垂直时自动对齐，其他方向可画斜线。<br/>双指平移和缩放视角</p>';
    return;
  }

  const u = state.selected.userData;
  title.textContent = u.name || (u.kind === "wall" ? "墙体" : u.kind === "door" ? "门" : u.kind === "window" ? "窗户" : "家具");
  if (typeEl) typeEl.textContent = u.kind === "wall" ? "墙体" : u.kind === "door" ? "门" : u.kind === "window" ? "窗户" : `3D 模型 · ${furnitureGroupName(u.type)}`;
  const rot = ((state.selected.rotation.y * 180) / Math.PI).toFixed(1);
  const rotation = `<div class="field"><label for="ep-rot">旋转角度 (°)</label><input type="number" step="1" id="ep-rot" value="${rot}" /></div>`;

  let extra = "";
  if (u.kind === "wall") {
    extra = `
      <div class="field-row">
        <div class="field"><label for="ep-length">长度 (m)</label><input type="number" step="0.1" min="0.2" id="ep-length" value="${u.length.toFixed(2)}" /></div>
        <div class="field"><label for="ep-anchor">长度锚点</label>
          <select id="ep-anchor"><option value="center">中心</option><option value="start">起点</option><option value="end">终点</option></select>
        </div>
      </div>
      <div class="field-row">
        <div class="field"><label for="ep-height">高度 (m)</label><input type="number" step="0.05" min="0.3" max="4" id="ep-height" value="${u.height.toFixed(2)}" /></div>
        <div class="field"><label for="ep-thick">厚度（固定）</label><input id="ep-thick" value="${Math.round(u.thickness * 1000)} mm" readonly /></div>
      </div>
      ${rotation}`;
  } else if (u.kind === "door") {
    extra = `
      <div class="field-row">
        <div class="field"><label for="ep-door-w">洞口宽度 (m)</label><input type="number" step="0.05" min="0.2" id="ep-door-w" value="${(u.width ?? 0.85).toFixed(2)}" /></div>
        <div class="field"><label for="ep-door-h">洞口高度 (m)</label><input type="number" step="0.05" min="0.2" max="10" id="ep-door-h" value="${(u.height ?? WALL_H).toFixed(2)}" /></div>
      </div>`;
  } else if (u.kind === "window") {
    extra = `
      <div class="field-row">
        <div class="field"><label for="ep-win-w">宽度 (m)</label><input type="number" step="0.05" min="0.2" id="ep-win-w" value="${(u.width ?? 1.2).toFixed(2)}" /></div>
        <div class="field"><label for="ep-win-h">高度 (m)</label><input type="number" step="0.05" min="0.2" max="10" id="ep-win-h" value="${(u.height ?? 1).toFixed(2)}" /></div>
      </div>
      <div class="field"><label for="ep-win-sill">窗台高度 (m)</label><input type="number" step="0.05" min="0" max="10" id="ep-win-sill" value="${(u.sillHeight ?? 0.9).toFixed(2)}" />
        <p class="field-hint">在 3D 视图中拖动选框内部，可沿墙左右、上下移动窗户。</p></div>`;
  } else {
    extra = rotation;
    if (u.kind === 'furniture' && !u.modelHidden && frontOffset(u.type) !== null) {
      extra += `<div class="ep-facing-row"><span id="ep-facing"></span>
        ${canOrient(furnitureModel(u.type)?.group) ? '<button type="button" id="ep-auto-facing">自动校正</button>' : ''}
        <button type="button" id="ep-flip-facing">翻转 180°</button></div>`;
    }
    if (furnitureDomains[u.type]) {
      extra += `
      <div class="field"><label for="ep-entity">绑定 HA ${furnitureDomains[u.type].join(' / ')}</label>
        <select id="ep-entity"><option value="">— 未绑定 —</option></select>
      </div><p class="field-hint">设备控制请返回预览模式</p>`;
      if (furnitureDomains[u.type][0] === "cover" && !u.entityId) {
        extra += `<div class="field"><label for="ep-open">开合 (0 关 · 100 开)</label>
          <input type="range" id="ep-open" min="0" max="100" value="${Math.round((u.openness || 0) * 100)}" /></div>`;
      }
    } else if (supportsPowerFeedback(u.type)) {
      extra += `<div class="field"><label for="ep-feedback-device">电源指示来源（只读）</label>
        <select id="ep-feedback-device"><option value="">不显示电源状态</option></select>
      </div><p class="field-hint">${state.devices.some(d => d.type === 'switch')
        ? '预览时跟随本层开关显示通电状态，不控制设备。'
        : '本层暂无开关。可在「电器」中添加开关。'}</p>`;
    }
  }

  body.innerHTML = `
    <div class="field"><label for="ep-name">名称</label><input type="text" id="ep-name" value="${escapeHtml(u.name || "")}" /></div>
    ${extra}`;
  showFurnitureFacing();
  $('ep-auto-facing')?.addEventListener('click', () => adjustSelectedFacing(false));
  $('ep-flip-facing')?.addEventListener('click', () => adjustSelectedFacing(true));
  if (u.kind === 'furniture' && furnitureDomains[u.type]?.length) {
    const object = state.selected;
    const modelField = document.createElement('div'); modelField.className = 'field';
    const caption = document.createElement('label'); caption.htmlFor = 'ep-model-display'; caption.textContent = '模型';
    const select = document.createElement('select'); select.id = 'ep-model-display';
    select.add(new Option(furnitureModel(u.type)?.name || '当前模型', 'model'));
    select.add(new Option('无模型', 'none')); select.value = u.modelHidden ? 'none' : 'model';
    modelField.append(caption, select); body.querySelector('.field').after(modelField);
    select.addEventListener('change', () => editEntity(object, () => { u.modelHidden = select.value === 'none'; }, { refresh: false }));
    const labels = createLabelFields('ep-label', { getValue: () => u.label, enabled: () => canEditKind('furniture') && state.selected === object,
      change: label => editEntity(object, () => { u.label = label; }, { refresh: false }) });
    body.append(labels.element); labels.sync(u.id);
  }
  for (const input of body.querySelectorAll('input:not([type=checkbox]):not([type=range])')) syncEditorField(input, input.value, u.id);
  const bind = (id, fn) => $(id)?.addEventListener("change", (event) => {
    const obj = state.selected;
    const input = event.target;
    if (input.type === "number") {
      const min = input.min === "" ? -Infinity : Number(input.min);
      const max = input.max === "" ? Infinity : Number(input.max);
      const value = parseFiniteInput(input.value, min, max);
      input.setAttribute("aria-invalid", String(value === null));
      if (value === null) { showFieldError(input, '请输入有效范围内的数字'); return; }
      input.setCustomValidity("");
      if (input.id === 'ep-height' && u.kind === 'wall') {
        const openings = [...entities.values()].map(entity => entity.userData);
        const conflicts = openingHeightConflicts({
          doors: openings.filter(item => item.kind === 'door'),
          windows: openings.filter(item => item.kind === 'window'),
        }, value, u.id);
        if (conflicts.length) {
          input.setAttribute('aria-invalid', 'true');
          input.setCustomValidity(`墙高低于门窗顶部：${conflicts.map(item => item.name || item.id).join('、')}`);
          showFieldError(input, input.validationMessage); return;
        }
      }
      if (/^ep-(door|win)-(w|h|sill)$/.test(input.id)) {
        const wall = entities.get(u.wallId);
        const height = input.id.endsWith('-h') ? value : (u.height ?? (u.kind === 'door' ? WALL_H : 1));
        const sill = u.kind === 'window' ? (input.id.endsWith('-sill') ? value : (u.sillHeight ?? 0.9)) : 0;
        const width = input.id.endsWith('-w') ? value : u.width;
        const reason = wall && width > wall.userData.length - 0.08 + 1e-6 ? '洞口宽度超出所属墙体可用长度'
          : height + sill > (wall?.userData.height ?? state.floorHeight ?? WALL_H) + 1e-6 ? '洞口顶部不能超过墙高' : '';
        if (reason) {
          input.setAttribute('aria-invalid', 'true'); input.setCustomValidity(reason);
          showFieldError(input, reason); return;
        }
      }
    }
    editEntity(obj, () => fn(event), { refresh: false });
    commitEditorField(input);
  });
  bind("ep-name", (e) => {
    u.name = e.target.value;
    title.textContent = u.name;
  });
  bind("ep-rot", (e) => {
    if (u.kind === "door" || u.kind === "window") {
      constrainOpeningToWall(state.selected);
      attachGizmoIfNeeded();
      return;
    }
    const deg = Number(e.target.value);
    state.selected.rotation.y = (deg * Math.PI) / 180;
    attachGizmoIfNeeded();
  });

  if (u.kind === "wall") {
    const applyWall = (e) => {
      const anchor = $("ep-anchor")?.value || "center";
      if (e.target.id === "ep-length") setWallLength(state.selected, Number(e.target.value), anchor);
      if (e.target.id === "ep-height") u.height = Number(e.target.value);
      attachGizmoIfNeeded();
    };
    bind("ep-length", applyWall);
    bind("ep-height", applyWall);
    bind("ep-anchor", applyWall);
  } else if (u.kind === "door") {
    const applyDoor = (e) => {
      if (e.target.id === 'ep-door-w') u.width = Number(e.target.value);
      if (e.target.id === 'ep-door-h') u.height = Number(e.target.value);
      refreshOpeningMarker(state.selected);
      constrainOpeningToWall(state.selected);
      rebuildOpeningsFor(state.selected);
    };
    bind("ep-door-w", applyDoor);
    bind("ep-door-h", applyDoor);
  } else if (u.kind === "window") {
    const applyWin = (e) => {
      if (e.target.id === "ep-win-w") u.width = Number(e.target.value);
      if (e.target.id === "ep-win-h") u.height = Number(e.target.value);
      if (e.target.id === "ep-win-sill") u.sillHeight = Number(e.target.value);
      refreshOpeningMarker(state.selected);
      constrainOpeningToWall(state.selected);
      rebuildOpeningsFor(state.selected);
    };
    bind("ep-win-w", applyWin);
    bind("ep-win-h", applyWin);
    bind("ep-win-sill", applyWin);
  } else {
    const feedback = $("ep-feedback-device");
    if (feedback) {
      for (const device of state.devices) {
        if (device.type !== 'switch') continue;
        const label = [device.room, device.name || device.id].filter(Boolean).join(' · ');
        feedback.add(new Option(label, device.id));
      }
      feedback.value = u.feedbackDeviceId || '';
      if (u.feedbackDeviceId && !feedback.value) {
        const missing = new Option('来源开关已失效', u.feedbackDeviceId, false, true);
        missing.disabled = true;
        feedback.add(missing);
      }
      feedback.disabled = feedback.options.length === 1;
      bind('ep-feedback-device', () => {
        u.feedbackDeviceId = state.devices.find(d => d.type === 'switch' && d.id === feedback.value)?.id || null;
      });
    }
    const ent = $("ep-entity");
    if (ent) {
      const domains = furnitureDomains[u.type];
      const list = ha.status === "connected" ? ha.listEntities(domains) : [];
      for (const st of list) {
        const opt = document.createElement("option");
        opt.value = st.entity_id;
        opt.textContent = `${st.attributes?.friendly_name || st.entity_id}`;
        ent.appendChild(opt);
      }
      if (u.entityId && ![...ent.options].some((o) => o.value === u.entityId)) {
        const opt = document.createElement("option");
        opt.value = u.entityId;
        opt.textContent = u.entityId;
        ent.appendChild(opt);
      }
      ent.value = u.entityId || "";
      const target = { kind: 'furniture', id: u.id };
      ent.addEventListener('change', event => {
        if (state.selected?.userData !== u || ha.status !== 'connected'
          || (ent.value && !domains.includes(ent.value.split('.')[0]))
          || !changeBinding(target, ent.value || null, event.detail)) ent.value = u.entityId || '';
      });
      attachEntityPicker(ent, {
        isConnected: () => ha.status === 'connected',
        getEntities: () => ha.listEntities(domains),
        getState: id => ha.getState(id),
        isEnabled: () => canEditKind('furniture') && state.selected?.userData.id === u.id,
        getBindingOwners: () => bindingOwners(target),
      });
    }
    $("ep-device-control")?.addEventListener("click", () => openFurniturePanel(state.selected));
    const openInput = $("ep-open");
    let openBefore = null;
    openInput?.addEventListener("pointerdown", () => { openBefore = entitySnapshot(state.selected); });
    openInput?.addEventListener("input", (e) => {
      if (!openBefore) openBefore = entitySnapshot(state.selected);
      const t = Number(e.target.value) / 100;
      setCurtainOpenness(state.selected, t);
    });
    openInput?.addEventListener("change", () => {
      finishEntityEdit(state.selected, openBefore, { refresh: false });
      openBefore = null;
    });
  }
}

function syncEditPanelNumbers() {
  if (!state.selected) return;
  const set = (id, v) => {
    const el = $(id);
    if (el && document.activeElement !== el) el.value = v;
  };
  set("ep-rot", ((state.selected.rotation.y * 180) / Math.PI).toFixed(1));
  showFurnitureFacing();
  const u = state.selected.userData;
  if (u.kind === "wall") {
    set("ep-length", u.length.toFixed(2));
    set("ep-height", u.height.toFixed(2));
  } else if (u.kind === 'door' || u.kind === 'window') {
    const prefix = u.kind === 'door' ? 'ep-door' : 'ep-win';
    set(`${prefix}-w`, (u.width ?? .85).toFixed(2)); set(`${prefix}-h`, (u.height ?? 1).toFixed(2));
    if (u.kind === 'window') set('ep-win-sill', (u.sillHeight ?? .9).toFixed(2));
  }
}

export function deleteSelected() {
  if (!state.editMode) return;
  const kind = state.selected?.userData.kind || (state.selectedDeviceId || state.selectedCollectionId ? 'device' : 'zone');
  if (!canEditKind(kind)) return;
  if (selectionFrame?.active) cancelEditorGesture();
  if (state.selected?.userData.kind === 'device') {
    const id = state.selected.userData.id;
    deselect();
    transactDeviceOrganization('删除设备', draft => removeDeviceOrganization(draft, { kind: 'device', id }));
    hidePanel('control-panel'); return;
  }
  if (!state.selected) {
    if (state.selectedCollectionId) {
      transactDeviceOrganization('解散合集', draft => removeDeviceOrganization(draft, { kind: 'collection', id: state.selectedCollectionId }));
      state.selectedCollectionId = null;
      hidePanel('collection-panel');
      return;
    }
    if (state.selectedDeviceId) {
      const dev = state.devices.find((item) => item.id === state.selectedDeviceId);
      if (dev) {
        transactDeviceOrganization('删除设备', draft => removeDeviceOrganization(draft, { kind: 'device', id: dev.id }));
        state.selectedDeviceId = null;
        hidePanel('control-panel');
        toast("已删除设备");
        return;
      }
    }
    if (state.selectedZoneId) { $('btn-delete-zone')?.click(); return; }
    toast("请先选中对象");
    return;
  }
  const u = state.selected.userData;
  if (u.kind === "wall") {
    const openings = attachedOpenings(u.id);
    if (openings.length) {
      if (!canEditKind('door')) return toast(kindEditHint('door'), 'warn');
      const wall = state.selected;
      void showConfirm(`这面墙上有 ${openings.length} 个门窗。将随墙一起删除，可一并撤销。`,
        { title: '删除墙体和门窗', confirmText: '一起删除', danger: true }).then(ok => {
        if (!ok || !state.editMode || !isFloorSceneReady() || state.selected !== wall ||
          !canEditKind('wall') || !canEditKind('door')) return;
        const before = captureCurrentFloorData();
        deselect();
        removeWallById(u.id);
        for (const item of openings) removeEntity(item.userData.id);
        pushUndo(createFloorTransaction(before, captureCurrentFloorData(), '删除墙体和门窗'));
        requestRender();
      });
      return;
    }
    removeWallById(u.id, { recordUndo: true, deselectFn: deselect });
    state.selected = null;
    transform.detach();
    transform.visible = false;
    transform.enabled = false;
    restoreOrbit();
    refreshEditPanel();
    toast("已删除墙体");
    return;
  }
  setEntityHighlight(state.selected, false);
  transform.detach();
  transform.visible = false;
  transform.enabled = false;
  restoreOrbit();
  const gone = state.selected;
  const snap = entitySnapshot(gone);
  gone.parent?.remove(gone);
  entities.delete(u.id);
  animatedFurniture.delete(gone);
  if (snap) pushUndo({ type: "delEntities", entities: [snap] });
  state.selected = null;
  if (u.kind === "door" || u.kind === "window") rebuildOpeningsFor(gone);
  refreshEditPanel();
  scheduleAutoSave();
  toast("已删除");
}

export function duplicateSelected({ shareBinding = false } = {}) {
  if (!state.editMode) return;
  if (selectionFrame?.active) cancelEditorGesture();
  if (state.selectedDeviceId && canEditKind('device')) {
    const source = state.devices.find(item => item.id === state.selectedDeviceId);
    if (!source) return;
    const copy = structuredClone(source);
    copy.id = nextId('dev'); copy.entityId = shareBinding ? source.entityId : null; copy.collectionId = null;
    copy.name = `${source.name} 副本`; copy.nameLocked = true; copy.x += .5; copy.z += .5;
    copy.roomAuto = true;
    assignDeviceArea(copy, state.zones);
    transactDeviceOrganization('复制设备', () => state.devices.push(copy));
    openDevicePanel(copy.id); return;
  }
  if (!state.selected) {
    toast("请先选中对象");
    return;
  }
  const u = state.selected.userData;
  if (!canEditKind(u.kind)) return;
  if (u.kind === "furniture") {
    const clone = createFurniture(
      u.type,
      state.selected.position.x + 0.5,
      state.selected.position.z + 0.5,
      state.selected.rotation.y,
      {
        name: u.name,
        y: state.selected.position.y,
        scale: { x: state.selected.scale.x, y: state.selected.scale.y, z: state.selected.scale.z },
        entityId: shareBinding ? u.entityId : null, label: labelSettings(u.label), modelHidden: !!u.modelHidden,
        openness: u.openness, running: u.running, fanSpeed: u.fanSpeed,
      }
    );
    if (clone.userData.entityId) syncFurnitureBinding(clone);
    pushUndo({ type: "addEntities", ids: [clone.userData.id] });
    selectEntity(clone);
    scheduleAutoSave();
    toast("已复制家具");
  } else if (u.kind === "wall") {
    const ep = wallEndpoints(state.selected);
    const w = createWall(ep.x1 + 0.3, ep.z1 + 0.3, ep.x2 + 0.3, ep.z2 + 0.3, {
      height: u.height,
      name: u.name,
    });
    selectEntity(w);
    scheduleAutoSave();
    toast("已复制墙体");
  }
}

function setDrawingAids(hit) {
  snapMarker.visible = !!(hit?.magnet || hit?.guide);
  alignmentGuide.visible = !!hit?.guide;
  if (!snapMarker.visible) return;
  const unit = planPixelSize();
  snapMarker.position.set(hit.x, .06, hit.z);
  snapMarker.scale.setScalar(unit);
  if (!hit.guide) return;
  const { position, lineDistance } = alignmentGuide.geometry.attributes;
  position.setXYZ(0, hit.guide.x, .06, hit.guide.z);
  position.setXYZ(1, hit.x, .06, hit.z);
  lineDistance.setX(1, hypot2(hit.x, hit.z, hit.guide.x, hit.guide.z) / unit);
  position.needsUpdate = lineDistance.needsUpdate = true;
}

function setWallPreview(from, to, rectangle = false) {
  setDrawingAids(null);
  previewLine.visible = true;
  const points = previewGeom.attributes.position;
  points.setXYZ(0, from.x, .05, from.z);
  points.setXYZ(1, to.x, .05, rectangle ? from.z : to.z);
  if (rectangle) {
    points.setXYZ(2, to.x, .05, to.z);
    points.setXYZ(3, from.x, .05, to.z);
    points.setXYZ(4, from.x, .05, from.z);
  }
  previewGeom.setDrawRange(0, rectangle ? 5 : 2);
  points.needsUpdate = true;
  requestRender();
}

function beginWallChain(hit) {
  setDrawMeasure(false);
  wallTransactionBefore = captureCurrentFloorData();
  state.wallDrawStart = { x: hit.x, z: hit.z };
  wallChainOrigin = { ...state.wallDrawStart };
  wallChainCount = 0;
  wallChainPoints = [wallChainOrigin];
  setWallPreview(hit, hit);
  setOriginMarker(wallChainOrigin);
  setPreviewColor(false);
  syncDrawingActions();
}

function commitWallClick(e, stroke) {
  const raw = hitFloorRaw(e);
  if (!raw) return;
  const hit = constrainWallPoint(raw, stroke || state.wallDrawStart);
  if (stroke) {
    if (hypot2(stroke.x, stroke.z, hit.x, hit.z) < .15) {
      setOriginMarker(wallChainOrigin);
      return cancelEditorGesture();
    }
    if (stroke !== state.wallDrawStart) {
      if (state.wallDrawStart) finishWallChain();
      beginWallChain(stroke);
    }
  }
  const now = performance.now();
  const isDbl =
    !stroke && lastWallClickAt &&
    now - lastWallClickAt < 320 &&
    lastWallClickPos &&
    hypot2(hit.x, hit.z, lastWallClickPos.x, lastWallClickPos.z) < 0.35;
  lastWallClickAt = stroke ? 0 : now;
  lastWallClickPos = { x: hit.x, z: hit.z };

  if (!state.wallDrawStart) return beginWallChain(hit);

  // Double-click: close if possible, otherwise end open polyline
  if (isDbl) {
    if (wallChainCount >= 2 && tryCloseWallChain()) return;
    finishWallChain();
    toast("已结束折线");
    return;
  }

  if (hit.close) {
    tryCloseWallChain();
    return;
  }

  const len = hypot2(hit.x, hit.z, state.wallDrawStart.x, state.wallDrawStart.z);
  if (len < 0.15) {
    if (wallChainCount >= 1) {
      finishWallChain();
      toast("已结束折线");
    }
    return;
  }

  wallPointSnapshots.push(captureCurrentFloorData());
  const wall = createWall(state.wallDrawStart.x, state.wallDrawStart.z, hit.x, hit.z, { recordUndo: false });
  maybeSplitWallsAt(state.wallDrawStart.x, state.wallDrawStart.z, wall.userData.id);
  maybeSplitWallsAt(hit.x, hit.z, wall.userData.id);
  state.wallDrawStart = { x: hit.x, z: hit.z };
  wallChainCount += 1;
  wallChainPoints.push({ x: hit.x, z: hit.z });
  syncDrawingActions();
  setWallPreview(hit, hit);
  setOriginMarker(wallChainOrigin, state.snapEnabled && canCloseChain(hit.x, hit.z, wallChainOrigin, wallChainCount, WALL_CLOSE_SNAP * 2));
  scheduleAutoSave();
}

function commitRectClick(e, stroke) {
  const raw = hitFloorRaw(e);
  if (!raw) return;
  // Both axes must remain free for a diagonal, even with orthogonal walls.
  const hit = constrainWallPoint(raw, null);
  const start = state.rectDrawStart || stroke;
  if (!start) {
    state.rectDrawStart = { x: hit.x, z: hit.z };
    setWallPreview(hit, hit);
    setPreviewColor(false);
    setOriginMarker(hit, false);
    return;
  }
  const before = captureCurrentFloorData();
  const walls = createRectangleWalls(start.x, start.z, hit.x, hit.z, { recordUndo: false });
  state.rectDrawStart = null;
  previewLine.visible = false;
  setOriginMarker(null);
  setDrawMeasure(false);
  if (walls.length) {
    const b = computeBoundsFromWalls();
    if (b) {
      state.floorBounds = b;
      buildFloors(b);
    }
    syncZonesFromAllWalls({ recordUndo: false });
    const action = createFloorTransaction(before, captureCurrentFloorData(), "矩形围墙");
    if (action) pushUndo(action);
    selectEntity(walls[0]);
    setTool("select");
    scheduleAutoSave();
    toast(`矩形围墙 · ${walls.length} 面墙`);
  }
}

function commitZoneClick(e) {
  const raw = hitFloorRaw(e);
  if (!raw) return;
  const hit = constrainWallPoint(raw, zoneChainPoints.at(-1));
  if (!zoneChainPoints.length) {
    zoneChainPoints.push({ x: hit.x, z: hit.z });
    syncDrawingActions();
    setOriginMarker(hit, false);
    setWallPreview(hit, hit);
    return;
  }
  if (hit.close) {
    finishZoneChain(true, hit.boundary);
    return;
  }
  const last = zoneChainPoints.at(-1);
  if (Math.hypot(last.x - hit.x, last.z - hit.z) < 1e-6) return;
  zoneChainPoints.push({ x: hit.x, z: hit.z });
  syncDrawingActions();
  syncZoneDraft();
  setWallPreview(hit, hit);
}

function commitOpeningClick(e, kind) {
  const raw = hitFloorRaw(e);
  if (!raw) return;
  const snap = openingPoint(raw, kind);
  if (!snap) {
    toast(kind === "window" ? "请靠近长度和高度足够的墙体放置窗户" : "请靠近墙体放置门", "warn");
    return;
  }
  placeOpening(kind, snap);
}

/** Both direct placement and the selected wall's shortcuts share one undo step. */
export function placeOpening(kind, snap) {
  if (!isFloorSceneReady() || !['door', 'window'].includes(kind) || !canEditKind(kind)
    || entities.get(snap.id)?.userData.kind !== 'wall') return;
  const create = kind === 'window' ? createWindow : createDoor;
  const obj = create(snap.x, snap.z, snap.rotY, { wallId: snap.id, width: snap.width, height: snap.height });
  applyOpeningSnap(obj, snap);
  rebuildOpeningsFor(obj);
  pushUndo({ type: "addEntities", ids: [obj.userData.id] });
  setTool('select');
  selectEntity(obj, { properties: false });
  scheduleAutoSave();
  toast(kind === "window" ? "窗户已安装到墙体" : "门已安装到墙体", "success");
}

export function createDeviceFromTemplate(template, hit) {
  if (!isFloorSceneReady() || !canEditKind('device')) return null;
  if (!template) {
    toast("请先从设备列表选择一个设备", "warn");
    return null;
  }
  if (template.entityId && state.devices.some((item) => item.entityId === template.entityId)) {
    toast("该 Home Assistant 实体已放置", "warn");
    refreshDeviceCatalog();
    return null;
  }
  const type = template.type || "switch";
  const model = deviceModel(template.modelId);
  const dev = normalizeDevicePresentation({
    id: nextId("dev"),
    type,
    name: model?.name || nextDeviceName(type),
    nameLocked: true,
    modelId: model?.id ?? null,
    scale: template.scale,
    room: "", roomAuto: true,
    x: hit.x,
    z: hit.z,
    y: Number.isFinite(hit.y) ? hit.y : 1.2,
    on: false,
    brightness: 0,
    kelvin: 4000,
    entityId: null,
    layerId: defaultDeviceLayer(type),
    collectionId: null,
    stateText: "",
    unit: template.attributes?.unit || "",
    deviceClass: template.attributes?.deviceClass || "",
  });
  const haState = dev.entityId ? ha.getState(dev.entityId) : null;
  if (haState) applyHaStateToDevice(dev, haState);
  else if (template.source === "ha") {
    applyHaStateToDevice(dev, {
      entity_id: dev.entityId,
      state: template.state,
      attributes: {
        friendly_name: template.name,
        device_class: template.attributes?.deviceClass,
        unit_of_measurement: template.attributes?.unit,
        brightness: template.attributes?.brightness,
        color_temp_kelvin: template.attributes?.colorTempKelvin,
        current_position: template.attributes?.currentPosition,
        percentage: template.attributes?.percentage,
      },
    });
  }
  assignDeviceArea(dev, state.zones);
  state.devices.push(dev);
  return dev;
}

function beginWallTouch(info) {
  const touch = info.wallTouch = { point: info.stroke, adjusting: false };
  touch.timer = setTimeout(() => {
    if (pointerDownInfo !== info || !info.wallTouch || info.dragged) return;
    touch.adjusting = true;
    updateDrawingPreview(drawPointer);
  }, 350);
}

function endWallTouch(info) {
  if (!info?.wallTouch) return;
  clearTimeout(info.wallTouch.timer);
  info.wallTouch = null;
  $('wall-start-lens').hidden = true;
}

function showWallTouch(touch, e, point) {
  touch.point = point;
  touch.dirty = true;
  const lens = $('wall-start-lens');
  lens.hidden = false;
  lens.dataset.adjusting = String(touch.adjusting);
  lens.querySelector('span').textContent = (touch.adjusting ? '沿墙微调' : '长按微调') + ' · ' + point.along.toFixed(2) + ' m';
  const area = visibleEditingRect();
  const left = THREE.MathUtils.clamp(e.clientX - 73, (area?.left ?? 0) + 4, (area?.right ?? innerWidth) - 150);
  const top = e.clientY - 144;
  lens.style.left = left + 'px';
  lens.style.top = (top >= (area?.top ?? 0) ? top : e.clientY + 44) + 'px';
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
    if (drawPointer) {
      drawPointer = null;
      setDrawMeasure(false);
      previewLine.visible = false;
      setOpeningPreview(null);
      requestRender();
    }
    return;
  }
  drawPointer = { clientX: e.clientX, clientY: e.clientY, pointerId: e.pointerId };
  updateDrawingPreview(drawPointer);
}

function updateDrawingPreview(e) {
  const info = pointerDownInfo?.pointerId === e.pointerId ? pointerDownInfo : null;
  if (info?.wallTouch && (!state.snapEnabled || (info.dragged && !info.wallTouch.adjusting))) endWallTouch(info);
  const stroke = info?.dragged && !info.wallTouch?.adjusting ? info.stroke : null;
  const wallStart = stroke || state.wallDrawStart;
  const zone = state.currentTool === 'zone';
  if ((zone && !zoneChainPoints.length) || (state.currentTool === 'wall' && !wallStart)) {
    // Show the exact first vertex before committing it, without a rubber band.
    const raw = hitFloorRaw(e);
    const hit = raw && (info?.wallTouch ? wallStartOnSegment(raw, info.stroke.host) : constrainWallPoint(raw, null));
    previewLine.visible = !!hit?.magnet;
    previewGeom.setDrawRange(0, 0);
    setDrawingAids(hit);
    if (info?.wallTouch && hit) showWallTouch(info.wallTouch, e, hit);
    setDrawMeasure(!!hit?.host && !info?.wallTouch, hit?.magnet, e.clientX, e.clientY);
    requestRender();
    return;
  }
  if (state.currentTool === "wall" && wallStart) {
    const raw = hitFloorRaw(e);
    if (!raw) return;
    const hit = constrainWallPoint(raw, wallStart);
    setWallPreview(wallStart, hit);
    setDrawingAids(hit);
    setPreviewColor(!!(hit.close || hit.magnet));
    setOriginMarker(wallStart === state.wallDrawStart ? wallChainOrigin : wallStart, !!hit.close);
    const len = hypot2(hit.x, hit.z, wallStart.x, wallStart.z);
    const el = $("draw-measure");
    if (el) el.classList.toggle("close", !!hit.close);
    const label = hit.close ? '闭合' : hit.magnet || (hit.guide && '对齐') || (hit.axis === 'z' ? '水平' : hit.axis === 'x' ? '垂直' : '');
    setDrawMeasure(true, (label ? label + ' · ' : '') + len.toFixed(2) + ' m', e.clientX, e.clientY);
    return;
  }
  if (zone && zoneChainPoints.length) {
    const raw = hitFloorRaw(e);
    if (!raw) return;
    const last = zoneChainPoints[zoneChainPoints.length - 1];
    const origin = zoneChainPoints[0];
    const hit = constrainWallPoint(raw, last);
    const closing = hit.close;
    setWallPreview(last, hit);
    setDrawingAids(hit);
    setPreviewColor(closing || hit.magnet);
    setOriginMarker(closing ? hit : origin, closing);
    const label = hit.magnet || (hit.guide && '对齐') || (hit.axis === 'z' ? '水平' : hit.axis === 'x' ? '垂直' : '');
    setDrawMeasure(true, closing ? "闭合区域" : (label ? label + ' · ' : '') + zoneChainPoints.length + ' 点', e.clientX, e.clientY);
    return;
  }
  const rectStart = state.rectDrawStart || stroke;
  if (state.currentTool === "rect" && rectStart) {
    const raw = hitFloorRaw(e);
    if (!raw) return;
    const hit = constrainWallPoint(raw, null);
    setWallPreview(rectStart, hit, true);
    setPreviewColor(false);
    setOriginMarker(rectStart, false);
    setDrawMeasure(
      true,
      `${Math.abs(hit.x - rectStart.x).toFixed(2)} × ${Math.abs(hit.z - rectStart.z).toFixed(2)} m`,
      e.clientX,
      e.clientY
    );
    return;
  }
  if (state.currentTool === "door" || state.currentTool === "window") {
    const raw = hitFloorRaw(e);
    const snap = openingPoint(raw, state.currentTool);
    setOpeningPreview(snap, state.currentTool);
    if (snap) {
      const el = $("draw-measure");
      if (el) el.classList.remove("close");
      setDrawMeasure(true, `距墙起点 ${(snap.t * snap.length).toFixed(2)} m`, e.clientX, e.clientY);
    } else {
      setDrawMeasure(true, "靠近墙体", e.clientX, e.clientY);
    }
    return;
  }
  setOpeningPreview(null);
  setDrawMeasure(false);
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
        setOriginMarker(wallChainOrigin || state.rectDrawStart);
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
    const furniture = detail.find(entry => entry.kind === 'furniture');
    if (furniture) syncFurnitureBinding(entities.get(furniture.id));
    if (detail.some(entry => entry.kind === 'furniture' && entry.id === state.selected?.userData.id)) queueMicrotask(refreshEditPanel);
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
    if (event.detail?.resetView) drawingReturnFloor = null;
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
      const hit = pointPlacement(x, y, { height: 0 });
      if (hit) addFurnitureAtPoint(item.type, hit, item, true);
      else toast('无法定位地面，请调整视角后重试', 'warn');
    },
  });

  setUndoApplier((action) => {
    if (selectionFrame?.active || state.transformDragging) cancelEditorGesture();
    if (zoneBoundaryId) setTool('select');
    if (historyTouchesFrozen(action, entities)) {
      toast('该操作涉及冻结图层，请先解冻', 'warn');
      return null;
    }
    if (action.type === 'floorName') return applyFloorNameHistory(action);
    if (action.type === 'deviceOrganization') return applyDeviceOrganizationHistory(action);
    if (action.type === 'entityBindings') return applyBindingHistory(action);
    if (action.type === 'modelPalette') {
      const inverse = { type: 'modelPalette', value: state.modelPalette };
      applyModelPalette(action.value);
      scheduleAutoSave();
      return inverse;
    }
    if (action.type === 'areaTransaction') {
      const inverse = { type: 'areaTransaction', value: captureAreas(state) };
      const selected = state.selectedZoneId;
      restoreAreas(state, action.value);
      if (selected && !getZone(selected)) closeZonePanel();
      refreshAreas();
      if (state.selectedZoneId && canEditKind('zone')) openZonePanel(state.selectedZoneId);
      return inverse;
    }
    if (action.type === "floorTransaction") {
      const current = captureCurrentFloorData();
      const swapped = swapFloorTransaction(action, current);
      if (!swapped) return null;
      if (snapshotTouchesFrozen(current, swapped.next, action)) {
        toast('该操作涉及冻结图层，请先解冻', 'warn');
        return null;
      }
      applyFloorSnapshot(swapped.next, { clearHistory: false });
      scheduleAutoSave();
      toast(`已恢复：${action.label || "墙体绘制"}`);
      return swapped.inverse;
    } else if (action.type === "addWalls") {
      const walls = (action.ids || []).map((id) => {
        const wall = entities.get(id);
        return wall
          ? { id, name: wall.userData.name, ...wallEndpoints(wall), height: wall.userData.height, thickness: wall.userData.thickness }
          : null;
      }).filter(Boolean);
      for (const id of action.ids || []) removeWallById(id, { recordUndo: false, deselectFn: deselect });
      toast("已撤销：添加墙体");
      scheduleAutoSave();
      return { type: "delWalls", walls };
    } else if (action.type === "delWalls") {
      const ids = [];
      for (const w of action.walls || []) {
        createWall(w.x1, w.z1, w.x2, w.z2, {
          id: w.id,
          name: w.name,
          height: w.height,
          recordUndo: false,
          skipJoin: true,
        });
        ids.push(w.id);
      }
      rebuildAllWallOpenings();
      toast("已撤销：删除墙体");
      scheduleAutoSave();
      return { type: "addWalls", ids };
    } else if (action.type === "addEntities") {
      const snapshots = (action.ids || []).map(removeEntity).filter(Boolean);
      deselect(false);
      scheduleAutoSave();
      return { type: "delEntities", entities: snapshots };
    } else if (action.type === "delEntities") {
      const ids = (action.entities || []).map(restoreEntity).filter(Boolean).map((obj) => obj.userData.id);
      rebuildAllWallOpenings();
      scheduleAutoSave();
      return { type: "addEntities", ids };
    } else if (action.type === "addDevices") {
      const ids = new Set((action.devices || []).map((d) => d.id));
      state.devices = state.devices.filter((d) => !ids.has(d.id));
      refreshDeviceViews({ rebuildLabels: true, save: true });
      return { type: "delDevices", devices: (action.devices || []).map((d) => ({ ...d })) };
    } else if (action.type === "delDevices") {
      state.devices.push(...(action.devices || []).map((d) => ({ ...d })));
      refreshDeviceViews({ rebuildLabels: true, save: true });
      return { type: "addDevices", devices: (action.devices || []).map((d) => ({ ...d })) };
    } else if (action.type === "editDevice") {
      const dev = state.devices.find((d) => d.id === action.id);
      if (!dev) return null;
      const current = structuredClone(dev);
      Object.assign(dev, structuredClone(action.value));
      refreshDeviceViews({ rebuildLabels: true, save: true });
      return { type: "editDevice", id: action.id, value: current };
    } else if (action.type === "transformEntity") {
      const obj = entities.get(action.id);
      if (!obj) return null;
      const current = transformSnapshot(obj);
      const v = action.value;
      obj.position.x = v.x;
      obj.position.y = Number.isFinite(v.y) ? v.y : 0;
      obj.position.z = v.z;
      obj.rotation.y = v.rotY;
      obj.scale.set(v.sx, v.sy, v.sz);
      if (Number.isFinite(v.length)) obj.userData.length = v.length;
      if (obj.userData.kind === "wall") {
        rebuildWallGeometry(obj);
        reindexWall(obj);
      }
      if (obj.userData.kind === "door" || obj.userData.kind === "window") rebuildAllWallOpenings();
      scheduleAutoSave();
      requestRender();
      return { type: "transformEntity", id: action.id, value: current };
    } else if (action.type === "editEntity") {
      const obj = entities.get(action.id);
      if (!obj) return null;
      const current = entitySnapshot(obj);
      const v = action.value;
      obj.position.set(v.x, Number.isFinite(v.y) ? v.y : 0, v.z);
      obj.rotation.y = v.rotY;
      obj.scale.set(v.scale.x, v.scale.y, v.scale.z);
      const preserveLiveState = !!current.entityId && current.entityId === v.entityId;
      positionOpenings(v.openings);
      for (const key of ["name", "width", "height", "thickness", "length", "openAngle", "sillHeight", "wallId", "entityId", "feedbackDeviceId", "openness", "running", "fanSpeed", "label", "modelHidden"]) {
        if (preserveLiveState && ['openness', 'running', 'fanSpeed'].includes(key)) continue;
        obj.userData[key] = v[key];
      }
      synchronizeEditedEntity(obj);
      refreshEditPanel();
      scheduleAutoSave();
      requestRender();
      return { type: "editEntity", id: action.id, value: current };
    }
    return null;
  });
}

/** Create a linear array of the selected furniture */
export function arrayDuplicate(count = 3, spacing = 0.8) {
  if (!canEditKind('furniture')) return;
  if (!state.selected || state.selected.userData.kind === "wall") {
    toast("请先选中家具", "warn");
    return;
  }
  const u = state.selected.userData;
  if (u.kind !== "furniture") {
    toast("仅支持家具阵列", "warn");
    return;
  }
  const dirX = Math.cos(state.selected.rotation.y);
  const dirZ = -Math.sin(state.selected.rotation.y);
  const ids = [];
  for (let i = 1; i < count; i++) {
    const clone = createFurniture(
      u.type,
      state.selected.position.x + dirX * spacing * i,
      state.selected.position.z + dirZ * spacing * i,
      state.selected.rotation.y,
      {
        name: u.name,
        y: state.selected.position.y,
        scale: { x: state.selected.scale.x, y: state.selected.scale.y, z: state.selected.scale.z },
        entityId: null, label: labelSettings(u.label), modelHidden: !!u.modelHidden,
        openness: u.openness, running: u.running, fanSpeed: u.fanSpeed,
      }
    );
    ids.push(clone.userData.id);
  }
  if (ids.length) pushUndo({ type: "addEntities", ids });
  scheduleAutoSave();
  toast(`已阵列复制 ${count} 个`, "success");
}

export { clearUndo };
