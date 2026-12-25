/**
 * Three.js scene bootstrap: renderer, cameras, lights, groups, materials.
 */
import * as THREE from "three";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { normalizeModelPalette } from "./model-palette.js";
import { setFloorFinish, setFinishOpacity } from "./floor-finish.js";
import { state } from "./state.js";
import { areaCenter, hasBoundary } from './areas.js';
import { PreviewOrbitControls } from './preview-orbit.js';
import { styleTransformControls } from "./transform-style.js";
import { withCanvasLayers } from './canvas-layers.js';
import { InteriorMaterial, updateLightOcclusion } from './light-occlusion.js';
import { requestFrame } from './frame-loop.js';

export const canvas = document.getElementById("scene");
export const wrap = document.getElementById("canvas-wrap");
export const labelsEl = document.getElementById("labels");

export const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

export const scene = new THREE.Scene();
export const SCENE_BG = 0x101a2b;
scene.background = new THREE.Color(SCENE_BG);
scene.fog = new THREE.Fog(SCENE_BG, 38, 92);

function createEnvironment() {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  try { return pmrem.fromScene(room, 0.04).texture; }
  finally { pmrem.dispose(); room.dispose(); }
}
scene.environment = createEnvironment();
scene.environmentIntensity = 0.28;

/**
 * Keep fog beyond the working camera distance so zooming out does not darken the house.
 * @param {"plan"|"3d"|string} viewMode
 * @param {number} [nightFactor] 0 at noon … 1 at night
 */
export function applySceneFog(viewMode, nightFactor = 0) {
  if (!scene.fog) return;
  const night = Math.max(0, Math.min(1, nightFactor));
  if (viewMode === "plan") {
    scene.fog.near = 48;
    scene.fog.far = 140;
    return;
  }
  scene.fog.near = 48;
  scene.fog.far = 140 + night * 8;
}

export const perspCamera = new THREE.PerspectiveCamera(38, 1, 0.1, 200);
perspCamera.position.set(8.5, 9.5, 9.5);

export const orthoCamera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 200);
// The editor's perspective inset can render alongside the plan. Select
// opening details by camera, without changing visibility on the shared scene.
export const PLAN_EDGE_LAYER = 27;
export const PERSPECTIVE_EDGE_LAYER = 28;
orthoCamera.layers.enable(PLAN_EDGE_LAYER);
perspCamera.layers.enable(PERSPECTIVE_EDGE_LAYER);
orthoCamera.position.set(0, 40, 0);
orthoCamera.up.set(0, 0, -1);
orthoCamera.lookAt(0, 0, 0);

/** Active camera (swapped by view mode) */
export let camera = perspCamera;
export function setActiveCamera(cam) {
  camera = cam;
}

export const saved3d = {
  pos: new THREE.Vector3(8.5, 9.5, 9.5),
  target: new THREE.Vector3(0, 0.3, 0),
};

export const orbit = new PreviewOrbitControls(camera, canvas, state);
orbit.target.set(0, 0.3, 0);
orbit.enableDamping = true;
orbit.dampingFactor = 0.06;
orbit.minDistance = 4;
orbit.maxDistance = 36;
orbit.enablePan = false;
orbit.minPolarAngle = 0.92;
orbit.maxPolarAngle = 0.92;
orbit.update();

let renderDirty = true;
let cameraDirty = true;
const _lastCam = new THREE.Vector3();
const _lastTarget = new THREE.Vector3();

export function requestRender() {
  renderDirty = true;
  requestFrame();
}

export function setPlanPerfMode(plan) {
  renderer.shadowMap.enabled = !plan;
  renderer.shadowMap.needsUpdate = true;
  renderer.setPixelRatio(plan ? 1 : Math.min(window.devicePixelRatio || 1, 1.25));
  requestRender();
}

orbit.addEventListener("change", () => {
  cameraDirty = true;
  requestFrame();
});
canvas.addEventListener('webglcontextrestored', requestRender);

export const amb = new THREE.AmbientLight(0xb8c4d0, 0.42);
scene.add(amb);
export const hemi = new THREE.HemisphereLight(0xdce4ee, 0x2a3038, 0.32);
scene.add(hemi);
export const key = new THREE.DirectionalLight(0xf2f4f8, 0.55);
key.position.set(4, 16, 5);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
key.shadow.camera.near = 2;
key.shadow.camera.far = 40;
key.shadow.camera.left = -12;
key.shadow.camera.right = 12;
key.shadow.camera.top = 12;
key.shadow.camera.bottom = -12;
key.shadow.bias = -0.0004;
key.shadow.normalBias = 0.015;
key.shadow.radius = 4;
scene.add(key);
export const fill = new THREE.DirectionalLight(0xa8b4c4, 0.16);
fill.position.set(-7, 8, -4);
fill.castShadow = false;
scene.add(fill);
export const rim = new THREE.DirectionalLight(0xc8d0dc, 0.1);
rim.position.set(0, 6, -10);
rim.castShadow = false;
scene.add(rim);

export const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

export { matFloor } from "./floor-finish.js";
// Selection uses temporary clones; the unselected finishes never change
// when moving between the editor, the preview and the stacked floors.
export const matWall = new InteriorMaterial({
  transparent: true,
  depthWrite: false,
  depthTest: true,
  side: THREE.FrontSide,
  emissive: 0x657083, emissiveIntensity: 0.07,
  roughness: 0.44, metalness: 0.08, envMap: scene.environment, envMapIntensity: 0.11,
});
export const matWallEdge = new InteriorMaterial({
  color: 0xd2d5dc, emissive: 0xdce1ea, emissiveIntensity: 0.06,
  roughness: 0.15, metalness: 0.86, envMap: scene.environment, envMapIntensity: 0.5,
});

export const matOpeningFrame = new THREE.MeshBasicMaterial({
  vertexColors: true, transparent: true, depthWrite: false, toneMapped: false,
});
export const matOpeningPlan = matOpeningFrame.clone();

// The palette belongs to the entire layout.
export function applyModelPalette(value) {
  state.modelPalette = normalizeModelPalette(value);
  const { wall, floor } = state.modelPalette;
  const wallAlpha = (100 - wall.transparency) / 100;
  const floorAlpha = (100 - floor.transparency) / 100;
  matWall.color.set(wall.color);
  setFinishOpacity(matWall, wallAlpha);
  // Fade the silver cut line only for very transparent walls.
  setFinishOpacity(matWallEdge, Math.min(1, wallAlpha / .32));
  matOpeningFrame.opacity = matWallEdge.opacity * .49;
  matOpeningPlan.opacity = matWallEdge.opacity * .94;
  setFloorFinish(floor.color, floorAlpha);
  requestRender();
  document.dispatchEvent(new Event('model-palette-change'));
}

applyModelPalette(state.modelPalette);

export const home = new THREE.Group();
scene.add(home);
export const floorsGroup = new THREE.Group();
export const wallsGroup = new THREE.Group();
export const furnitureGroup = new THREE.Group();
export const zonesGroup = new THREE.Group();
floorsGroup.renderOrder = 0;
furnitureGroup.renderOrder = 1;
wallsGroup.renderOrder = 2;
zonesGroup.renderOrder = 3;
home.add(floorsGroup, wallsGroup, furnitureGroup, zonesGroup);
scene.onBeforeRender = (_renderer, _scene, camera) => updateLightOcclusion(home, wallsGroup, camera, state);

/** @type {Map<string, THREE.Object3D>} */
export const entities = new Map();

export const transform = new TransformControls(camera, canvas);
styleTransformControls(transform, canvas);
transform.setSize(0.85);
transform.visible = false;
transform.enabled = false;
if (typeof transform.getHelper === "function") {
  scene.add(transform.getHelper());
} else {
  scene.add(transform);
}

transform.addEventListener("dragging-changed", (e) => {
  state.transformDragging = e.value;
  orbit.enabled = !e.value;
  requestRender();
});

export const raycaster = new THREE.Raycaster();
export const pointer = new THREE.Vector2();

// A single line buffer covers both a segment and a closed rectangular outline.
export const previewGeom = new THREE.BufferGeometry().setFromPoints(Array.from({ length: 5 }, () => new THREE.Vector3()));
export const previewLine = new THREE.Line(
  previewGeom,
  new THREE.LineBasicMaterial({ color: 0x8de8c3, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false })
);
previewLine.renderOrder = 3;
previewLine.visible = false;
previewLine.frustumCulled = false;
scene.add(previewLine);

/** device point lights */
export const deviceLights = new Map();

let viewportFrame = null;
let viewportObserver = null;
let lastViewport = { width: 0, height: 0, ratio: 0 };
const viewportListeners = new Set();

export function onViewportResize(listener) {
  viewportListeners.add(listener);
  return () => viewportListeners.delete(listener);
}

export function scheduleResize() {
  if (viewportFrame !== null) return;
  viewportFrame = requestAnimationFrame(() => {
    viewportFrame = null;
    resize();
  });
}

export function initViewportSizing() {
  if (viewportObserver) return;
  viewportObserver = new ResizeObserver(scheduleResize);
  viewportObserver.observe(wrap);
  window.addEventListener("resize", scheduleResize, { passive: true });
  window.visualViewport?.addEventListener("resize", scheduleResize, { passive: true });
  scheduleResize();
}

function keepSelectionVisible() {
  // A preview card can stay open through a landscape/portrait change.
  // Recentring on its device would silently move the 3D orbit pivot.
  if (!state.editMode && state.viewMode === '3d') return;
  if (state.transformDragging || state.viewTweening || state.showAllFloors) return;
  const point = new THREE.Vector3();
  if (state.selected?.getWorldPosition) state.selected.getWorldPosition(point);
  else {
    const device = state.devices.find(dev => dev.id === state.selectedDeviceId);
    const zone = state.zones.find(zone => zone.id === state.selectedZoneId && hasBoundary(zone));
    const item = device || (zone && areaCenter(zone.points));
    if (!item || !Number.isFinite(item.x) || !Number.isFinite(item.z)) return;
    point.set(item.x, item.y || 0.3, item.z);
  }
  camera.updateMatrixWorld();
  const projected = point.clone().project(camera);
  if (projected.z < -1 || projected.z > 1) return;
  const safe = projected.clone();
  safe.x = THREE.MathUtils.clamp(safe.x, -0.76, 0.76);
  safe.y = THREE.MathUtils.clamp(safe.y, -0.76, 0.76);
  if (safe.distanceToSquared(projected) < 1e-8) return;
  if (camera.isPerspectiveCamera) {
    orbit.shiftProjection((safe.x - projected.x) * canvas.clientWidth / 2,
      (projected.y - safe.y) * canvas.clientHeight / 2);
    return;
  }
  const correction = point.sub(safe.unproject(camera));
  camera.position.add(correction);
  orbit.target.add(correction);
  orbit.update();
}

export function resize() {
  const { clientWidth: w, clientHeight: h } = wrap;
  if (w < 1 || h < 1) return false;
  const ratio = state.viewMode === "plan" ? 1 : Math.min(window.devicePixelRatio || 1, 1.25);
  const changed = lastViewport.width !== w || lastViewport.height !== h || lastViewport.ratio !== ratio;
  perspCamera.aspect = w / h;
  perspCamera.updateProjectionMatrix();
  const halfH = state.orthoHalfHeight;
  const halfW = halfH * w / h;
  orthoCamera.left = -halfW;
  orthoCamera.right = halfW;
  orthoCamera.top = halfH;
  orthoCamera.bottom = -halfH;
  orthoCamera.updateProjectionMatrix();
  if (changed) {
    const previousAspect = lastViewport.height ? lastViewport.width / lastViewport.height : null;
    lastViewport = { width: w, height: h, ratio };
    if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
    renderer.setSize(w, h, false);
    keepSelectionVisible();
    for (const listener of viewportListeners) listener({ width: w, height: h, previousAspect });
  }
  requestRender();
  return changed;
}

export function renderFrame(force = false) {
  return !!drawScene({ sceneChanged: force });
}

// The directional shadow lives in light space. A pure orbit or a change
// to non-casting effects needs the colour pass only. Every scene edit,
// floor transition, moving caster or explicit render invalidates the map.
export function drawScene({ sceneChanged = false, effectsChanged = false } = {}) {
  const orbitActive = !state.transformDragging && !state.viewTweening;
  if (orbitActive) orbit.update();
  const camMoved = _lastCam.distanceToSquared(camera.position) > 1e-10 || _lastTarget.distanceToSquared(orbit.target) > 1e-10;
  if (camMoved) {
    _lastCam.copy(camera.position);
    _lastTarget.copy(orbit.target);
    cameraDirty = true;
  }
  const updateScene = renderDirty || sceneChanged || state.viewTweening;
  const project = updateScene || cameraDirty;
  // Below the existing movement threshold, settle the residual deltas
  // instead of carrying imperceptible inertia into the next gesture.
  if (!project && orbitActive && orbit.enabled && orbit.enableDamping) orbit.stopDamping();
  if (!project && !effectsChanged) return null;
  renderDirty = cameraDirty = false;
  // Reveal the shared CSS backdrop without mutating the scene between frames.
  const background = scene.background;
  const shadows = renderer.shadowMap;
  const auto = shadows.autoUpdate;
  try {
    if (!updateScene && key.shadow.map) shadows.autoUpdate = false;
    scene.background = null;
    withCanvasLayers({ floorsGroup, wallsGroup, zonesGroup, furnitureGroup }, () => renderer.render(scene, camera));
  } finally {
    scene.background = background;
    shadows.autoUpdate = auto;
  }
  if (updateScene) return 'scene';
  return project ? 'camera' : 'effects';
}
