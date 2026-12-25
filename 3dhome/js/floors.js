/**
 * Multi-floor store: capture, switch, create, serialize.
 */
import * as THREE from "three";
import { disposeDeviceLight } from './light-distribution.js';
import { floorStackOffset, validFloorHeight, defaultWallHeight, floorFramingHeight, stackedFramingHeight } from './floor-height.js';
import { state, nextId, nextFloorId, defaultFloorName, bumpIdSeqFromLists } from "./state.js";
import { areaFillOverrides, assignDeviceArea, hasBoundary } from './areas.js';
import { zoneEnvironmentFields } from './zone-bindings.js';
import { normalizeModelPalette } from './model-palette.js';
import { buildDeviceModel, updateDeviceModel } from './device-models.js';
import { deviceModel, labelSettings } from './device-presentation.js';
import { toast, $ } from "./utils.js";
import {
  home,
  floorsGroup,
  wallsGroup,
  furnitureGroup,
  entities,
  deviceLights,
  perspCamera,
  orbit,
  wrap,
  applyModelPalette,
  requestRender,
} from "./scene.js";
import {
  createWall,
  createFurniture,
  createDoor,
  createWindow,
  buildFloors,
  clearEntities,
  computeBoundsFromWalls,
  addFloorMeshes,
  rebuildAllWallOpenings,
  unregisterEntity,
  wallEndpoints,
} from "./entities.js";
import { useFloorHistory, forgetFloorHistory, pushUndo } from "./undo.js";
import { createFloorTransaction } from './edit-history.js';
import { resolveSavedLayout, persistLayout, loadLayoutFromSqlite } from "./storage.js";
import { LAYOUT_VERSION } from './layout-schema.js';
import { cloneFloorSnapshot, cloneZoneSnapshot, commitFloorIntoStore, shouldCommitSnapshot, floorsInDisplayOrder } from "./floor-data.js";
import { createDemoHome } from './demo-home.js';
import { isDemoScene } from './floor-scene-logic.js';
import { setViewMode, fitCameraToLayout, apply3dOrbitSettings, cameraProgress, framingDistanceForBounds, STACK_PHI, syncViewUi, captureFloorView, restoreFloorView, resetFloorViewSession, clearViewSessions, interruptViewTransition } from "./view.js";
import { getTemplate } from "./templates.js";
import { normalizeDeviceOrganization } from "./device-organization.js";
import { hasFrozenLayers, isKindFrozen } from './canvas-layers.js';

// callbacks registered by main to avoid cycles with overlays/editor
const hooks = {
  syncDeviceStates: () => {},
  rebuildDeviceLabels: () => {},
  syncAreaList: () => {},
  rebuildZoneMeshes: () => {},
  closePanel: () => {},
  closeZonePanel: () => {},
  deselect: () => {},
  finishWallChain: () => {},
  setEditMode: () => {},
  setTool: () => {},
};

export function registerFloorHooks(h) {
  Object.assign(hooks, h);
}

export function clearDeviceLights() {
  for (const [, pl] of deviceLights) {
    const bulb = pl.userData?.bulb;
    if (bulb) {
      bulb.geometry?.dispose?.();
      bulb.material?.dispose?.();
    }
    disposeDeviceLight(pl);
  }
  deviceLights.clear();
}

export function captureCurrentFloorData() {
  const walls = [];
  const furniture = [];
  const doors = [];
  const windows = [];
  for (const [, obj] of entities) {
    const u = obj.userData;
    if (u.kind === "wall") {
      walls.push({ id: u.id, name: u.name, ...wallEndpoints(obj), height: u.height, thickness: u.thickness });
    } else if (u.kind === "furniture") {
      furniture.push({
        id: u.id,
        type: u.type,
        name: u.name,
        x: obj.position.x,
        y: obj.position.y,
        z: obj.position.z,
        rotY: obj.rotation.y,
        scale: { x: obj.scale.x, y: obj.scale.y, z: obj.scale.z },
        entityId: u.entityId || null,
        ...(u.feedbackDeviceId ? { feedbackDeviceId: u.feedbackDeviceId } : {}),
        label: labelSettings(u.label), modelHidden: !!u.modelHidden,
        openness: u.openness,
        running: !!u.running,
        fanSpeed: u.fanSpeed,
      });
    } else if (u.kind === "door") {
      doors.push({
        id: u.id, name: u.name, x: obj.position.x, z: obj.position.z,
        rotY: obj.rotation.y, width: u.width, height: u.height, openAngle: u.openAngle || 0,
        wallId: u.wallId || null,
      });
    } else if (u.kind === "window") {
      windows.push({
        id: u.id, name: u.name, x: obj.position.x, z: obj.position.z,
        rotY: obj.rotation.y, width: u.width, height: u.height, sillHeight: u.sillHeight,
        wallId: u.wallId || null,
      });
    }
  }
  const auto = computeBoundsFromWalls();
  if (auto) state.floorBounds = auto;
  return {
    ...(validFloorHeight(state.floorHeight) ? { floorHeight: state.floorHeight } : {}),
    sceneTags: (state.sceneTags || []).map(tag => ({ ...tag })),
    walls,
    furniture,
    doors,
    windows,
    devices: state.devices.map((d) => ({ ...d })),
    deviceCollections: (state.deviceCollections || []).map((c) => ({ ...c })),
    zones: (state.zones || []).map(cloneZoneSnapshot),
    floorBounds: state.floorBounds ? { ...state.floorBounds } : null,
  };
}

let liveSceneAuthoritative = true;

// Synchronous: the editor must discard pointer previews and finish accepted
// wall segments before an outgoing floor is captured or its identity changes.
function settleFloorEditing({ resetView = true } = {}) {
  document.dispatchEvent(new CustomEvent('floor-edit-boundary', { detail: { resetView } }));
}

export function commitActiveFloorToStore() {
  if (!state.activeFloorId) return;
  if (state.showAllFloors || floorTween) return;
  if (!liveSceneAuthoritative) return;
  if (typeof gatherStackedLifts === "function" && gatherStackedLifts().length) return;
  const snap = captureCurrentFloorData();
  const prev = getActiveFloorMeta();
  if (
    !shouldCommitSnapshot(prev, snap, {
      showAll: false,
      tweening: false,
      authoritative: true,
      editMode: state.editMode,
    })
  ) {
    return;
  }
  state.floorsStore = commitFloorIntoStore(state.floorsStore, state.activeFloorId, snap);
}

export function getActiveFloorMeta() {
  return state.floorsStore.find((f) => f.id === state.activeFloorId) || null;
}

export function isFloorSceneReady() {
  return !!state.activeFloorId && liveSceneAuthoritative && !state.showAllFloors && !floorTween && !planFadeTimer;
}

// The deck shares this playhead while the live scene is replaced by temporary lifts.
export function getPreviewFloorSlide() {
  return floorTween?.slide ?? null;
}

export function getPreviewFloorStack() {
  return floorTween?.stack ?? null;
}

// Names belong to the floor store, not the live scene or its geometry snapshots.
export function applyFloorNameHistory({ floorId, value }) {
  const floor = getActiveFloorMeta();
  if (!state.editMode || !isFloorSceneReady() || !floor || floor.id !== floorId || state.aiApplying || replacingLayout) return null;
  const inverse = { type: 'floorName', floorId, value: floor.name };
  if (floor.name !== value) {
    floor.name = value;
    rebuildFloorSwitcherUI();
    scheduleAutoSave();
  }
  return inverse;
}

export function renameCurrentFloor(name, expectedFloorId = state.activeFloorId) {
  const value = typeof name === 'string' ? name.trim() : '';
  if (!value) return '楼层名称不能为空';
  const inverse = applyFloorNameHistory({ floorId: expectedFloorId, value });
  if (!inverse) return '楼层已切换或暂不可编辑，请重新选择楼层';
  if (inverse.value !== value) pushUndo(inverse);
  return '';
}

export function clearCurrentFloor(expectedFloorId = state.activeFloorId, { allowEmpty = false } = {}) {
  if (hasFrozenLayers()) return false;
  if (!state.editMode || !isFloorSceneReady() || expectedFloorId !== state.activeFloorId) return false;
  settleFloorEditing({ resetView: false });
  hooks.setTool('select');
  const before = captureCurrentFloorData();
  const keys = ['walls', 'doors', 'windows', 'furniture', 'devices', 'deviceCollections', 'zones', 'sceneTags'];
  if (!keys.some(key => before[key]?.length)) return allowEmpty;
  const empty = { ...before, ...Object.fromEntries(keys.map(key => [key, []])) };
  empty.floorBounds ??= { minX: -5, maxX: 5, minZ: -4, maxZ: 4 };
  applyFloorSnapshot(empty, { clearHistory: false });
  pushUndo(createFloorTransaction(before, empty, '清空当前楼层'));
  commitActiveFloorToStore();
  scheduleAutoSave();
  return true;
}

export function deleteFloor(floorId, expectedActiveId) {
  if (!state.editMode || !isFloorSceneReady() || state.aiApplying || replacingLayout || state.transformDragging ||
      expectedActiveId !== state.activeFloorId || state.floorsStore.length <= 1 || hasFrozenLayers(floorId)) return false;
  const floors = floorsInDisplayOrder(state.floorsStore);
  const index = floors.findIndex(floor => floor.id === floorId);
  if (index < 0) return false;
  const current = floorId === state.activeFloorId;
  if (current) {
    settleFloorEditing();
    hooks.setTool('select');
    interruptViewTransition();
    // Rebuild directly: switching normally would commit the outgoing live scene.
    liveSceneAuthoritative = false;
    clearStackedFloorPreviews();
  }
  resetFloorViewSession(floorId, { resetPan: current });
  forgetFloorHistory(floorId);
  state.floorsStore = state.floorsStore.filter(floor => floor.id !== floorId);
  if (current) {
    const nextFloor = floors[index + 1] || floors[index - 1];
    state.activeFloorId = nextFloor.id;
    applyFloorSnapshot(nextFloor);
    restoreFloorView();
  }
  rebuildFloorSwitcherUI();
  silentSave({ notifyFailure: true });
  return true;
}

export function setCurrentFloorSceneTags(tags) {
  if (!state.editMode || state.showAllFloors) return false;
  const before = captureCurrentFloorData();
  const zones = new Set(state.zones.filter(hasBoundary).map(zone => zone.id));
  const next = tags.map(tag => ({ id: tag.id, name: tag.name, entityId: tag.entityId || null,
    ...(zones.has(tag.zoneId) && { zoneId: tag.zoneId }),
    ...(isDemoScene(tag) && { demoScene: tag.demoScene }),
    ...(typeof tag.nameCustomized === 'boolean' ? { nameCustomized: tag.nameCustomized } : {}) }));
  if (JSON.stringify(before.sceneTags) === JSON.stringify(next)) return false;
  state.sceneTags = next;
  pushUndo(createFloorTransaction(before, captureCurrentFloorData(), '本层场景'));
  commitActiveFloorToStore();
  scheduleAutoSave();
  document.dispatchEvent(new Event('floor-metadata-change'));
  return true;
}

export function updateFloorBadge() {
  const el = $("floor-level-badge");
  if (!el) return;
  if (state.showAllFloors) {
    el.textContent = `全部 · ${state.floorsStore.length} 层`;
    return;
  }
  el.textContent = getActiveFloorMeta()?.name || "—";
}

export function rebuildFloorSwitcherUI() {
  const root = $("floor-switcher");
  if (!root) return;
  root.innerHTML = "";
  // Higher floors first (DDDHome vertical stack)
  const floors = floorsInDisplayOrder(state.floorsStore);
  floors.forEach((f) => {
    const idx = state.floorsStore.indexOf(f);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className =
      "floor-btn floor-button" +
      (!state.showAllFloors && f.id === state.activeFloorId ? " active" : "");
    btn.dataset.floorId = f.id;
    if (btn.classList.contains('active')) btn.setAttribute('aria-current', 'true');
    btn.title = f.name || `楼层 ${idx + 1}`;
    const label = document.createElement("span");
    label.className = "text";
    label.textContent = f.name || `${idx + 1}F`;
    btn.appendChild(label);
    btn.addEventListener("click", () => switchToFloor(f.id));
    root.appendChild(btn);
  });
  if (state.floorsStore.length > 0) {
    const allBtn = document.createElement("button");
    allBtn.type = "button";
    allBtn.className =
      "floor-btn floor-button all-btn" + (state.showAllFloors ? " active" : "");
    allBtn.title = "预览全部楼层";
    if (state.showAllFloors) allBtn.setAttribute('aria-current', 'true');
    const label = document.createElement("span");
    label.className = "text";
    label.textContent = "All";
    allBtn.appendChild(label);
    allBtn.addEventListener("click", () => showAllFloorsView());
    root.appendChild(allBtn);
  }
  updateFloorBadge();
  syncViewUi();
  document.dispatchEvent(new Event('floor-metadata-change'));
}

export function reorderFloorDisplay(ids) {
  if (!state.editMode || state.showAllFloors || floorTween || planFadeTimer || !liveSceneAuthoritative || ids.length !== state.floorsStore.length
      || new Set(ids).size !== ids.length || ids.some(id => !state.floorsStore.some(floor => floor.id === id))) return false;
  if ([...state.floorsStore].reverse().every((floor, index) => floor.id === ids[index])) return false;
  commitActiveFloorToStore();
  const byId = new Map(state.floorsStore.map(floor => [floor.id, floor]));
  // Navigation is top-to-bottom; the stored array builds the stack bottom-up.
  state.floorsStore = [...ids].reverse().map(id => byId.get(id));
  for (const floor of state.floorsStore) floor.displayOrder = ids.indexOf(floor.id);
  clearStackedFloorPreviews();
  rebuildFloorSwitcherUI();
  silentSave();
  return true;
}

export function applyFloorSnapshot(floor, { clearHistory = true, preserveLights = false } = {}) {
  settleFloorEditing({ resetView: false });
  floor = normalizeDeviceOrganization(floor);
  // Snapshots store layout and last-known state. HA may have changed while this
  // floor was inactive (or during All), so refresh before any labels/lights paint.
  hooks.syncDeviceStates(floor.devices);
  // Deselect/close hooks can refresh lights before geometry is rebuilt.
  if (preserveLights) state.devices = (floor.devices || []).map(device => ({ ...device }));
  state.showAllFloors = false;
  hooks.deselect();
  hooks.finishWallChain();
  hooks.closeZonePanel();
  hooks.closePanel();
  clearEntities();
  if (!preserveLights) clearDeviceLights();
  floorsGroup.position.y = 0;
  wallsGroup.position.y = 0;
  furnitureGroup.position.y = 0;

  state.floorBounds = floor.floorBounds || null;
  state.floorHeight = validFloorHeight(floor.floorHeight) ? floor.floorHeight : undefined;
  state.sceneTags = (floor.sceneTags || []).map(tag => ({ ...tag }));

  for (const w of floor.walls || []) {
    createWall(w.x1, w.z1, w.x2, w.z2, {
      id: w.id,
      name: w.name,
      preserveLength: true,
      height: w.height,
      recordUndo: false,
      skipJoin: true,
    });
  }
  for (const f of floor.furniture || []) {
    createFurniture(f.type, f.x, f.z, f.rotY || 0, {
      id: f.id,
      name: f.name,
      scale: f.scale,
      y: f.y,
      entityId: f.entityId,
      feedbackDeviceId: f.feedbackDeviceId,
      label: f.label, modelHidden: f.modelHidden,
      openness: f.openness,
      running: f.running,
      fanSpeed: f.fanSpeed,
    });
  }
  for (const d of floor.doors || []) {
    createDoor(d.x, d.z, d.rotY || 0, {
      id: d.id, name: d.name, width: d.width, height: d.height, openAngle: d.openAngle || 0,
      wallId: d.wallId || null,
    });
  }
  for (const w of floor.windows || []) {
    createWindow(w.x, w.z, w.rotY || 0, {
      id: w.id, name: w.name, width: w.width, height: w.height, sillHeight: w.sillHeight,
      wallId: w.wallId || null,
    });
  }
  rebuildAllWallOpenings();
  buildFloors(state.floorBounds);

  state.devices = Array.isArray(floor.devices)
    ? floor.devices.map((d) => ({
        entityId: null,
        room: "",
        y: 1.2,
        on: false,
        brightness: 0,
        kelvin: 4000,
        stateText: "",
        unit: "",
        ...d,
      }))
    : [];
  state.deviceCollections = floor.deviceCollections.map((c) => ({ ...c }));
  state.zones = Array.isArray(floor.zones)
    ? floor.zones.map((z) => ({
        id: z.id || nextId("zone"),
        name: z.name || "区域",
        ...areaFillOverrides(z),
        ...zoneEnvironmentFields(z.environment),
        ...(Number.isFinite(z.x) && Number.isFinite(z.z) ? { x: z.x, z: z.z } : {}),
        entityId: z.entityId || null,
        points: Array.isArray(z.points) ? z.points.map((p) => ({ x: p.x, z: p.z })) : [],
      }))
    : [];

  state.selectedZoneId = null;
  state.selectedDeviceId = null;
  if (!isKindFrozen('device')) for (const device of state.devices) assignDeviceArea(device, state.zones);
  state.selectedCollectionId = null;
  if (clearHistory) useFloorHistory(state.activeFloorId);
  hooks.rebuildDeviceLabels();
  hooks.syncAreaList();
  hooks.rebuildZoneMeshes?.();
  bumpIdSeqFromLists([...entities.keys()], state.devices, state.deviceCollections, state.zones,
    state.sceneTags, ...state.floorsStore.map(floor => floor.sceneTags || []));
  liveSceneAuthoritative = true;
  requestRender();
  document.dispatchEvent(new Event('floor-metadata-change'));
  document.dispatchEvent(new CustomEvent('floor-scene-ready', { detail: { floorId: state.activeFloorId } }));
}

const FLOOR_TWEEN_MS = 900;
let floorTween = null;
let pendingPlanFloor = null;
let floorTweenGen = 0;
let planFadeTimer = null;
const _sphFrom = new THREE.Spherical();
const _sphTo = new THREE.Spherical();
const _sphNow = new THREE.Spherical();
const _camOffset = new THREE.Vector3();

function easeInOutQuart(t) {
  return t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2;
}

function lerpAngle(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

function setLiveGroupsVisible(v) {
  floorsGroup.visible = v;
  wallsGroup.visible = v;
  furnitureGroup.visible = v;
}

function gatherStackedLifts() {
  return home.children.filter((c) => c.userData?.isStackedFloor);
}

function uniquifyMaterials(root) {
  root.userData.animMats = [];
}

function setGroupOpacity(root, opacity) {
  const o = Math.max(0, Math.min(1, opacity));
  root.userData.animOpacity = o;
  const show = o > 0.02;
  if (root.visible !== show) root.visible = show;
}

function takeEntityInto(lift, obj) {
  obj.parent?.remove(obj);
  entities.delete(obj.userData.id);
  unregisterEntity(obj);
  lift.add(obj);
}

function buildStackedLift(floor, index) {
  const lift = new THREE.Group();
  lift.userData.isStackedFloor = true;
  lift.userData.floorId = floor.id;
  lift.userData.floorIndex = index;

  addFloorMeshes(lift, floor.floorBounds, { edit: false, wallList: floor.walls || [] });

  const spawned = [];
  for (const wall of floor.walls || []) {
    spawned.push(
      createWall(wall.x1, wall.z1, wall.x2, wall.z2, {
        id: nextId("prevw"),
        preserveLength: true,
        name: wall.name,
        height: wall.height ?? defaultWallHeight(floor),
        recordUndo: false,
        skipJoin: true,
      })
    );
  }
  for (const furn of floor.furniture || []) {
    const model = createFurniture(furn.type, furn.x, furn.z, furn.rotY || 0, {
      id: nextId("prevf"),
      name: furn.name,
      scale: furn.scale,
      y: furn.y,
      entityId: furn.entityId,
      feedbackDeviceId: furn.feedbackDeviceId,
      label: furn.label, modelHidden: furn.modelHidden,
      openness: furn.openness,
      running: furn.running,
      fanSpeed: furn.fanSpeed,
    });
    model.userData.sourceId = furn.id;
    spawned.push(model);
  }
  for (const door of floor.doors || []) {
    spawned.push(
      createDoor(door.x, door.z, door.rotY || 0, {
        id: nextId("prevd"),
        name: door.name,
        width: door.width,
        height: door.height,
        openAngle: door.openAngle || 0,
      })
    );
  }
  for (const win of floor.windows || []) {
    spawned.push(
      createWindow(win.x, win.z, win.rotY || 0, {
        id: nextId("prevwin"),
        name: win.name,
        width: win.width,
        height: win.height,
        sillHeight: win.sillHeight,
      })
    );
  }
  rebuildAllWallOpenings();
  for (const g of spawned) takeEntityInto(lift, g);
  for (const device of floor.devices || []) {
    const model = deviceModel(device.modelId);
    if (!model) continue;
    const root = buildDeviceModel(model.id);
    root.userData = { kind: 'device', sourceId: device.id, floorId: floor.id, modelId: model.id };
    updateDeviceModel(root, device); lift.add(root);
  }
  uniquifyMaterials(lift);
  return lift;
}

function prepareLiveForStack() {
  liveSceneAuthoritative = false;
  setLiveGroupsVisible(false);
  clearEntities();
  state.devices = [];
  state.deviceCollections = [];
  state.zones = [];
  // Single-floor slides reconcile the existing lights after both lifts
  // have their transforms. Clearing them in between would flash the room dark.
  if (state.editMode) {
    clearDeviceLights();
    hooks.rebuildDeviceLabels();
  }
  hooks.syncAreaList();
}

function buildAllStackedLifts(startYForIndex, startOpacityForIndex) {
  clearStackedFloorPreviews();
  prepareLiveForStack();
  setLiveGroupsVisible(false);
  const lifts = state.floorsStore.map((floor, i) => {
    const lift = buildStackedLift(floor, i);
    lift.position.y = startYForIndex(i);
    setGroupOpacity(lift, startOpacityForIndex(i));
    home.add(lift);
    return lift;
  });
  hooks.rebuildZoneMeshes?.();
  return lifts;
}

function getOrBuildLifts(startYForIndex, startOpacityForIndex) {
  const existing = gatherStackedLifts();
  if (existing.length === state.floorsStore.length) return existing;
  return buildAllStackedLifts(startYForIndex, startOpacityForIndex);
}

function currentSpherical() {
  const sph = new THREE.Spherical().setFromVector3(_camOffset.copy(perspCamera.position).sub(orbit.target));
  if (!Number.isFinite(sph.radius) || sph.radius < 4) sph.radius = 14;
  if (!Number.isFinite(sph.phi) || sph.phi < 0.4 || sph.phi > 1.35) sph.phi = 0.9;
  if (!Number.isFinite(sph.theta)) sph.theta = Math.PI / 4;
  return sph;
}

function framingSingle(floor, { resetView = false } = {}) {
  const b = floor?.floorBounds;
  if (resetView) return framingDistanceForBounds(b, 0, floorFramingHeight(floor));
  const pose = framingDistanceForBounds(b, 0, floorFramingHeight(floor));
  const sph = currentSpherical();
  sph.radius = Math.min(sph.radius, pose.sph.radius);
  sph.phi = THREE.MathUtils.clamp(sph.phi, 0.64, 1.12);
  return { sph, target: pose.target };
}

function framingAll({ resetView = false } = {}) {
  let bounds = null;
  for (const f of state.floorsStore) {
    const b = f.floorBounds;
    if (!b) continue;
    if (!bounds) bounds = { minX: b.minX, maxX: b.maxX, minZ: b.minZ, maxZ: b.maxZ };
    else {
      bounds.minX = Math.min(bounds.minX, b.minX);
      bounds.maxX = Math.max(bounds.maxX, b.maxX);
      bounds.minZ = Math.min(bounds.minZ, b.minZ);
      bounds.maxZ = Math.max(bounds.maxZ, b.maxZ);
    }
  }
  const totalHeight = stackedFramingHeight(state.floorsStore);
  // Fit at the actual overview angle so higher slabs obscure less of the floors below.
  const phi = state.floorsStore.length > 1 ? STACK_PHI : undefined;
  const pose = framingDistanceForBounds(bounds, 0, totalHeight, undefined, phi);
  if (resetView) return pose;
  const sph = currentSpherical();
  sph.radius = Math.min(sph.radius, pose.sph.radius);
  sph.phi = THREE.MathUtils.clamp(sph.phi, 0.72, 1.12);
  return { sph, target: pose.target };
}

function applyCameraPose(pose) {
  orbit.target.copy(pose.target);
  _camOffset.setFromSpherical(pose.sph);
  perspCamera.position.copy(pose.target).add(_camOffset);
  perspCamera.lookAt(pose.target);
  orbit.update();
}

function begin3dTransition() {
  interruptViewTransition();
  const wasPlan = state.viewMode === "plan";
  if (wasPlan) {
    setViewMode("3d", { fit: false, silent: true, instant: true });
    applyCameraPose(framingSingle(getActiveFloorMeta()));
  }
  apply3dOrbitSettings();
  orbit.maxDistance = 56;
  orbit.minDistance = 3;
  orbit.enableDamping = false;
  orbit.enabled = false;
}

function cancelFloorTweenKeepPose() {
  floorTweenGen += 1;
  floorTween = null;
  orbit.enableDamping = true;
  orbit.enabled = true;
  if (planFadeTimer) {
    clearTimeout(planFadeTimer);
    planFadeTimer = null;
  }
  pendingPlanFloor = null;
  wrap?.classList.remove("floor-swap-fade");
}

/** Settle scene ownership before allowing pointer-driven camera navigation. */
export function interruptFloorTransition({ preserveCamera = true, gesture = false } = {}) {
  const anim = floorTween;
  const planFloor = pendingPlanFloor;
  if (!anim && !planFloor) return;
  if (gesture && anim?.stack) {
    // Hand orbit back to the user without teleporting the remaining floors
    // to their destinations or changing the object under a pending click.
    anim.stack.manual = true;
    orbit.enableDamping = orbit.enabled = true;
    return;
  }
  const pos = perspCamera.position.clone();
  const target = orbit.target.clone();
  cancelFloorTweenKeepPose();
  if (anim) {
    anim.update(1);
    anim.done?.();
    if (preserveCamera) {
      perspCamera.position.copy(pos);
      orbit.target.copy(target);
    }
    orbit.update();
  }
  if (planFloor) {
    applyFloorSnapshot(planFloor);
    liveSceneAuthoritative = true;
    restoreFloorView();
  }
  requestRender();
}

function runFloorTween({ duration = FLOOR_TWEEN_MS, update, done, slide = null, stack = null }) {
  cancelFloorTweenKeepPose();
  const gen = floorTweenGen;
  orbit.enabled = false;
  orbit.enableDamping = false;
  floorTween = { t0: performance.now(), elapsed: 0, duration, update, done, gen, slide, stack };
  update(0);
  requestRender();
}

/** Drive floor animation from the main render loop (avoids a second rAF fighting OrbitControls). */
export function tickFloorTween(now = performance.now()) {
  const anim = floorTween;
  if (!anim) return false;
  let elapsed = now - anim.t0;
  if (anim.stack) {
    // Start after the first paint and bound a shader compilation / long
    // frame so it cannot skip the middle of the unfolding animation.
    anim.elapsed += Math.min(40, anim.duration / 15, now - (anim.lastFrame ?? now));
    anim.lastFrame = now;
    elapsed = anim.stack.reduced.matches ? anim.duration : anim.elapsed;
  }
  const t = Math.min(1, elapsed / anim.duration);
  if (anim.slide) anim.slide.progress = t;
  anim.update(anim.stack ? cameraProgress(t) : anim.slide ? t * t * (3 - 2 * t) : easeInOutQuart(t));
  if (t >= 1) {
    if (anim.finishing) return true;
    anim.finishing = true;
    const { gen, done } = anim;
    // Rebuild on the next frame so the settled pose actually paints once.
    requestAnimationFrame(() => {
      if (gen !== floorTweenGen || floorTween !== anim) return;
      floorTween = null;
      orbit.enableDamping = true;
      orbit.enabled = true;
      done?.();
    });
  }
  return true;
}

function finishToSingleFloor(floor) {
  gatherStackedLifts().forEach((c) => {
    c.visible = false;
  });
  clearStackedFloorPreviews();
  applyFloorSnapshot(floor, { preserveLights: true });
  liveSceneAuthoritative = true;
  setLiveGroupsVisible(true);
  if (state.viewMode === "3d") {
    apply3dOrbitSettings();
    const r = perspCamera.position.distanceTo(orbit.target);
    if (r + 0.8 > orbit.maxDistance) orbit.maxDistance = r + 0.8;
    if (r - 0.8 < orbit.minDistance) orbit.minDistance = Math.max(2, r - 0.8);
    orbit.update();
  } else {
    restoreFloorView();
  }
}

function animateCameraTo(camTo, onDone) {
  const fromPos = perspCamera.position.clone();
  const fromTarget = orbit.target.clone();
  const toTarget = camTo.target.clone();
  const toPos = toTarget.clone().add(_camOffset.setFromSpherical(camTo.sph));
  begin3dTransition();
  runFloorTween({
    update: (e) => {
      orbit.target.lerpVectors(fromTarget, toTarget, e);
      perspCamera.position.lerpVectors(fromPos, toPos, e);
      perspCamera.lookAt(orbit.target);
    },
    done: () => {
      apply3dOrbitSettings();
      const r = perspCamera.position.distanceTo(orbit.target);
      if (r + 0.8 > orbit.maxDistance) orbit.maxDistance = r + 0.8;
      if (r - 0.8 < orbit.minDistance) orbit.minDistance = Math.max(2, r - 0.8);
      orbit.update();
      onDone?.();
    },
  });
}

// Express the plate centres in camera axes as fractions of the orbit
// distance. Non-selected floors enter from beyond the viewport rather than
// flying along world Y through the camera. Capture live transforms on each
// redirect, including when a single-floor slide is still in progress.
function transitionStack(lifts, focus, camTo, done) {
  const toAll = state.showAllFloors;
  const stack = { toAll, duration: 460, progress: 0, lift: toAll ? null : lifts[focus],
    reduced: matchMedia('(prefers-reduced-motion: reduce)') };
  const start = orbit.target.clone();
  const from = new THREE.Spherical().setFromVector3(_camOffset.copy(perspCamera.position).sub(start));
  const to = camTo.sph;
  const invStart = perspCamera.quaternion.clone().invert();
  const invEnd = new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().lookAt(camTo.pos, camTo.target, perspCamera.up)).invert();
  const tracks = lifts.map((lift, i) => {
    const center = framingSingle(state.floorsStore[i], { resetView: true }).target;
    const end = new THREE.Vector3(0, toAll ? floorStackOffset(state.floorsStore, i) : 0, 0);
    const a = center.clone().add(lift.position).sub(start).applyQuaternion(invStart).divideScalar(from.radius);
    const b = center.clone().add(end).sub(camTo.target).applyQuaternion(invEnd).divideScalar(to.radius);
    const direction = i < focus ? -1 : 1;
    const visible = toAll || i === focus;
    if (!lift.visible) a.set(b.x, direction * 1.1, 0);
    if (!visible) b.set(a.x, direction * 1.1, 0);
    delete lift.userData.slideOffset;
    return { lift, center, a, b, opacity: lift.userData.animOpacity, visible };
  });
  orbit.maxDistance = Math.max(56, from.radius + 1, to.radius + 1);
  const manual = new THREE.Vector3();
  let lastRadius = from.radius;
  const update = p => {
    stack.progress = p;
    if (stack.manual) manual.copy(perspCamera.position).sub(orbit.target);
    orbit.target.lerpVectors(start, camTo.target, p);
    // Interpolate apparent size and the shortest arc, not camera XYZ: even
    // a 180-degree turn must never dive through the centre of the building.
    const radius = 1 / THREE.MathUtils.lerp(1 / from.radius, 1 / to.radius, p);
    _sphNow.set(radius, THREE.MathUtils.lerp(from.phi, to.phi, p), lerpAngle(from.theta, to.theta, p));
    perspCamera.position.copy(orbit.target).add(_camOffset.setFromSpherical(_sphNow));
    perspCamera.lookAt(orbit.target);
    for (const { lift, center, a, b, opacity, visible } of tracks) {
      lift.position.lerpVectors(a, b, p).multiplyScalar(radius).applyQuaternion(perspCamera.quaternion)
        .add(orbit.target).sub(center);
      setGroupOpacity(lift, THREE.MathUtils.lerp(opacity, Number(visible), p));
    }
    if (stack.manual) {
      // The building still unfolds in its original frame. Preserve the
      // user's new direction and relative zoom as its pivot moves.
      perspCamera.position.copy(orbit.target).addScaledVector(manual, radius / lastRadius);
      perspCamera.lookAt(orbit.target);
    }
    lastRadius = radius;
  };
  if (stack.reduced.matches) {
    update(1);
    orbit.enableDamping = orbit.enabled = true;
    done();
    requestRender();
    return;
  }
  runFloorTween({ duration: stack.duration, stack, update, done });
  hooks.rebuildDeviceLabels();
}

function animateLifts({ lifts, endY, endOp, camTo, onDone }) {
  const from = lifts.map((lift) => ({
    y: lift.position.y,
    op: Number.isFinite(lift.userData.animOpacity) ? lift.userData.animOpacity : lift.visible ? 1 : 0,
  }));
  const fromPos = perspCamera.position.clone();
  const fromTarget = orbit.target.clone();
  const toTarget = camTo.target.clone();
  const toPos = toTarget.clone().add(_camOffset.setFromSpherical(camTo.sph));
  runFloorTween({
    update: (e) => {
      lifts.forEach((lift, i) => {
        lift.position.y = from[i].y + (endY(i) - from[i].y) * e;
        const op = from[i].op + (endOp(i) - from[i].op) * e;
        lift.userData.animOpacity = op;
        setGroupOpacity(lift, op);
      });
      orbit.target.lerpVectors(fromTarget, toTarget, e);
      perspCamera.position.lerpVectors(fromPos, toPos, e);
      perspCamera.lookAt(orbit.target);
    },
    done: onDone,
  });
}

// Translate along the camera's up axis, not world Y: the incoming model
// stays in the right-hand viewport without flying towards the camera.
function slidePreviewFloors(lifts, fromIndex, toIndex, camTo, done) {
  const fromTarget = orbit.target.clone();
  _sphFrom.setFromVector3(_camOffset.copy(perspCamera.position).sub(fromTarget));
  _sphTo.copy(camTo.sph);
  const up = new THREE.Vector3();
  // On reversal reuse both offsets. On a third click retain just the nearest
  // departing floor so two floors can never cross through one another.
  const offset = i => lifts[i].userData.slideOffset ?? Math.sign(i - fromIndex);
  let outgoing = fromIndex;
  for (let i = 0; i < lifts.length; i++) {
    if (i !== toIndex && Math.abs(offset(i)) < Math.abs(offset(outgoing))) outgoing = i;
  }
  const direction = Math.sign(toIndex - outgoing);
  const incoming = Math.abs(offset(toIndex)) < 1 ? offset(toIndex)
    : direction + (offset(outgoing) * direction > 0 ? offset(outgoing) : 0);
  const tracks = [outgoing, toIndex].map(i => ({
    lift: lifts[i], start: i === toIndex ? incoming : offset(i), end: i === toIndex ? 0 : -direction,
    center: framingSingle(state.floorsStore[i], { resetView: true }).target,
  }));
  lifts.forEach((lift, i) => {
    if (i === outgoing || i === toIndex) return;
    delete lift.userData.slideOffset;
    setGroupOpacity(lift, 0);
  });
  runFloorTween({
    duration: 560 * THREE.MathUtils.clamp(Math.abs(incoming), .5, 1),
    slide: { lift: lifts[toIndex], floors: [state.floorsStore[outgoing], state.floorsStore[toIndex]], progress: 0 },
    update: e => {
      orbit.target.lerpVectors(fromTarget, camTo.target, e);
      _sphNow.set(THREE.MathUtils.lerp(_sphFrom.radius, _sphTo.radius, e),
        THREE.MathUtils.lerp(_sphFrom.phi, _sphTo.phi, e), lerpAngle(_sphFrom.theta, _sphTo.theta, e));
      perspCamera.position.copy(orbit.target).add(_camOffset.setFromSpherical(_sphNow));
      perspCamera.lookAt(orbit.target);
      const height = 2 * _sphNow.radius / perspCamera.projectionMatrix.elements[5];
      up.set(0, 1, 0).applyQuaternion(perspCamera.quaternion);
      for (const { lift, start, end, center } of tracks) {
        const offset = THREE.MathUtils.lerp(start, end, e);
        lift.userData.slideOffset = offset;
        lift.position.copy(orbit.target).sub(center).addScaledVector(up, offset * height);
        setGroupOpacity(lift, 1 - Math.abs(offset));
      }
    },
    done,
  });
  hooks.rebuildDeviceLabels();
}

function animatePlanFloorSwap(floor) {
  pendingPlanFloor = floor;
  const el = wrap;
  if (!el) {
    applyFloorSnapshot(floor);
    liveSceneAuthoritative = true;
    pendingPlanFloor = null;
    restoreFloorView();
    toast(`已切换到 ${floor.name}`);
    return;
  }
  el.classList.add("floor-swap-fade");
  if (planFadeTimer) clearTimeout(planFadeTimer);
  planFadeTimer = window.setTimeout(() => {
    planFadeTimer = null;
    applyFloorSnapshot(floor);
    liveSceneAuthoritative = true;
    pendingPlanFloor = null;
    restoreFloorView();
    requestAnimationFrame(() => el.classList.remove("floor-swap-fade"));
    toast(`已切换到 ${floor.name}`);
  }, 280);
}

export function clearStackedFloorPreviews() {
  home.children.slice().forEach((c) => {
    if (!c.userData?.isStackedFloor) return;
    c.traverse((ch) => {
      if (!ch.isMesh) return;
      if (ch.geometry && !ch.geometry.userData?.shared) ch.geometry.dispose?.();
      if (ch.userData.ownMaterial) ch.material?.dispose();
    });
    home.remove(c);
  });
  setLiveGroupsVisible(true);
}

export function switchToFloor(floorId) {
  if (!floorId) return;
  if (floorId === state.activeFloorId && !state.showAllFloors && floorTween && !liveSceneAuthoritative) return;
  const fromAll = state.showAllFloors || !!getPreviewFloorStack();
  interruptViewTransition();
  if (fromAll) orbit.captureWorkspaceFrame();
  resetFloorViewSession(floorId);
  if (!state.showAllFloors && floorId === state.activeFloorId && !floorTween) {
    settleFloorEditing();
    const floor = getActiveFloorMeta();
    if (state.viewMode === "plan") {
      fitCameraToLayout();
      return;
    }
    animateCameraTo(framingSingle(floor, { resetView: true }));
    return;
  }
  const floor = state.floorsStore.find((f) => f.id === floorId);
  if (!floor) {
    toast("楼层不存在");
    return;
  }

  settleFloorEditing();

  const fromIndex = Math.max(
    0,
    state.floorsStore.findIndex((f) => f.id === state.activeFloorId)
  );
  const toIndex = state.floorsStore.findIndex((f) => f.id === floorId);

  if (!fromAll && liveSceneAuthoritative && !floorTween && !planFadeTimer) {
    captureFloorView();
    commitActiveFloorToStore();
  }
  cancelFloorTweenKeepPose();
  liveSceneAuthoritative = false;

  // Closing panels may refresh the outgoing lights. They must still have
  // their original floor identity when the lifts take ownership.
  hooks.deselect();
  hooks.finishWallChain();
  hooks.closeZonePanel();
  hooks.closePanel();
  state.activeFloorId = floorId;
  state.sceneTags = (floor.sceneTags || []).map(tag => ({ ...tag }));
  state.showAllFloors = false;
  rebuildFloorSwitcherUI();

  if (state.viewMode === "plan" && !fromAll && gatherStackedLifts().length === 0) {
    animatePlanFloorSwap(floor);
    return;
  }

  begin3dTransition();
  const slide = !fromAll && !state.editMode;
  const camTo = framingSingle(floor, { resetView: true });
  const onDone = () => {
    finishToSingleFloor(floor);
    if (!slide) toast(`已切换到 ${floor.name}`);
  };
  if (slide && matchMedia('(prefers-reduced-motion: reduce)').matches) {
    applyCameraPose(camTo);
    orbit.enableDamping = orbit.enabled = true;
    onDone();
    return;
  }
  const fly = 18;
  const lifts = getOrBuildLifts(
    (i) => floorStackOffset(state.floorsStore, i) - (fromAll ? 0 : floorStackOffset(state.floorsStore, fromIndex)),
    (i) => (i === fromIndex ? 1 : fromAll ? 1 : 0)
  );
  if (slide) {
    slidePreviewFloors(lifts, fromIndex, toIndex, camTo, onDone);
    return;
  }
  if (fromAll) return transitionStack(lifts, toIndex, camTo, onDone);
  lifts.forEach((lift, i) => {
    lift.position.y = Math.sign(i - fromIndex) * fly;
    setGroupOpacity(lift, Number(i === fromIndex));
  });

  animateLifts({
    lifts,
    endY: (i) => {
      if (i === toIndex) return 0;
      const dir = i > toIndex ? 1 : -1;
      return dir * fly;
    },
    endOp: (i) => (i === toIndex ? 1 : 0),
    camTo,
    onDone,
  });
}

export function showAllFloorsView() {
  if (!state.floorsStore.length) return;
  interruptViewTransition();
  if (state.showAllFloors && floorTween) return;
  if (state.showAllFloors && !floorTween) {
    animateCameraTo(framingAll({ resetView: true }));
    return;
  }

  settleFloorEditing();
  // Flush the authoritative editor, never a transient stacked scene.
  if (state.editMode) hooks.setEditMode(false);

  const fromIndex = Math.max(
    0,
    state.floorsStore.findIndex((f) => f.id === state.activeFloorId)
  );
  if (!state.showAllFloors && liveSceneAuthoritative && !floorTween && !planFadeTimer) {
    captureFloorView();
    commitActiveFloorToStore();
  }
  cancelFloorTweenKeepPose();
  liveSceneAuthoritative = false;

  orbit.captureWorkspaceFrame();
  state.showAllFloors = true;
  if (state.viewMode === "plan" && state.floorsStore.length > 1) {
    setViewMode("3d", { fit: false, silent: true, instant: true });
  }
  hooks.deselect();
  hooks.finishWallChain();
  hooks.closeZonePanel();
  hooks.closePanel();
  begin3dTransition();
  const lifts = getOrBuildLifts(() => 0, i => Number(i === fromIndex));
  rebuildFloorSwitcherUI();
  transitionStack(lifts, fromIndex, framingAll({ resetView: true }), () => {
    orbit.maxDistance = Math.max(56, perspCamera.position.distanceTo(orbit.target) + 1);
    hooks.rebuildDeviceLabels();
    toast("点击模型进入楼层 · 点击楼层名称查看场景");
  });
}

export function serializeLayout() {
  if (!state.showAllFloors && liveSceneAuthoritative && !floorTween) commitActiveFloorToStore();
  return {
    version: LAYOUT_VERSION,
    modelPalette: normalizeModelPalette(state.modelPalette),
    floors: state.floorsStore.map((f) => cloneFloorSnapshot(f)),
    activeFloorId: state.activeFloorId,
    showDims: state.showDims,
    idSeq: state.idSeq,
  };
}

function hydrateFloorsStore(floors, activeFloorId) {
  state.floorsStore = floors.map((f, i) =>
    cloneFloorSnapshot({
      ...f,
      name: f.name || `${i + 1}F`,
    })
  );
  state.floorsStore = floorsInDisplayOrder(state.floorsStore).reverse();
  state.activeFloorId = activeFloorId || state.floorsStore[0].id;
  if (!state.floorsStore.find((f) => f.id === state.activeFloorId)) {
    state.activeFloorId = state.floorsStore[0].id;
  }
}

export function applyLayout(data) {
  const resolved = resolveSavedLayout(data);
  if (!resolved) throw new Error('布局数据无效');
  settleFloorEditing();
  clearViewSessions();
  if (!state.aiApplying) document.dispatchEvent(new Event('layout-replaced'));

  hydrateFloorsStore(resolved.floors, resolved.activeFloorId);
  if (resolved.idSeq) state.idSeq = resolved.idSeq;
  if (typeof resolved.showDims === "boolean") state.showDims = resolved.showDims;
  applyModelPalette(resolved.modelPalette);

  cancelFloorTweenKeepPose();
  clearStackedFloorPreviews();
  const floor = state.floorsStore.find((f) => f.id === state.activeFloorId) || state.floorsStore[0];
  state.activeFloorId = floor.id;
  useFloorHistory(floor.id,{ reset: !state.aiApplying });
  applyFloorSnapshot(floor);
  liveSceneAuthoritative = true;
  rebuildFloorSwitcherUI();
  if (state.aiApplying) {
    savedScene = JSON.stringify(serializeLayout());
    acknowledged = editEpoch;
  }
}

function saveFailure(result) {
  if (result.conflict) return 'SQLite 布局已在另一页面更新，请先导出当前修改再刷新';
  if (result.pendingAi) return '请先在 AI 向导中确认新建楼层的结果';
  return '保存失败，未确认写入 SQLite，请检查连接后重试';
}

function markAutosave(result = {}) {
  const { sqlite } = result;
  const el = $("autosave-indicator");
  if (!el) return;
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  el.dataset.saveState = sqlite ? 'server' : 'error';
  el.textContent = sqlite ? `已保存到 SQLite ${hh}:${mm}` : result.conflict ? '保存冲突 · 请先导出' : '保存失败 · 请重试';
  el.title = sqlite ? '布局已保存到 SQLite' : saveFailure(result);
  el.setAttribute('role', sqlite ? 'status' : 'alert');
  el.classList.toggle("flash", !!sqlite);
  setTimeout(() => el.classList.remove("flash"), 1500);
}

let replacingLayout = false;
let savedScene = null;
let editEpoch = 0, acknowledged = 0, writes = 0;
function dirty() { return acknowledged !== editEpoch; }
window.addEventListener('beforeunload', event => {
  if (!dirty() && !writes) return;
  event.preventDefault();
  event.returnValue = true;
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && dirty() && !writes) autoSave();
});

async function writeScene(layout, options) {
  const epoch = editEpoch;
  writes++;
  try {
    const result = await persistLayout(layout, options);
    if (result.sqlite) {
      savedScene = JSON.stringify(layout);
      acknowledged = epoch;
    }
    if (!result.sqlite || !dirty()) markAutosave(result);
    return result;
  } finally { writes--; }
}

/** Import/restore/reset are each a single guarded write, never delete-then-save. */
export async function replaceAndSaveLayout(data) {
  if (replacingLayout || savedScene === null) throw new Error('正在载入布局，请稍后重试');
  interruptFloorTransition();
  const previous = serializeLayout();
  replacingLayout = true;
  try {
    if (data) applyLayout(data);
    else loadDefaultLayout();
    const result = await writeScene(serializeLayout(), data ? { previous } : {});
    if (!result.sqlite) throw new Error(saveFailure(result));
  } catch (error) {
    applyLayout(previous);
    throw error;
  } finally {
    replacingLayout = false;
  }
}

export async function saveLayout() {
  if (replacingLayout || savedScene === null) return;
  try {
    if (state.showAllFloors) {
      toast("请先选择具体楼层再保存", "warn");
      return;
    }
    settleFloorEditing({ resetView: false });
    const result = await writeScene(serializeLayout());
    if (!result.sqlite) {
      toast(saveFailure(result), "warn");
      return;
    }
    const meta = getActiveFloorMeta();
    toast(
      `已保存到 SQLite · 共 ${state.floorsStore.length} 层` + (meta ? ` · 当前 ${meta.name}` : ""),
      "success"
    );
  } catch {
    markAutosave();
    toast("保存失败", "warn");
  }
}

/** The save indicator is hidden after leaving the editor. */
export async function silentSave({ onlyChanges = false, notifyFailure = false } = {}) {
  try {
    if (state.aiApplying || replacingLayout || savedScene === null) return;
    if (onlyChanges && (!dirty() || (writes && !notifyFailure))) return;
    if (state.transformDragging) return;
    // serializeLayout uses the settled store while a floor swap owns the scene.
    if (!state.editMode && !dirty()) return;
    if (!onlyChanges && state.editMode && !dirty()) editEpoch++;
    const layout = serializeLayout();
    if (onlyChanges && !writes && JSON.stringify(layout) === savedScene) {
      acknowledged = editEpoch;
      markAutosave({ sqlite: true });
      return;
    }
    const result = await writeScene(layout);
    if (!result.sqlite && notifyFailure) toast(saveFailure(result), 'warn');
  } catch {
    markAutosave();
    if (notifyFailure) toast('保存失败，请重试', 'warn');
  }
}

export function autoSave() {
  silentSave({ onlyChanges: true });
}

/** Debounced auto-save: call after edit operations (5s delay) */
let _saveTimer = null;
export function scheduleAutoSave() {
  if (state.aiApplying || !state.editMode || replacingLayout) return;
  editEpoch++;
  const indicator = $('autosave-indicator');
  if (indicator && indicator.dataset.saveState !== 'error') {
    indicator.dataset.saveState = 'pending';
    indicator.textContent = '修改待保存';
    indicator.title = '修改尚未写入，请勿关闭页面';
  }
  if (_saveTimer) clearTimeout(_saveTimer);
  _saveTimer = setTimeout(() => {
    _saveTimer = null;
    autoSave();
  }, 5000);
}
document.addEventListener('layout-edited', scheduleAutoSave);

/** Settle accepted edits before the AI append holds the persistence queue. */
export function prepareAiFloorAppend() {
  settleFloorEditing();
  interruptFloorTransition();
  if (_saveTimer) { clearTimeout(_saveTimer); _saveTimer = null; }
  hooks.setTool('select');
  return serializeLayout();
}

export async function tryLoadLayout() {
  savedScene = null;
  const layout = await loadLayoutFromSqlite();
  state.controlOnly = layout.controlOnly === true;
  state.familyMode = state.controlOnly || new URLSearchParams(location.search).get('mode') === 'family';
  document.body.classList.toggle('family-mode', state.familyMode);
  // A fresh or explicitly reset database has no saved timestamp. Its revision
  // may be nonzero because resets also invalidate other open tabs.
  const demo = layout.floors?.length === 0 && layout.updatedAt == null;
  if (demo) loadDefaultLayout();
  else applyLayout(layout);
  // Merely opening a project must not create a new revision, even after 30s.
  savedScene = JSON.stringify(serializeLayout());
  acknowledged = editEpoch;
  return demo;
}

export function loadDefaultLayout() {
  const floor = createDemoHome(nextFloorId());
  applyLayout({ version: LAYOUT_VERSION, activeFloorId: floor.id, floors: [floor] });
  updateFloorBadge();
}

export function duplicateFloor() {
  if (!state.editMode || !isFloorSceneReady() || replacingLayout || state.aiApplying) return;
  settleFloorEditing();
  commitActiveFloorToStore();
  const floor = cloneFloorSnapshot(getActiveFloorMeta());
  floor.id = nextFloorId();
  floor.name += ' · 副本';
  const ids = new Map();
  for (const key of ['walls','doors','windows','devices','furniture','deviceCollections','zones','sceneTags']) {
    for (const item of floor[key]) {
      const id = nextId(key);
      ids.set(item.id,id);
      item.id = id;
      if ('entityId' in item) item.entityId = null;
      if (key === 'zones') delete item.environment;
      delete item.haUnavailable;
    }
  }
  for (const o of [...floor.doors,...floor.windows]) o.wallId = ids.get(o.wallId) || null;
  for (const device of floor.devices) {
    device.collectionId = ids.get(device.collectionId) || null;
    if (device.zoneId) device.zoneId = ids.get(device.zoneId) || null;
  }
  for (const tag of floor.sceneTags) {
    if (tag.zoneId) tag.zoneId = ids.get(tag.zoneId) || null;
  }
  for (const item of floor.furniture) {
    if (item.feedbackDeviceId) item.feedbackDeviceId = ids.get(item.feedbackDeviceId) || null;
  }
  state.floorsStore.push(floor);
  state.floorsStore.forEach((f,i)=>{ f.displayOrder = state.floorsStore.length-1-i; });
  state.activeFloorId = floor.id;
  hooks.setTool('select');
  applyFloorSnapshot(floor);
  rebuildFloorSwitcherUI();
  fitCameraToLayout();
  void silentSave({notifyFailure:true});
  toast('已复制楼层，副本未绑定真实设备','success');
}

export function createNewFloor({ width, depth, outerWalls, name, template }) {
  settleFloorEditing();
  const tpl = getTemplate(template || "empty");
  const preparedFloor = tpl.floorData?.(nextId);
  interruptViewTransition();
  if (!floorTween && !planFadeTimer && liveSceneAuthoritative) captureFloorView();
  const w = preparedFloor ? preparedFloor.floorBounds.maxX - preparedFloor.floorBounds.minX : Math.max(2, Number(width) || 10);
  const d = preparedFloor ? preparedFloor.floorBounds.maxZ - preparedFloor.floorBounds.minZ : Math.max(2, Number(depth) || 8);
  const hw = w / 2;
  const hd = d / 2;

  // Snapshot the live floor BEFORE clearing the scene. Clearing first used to
  // write empty walls/furniture back onto the previous floor.
  if (!state.floorsStore.length) {
    const fid = nextFloorId();
    state.activeFloorId = fid;
    state.floorsStore = [cloneFloorSnapshot({ id: fid, name: "1F", ...captureCurrentFloorData() })];
  } else if (!state.showAllFloors) {
    commitActiveFloorToStore();
  }
  cancelFloorTweenKeepPose();
  clearStackedFloorPreviews();
  liveSceneAuthoritative = true;

  const floorName = (name && String(name).trim()) || preparedFloor?.name || defaultFloorName();
  const newId = nextFloorId();
  state.floorsStore.push({
    id: newId,
    name: floorName,
    ...(state.floorsStore.some(floor => Number.isFinite(floor.displayOrder))
      ? { displayOrder: Math.min(0, ...state.floorsStore.map(floor => floor.displayOrder ?? 0)) - 1 } : {}),
    walls: [],
    furniture: [],
    doors: [],
    windows: [],
    devices: [],
    deviceCollections: [],
    zones: [],
    floorBounds: { minX: -hw, maxX: hw, minZ: -hd, maxZ: hd },
  });
  state.activeFloorId = newId;
  state.floorHeight = undefined;
  state.sceneTags = [];
  state.showAllFloors = false;

  hooks.deselect();
  hooks.finishWallChain();
  hooks.closeZonePanel();
  hooks.closePanel();
  clearEntities();
  clearDeviceLights();
  state.devices = [];
  state.deviceCollections = [];
  state.zones = [];
  state.selectedZoneId = null;
  hooks.rebuildDeviceLabels();
  hooks.syncAreaList();
  hooks.rebuildZoneMeshes?.();

  state.floorBounds = { minX: -hw, maxX: hw, minZ: -hd, maxZ: hd };
  floorsGroup.position.y = 0;
  wallsGroup.position.y = 0;
  furnitureGroup.position.y = 0;
  buildFloors(state.floorBounds);

  // Apply template or outer walls
  const wallSegs = preparedFloor || outerWalls === false ? [] : tpl.walls(w, d);
  for (const [x1, z1, x2, z2] of wallSegs) {
    createWall(x1, z1, x2, z2, { recordUndo: false, skipJoin: true });
  }
  rebuildAllWallOpenings();
  buildFloors(state.floorBounds);
  // Template furniture
  const tplFurn = preparedFloor ? [] : tpl.furniture(w, d);
  if (tplFurn.length && wallSegs.length === 4) {
    state.zones.push({ id: nextId('zone'), name: tpl.name, entityId: null, x: 0, z: 0,
      points: wallSegs.map(([x, z]) => ({ x, z })) });
    hooks.syncAreaList();
    hooks.rebuildZoneMeshes?.();
  }
  for (const f of tplFurn) {
    createFurniture(f.type, f.x, f.z, f.rotY || 0);
  }
  // Template devices
  const tplDev = preparedFloor ? [] : tpl.devices(w, d);
  for (const dv of tplDev) {
    state.devices.push({
      id: nextId("dev"), type: dv.type || "light", name: dv.name || "灯",
      room: "", roomAuto: true, x: dv.x, z: dv.z, y: dv.y || 1.2,
      on: false, brightness: 0, kelvin: 4000, entityId: null, stateText: "", unit: "",
    });
  }
  if (tplDev.length) {
    for (const device of state.devices) assignDeviceArea(device, state.zones);
    const organization = normalizeDeviceOrganization({ devices: state.devices });
    state.devices = organization.devices;
    state.deviceCollections = organization.deviceCollections;
    hooks.rebuildDeviceLabels();
  }

  if (preparedFloor) applyFloorSnapshot(preparedFloor);
  useFloorHistory(newId);
  state.idSeq = Math.max(state.idSeq, entities.size + 1);

  commitActiveFloorToStore();
  rebuildFloorSwitcherUI();

  hooks.setEditMode(true);
  hooks.setTool(preparedFloor || tplFurn.length ? "select" : "wall");
  setViewMode("plan", { fit: true, silent: true });
  document.dispatchEvent(new CustomEvent('floor-scene-ready', { detail: { floorId: state.activeFloorId } }));
  silentSave();
  toast(`已创建 ${floorName} · ${tpl.name}`, 'success');
}
