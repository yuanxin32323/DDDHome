/**
 * Device labels and area labels (HTML overlays).
 */
import * as THREE from "three";
import { state, nextId } from "./state.js";
import { requestFrame } from './frame-loop.js';
import { toast, $, showConfirm, openExclusivePanel, hidePanel } from "./utils.js";
import { FLOOR_STORY_H } from "./constants.js";
import {
  camera,
  canvas,
  wrap,
  labelsEl,
  home,
  deviceLights,
  orbit,
  requestRender,
  entities,
} from "./scene.js";
import { pushUndo } from "./undo.js";
import {
  buildDeviceLabelItems,
} from "./home-logic.js";
import { rebuildZoneMeshes, updateZoneFill, zoneEdgeColor } from "./zones.js";
import { initZoneEnvironmentPanel } from './zone-environment-panel.js';
import { matchesZoneEntity, ZONE_BINDING_NAMES } from './zone-environment.js';
import { scheduleAutoSave, switchToFloor, interruptFloorTransition, getPreviewFloorSlide } from "./floors.js";
import { buildAllFloorDevices } from './all-floor-devices.js';
import { createLabelGlide, stepLabelMotion } from "./label-motion.js";
import { arrangeCollection, translateCollection, leadersObstructed } from './collection-layout.js';
import { LABEL_GROUND, EDIT_LABEL_LIFT, clearModelPin, labelBox, nearestLabel } from './label-placement.js';
import { projectDevicePlaceholders } from './device-placeholders.js';
import { forwardSelectionPress } from './selection-frame.js';
import { projectLightDropGuide } from './light-drop-guide.js';
import { getDeviceDragPreview } from './device-drag.js';
import { canMoveCollection } from './collection-position.js';
import { startCollectionSelection } from './device-collection-create.js';
import { bindDevicePress } from './device-press.js';
import { DEVICE_LIGHT_INTENSITY, DEVICE_LIGHT_DISTANCE, balancedLightTargets, fadeLightIntensity } from './light-balance.js';
import { distributeDeviceLights, disposeDeviceLight } from './light-distribution.js';
import { renderedLightRgb } from './light-color.js';
import { defaultWallHeight, floorStackOffset } from './floor-height.js';
import { visibleEditingRect } from './placement-space.js';
import { syncDeviceModels, deviceLabelAnchor, updateDeviceModel } from './device-models.js';
import { DEVICE_PLACEHOLDER_SIZE, markerPositions, isPlanDeviceLayout, tickPlanLabelMotion } from './plan-device-layout.js';
import { currentDeviceRecords } from './device-runtime.js';
import { AREA_FILL_COLOR, AREA_FILL_TRANSPARENCY, areaFillOverrides, assignDeviceArea, captureAreas, hasBoundary, followsPosition } from './areas.js';
import { polygonArea } from './draw-geom.js';
import { climateActivity, deviceModel, isWaterHeater, labelSettings, HVAC_MODE_NAMES, DEVICE_TYPE_NAMES, VACUUM_STATE_NAMES } from './device-presentation.js';
import { hasHaBinding, metricLabelValue, metricSpecFor } from './metric-device.js';
import { previewLabelStyle, paintLabelContent, labelCenter, measureSmartLabel, placeLeaderFace } from './label-style.js';
import { createSmartLabels } from './smart-labels.js';
import { projectFurnitureLabels } from './furniture-labels.js';
import { framingDistanceForBounds } from './view.js';
import { canvasLayerVisible, canEditKind, isKindVisible, kindEditHint, matchesDeviceFilter } from './canvas-layers.js';

const _proj = new THREE.Vector3();

const labelEls = new Map();
const labelItems = new Map();
const labelSizes = new Map();
const smartLabels = createSmartLabels(labelsEl, requestRender, placeScreenOverlay, placeLeader);
canvas.addEventListener('pointerdown', smartLabels.collapse);
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !document.querySelector('dialog[open]')) smartLabels.collapse();
});
let paintedStyle, narrowLabels;
const collectionPoints = new Map();
const collectionControlsEls = new Map();
const labelContext = () => JSON.stringify([state.editMode, state.currentMode, state.showAllFloors, state.activeFloorId]);
let clusterContext = "";
let overflowIds = [];
const labelLeaderEls = new Map();
const labelAnchorEls = new Map();
const memberMotion = new Map();
const labelOffsets = new WeakMap();
const guides = new Map();
const beginGlide = createLabelGlide();
const cameraProjection = new THREE.Matrix4();
const previousProjection = new THREE.Matrix4();
let settleUntil = 0, stableFrames = 0, lastFrame = null;
let controlsAboveId = null;
let expandedLayout = null;
let labelChrome = null;
let labelChromeDirty = true;
document.addEventListener('workspacelayoutchange', () => { labelChromeDirty = true; });
const closingLabels = new Map();
let lastLabelTime = 0;
const reducedLabelMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
let lightMarkersDirty = true;
let lightsFading = false;
let previewAnchors = null;
let labelAnimating = false;
const lightMarkerGeometry = new THREE.BufferGeometry();
const lightMarkers = new THREE.Points(lightMarkerGeometry, new THREE.PointsMaterial({
  size: 0.13, vertexColors: true, transparent: true, opacity: 0.9,
  depthWrite: false, toneMapped: false,
}));
lightMarkers.name = 'device-light-feedback';
lightMarkers.userData.canvasKind = 'device';
lightMarkers.frustumCulled = false;
home.add(lightMarkers);

export { isDeviceVisibleForMode } from "./home-logic.js";

function kelvinToColor(k) {
  const t = k / 100;
  let r, g, b;
  if (t <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(t) - 161.1195681661;
    b = t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(t - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(t - 60, -0.0755148492);
    b = 255;
  }
  const clamp = (v) => Math.max(0, Math.min(255, v)) / 255;
  // Kelvin formulas yield display RGB. Three lights use a linear working space.
  const color = new THREE.Color(clamp(r), clamp(g), clamp(b)).convertSRGBToLinear();
  // Warm lamps are contrasted with the blue night sky. Leave daylight white neutral.
  const warm = 1 - THREE.MathUtils.smoothstep(k, 3000, 6200);
  color.g *= 1 - .36 * warm;
  color.b *= 1 - .41 * warm;
  return color;
}

let lightPoints = [];
function deviceLightColor(dev) {
  const rgb = renderedLightRgb(dev);
  return rgb ? new THREE.Color().setRGB(...rgb, THREE.SRGBColorSpace) : kelvinToColor(dev.kelvin || 4000);
}

function markLightFeedbackDirty() {
  lightMarkersDirty = true;
}

export function tickDeviceLights(dt) {
  if (home.children.some(child => child.userData?.isStackedFloor)) {
    for (const dev of lightOrganization().devices) {
      const light = deviceLights.get(dev.id);
      const y = deviceLightHeight(dev);
      // Loop-strip sample 0 sits on a rail, not at the device centre; leave its
      // position to syncDeviceLight / distributeDeviceLights to avoid churn.
      if (light && !light.userData.loopSize &&
        (light.position.x !== dev.x || light.position.y !== y || light.position.z !== dev.z)) {
        light.position.set(dev.x, y, dev.z);
        lightMarkersDirty = true;
      }
    }
  }
  if (lightMarkersDirty) {
    lightPoints = distributeDeviceLights(deviceLights.values());
    const targets = balancedLightTargets(lightPoints.map(light => ({
      id: light.id, x: light.position.x, y: light.position.y, z: light.position.z,
      floorId: light.userData.floorId, intensity: (light.userData.rawIntensity || 0) / (light.userData.sampleCount || 1),
    })));
    for (const light of lightPoints) {
      const target = targets.get(light.id) || 0;
      if (light.userData.targetIntensity !== target) {
        light.userData.fadeFrom = light.intensity;
        light.userData.fadeElapsed = 0;
        light.userData.targetIntensity = target;
      }
    }
    const lit = lightOrganization().devices.filter(dev => dev.modelId && dev.type === 'light' && dev.on && dev.brightness > 0);
    if (!lightMarkerGeometry.getAttribute('position') || lightMarkerGeometry.getAttribute('position').count < lit.length) {
      lightMarkerGeometry.dispose();
      const capacity = Math.max(16, lit.length * 2);
      lightMarkerGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage));
      lightMarkerGeometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage));
    }
    const positions = lightMarkerGeometry.getAttribute('position').array;
    const colors = lightMarkerGeometry.getAttribute('color').array;
    lit.forEach((dev, i) => {
      positions.set([dev.x, (dev.y ?? 1.2) + 0.15, dev.z], i * 3);
      const color = deviceLightColor(dev).multiplyScalar(0.4 + dev.brightness / 160);
      colors.set([color.r, color.g, color.b], i * 3);
    });
    lightMarkerGeometry.getAttribute('position').needsUpdate = true;
    lightMarkerGeometry.getAttribute('color').needsUpdate = true;
    lightMarkerGeometry.setDrawRange(0, lit.length);
    lightMarkers.visible = lit.length > 0;
    lightMarkersDirty = false;
    lightsFading = true;
    requestRender();
  }
  if (!lightsFading) return false;
  lightsFading = false;
  let changed = false;
  for (const light of lightPoints) {
    const target = Math.max(0, light.userData.targetIntensity || 0);
    light.userData.fadeElapsed = (light.userData.fadeElapsed || 0) + Math.max(0, dt);
    const next = fadeLightIntensity(light.userData.fadeFrom || 0, target, light.userData.fadeElapsed);
    changed ||= next !== light.intensity;
    light.intensity = next;
    light.visible = next > 0;
    lightsFading ||= next !== target;
  }
  if (lightsFading) requestFrame();
  return changed;
}

export function tickLabelAnimations() {
  const updateAnchors = labelAnimating;
  if (updateAnchors) projectLabels({ cameraOnly: true });
  // The last anchor pass clears the previous plan leaders, too.
  tickPlanLabelMotion(updateAnchors);
}

function deviceLightHeight(dev) {
  const offset = dev.floorOffset || 0;
  const below = deviceModel(dev.modelId)?.lightDrop;
  return below ? Math.max(offset + .02, (dev.y ?? 1.2) - below * (dev.scale?.y || 1))
    : Math.max(2.1, ((dev.y ?? 1.2) - offset) + .35) + offset;
}
document.addEventListener('device-model-transform', event => {
  const device = state.devices.find(device => device.id === event.detail.id);
  if (device) syncDeviceLight(device);
  // Crossing a boundary (including a cancelled drag) changes the live alarm
  // target. Avoid rebuilding all zone geometry for every pointer movement.
  if (event.detail.areaChanged) rebuildZoneMeshes();
});
export function syncDeviceLight(dev) {
  if (dev.type !== "light") {
    const existing = deviceLights.get(dev.id);
    if (existing) {
      existing.userData.rawIntensity = 0;
      markLightFeedbackDirty();
    }
    return;
  }
  let pl = deviceLights.get(dev.id);
  // All-floor labels use qualified IDs; keep the same light through the handoff.
  if (!pl) {
    for (const [key, existing] of deviceLights) {
      if (existing.userData.floorId === (dev.floorId || state.activeFloorId)
          && existing.userData.sourceId === (dev.sourceId || dev.id)) {
        pl = existing;
        deviceLights.delete(key);
        deviceLights.set(dev.id, pl);
        break;
      }
    }
  }
  if (!pl) {
    pl = new THREE.PointLight(0xfff0d0, 0, DEVICE_LIGHT_DISTANCE, 2);
    pl.castShadow = false;
    pl.visible = false;
    home.add(pl);
    deviceLights.set(dev.id, pl);
  }
  pl.position.set(dev.x, deviceLightHeight(dev), dev.z);
  pl.color.copy(deviceLightColor(dev));
  const groupId = deviceModel(dev.modelId)?.groupId;
  const sx = Math.abs(dev.scale?.x || 1), sz = Math.abs(dev.scale?.z || 1);
  const isLoop = groupId === 'loop-light-strip';
  pl.userData.stripLength = isLoop ? 2 * (sx + sz) : groupId === 'light-strip' ? sx : 0;
  pl.userData.loopSize = isLoop ? { w: sx, d: sz } : null;
  pl.userData.stripYaw = dev.rotY || 0;
  const on = !!dev.on && (dev.brightness || 0) > 0;
  const bri = on ? (dev.brightness || 0) / 100 : 0;
  pl.userData.floorId = dev.floorId || state.activeFloorId;
  pl.userData.sourceId = dev.sourceId || dev.id;
  pl.userData.rawIntensity = on ? bri * DEVICE_LIGHT_INTENSITY : 0;
  markLightFeedbackDirty();
  requestRender();
}

export function formatLabel(dev) {
  if (hasHaBinding(dev) && (dev.haUnavailable || !isDeviceOnlineHook(dev))) return { name: dev.name || '设备', value: '离线', on: !!dev.on };
  // Multi-metric meters fall back to the persisted stateText snapshot when
  // no live view has been computed yet (stored floors, all-floor mode).
  const metric = metricLabelValue(dev);
  if (metric) return metric;
  if (dev.type === 'scene') return { name: dev.name || '场景', value: dev.stateText === '已激活' ? '已激活' : '场景', on: false };
  if (dev.type === 'cover') return { name: dev.name || '窗帘', value: `${Math.round(dev.brightness ?? 0)}%`, on: (dev.brightness ?? 0) > 0 };
  if (dev.type === 'fan') return { name: dev.name || '风扇', value: dev.on ? `${Math.round(dev.brightness ?? 0)}%` : '关', on: !!dev.on };
  if (dev.type === 'vacuum') {
    const state = VACUUM_STATE_NAMES[dev.stateText] || (dev.on ? '清扫中' : '待机');
    const speed = dev.brightness > 0 ? ` · ${Math.round(dev.brightness)}%` : '';
    return { name: dev.name || DEVICE_TYPE_NAMES.vacuum, value: state + speed, on: !!dev.on };
  }
  if (dev.type === 'climate') {
    const action = dev.entityId && getHvacAction(dev.entityId);
    const active = dev.on && !!climateActivity(dev.hvacMode, action);
    const mode = action === 'idle' ? '待机' : HVAC_MODE_NAMES[dev.hvacMode] || '开';
    const target = dev.temperature == null ? '' : ` ${dev.temperature}${dev.unit || '°C'}`;
    return { name: dev.name || DEVICE_TYPE_NAMES.climate, value: dev.on ? mode + target : '关', on: active };
  }
  if (dev.type === "sensor") {
    const v = dev.stateText != null && dev.stateText !== "" ? dev.stateText : "—";
    const u = dev.unit || "";
    return { name: dev.name || "传感器", value: `${v}${u ? " " + u : ""}`, on: true };
  }
  if (dev.type === "camera") {
    const states = { idle: "待机", recording: "录制中", streaming: "直播中", off: "关闭" };
    return { name: dev.name || "摄像头", value: states[dev.stateText] || dev.stateText || "—", on: dev.stateText !== "off" };
  }
  if (dev.type === "binary_sensor") {
    const on = dev.on || dev.stateText === "on";
    return { name: dev.name || "传感", value: on ? "开" : "关", on };
  }
  if (dev.type === "switch") {
    return { name: dev.name || "开关", value: dev.on ? "开" : "关", on: !!dev.on };
  }
  if (!dev.on || (dev.brightness ?? 0) <= 0) return { name: dev.name || "灯光", value: "关", on: false };
  if (!hasBrightness(dev)) return { name: dev.name || '灯光', value: '开', on: true };
  return { name: dev.name || "灯光", value: `${Math.round(dev.brightness)}%`, on: true };
}

/** @type {(id: string) => void} */
let openDevicePanel = () => {};
let openDeviceList = () => {};
/** @type {(id: string) => boolean} */
let toggleDevicePowerHook = () => false;
/** @type {(obj: any) => void} */
let selectEntityHook = () => {};
/** @type {(on: boolean) => void} */
let setEditModeHook = () => {};
/** @type {(tool: string) => void} */
let setToolHook = () => {};
/** @type {(hidePnl?: boolean) => void} */
let deselectHook = () => {};
let openCollectionPanelHook = () => {};
let showCollectionCard = () => {};
let beginLabelDragHook = () => {};
let isDeviceOnlineHook = dev => !dev.haUnavailable;
let getHvacAction = () => null;
let hasBrightness = () => true;
let readPreviewDeviceHook = dev => dev;
let readCollectionControlStatusHook = () => ({ onCount: 0, offCount: 0 });

export function registerOverlayHooks(h) {
  if (h.hasBrightness) hasBrightness = h.hasBrightness;
  if (h.readCollectionControlStatus) readCollectionControlStatusHook = h.readCollectionControlStatus;
  if (h.readPreviewDevice) readPreviewDeviceHook = h.readPreviewDevice;
  if (h.isDeviceOnline) isDeviceOnlineHook = h.isDeviceOnline;
  if (h.getHvacAction) getHvacAction = h.getHvacAction;
  if (h.openCollectionPanel) openCollectionPanelHook = h.openCollectionPanel;
  if (h.showCollectionCard) showCollectionCard = h.showCollectionCard;
  if (h.beginLabelDrag) beginLabelDragHook = h.beginLabelDrag;
  if (h.openDevicePanel) openDevicePanel = h.openDevicePanel;
  if (h.openDeviceList) openDeviceList = h.openDeviceList;
  if (h.toggleDevicePower) toggleDevicePowerHook = h.toggleDevicePower;
  if (h.selectEntity) selectEntityHook = h.selectEntity;
  if (h.setEditMode) setEditModeHook = h.setEditMode;
  if (h.setTool) setToolHook = h.setTool;
  if (h.deselect) deselectHook = h.deselect;
}

function deviceMarkerTypeName(type) {
  return {
    light: "灯",
    switch: "开",
    sensor: "感",
    binary_sensor: "警",
    cover: "帘",
    fan: "风",
    camera: "摄",
  }[type] || "设";
}

// Plan markers stay single glyphs; meters announce their utility.
function deviceMarkerText(item) {
  const group = deviceModel(item?.modelId)?.groupId;
  return ({ 'electricity-meter': '电', 'gas-meter': '气', 'air-quality-monitor': '空',
    'gas-safety-sensor': '燃', 'water-leak-sensor': '水', 'climate-sensor': '温',
    'water-purifier': '净' })[group]
    || deviceMarkerTypeName(item?.type || 'light');
}

export function rebuildDeviceEditMarkers() { rebuildDeviceLabels(); }

export function projectDeviceEditMarkers() { projectLabels(); }

function isLabelInteractive(item) {
  if (!item) return false;
  if (!state.editMode) return true;
  // Selecting the owner does not edit the label, even with the text layer locked.
  return state.currentTool === 'select' && canvasLayerVisible('labels') && canEditKind('device');
}

// Only the bulb doubles as a drag handle; the whole card is a selection target.
function canGrabLight(item) {
  return state.editMode && !isPlanDeviceLayout() && isLabelInteractive(item)
    && item.kind === 'device' && item.type === 'light' && !item.modelId;
}

function hasPowerShortcut(device) {
  if (isWaterHeater(device)) return false;
  if (!['light', 'switch', 'fan'].includes(device?.type)) return false;
  const metric = metricSpecFor(device);
  return !metric || !!metric.auxiliary;
}

function bindDeviceControl(el, item) {
  const id = item.id;
  const deviceId = () => labelItems.get(id)?.deviceId || id;
  const previewButton = () => !state.editMode && labelEls.get(id) === el ? el : null;
  bindDevicePress(el, {
    getButton: previewButton,
    onTap: () => activateDevice(deviceId()),
    onHold: () => { if (previewButton()) openLabelDevicePanel(deviceId()); },
  });
  el.addEventListener('contextmenu', event => { if (!state.editMode) event.preventDefault(); });
  const select = event => {
    if (!state.editMode || labelEls.get(id) !== el || !isLabelInteractive(labelItems.get(id))) return;
    if (document.querySelector('#device-candidates[open]') || document.body.classList.contains('collection-picking')) return;
    if (event.shiftKey) return startCollectionSelection(deviceId());
    openDevicePanel(deviceId());
    state.selectionSource = 'label';
  };
  el.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    if (!state.editMode) return event.preventDefault();
    event.stopPropagation();
    delete el.dataset.suppressClick;
    const current = labelItems.get(id);
    if (!event.isPrimary || !isLabelInteractive(current)) return;
    if (state.selectedDeviceId !== id || event.shiftKey || !canGrabLight(current) || !event.target.closest('svg')) {
      // Carry the visible label's identity through the tap/drag decision.
      // Never ray-pick the wall, marker or selection box behind a named label.
      return forwardSelectionPress(event, select);
    }
    state.selectionSource = 'model';
    beginLabelDragHook(event, { kind: 'device', id }, current.y);
  });
  el.addEventListener("click", (event) => {
    if (!state.editMode) return;
    event.preventDefault();
    event.stopPropagation();
    // Pointer releases are handled above. Keep keyboard activation on the button.
    if (!event.detail) select(event);
  });
}

function activateDevice(id) {
  if (state.showAllFloors) { openLabelDevicePanel(id); return; }
  const device = state.devices.find(item => item.id === id);
  if (hasPowerShortcut(device)) toggleDevicePowerHook(id);
  else openDevicePanel(id);
}

function openLabelDevicePanel(id) {
  if (state.showAllFloors) {
    const item = labelOrganization().devices.find(device => device.id === id);
    if (!item) return;
    switchToFloor(item.floorId);
    interruptFloorTransition();
    openDevicePanel(item.sourceId);
    return;
  }
  openDevicePanel(id);
}

function lightOrganization() {
  if (state.showAllFloors || home.children.some(child => child.userData?.isStackedFloor)) {
    const offsets = new Map(home.children.filter(child => child.userData?.isStackedFloor)
      .map(lift => [lift.userData.floorId, lift.position]));
    const organization = buildAllFloorDevices(getPreviewFloorSlide()?.floors ?? state.floorsStore, FLOOR_STORY_H, (floor, index) =>
      offsets.get(floor.id)?.y ?? floorStackOffset(state.floorsStore, index));
    organization.devices = organization.devices.map(dev => {
      const offset = offsets.get(dev.floorId);
      if (offset) { dev.x += offset.x; dev.z += offset.z; }
      return readPreviewDeviceHook(dev);
    });
    return organization;
  }
  return { devices: state.devices, collections: state.deviceCollections };
}

function labelOrganization() {
  if (!state.showAllFloors) return { devices: state.devices, collections: state.deviceCollections };
  const organization = buildAllFloorDevices(state.floorsStore, FLOOR_STORY_H, (floor, index) =>
    home.children.find(child => child.userData?.isStackedFloor && child.userData.floorId === floor.id)?.position.y
      ?? floorStackOffset(state.floorsStore, index));
  organization.devices = organization.devices.map(readPreviewDeviceHook);
  return organization;
}

export function currentLabelItems() {
  if (state.showAllFloors || !canvasLayerVisible('labels') || !isKindVisible('device')) return [];
  const { devices, collections } = labelOrganization();
  const ceiling = defaultWallHeight(state);
  const plan = state.editMode ? isPlanDeviceLayout() : !previewLabelStyle();
  const labeled = [], nonLightGroups = new Set();
  for (const device of devices) {
    // The plan has its own existing marker and caption placement.
    if (plan && device.collectionId && device.type !== 'light') nonLightGroups.add(device.collectionId);
    if (!matchesDeviceFilter(device)) continue;
    const label = labelSettings(device.label);
    if (label.visible && (label.showName || label.showState)) labeled.push(device);
  }
  const items = buildDeviceLabelItems(labeled, collections, state.editMode ? 'all' : state.currentMode, state.expandedCollectionId, !state.editMode);
  // A selected bulb remains draggable after its parent collection collapses.
  if (state.editMode && !isPlanDeviceLayout() && !state.expandedCollectionId && state.selectedDeviceId) {
    const selected = labeled.find(d => d.id === state.selectedDeviceId);
    if (selected?.collectionId && selected.type === 'light' && !selected.modelId && !items.some(item => item.id === selected.id)) {
      items.push({ ...selected, kind: 'device', deviceId: selected.id });
    }
  }
  return items.map(item => {
    if (item.kind === 'collection') {
      const grounded = !item.useAnchorHeight && nonLightGroups.has(item.id);
      return { ...item, grounded, y: item.useAnchorHeight ? item.y + .15 : grounded ? LABEL_GROUND : ceiling };
    }
    const label = labelSettings(item.label), formatted = formatLabel(item);
    // Project two independent world positions. A height change moves the
    // caption plane, never the model or the endpoint of its connector.
    const top = !plan || label.useModelHeight ? deviceLabelAnchor(item) : null;
    const anchor = label.useModelHeight ? top : item;
    return { ...item, ...formatted, x: anchor.x, z: anchor.z, devicePoint: plan ? null : top,
      y: label.useModelHeight ? top.y + label.offsetY : plan && item.type !== 'light' ? LABEL_GROUND : ceiling,
      name: label.showName ? formatted.name : '', value: label.showState ? formatted.value : '', bound: hasHaBinding(item) };
  });
}

function paintLabel(el, { on, selected, bound, cluster, expanded }) {
  el.classList.toggle("on", !!on);
  el.classList.toggle("off", !on);
  el.classList.toggle("selected", !!selected);
  el.classList.toggle("bound", !!bound);
  el.classList.toggle("cluster", !!cluster);
  el.classList.toggle("expanded", !!expanded);
}

// Batch DOM writes before measuring. Reprojecting a moving camera reuses the
// measurements; changing appearance does not rebuild any lights or models.
function refreshLabelFaces(style, narrow) {
  paintedStyle = style;
  narrowLabels = narrow;
  for (const [id, el] of labelEls) {
    const item = labelItems.get(id);
    paintLabelContent(el, style, item, deviceMarkerText(item));
    // A folded leader owns its pin and line, including while expanding.
    // Style changes can happen without rebuilding the device list.
    const external = item.expandedMember && style !== 'leader';
    if (external && !labelLeaderEls.has(id)) {
      const line = document.createElement('span');
      line.className = 'device-label-leader';
      line.dataset.id = id;
      labelsEl.appendChild(line);
      labelLeaderEls.set(id, line);
    } else if (!external && labelLeaderEls.has(id)) {
      labelLeaderEls.get(id).remove();
      labelLeaderEls.delete(id);
    }
    if (external) labelLeaderEls.get(id).classList.toggle('light-leader', item.type === 'light');
    if (style === 'smart') {
      // Expanded groups use the existing 108px member slots and leader solver.
      el.dataset.smartMode = item.expanded || item.expandedMember ? 'short' : 'icon';
      el.dataset.smartSide = 'right';
    }
  }
  for (const [id, el] of labelEls) {
    const controls = collectionControlsEls.get(id);
    labelSizes.set(id, { width: el.offsetWidth, height: el.offsetHeight,
      ...(style === 'smart' && measureSmartLabel(el)),
      controlsWidth: controls?.offsetWidth, controlsHeight: controls?.offsetHeight });
  }
}

export function setPreviewCollection(id) {
  if (state.editMode || state.expandedCollectionId === id) return;
  state.expandedCollectionId = id;
  rebuildDeviceLabels();
  showCollectionCard(id);
}

export function rebuildDeviceLabels() {
  syncDeviceModels();
  const { devices, collections } = labelOrganization();
  const lightDevices = lightOrganization().devices;
  for (const lift of home.children.filter(child => child.userData?.isStackedFloor)) {
    for (const root of lift.children.filter(child => child.userData?.kind === 'device')) {
      const device = lightDevices.find(item => item.floorId === lift.userData.floorId && item.sourceId === root.userData.sourceId);
      if (device) updateDeviceModel(root, { ...device,
        x: device.x - lift.position.x, y: device.y - lift.position.y, z: device.z - lift.position.z });
    }
  }
  const lightIds = new Set();
  for (const dev of lightDevices) {
    if (dev.type !== 'light') continue;
    lightIds.add(dev.id);
    syncDeviceLight(dev);
  }
  for (const [id, pl] of deviceLights) {
    if (!lightIds.has(id)) {
      disposeDeviceLight(pl);
      deviceLights.delete(id);
      markLightFeedbackDirty();
    }
  }
  const items = currentLabelItems();
  if (state.editMode && state.expandedCollectionId && !items.some(item => item.kind === 'collection' && item.expanded)) {
    state.expandedCollectionId = null;
  }
  const ids = new Set(items.map((item) => item.id));
  const anchorIds = new Set();
  for (const [id, handle] of labelAnchorEls) {
    if (!anchorIds.has(id)) { handle.remove(); labelAnchorEls.delete(id); }
  }
  const context = labelContext();
  for (const [id, closing] of closingLabels) {
    // A quick switch must not leave the previous group's fading labels behind.
    if (!ids.has(id) && closing.context === context && (!state.editMode || ids.has(closing.groupId))) continue;
    closingLabels.delete(id);
    if (closing.context === context && items.some(item => item.id === id && item.expandedMember && item.collectionId === closing.groupId)) {
      // Reverse a collapse in place. Recreating at the anchor loses velocity
      // and produces a flash if the user reopens before the last frame.
      const { el, leader, point } = closing;
      const opacity = Number(el.style.opacity);
      el.disabled = false;
      el.removeAttribute('aria-hidden');
      delete el.dataset.closing;
      el.style.opacity = '';
      if (!reducedLabelMotion.matches) el.animate([{ opacity }, { opacity: 1 }], { duration: 160 });
      labelEls.set(id, el);
      if (leader) { leader.style.opacity = ''; labelLeaderEls.set(id, leader); }
      memberMotion.set(id, point);
    } else { closing.el.remove(); closing.leader?.remove(); }
  }
  for (const [id, el] of labelEls) {
    if (!ids.has(id)) {
      const previous = labelItems.get(id);
      const group = previous?.expandedMember && collections.find(group => group.id === previous.collectionId);
      const leader = labelLeaderEls.get(id);
      const point = memberMotion.get(id);
      if (!isPlanDeviceLayout() && clusterContext === context && group && ids.has(group.id) && devices.some(device => device.id === id)
          && !reducedLabelMotion.matches && point && el.style.visibility !== 'hidden') {
        const opacity = Number(getComputedStyle(el).opacity);
        el.disabled = true;
        el.tabIndex = -1;
        el.setAttribute('aria-hidden', 'true');
        el.dataset.closing = 'true';
        el.style.pointerEvents = 'none';
        el.getAnimations().forEach(animation => animation.cancel());
        closingLabels.set(id, { el, leader, size: labelSizes.get(id), item: previous, groupId: group.id, start: performance.now(), point, opacity, context });
      } else { el.remove(); leader?.remove(); }
      labelEls.delete(id); labelItems.delete(id); labelSizes.delete(id);
      collectionControlsEls.get(id)?.remove(); collectionControlsEls.delete(id);
      labelLeaderEls.delete(id);
      memberMotion.delete(id);
    }
  }
  for (const item of items) {
    labelItems.set(item.id, item);
    let el = labelEls.get(item.id);
    if (el && el.dataset.kind !== item.kind) {
      el.remove(); labelEls.delete(item.id); el = null;
      collectionControlsEls.get(item.id)?.remove(); collectionControlsEls.delete(item.id);
    }
    if (!el) {
      el = document.createElement('button');
      el.className = "device-label";
      el.type = "button";
      el.dataset.id = item.id;
      el.dataset.kind = item.kind;
      el.dataset.deviceType = item.type || item.kind;
      if (item.floorId) el.dataset.floorId = item.floorId;
      if (item.kind === "collection") {
        const controls = document.createElement('div');
        controls.className = 'collection-label-controls'; controls.dataset.collectionId = item.id;
        controls.setAttribute('role', 'group'); controls.hidden = true;
        controls.addEventListener('pointerdown', event => event.stopPropagation());
        controls.addEventListener('click', event => event.stopPropagation());
        const actions = document.createElement('div');
        actions.className = 'collection-label-actions';
        actions.innerHTML = `
          <button type="button" data-collection-action="on" aria-label="全部开启">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2v10M6 5.5a9 9 0 1 0 12 0"/></svg><span>全开</span>
          </button>
          <button type="button" data-collection-action="off" aria-label="全部关闭">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2v6M18 5.5a9 9 0 0 1 2.35 9.85M5.5 6a9 9 0 0 0 12.85 12.6M2 2l20 20"/></svg><span>全关</span>
          </button>`;
        actions.addEventListener('click', event => {
          const button = event.target.closest('[data-collection-action]');
          if (!button || button.disabled || state.editMode) return;
          event.preventDefault(); event.stopPropagation();
          window.dispatchEvent(new CustomEvent('collection-control', {
            detail: { collectionId: item.id, on: button.dataset.collectionAction === 'on' },
          }));
        });
        controls.append(actions);
        const status = document.createElement('div'); status.className = 'collection-label-status';
        status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
        controls.append(status);
        collectionControlsEls.set(item.id, controls);
        el.addEventListener('pointerdown', event => {
          event.stopPropagation();
          if (event.button !== 0) return;
          delete el.dataset.suppressClick;
          const current = labelItems.get(item.id);
          if (isLabelInteractive(current) && canMoveCollection(item.id) && !state.viewTweening) {
            beginLabelDragHook(event, { kind: 'collection', id: item.id }, current.y);
          } else if (state.editMode && isLabelInteractive(current)) {
            forwardSelectionPress(event, () => el.click());
          }
        });
        el.addEventListener("click", (e) => {
          e.stopPropagation();
          if (e.detail && el.dataset.suppressClick === 'true') return;
          const current = labelItems.get(item.id);
          if (!isLabelInteractive(current)) return;
          if (state.editMode) {
            if (openCollectionPanelHook(item.id, { expanded: !current.expanded })) state.selectionSource = 'collection';
            return;
          }
          setPreviewCollection(current.expanded ? null : item.id);
        });
      } else bindDeviceControl(el, item);
      labelsEl.appendChild(el);
      if (item.kind === 'collection') labelsEl.appendChild(collectionControlsEls.get(item.id));
      labelEls.set(item.id, el);
      if (!isPlanDeviceLayout() && item.expandedMember && !reducedLabelMotion.matches) {
        el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220 });
      }
    }
    const focused = !!item.expandedMember;
    el.classList.toggle("expanded-light", focused);
    el.classList.remove("compact-device");
    el.classList.remove("collapsed-light");
    el.title = `${item.floorName ? item.floorName + ' · ' : ''}${item.name} · ${item.value}`;
    const shortcut = !state.editMode && !state.showAllFloors && hasPowerShortcut(item) && item.value !== '离线';
    const reading = shortcut && item.type === 'light' ? (item.on ? '已开启' : '已关闭') : item.value;
    el.setAttribute('aria-label', `${item.name}，${reading}${shortcut ? '。点击切换开关，长按打开详情' : ''}`);
    if (item.kind === "collection") {
      el.setAttribute('aria-expanded', String(!!item.expanded));
      if (state.editMode) {
        const hint = `${item.name}，合集共 ${item.count} 个设备，点击${item.expanded ? '收起' : '展开'}`;
        el.title = state.selectedCollectionId === item.id ? hint + '，拖动可移动合集标签' : hint;
        el.setAttribute('aria-label', hint);
      }
    }
    paintLabel(el, { ...item, cluster: item.kind === "collection", selected: item.kind === 'collection' ? item.id === state.selectedCollectionId : item.deviceId === state.selectedDeviceId });
    if (item.kind === 'collection') {
      const controls = collectionControlsEls.get(item.id);
      const actions = controls.querySelector('.collection-label-actions');
      const show = !!item.expanded && !state.editMode;
      const status = readCollectionControlStatusHook(item.id);
      controls.hidden = !show;
      controls.setAttribute('aria-label', `${item.name}批量控制`);
      actions.setAttribute('aria-busy', String(!!status.pending));
      for (const button of actions.querySelectorAll('button')) {
        const on = button.dataset.collectionAction === 'on';
        button.disabled = !show || !!status.pending || !(on ? status.onCount : status.offCount);
        button.classList.toggle('is-pending', !!status.pending && status.on === on);
        button.querySelector('span').textContent = status.pending && status.on === on ? (on ? '开启中' : '关闭中') : (on ? '全开' : '全关');
      }
      const feedback = controls.querySelector('.collection-label-status');
      const text = status.text || (Math.max(status.onCount, status.offCount) ? '' : '暂无可控制的设备');
      feedback.hidden = !show || !text;
      if (feedback.textContent !== text) feedback.textContent = text;
      feedback.title = status.detail || text;
      feedback.classList.toggle('warning', !!status.warning);
    }
    el.style.display = '';
    const interactive = isLabelInteractive(item);
    const handle = canGrabLight(item);
    el.classList.toggle('light-handle', handle);
    el.style.pointerEvents = interactive ? '' : 'none';
    el.tabIndex = interactive ? 0 : -1;
  }
  paintedStyle = undefined;
  markLightFeedbackDirty();
  syncModeEmptyState();
  requestRender();
  projectLabels();
}

export function updateLabel() { rebuildDeviceLabels(); }

export function updateAllLabels() { rebuildDeviceLabels(); }

function syncModeEmptyState() {
  document.getElementById("mode-empty-state")?.remove();
}

function overlaySize() {
  const rect = wrap.getBoundingClientRect();
  return { width: rect.width, height: rect.height };
}


function projectPoint(x, y, z, w, h) {
  _proj.set(x, y, z).project(camera);
  if (Math.abs(_proj.z) > 1) return null;
  return {
    x: (_proj.x * 0.5 + 0.5) * w,
    y: (-_proj.y * 0.5 + 0.5) * h,
  };
}

function placeScreenOverlay(el, point) {
  if (!el) return;
  el.style.visibility = point ? "visible" : "hidden";
  if (!point) return;
  el.style.left = '0px';
  el.style.top = '0px';
  el.style.translate = `${point.x}px ${point.y}px 0px`;
}

function updateOverflow(ids = []) {
  overflowIds = ids;
  let button = document.getElementById("device-label-overflow");
  if (!ids.length) {
    if (button) button.hidden = true;
    return;
  }
  if (!button) {
    button = document.createElement("button");
    button.id = "device-label-overflow";
    button.type = "button";
    button.className = "device-label-overflow edit-only";
    button.addEventListener("pointerdown", (event) => event.stopPropagation());
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      openDeviceList({ ids: overflowIds.slice(), title: "更多设备" });
    });
    wrap.appendChild(button);
  }
  button.hidden = false;
  button.textContent = `更多 ${ids.length}`;
  button.setAttribute("aria-label", `查看未显示的 ${ids.length} 个设备`);
}

export function placePlanMemberLeader(id, from, to) {
  placeLeader(labelLeaderEls.get(id), from, to);
}

function placeLeader(el, from, to) {
  if (!el || !from || !to) {
    if (el) el.style.visibility = "hidden";
    return;
  }
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  el.style.visibility = "visible";
  el.style.left = `${from.x}px`; el.style.top = `${from.y}px`;
  el.style.width = `${Math.hypot(dx, dy)}px`;
  el.style.transform = `rotate(${Math.atan2(dy, dx)}rad)`;
}

// Resolve drag handles, collection controls and labels in that order.
// Never use last frame's moved labels as obstacles.
function slot(layout, el, desired, size, radius, gap = 4) {
  const { blocked, viewport, navigating } = layout;
  const offset = navigating && !el.classList.contains('selected') && labelOffsets.get(el);
  const point = offset ? { x: desired.x + offset.x, y: desired.y + offset.y }
    : nearestLabel(desired, size, viewport, blocked, radius, gap);
  if (!offset) labelOffsets.set(el, point && { x: point.x - desired.x, y: point.y - desired.y });
  return point;
}

function guide(layout, el, anchor, point, size) {
  if (paintedStyle === 'leader') {
    if (point) placeLeaderFace(el, anchor, point, size);
    return;
  }
  if (!point || !anchor || Math.hypot(point.x - anchor.x, point.y - anchor.y) < 24) return;
  let line = guides.get(el);
  if (!line) {
    line = document.createElement('span');
    line.className = 'label-guide';
    line.dataset.labelId = el.dataset.id;
    line.setAttribute('aria-hidden', 'true');
    labelsEl.prepend(line);
    guides.set(el, line);
  }
  placeLeader(line, point, anchor);
  layout.guided.add(el);
}

function projectCollections(items, layout, smart) {
  const { width, height } = layout.viewport;
  const previous = new Map(collectionPoints);
  collectionPoints.clear();
  for (const group of items) {
    if (group.kind !== 'collection') continue;
    const el = labelEls.get(group.id);
    if (!el) continue;
    const anchor = projectPoint(group.x, group.y, group.z, width, height);
    if (!anchor) continue;
    const size = labelSizes.get(group.id);
    // The smart pass reserves discs first and fills in available captions.
    const box = smart ? { width: 48, height: 48 } : size;
    const pin = state.editMode && group.grounded ? { x: anchor.x, y: anchor.y - EDIT_LABEL_LIFT } : anchor;
    const desired = labelCenter(pin, paintedStyle, size, width);
    const before = previous.get(group.id);
    // Expanding suppresses siblings in preview. Do not snap back underneath
    // the finger just because a previously occupied position became free.
    const keep = !state.editMode && group.expanded && before &&
      before.origin.x === anchor.x && before.origin.y === anchor.y && before.style === paintedStyle;
    // Do not jump around obstacles under the pointer. Repack after drop.
    const dragging = before && getDeviceDragPreview(group);
    const center = dragging ? { x: before.visual.x + anchor.x - before.origin.x,
      y: before.visual.y + anchor.y - before.origin.y } : keep ? { x: before.x, y: before.y } :
      slot(layout, el, desired, box, 144, 5) || desired;
    const packedBySmart = smart && !state.expandedCollectionId;
    const visual = packedBySmart ? center : layout.glide.at(el, anchor, center);
    collectionPoints.set(group.id, { ...center, visual, origin: anchor, style: paintedStyle });
    layout.blocked.push(labelBox(center, box));
    if (!packedBySmart) guide(layout, el, anchor, visual, size);
  }
}

function placeDevice(layout, target) {
  const { el, size, type, leaderTarget = target } = target;
  const { viewport, blocked } = layout;
  const desired = labelCenter(target, paintedStyle, size, viewport.width);
  const readout = !state.editMode && type === 'sensor';
  // Leave the selected object's drag surface accessible as well as its label.
  const selected = layout.selection && el.classList.contains('selected');
  if (selected) blocked.push(layout.selection);
  // On a narrow canvas several devices may project onto the same patch of
  // ceiling. Search one row farther before falling back to an occupied spot.
  const compact = viewport.width <= 900;
  const center = slot(layout, el, desired, size, readout ? 244 : 96)
    || (!readout && (state.editMode || compact) && slot(layout, el, desired, size, 180))
    || (readout ? null : desired);
  if (selected) blocked.pop();
  const visual = selected ? center : layout.glide.at(el, target, center);
  placeScreenOverlay(el, visual);
  if (!center) return;
  blocked.push(labelBox(center, size));
  guide(layout, el, leaderTarget, visual, size);
}

function finishLabels(layout) {
  for (const [el, line] of guides) if (!layout.guided.has(el)) {
    line.remove();
    guides.delete(el);
  }
}

export function projectLabels({ cameraOnly = false } = {}) {
  const context = labelContext();
  if (clusterContext !== context) {
    clusterContext = context;
    smartLabels.clear();
    memberMotion.clear();
    guides.forEach(line => line.remove());
    guides.clear();
    collectionPoints.clear();
    lastLabelTime = settleUntil = stableFrames = 0;
    controlsAboveId = null;
    expandedLayout = null;
  }
  const { width: w, height: h } = overlaySize();
  if (!w || !h) return;
  const style = previewLabelStyle();
  if (style !== paintedStyle || narrowLabels !== (w <= 900)) refreshLabelFaces(style, w <= 900);
  const smart = style === 'smart' && !state.showAllFloors;
  // An orbit changes screen positions, not the world-space anchors. Scene
  // redraws and rebuildDeviceLabels always replace this single snapshot.
  // Never reuse it in the editor: a drag may move just one model or label.
  const cacheable = !state.editMode && !state.showAllFloors && !state.viewTweening;
  const reuse = cameraOnly && cacheable && previewAnchors?.context === context
    && previewAnchors.style === style && previewAnchors.expanded === state.expandedCollectionId;
  const savedItems = reuse ? previewAnchors.items : currentLabelItems();
  if (!reuse) previewAnchors = cacheable ? { context, style, expanded: state.expandedCollectionId, items: savedItems } : null;
  const items = !state.editMode ? savedItems : savedItems.map(item => {
    const preview = getDeviceDragPreview({ kind: item.kind, id: item.id });
    if (!preview) return item;
    // Dragging changes X/Z. The preview's Y is the installation height, not the label anchor.
    const devicePoint = item.devicePoint && { ...item.devicePoint,
      x: item.devicePoint.x + preview.x - item.x, z: item.devicePoint.z + preview.z - item.z };
    return { ...item, x: preview.x, z: preview.z, devicePoint };
  });
  projectLightDropGuide(items, w, h);
  for (const controls of collectionControlsEls.values()) placeScreenOverlay(controls, null);
  const collections = state.showAllFloors ? labelOrganization().collections : state.deviceCollections;
  const activeIds = new Set(items.map(item => item.id));
  for (const id of memberMotion.keys()) if (!activeIds.has(id)) memberMotion.delete(id);
  const now = performance.now();
  const dt = lastLabelTime ? (now - lastLabelTime) / 1000 : 0;
  const immediate = reducedLabelMotion.matches || state.transformDragging || document.body.classList.contains('device-dragging');
  // A slow GPU can leave a gap longer than the quiet period between two
  // camera frames. Reprojection and HA refreshes in the same frame don't
  // count as proof that the orbit has actually stopped.
  const frame = document.timeline?.currentTime ?? now;
  cameraProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const projectionChanged = cameraProjection.elements.some((value, i) => Math.abs(previousProjection.elements[i] - value) > 1e-5);
  if (projectionChanged) {
    previousProjection.copy(cameraProjection);
    if (lastLabelTime) settleUntil = now + 120;
    stableFrames = 0;
  } else if (frame !== lastFrame) stableFrames++;
  lastFrame = frame;
  const navigating = !immediate && settleUntil > 0 && (now < settleUntil || stableFrames < 3);
  const glide = beginGlide(context + ':' + style + ':' + state.viewMode, dt, immediate, navigating);
  lastLabelTime = now;
  const overflow = state.editMode ? [] : null;
  const chromeKey = `${w}:${h}:${state.editMode}:${state.selectedDeviceId || ''}:${!!state.selected}:${smart}`;
  if (labelChromeDirty || labelChrome?.key !== chromeKey) {
    const rect = wrap.getBoundingClientRect();
    const smartChrome = smart ? ', .ui-stage-head, #mode-tabs' : '';
    // Reserve the compact trigger, never the full-screen deck over the scene.
    const obstacles = [...document.querySelectorAll('.stage > #room-deck, #scene-deck, #room-deck-handle[aria-haspopup], #panel-dock, #editor-library, #view-switcher, #floor-rail, #edit-toolbar, #editor-topbar, #editor-floor-shortcuts, #selection-actions, #gizmo-bubble' + smartChrome)]
      .filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden' && !el.closest('details:not([open])'))
      .map(el => { const box = el.getBoundingClientRect(); return { left: box.left - rect.left, right: box.right - rect.left, top: box.top - rect.top, bottom: box.bottom - rect.top }; });
    const compact = window.matchMedia('(max-width: 900px)').matches;
    const landscape = compact && window.matchMedia('(max-height: 480px)').matches;
    const minX = compact ? (landscape ? 114 : 58) : 218;
    const maxY = h - (compact && !landscape ? 90 : 26);
    const space = state.editMode && visibleEditingRect();
    const bounds = space
      ? { left: space.left - rect.left + 58, right: space.right - rect.left - 58, top: space.top - rect.top + 26, bottom: space.bottom - rect.top - 26 }
      : { left: minX, right: w - 58, top: 78, bottom: maxY };
    const signature = JSON.stringify([bounds, obstacles]);
    labelChrome = { key: chromeKey, obstacles, bounds, signature,
      revision: (labelChrome?.revision || 0) + Number(labelChrome?.signature !== signature) };
    labelChromeDirty = false;
  }
  const { bounds } = labelChrome;
  const obstacles = labelChrome.obstacles.slice();
  let selection = null;
  // The selected model can move independently of the camera and fixed UI.
  // Reserve its live resize handles, including the invisible touch padding.
  if (state.editMode && state.selected) {
    const rect = wrap.getBoundingClientRect();
    const frame = document.querySelector('#selection-frame:not([hidden])');
    const box = frame?.querySelector('.selection-frame-box')?.getBoundingClientRect();
    if (box) selection = { left: box.left - rect.left, right: box.right - rect.left,
      top: box.top - rect.top, bottom: box.bottom - rect.top };
    for (const handle of frame?.querySelectorAll('.selection-resize-handle:not([hidden])') || []) {
      const box = handle.getBoundingClientRect();
      obstacles.push({ left: box.left - rect.left, right: box.right - rect.left,
        top: box.top - rect.top, bottom: box.bottom - rect.top });
    }
  }
  projectDevicePlaceholders(navigating, obstacles, glide);
  const markerSize = { width: DEVICE_PLACEHOLDER_SIZE, height: DEVICE_PLACEHOLDER_SIZE };
  for (const point of markerPositions.values()) obstacles.push({ ...labelBox(point, markerSize), marker: true });
  const placement = { viewport: { width: w, height: h }, blocked: obstacles, navigating, selection, glide, guided: new Set() };
  // Smart labels have their own final packing pass. Reserve the same UI,
  // but not the collection buttons that will themselves be packed.
  const targets = smart && !state.expandedCollectionId ? [] : null;
  const smartObstacles = targets && obstacles.slice();
  if (!targets) smartLabels.clear();
  projectCollections(items, placement, smart);
  let moving = navigating && (state.editMode || items.length > 0);
  const furniture = projectFurnitureLabels(placement.viewport, savedItems);
  if (isPlanDeviceLayout()) {
    // Plan members use their short names, not duplicate 3D cards.
    for (const [id, element] of labelEls) placeScreenOverlay(element, collectionPoints.get(id)?.visual);
    for (const element of labelLeaderEls.values()) placeLeader(element, null, null);
    for (const element of labelAnchorEls.values()) placeScreenOverlay(element, null);
    for (const closing of closingLabels.values()) { closing.el.remove(); closing.leader?.remove(); }
    closingLabels.clear(); memberMotion.clear();
    expandedLayout = controlsAboveId = null;
    finishLabels(placement);
    labelAnimating = moving || glide.moving;
    if (labelAnimating) requestFrame();
    updateOverflow([]);
    return;
  }
  const groupItem = items.find(item => item.kind === 'collection' && item.expanded);
  const groupPoint = groupItem && collectionPoints.get(groupItem.id)?.visual;
  const groupSize = groupItem && labelSizes.get(groupItem.id);
  const collectionObstacles = groupPoint && groupSize ? [...obstacles, {
    left: groupPoint.x - groupSize.width / 2 - 8, right: groupPoint.x + groupSize.width / 2 + 8,
    top: groupPoint.y - groupSize.height / 2 - 8, bottom: groupPoint.y + groupSize.height / 2 + 8,
  }] : obstacles;
  if (groupPoint && groupSize?.controlsWidth && groupPoint.x >= 0 && groupPoint.x <= w && groupPoint.y >= 0 && groupPoint.y <= h) {
    // Pin controls to the parent, keeping the previous side near the flip edge.
    const x = Math.max(groupSize.controlsWidth / 2 + 12, Math.min(w - groupSize.controlsWidth / 2 - 12, groupPoint.x));
    const below = groupPoint.y + groupSize.height / 2 + 6;
    const above = below + groupSize.controlsHeight > bounds.bottom - (controlsAboveId === groupItem.id ? 12 : 0);
    const y = above ? groupPoint.y - groupSize.height / 2 - 6 - groupSize.controlsHeight : below;
    controlsAboveId = above ? groupItem.id : null;
    placeScreenOverlay(collectionControlsEls.get(groupItem.id), { x, y });
    collectionObstacles.push({ left: x - groupSize.controlsWidth / 2 - 8, right: x + groupSize.controlsWidth / 2 + 8,
      top: y - 8, bottom: y + groupSize.controlsHeight + 8 });
  } else controlsAboveId = null;
  const memberIds = items.filter(item => item.expandedMember).map(item => item.id);
  const project = p => projectPoint(p.x, p.y, p.z, w, h);
  const memberPoint = item => project(item.devicePoint || item);
  const memberPreferred = new Map(savedItems.filter(item => item.expandedMember).map(item => {
    const point = project(item), endpoint = memberPoint(item);
    // Pack around the same height plane as standalone labels, but check
    // crossings against the actual devices, not that plane.
    return [item.id, point && endpoint ? { ...point, endpoint } : null];
  }).filter(([, point]) => point));
  // Keep offsets rigid during navigation. Recheck leader geometry once after
  // the camera settles, or immediately for a reduced-motion view change.
  // Pending device coordinates drive the leader and live marker, not the other
  // members' hit targets. Reallocate the cloud only after a committed move.
  const memberSignature = savedItems.filter(item => item.expandedMember)
    .map(item => [item.id, item.x, item.y, item.z, item.devicePoint]);
  const layoutKey = JSON.stringify([context, groupItem?.id, groupSize, memberSignature]);
  let previousBase = null;
  if (!groupPoint || !memberIds.length) expandedLayout = null;
  else {
    const fresh = expandedLayout?.key !== layoutKey;
    if (fresh) expandedLayout = { key: layoutKey, side: groupPoint.x < w / 2 ? 1 : -1, offsets: null };
    const layout = expandedLayout;
    if (!layout.offsets || layout.chromeRevision !== labelChrome.revision) {
      layout.offsets = arrangeCollection(memberIds, groupPoint, bounds, collectionObstacles, layout.side, memberPreferred);
      layout.chromeRevision = labelChrome.revision;
    } else previousBase = layout.base;
    let shift = translateCollection(layout.offsets, groupPoint, bounds, collectionObstacles);
    const checkLeaders = !navigating && (layout.wasNavigating || projectionChanged);
    layout.wasNavigating = navigating;
    const base = { x: groupPoint.x + shift.x, y: groupPoint.y + shift.y };
    if (!navigating && (!shift.valid || (checkLeaders && leadersObstructed(layout.offsets, base, memberPreferred)))) {
      layout.offsets = arrangeCollection(memberIds, groupPoint, bounds, collectionObstacles, layout.side, memberPreferred);
      shift = { x: 0, y: 0 };
      previousBase = null;
    }
    // Apply the velocity limit to the whole cloud once. Individual springs
    // only handle opening, reversing and changing slots; camera movement
    // cannot make independently clamped children shear away from each other.
    layout.base = stepLabelMotion(previousBase, { x: groupPoint.x + shift.x, y: groupPoint.y + shift.y }, dt, immediate);
    moving ||= layout.base.moving;
  }
  for (const item of items) {
    const el = labelEls.get(item.id);
    if (!el) continue;
    const group = item.kind === 'collection';
    const anchor = group ? collectionPoints.get(item.id) : item.expandedMember ? memberPoint(item) : project(item);
    placeScreenOverlay(labelAnchorEls.get(item.id), item.expandedMember && state.editMode ? anchor : null);
    if (!item.expandedMember) {
      memberMotion.delete(item.id);
      const size = labelSizes.get(item.id);
      const leaderTarget = item.devicePoint ? project(item.devicePoint) : undefined;
      const center = item.modelId && !item.label?.useModelHeight ? clearModelPin(anchor, leaderTarget) : anchor;
      if (!anchor) placeScreenOverlay(el, null);
      else if (targets) targets.push({ id: item.id, kind: item.kind, type: item.type, el, ...center, size, leaderTarget });
      else if (group) placeScreenOverlay(el, anchor.visual);
      else placeDevice(placement, { el, type: item.type, ...center, size, leaderTarget });
      if (!anchor || anchor.x < 0 || anchor.x > w || anchor.y < 0 || anchor.y > h) {
        overflow?.push(...(item.deviceIds || [item.deviceId]).filter(Boolean));
      }
      continue;
    }
    const offset = expandedLayout?.offsets.get(item.id);
    const target = offset && { x: expandedLayout.base.x + offset.x, y: expandedLayout.base.y + offset.y };
    if (!target) {
      placeScreenOverlay(el, null);
      placeLeader(labelLeaderEls.get(item.id), null, null);
      overflow?.push(...(item.deviceIds || [item.deviceId]).filter(Boolean));
      continue;
    }
    let previous = memberMotion.get(item.id);
    if (previous && previousBase) {
      previous = { ...previous,
        x: previous.x + (expandedLayout.base.x - previousBase.x),
        y: previous.y + (expandedLayout.base.y - previousBase.y) };
    }
    previous ??= collectionPoints.get(item.collectionId)?.visual;
    const point = stepLabelMotion(previous, target, dt, immediate);
    memberMotion.set(item.id, point);
    moving ||= point.moving;
    placeScreenOverlay(el, point);
    if (style === 'leader') placeLeaderFace(el, anchor, point, labelSizes.get(item.id));
    else placeLeader(labelLeaderEls.get(item.id), point, anchor);
    obstacles.push(labelBox(point, labelSizes.get(item.id)));
  }
  if (targets) {
    // Match fitCameraToLayout without rebuilding its 3D framing vectors on
    // every orbit/animation frame. Viewport changes replace labelChrome.
    if (labelChrome.floorBounds !== state.floorBounds || labelChrome.floorHeight !== state.floorHeight || !labelChrome.fit) {
      labelChrome.floorBounds = state.floorBounds;
      labelChrome.floorHeight = state.floorHeight;
      labelChrome.fit = framingDistanceForBounds(state.floorBounds, 0, undefined, w / h).sph.radius;
    }
    smartLabels.project([...targets, ...furniture], { width: w, height: h, obstacles: smartObstacles, revision: labelChrome.revision,
      zoom: labelChrome.fit / Math.max(.01, camera.position.distanceTo(orbit.target)) }, navigating, glide);
    moving ||= navigating;
  } else for (const target of furniture) placeDevice(placement, target);
  finishLabels(placement);
  // Closing nodes are non-interactive, but keep projecting their moving anchor.
  for (const [id, closing] of closingLabels) {
    const progress = Math.min(1, (now - closing.start) / 280);
    const group = collections.find(group => group.id === closing.groupId);
    if (progress >= 1 || reducedLabelMotion.matches || !group || closing.context !== context) {
      closing.el.remove(); closing.leader?.remove(); closingLabels.delete(id);
      continue;
    }
    const anchor = collectionPoints.get(closing.groupId)?.visual;
    if (anchor) closing.point = stepLabelMotion(closing.point, anchor, dt, immediate);
    closing.el.style.opacity = String(closing.opacity * (1 - progress));
    if (closing.leader) closing.leader.style.opacity = closing.el.style.opacity;
    placeScreenOverlay(closing.el, closing.point);
    const source = memberPoint(closing.item);
    if (closing.el.firstElementChild?.dataset.style === 'leader') placeLeaderFace(closing.el, source, closing.point, closing.size);
    else placeLeader(closing.leader, closing.point, source);
    moving = true;
  }
  labelAnimating = moving || glide.moving;
  if (labelAnimating) requestFrame();
  updateOverflow(overflow ? [...new Set(overflow)] : []);
}

export function syncDimsToggleUi() {}

export function setShowDims(_on) {
  state.showDims = false;
}

export function projectDimLabels() {}

export function refreshAreas() {
  if (canEditKind('device')) {
    for (const device of state.devices) assignDeviceArea(device, state.zones);
  }
  syncAreaList();
  rebuildZoneMeshes();
  document.dispatchEvent(new Event('deviceviewschange'));
  scheduleAutoSave();
}

function syncAreaListSelection() {
  const selected = state.editMode ? state.selectedZoneId : null;
  for (const button of document.querySelectorAll('#floor-area-list [data-area-id]')) {
    button.setAttribute('aria-current', String(button.dataset.areaId === selected));
  }
}

// Unresolved imports stay in the area list, never as floating labels.
export function syncAreaList() {
  const list = $('floor-area-list');
  if (!list) return;
  const items = document.createDocumentFragment();
  for (const [index, area] of state.zones.entries()) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.areaId = area.id;
    button.disabled = !canEditKind('zone');
    const title = document.createElement('span'), meta = document.createElement('small');
    title.textContent = area.name;
    button.classList.toggle('pending-area', !hasBoundary(area));
    if (hasBoundary(area)) button.style.setProperty('--area-edge', zoneEdgeColor(index));
    meta.textContent = hasBoundary(area) ? Math.abs(polygonArea(area.points)).toFixed(1) + ' m²' : '待确认';
    button.append(title, meta);
    items.append(button);
  }
  list.replaceChildren(items);
  list.parentElement.hidden = !state.zones.length;
  syncAreaListSelection();
}

export function getZone(id) {
  return (state.zones || []).find((z) => z.id === id);
}

function syncZoneFill(zone) {
  const color = $('zone-fill-color');
  const slider = $('zone-fill-transparency');
  const hex = zone.fillColor ?? AREA_FILL_COLOR;
  const transparency = zone.fillTransparency ?? AREA_FILL_TRANSPARENCY;
  if (color.value.toUpperCase() !== hex) color.value = hex;
  if (slider.valueAsNumber !== transparency) slider.value = transparency;
  $('zone-fill-value').value = transparency + '%';
  slider.setAttribute('aria-valuetext', transparency + '%');
  $('zone-fill-reset').disabled = !zone.fillColor && zone.fillTransparency === undefined;
}

function bindZoneFill() {
  const color = $('zone-fill-color');
  const slider = $('zone-fill-transparency');
  let editing = null;
  function apply(input) {
    const zone = getZone(state.selectedZoneId);
    if (!zone || !canEditKind('zone')) return;
    const next = input ? areaFillOverrides({ fillColor: color.value, fillTransparency: slider.valueAsNumber }) : {};
    if (zone.fillColor === next.fillColor && zone.fillTransparency === next.fillTransparency) return;
    // A drag or continuous color-picker update is a single undo operation.
    if (!input || editing?.input !== input || editing.zone !== zone) {
      pushUndo({ type: 'areaTransaction', value: captureAreas(state) });
      editing = input ? { input, zone } : null;
    }
    delete zone.fillColor;
    delete zone.fillTransparency;
    Object.assign(zone, next);
    syncZoneFill(zone);
    updateZoneFill(zone);
    scheduleAutoSave();
  }
  for (const input of [color, slider]) {
    input.addEventListener('input', () => apply(input));
    input.addEventListener('change', () => { apply(input); editing = null; });
    input.addEventListener('blur', () => { editing = null; });
  }
  $('zone-fill-reset').addEventListener('click', () => apply(null));
}

let syncZoneEnvironment;
export function syncZoneFields(zone) {
  const ready = hasBoundary(zone);
  const count = currentDeviceRecords().filter(device => device.room === zone.name).length;
  $('zone-panel-sub').textContent = ready
    ? Math.abs(polygonArea(zone.points)).toFixed(1) + ' m² · ' + count + ' 个设备'
    : '待确认 · 尚无边界';
  $('zone-hint').textContent = ready ? '拖动圆点调整拐角，拖动边线或方块平移整条边。设备按位置自动归区。'
    : '未能确定原边界。补画后将在区域中心显示名称，并按位置归入设备。';
  $('zone-draw-boundary').hidden = ready;
  $('zone-fill-color').closest('.field').hidden = !ready;
  $('zone-entity').closest('.field').hidden = !ready;
  $('zone-environment').hidden = !ready;
  $('zone-name').value = zone.name;
  syncZoneFill(zone);
  syncZoneEnvironment?.(zone);
  for (const chip of $('zone-presets').children) chip.setAttribute('aria-pressed', String(chip.dataset.name === zone.name));
}

export function openZonePanel(id) {
  const zone = getZone(id);
  if (!zone || !canEditKind('zone')) return;
  if (state.selectedZoneId !== id || state.selected || state.selectedDeviceId || state.selectedCollectionId) {
    deselectHook(false);
  }
  state.selectedZoneId = id;
  rebuildZoneMeshes();
  openExclusivePanel('zone-panel');
  syncZoneFields(zone);
}

export function closeZonePanel() {
  state.selectedZoneId = null;
  rebuildZoneMeshes();
  hidePanel("zone-panel");
}

function updateAreaAssignments(zone, name) {
  const manual = state.devices.filter(d => !followsPosition(d) && d.zoneId === zone.id);
  if (manual.length && !canEditKind('device')) {
    toast('此区域有手动归属的设备，' + kindEditHint('device'), 'warn');
    return false;
  }
  for (const device of manual) {
    device.room = name;
    if (!name) {
      delete device.zoneId;
      device.roomAuto = true;
    }
  }
  return true;
}

export function bindZonePanelUi(ha, startZoneBoundary) {
  syncZoneEnvironment = initZoneEnvironmentPanel({
    ha,
    onSecurityChange(zone, entityId) {
      if (entityId === (zone.entityId || null)) return;
      const before = captureAreas(state);
      zone.entityId = entityId;
      pushUndo({ type: 'areaTransaction', value: before });
      refreshAreas();
      toast(entityId ? '已绑定区域联动实体' : '改为区域内自动判定');
    },
    onChange(zone, key, entityId) {
      if (!canEditKind('zone') || getZone(state.selectedZoneId) !== zone || !Object.hasOwn(ZONE_BINDING_NAMES, key)) return;
      if (entityId && (!ha.ready || ha.status !== 'connected' || !matchesZoneEntity(key, ha.getState(entityId)))) {
        syncZoneEnvironment(zone);
        return;
      }
      if ((zone.environment?.[key] || null) === entityId) return;
      const before = captureAreas(state);
      if (entityId) (zone.environment ??= {})[key] = entityId;
      else {
        delete zone.environment[key];
        if (!Object.keys(zone.environment).length) delete zone.environment;
      }
      pushUndo({ type: 'areaTransaction', value: before });
      refreshAreas();
      syncZoneEnvironment(zone);
      toast(ZONE_BINDING_NAMES[key] + (entityId ? '已绑定' : '已恢复自动匹配'));
    },
  });
  const captionList = document.createElement('section');
  captionList.id = 'floor-areas';
  captionList.innerHTML = '<h3>本层区域</h3><div id="floor-area-list"></div>';
  $('editor-layout-tools').querySelector('.panel-body').append(captionList);
  document.addEventListener('editor-selection-change', syncAreaListSelection);
  $('floor-area-list').addEventListener('click', event => {
    const item = event.target.closest('[data-area-id]');
    if (!item || !canEditKind('zone')) return;
    setToolHook('select');
    document.dispatchEvent(new Event('editor-library-close'));
    openZonePanel(item.dataset.areaId);
  });
  document.addEventListener('device-edit-mode-change', () => requestAnimationFrame(syncAreaList));
  document.addEventListener('panel-shown', event => {
    if (event.detail.id === 'editor-layout-tools') syncAreaList();
  });
  $('zone-panel-close').addEventListener('click', closeZonePanel);
  bindZoneFill();
  const presets = $('zone-presets');
  $('zone-draw-boundary').addEventListener('click', () => startZoneBoundary(state.selectedZoneId));

  function rename(name) {
    const zone = getZone(state.selectedZoneId);
    if (!zone || !canEditKind('zone')) return;
    const next = name.trim();
    if (!next || state.zones.some(other => other !== zone && other.name === next)) {
      $('zone-name').value = zone.name;
      toast(next ? '本层已有同名区域，请换一个名称' : '区域名称不能为空', 'warn');
      return;
    }
    if (next !== zone.name) {
      const before = captureAreas(state);
      if (!updateAreaAssignments(zone, next)) {
        $('zone-name').value = zone.name;
        return;
      }
      zone.name = next;
      pushUndo({ type: 'areaTransaction', value: before });
      refreshAreas();
    }
    syncZoneFields(zone);
  }

  presets.addEventListener('click', event => {
    const button = event.target.closest('.chip');
    if (button) rename(button.dataset.name);
  });
  $('zone-name').addEventListener('change', event => rename(event.target.value));
  $('btn-delete-zone').addEventListener('click', async () => {
    const zone = getZone(state.selectedZoneId);
    if (!zone || !canEditKind('zone')) return;
    const message = hasBoundary(zone)
      ? '删除「' + zone.name + '」的边界、名称和区域联动？保留设备，所属区域将按位置重新计算。'
      : '删除待确认区域「' + zone.name + '」？保留设备，可撤销。';
    const sceneHint = state.sceneTags.some(tag => tag.zoneId === zone.id) ? '关联的场景将移回「本层场景」。' : '';
    const ok = await showConfirm(message + sceneHint, {
      title: '删除区域', confirmText: '删除', danger: true,
    });
    if (!ok || !canEditKind('zone') || getZone(state.selectedZoneId) !== zone) return;
    const before = captureAreas(state);
    if (!updateAreaAssignments(zone, '')) return;
    for (const tag of state.sceneTags) if (tag.zoneId === zone.id) delete tag.zoneId;
    state.zones = state.zones.filter(item => item !== zone);
    pushUndo({ type: 'areaTransaction', value: before });
    closeZonePanel();
    refreshAreas();
    toast('区域已删除，可撤销', 'success');
  });
}

export { nextId };
