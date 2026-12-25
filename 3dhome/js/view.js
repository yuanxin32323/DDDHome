/**
 * Plan (ortho top-down) vs 3D perspective view mode.
 */
import * as THREE from "three";
import { state } from "./state.js";
import { DRAW_TOOLS } from "./constants.js";
import { floorFramingHeight } from './floor-height.js';
import { toast } from "./utils.js";
import {
  setActiveCamera,
  perspCamera,
  orthoCamera,
  orbit,
  transform,
  saved3d,
  resize,
  applySceneFog,
  setPlanPerfMode,
  requestRender,
  wrap,
} from "./scene.js";
import { computeBoundsFromWalls } from "./entities.js";

let viewTween = null;
const floorViews = new Map();
let isTemporaryView = () => false;
export function setTemporaryViewGuard(guard) { isTemporaryView = guard; }

export function clearViewSessions() {
  floorViews.clear();
  orbit.resetPan({ both: true });
}
export function resetFloorViewSession(floorId, { resetPan = true } = {}) {
  floorViews.delete(floorId);
  if (resetPan) orbit.resetPan({ both: true });
}

export function captureFloorView() {
  if (!state.activeFloorId || state.showAllFloors || viewTween || isTemporaryView()) return;
  const views = floorViews.get(state.activeFloorId) || {};
  const camera = state.viewMode === "plan" ? orthoCamera : perspCamera;
  views[state.viewMode] = {
    pos: camera.position.clone(), target: orbit.target.clone(),
    zoom: camera.zoom, halfHeight: state.orthoHalfHeight, up: camera.up.clone(),
  };
  floorViews.set(state.activeFloorId, views);
}

export function floorCameraPose(floorId) {
  const view = floorViews.get(floorId)?.["3d"];
  return view ? {
    target: view.target.clone(), pos: view.pos.clone(),
    sph: new THREE.Spherical().setFromVector3(view.pos.clone().sub(view.target)),
  } : null;
}

export function restoreFloorView() {
  const view = floorViews.get(state.activeFloorId)?.[state.viewMode];
  if (!view) { fitCameraToLayout(); return; }
  const camera = state.viewMode === "plan" ? orthoCamera : perspCamera;
  camera.position.copy(view.pos);
  if (view.up) camera.up.copy(view.up);
  camera.zoom = view.zoom;
  orbit.target.copy(view.target);
  if (state.viewMode === "plan") state.orthoHalfHeight = view.halfHeight;
  else orbit.maxDistance = Math.max(36, view.pos.distanceTo(view.target) + 1);
  camera.updateProjectionMatrix();
  resize();
  orbit.update();
  requestRender();
}

export function interruptViewTransition() {
  const tween = viewTween;
  if (!tween) return;
  viewTween = null;
  state.viewTweening = false;
  tween.done();
}

export function isViewTweening() {
  return !!viewTween;
}

// Short ramps at both ends, constant speed through the middle.
export function cameraProgress(t) {
  const ramp = .16;
  const edge = Math.min(t, 1 - t);
  const p = (edge < ramp ? edge * edge / (2 * ramp) : edge - ramp / 2) / (1 - ramp);
  return t < .5 ? p : 1 - p;
}

export function tickViewTween(now = performance.now()) {
  const tween = viewTween;
  if (!tween) return false;
  const direction = state.viewMode === 'plan' ? 1 : -1;
  // A slow first paint (e.g. a newly enabled shader) should not skip the move.
  const elapsed = THREE.MathUtils.clamp(now - tween.last, 0, tween.duration / 15);
  tween.last = now;
  tween.progress = THREE.MathUtils.clamp(tween.progress + direction * elapsed / tween.duration, 0, 1);
  const t = tween.progress;
  tween.update(cameraProgress(t));
  if (direction > 0 ? t === 1 : t === 0) interruptViewTransition();
  return true;
}

export function applyPlanOrbitSettings() {
  orbit.enabled = true;
  orbit.enableRotate = !state.editMode;
  orbit.enablePan = true;
  orbit.screenSpacePanning = true;
  orbit.minDistance = 0.5;
  orbit.maxDistance = 200;
  orbit.minPolarAngle = 0;
  orbit.maxPolarAngle = 0;
  orbit.minZoom = 0.25;
  orbit.maxZoom = 8;
  // Plan default: left/right pan, wheel zoom. Draw tools steal left via syncOrbitMouseForTool.
  orbit.mouseButtons = {
    LEFT: THREE.MOUSE.PAN,
    MIDDLE: THREE.MOUSE.DOLLY,
    RIGHT: -1,
  };
  orbit.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };
  syncOrbitMouseForTool();
}

export const ORBIT_PHI = Math.PI / 4;
export const STACK_PHI = THREE.MathUtils.degToRad(70);

export function apply3dOrbitSettings() {
  orbit.enabled = true;
  orbit.enableRotate = true;
  orbit.enablePan = true;
  orbit.screenSpacePanning = false;
  orbit.minDistance = 4;
  orbit.maxDistance = 36;
  orbit.minPolarAngle = THREE.MathUtils.degToRad(35);
  orbit.maxPolarAngle = STACK_PHI;
  orbit.mouseButtons = {
    LEFT: THREE.MOUSE.ROTATE,
    MIDDLE: THREE.MOUSE.PAN,
    RIGHT: THREE.MOUSE.PAN,
  };
  orbit.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
  syncOrbitMouseForTool();
}

/** Left-click is drawing / placing while edit tools own the pointer. */
export function syncOrbitMouseForTool() {
  const rightPan = state.editMode && DRAW_TOOLS.includes(state.currentTool);
  const placeTools = ["furniture", "device"];
  const leftOwned =
    state.editMode &&
    (DRAW_TOOLS.includes(state.currentTool) || placeTools.includes(state.currentTool));

  if (state.viewMode === "plan") {
    // Always keep pan/zoom available; steal left only while a draw/place tool is active.
    orbit.enablePan = true;
    orbit.mouseButtons.MIDDLE = THREE.MOUSE.DOLLY;
    orbit.mouseButtons.RIGHT = rightPan || !state.editMode ? THREE.MOUSE.PAN : -1;
    orbit.enableRotate = !state.editMode;
    orbit.mouseButtons.LEFT = leftOwned ? -1 : state.editMode ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
    orbit.touches.ONE = leftOwned ? -1 : state.editMode ? THREE.TOUCH.PAN : THREE.TOUCH.ROTATE;
    orbit.touches.TWO = THREE.TOUCH.DOLLY_PAN;
    return;
  }

  // 3D navigation keeps the right button even when the tool owns the left.
  orbit.mouseButtons.MIDDLE = THREE.MOUSE.PAN;
  orbit.mouseButtons.RIGHT = THREE.MOUSE.PAN;
  orbit.mouseButtons.LEFT = leftOwned ? -1 : THREE.MOUSE.ROTATE;
  orbit.touches.ONE = leftOwned ? -1 : THREE.TOUCH.ROTATE;
  orbit.touches.TWO = THREE.TOUCH.DOLLY_PAN;
}

function setPlanRendering(plan) {
  applySceneFog(plan ? "plan" : "3d");
  setPlanPerfMode(plan);
}

export function canUsePlanView() {
  return !state.showAllFloors || state.floorsStore.length <= 1;
}

export function syncViewUi() {
  // The button reports the destination immediately. Preview labels change
  // style halfway through the move, while their two layouts are faded out.
  if (!viewTween || state.editMode) document.body.classList.toggle("view-plan", state.viewMode === "plan");
  const planOk = canUsePlanView();
  document.body.classList.toggle("plan-locked", !planOk);
  document.querySelectorAll(".view-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.view === state.viewMode);
    if (b.dataset.view === "plan") {
      b.disabled = !planOk;
      b.title = planOk ? "平面视图" : "全楼层预览时不可切换平面，请先选择单层";
    }
  });
}

export function fitCameraToLayout() {
  interruptViewTransition();
  orbit.stopDamping();
  const b = computeBoundsFromWalls() || state.floorBounds;
  if (state.viewMode === "plan") {
    let cx = 0,
      cz = 0,
      span = 10;
    if (b) {
      cx = (b.minX + b.maxX) / 2;
      cz = (b.minZ + b.maxZ) / 2;
      const w = Math.max(2, b.maxX - b.minX);
      const d = Math.max(2, b.maxZ - b.minZ);
      const aspect = Math.max(0.01, wrap.clientWidth / Math.max(1, wrap.clientHeight));
      span = Math.max(w / aspect, d) / (2 * 0.76);
    }
    state.orthoHalfHeight = span;
    orthoCamera.zoom = 1;
    orthoCamera.position.set(cx, 40, cz);
    orthoCamera.up.set(0, 0, -1);
    orbit.target.set(cx, 0, cz);
    resize();
    orbit.object = orthoCamera;
    orbit.update();
    return;
  }
  orbit.resetPan();
  if (!b) {
    perspCamera.position.set(8.5, 9.5, 9.5);
    orbit.target.set(0, 0.3, 0);
    orbit.update();
    return;
  }
  const pose = framingDistanceForBounds(b);
  orbit.maxDistance = Math.max(36, pose.sph.radius + 1);
  perspCamera.position.copy(pose.pos);
  orbit.target.copy(pose.target);
  orbit.update();
}

// Preserve orbital direction and the user's zoom relative to the fitted house
// across viewport changes. A focused object or transition owns its own pose.
export function reframePreview({ width, height, previousAspect }) {
  if (!previousAspect || state.editMode || state.viewMode !== '3d' || state.showAllFloors ||
      state.viewTweening || isTemporaryView() || !orbit.enabled) return;
  const aspect = width / height;
  if (Math.abs(aspect - previousAspect) < .001) return;
  const b = computeBoundsFromWalls() || state.floorBounds;
  if (!b) return;
  const offset = perspCamera.position.clone().sub(orbit.target);
  const previous = framingDistanceForBounds(b, 0, undefined, previousAspect);
  const next = framingDistanceForBounds(b, 0, undefined, aspect);
  offset.multiplyScalar(next.sph.radius / previous.sph.radius);
  orbit.maxDistance = Math.max(36, next.sph.radius + 1, offset.length());
  perspCamera.position.copy(orbit.target).add(offset);
  orbit.update();
}

export function framingDistanceForBounds(b, extraH = 0, height = floorFramingHeight({ floorHeight: state.floorHeight }), aspectOverride, phi = ORBIT_PHI) {
  const cx = b ? (b.minX + b.maxX) / 2 : 0;
  const cz = b ? (b.minZ + b.maxZ) / 2 : 0;
  const w = b ? Math.max(2, b.maxX - b.minX) : 8;
  const d = b ? Math.max(2, b.maxZ - b.minZ) : 8;
  const h = Math.max(2.4, extraH + height);
  const vFov = THREE.MathUtils.degToRad(perspCamera.fov);
  const aspect = aspectOverride ?? Math.max(0.01, wrap.clientWidth / Math.max(1, wrap.clientHeight));
  const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
  const theta = Math.PI / 5;
  const direction = new THREE.Vector3().setFromSpherical(new THREE.Spherical(1, phi, theta));
  const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), direction).normalize();
  const up = new THREE.Vector3().crossVectors(direction, right).normalize();
  const target = new THREE.Vector3(cx, h / 2, cz);
  let dist = 4;
  // Fit the projected box corners, including their perspective depth.
  for (const x of [-w / 2, w / 2]) for (const y of [-h / 2, h / 2]) for (const z of [-d / 2, d / 2]) {
    const corner = new THREE.Vector3(x, y, z);
    const depth = corner.dot(direction);
    dist = Math.max(dist, depth + Math.abs(corner.dot(right)) / (Math.tan(hFov / 2) * 0.88),
      depth + Math.abs(corner.dot(up)) / (Math.tan(vFov / 2) * 0.88));
  }
  const sph = new THREE.Spherical(dist, phi, theta);
  const offset = new THREE.Vector3().setFromSpherical(sph);
  return { sph, target, pos: target.clone().add(offset) };
}

const DEFAULT_FOV = 38;
const VIEW_UP = new THREE.Vector3(0, 1, 0);
// Morph the actual saved cameras instead of approximating the plan with
// an almost-vertical perspective lens. Both endpoints stay usable on reversal.
function beginViewTween(sourceTarget) {
  const toPlan = state.viewMode === 'plan';
  const target = orbit.target.clone();
  const center3d = toPlan ? sourceTarget : target;
  const centerPlan = toPlan ? target : sourceTarget;
  const radius = center3d.distanceTo(perspCamera.position);
  const altitude = centerPlan.distanceTo(orthoCamera.position);
  const bridge = perspCamera.clone();
  const center = new THREE.Vector3();
  const mix = THREE.MathUtils.lerp;
  const p = perspCamera.projectionMatrix.elements;
  const o = orthoCamera.projectionMatrix.elements;
  const matrix = bridge.projectionMatrix.elements;
  const preview = !state.editMode;
  state.viewTweening = true;
  orbit.enabled = false;
  setActiveCamera(bridge);
  document.body.classList.toggle('view-morph', true);
  viewTween = {
    progress: toPlan ? 0 : 1, last: performance.now(), duration: 560,
    update(t) {
      const distance = mix(radius, altitude, t);
      center.lerpVectors(center3d, centerPlan, t);
      bridge.quaternion.slerpQuaternions(perspCamera.quaternion, orthoCamera.quaternion, t);
      bridge.position.set(0, 0, distance).applyQuaternion(bridge.quaternion).add(center);
      // Homogeneous w is 1 on the focus plane for either projection. Blend
      // its visible scale separately so changing altitude cannot cause a zoom dip.
      for (let i = 0; i < 16; i++) matrix[i] = mix(p[i] / distance, o[i], t);
      matrix[0] = mix(p[0] / radius, o[0], t);
      matrix[5] = mix(p[5] / radius, o[5], t);
      bridge.projectionMatrixInverse.copy(bridge.projectionMatrix).invert();
      document.body.style?.setProperty('--plan-progress', String(t));
      if (preview) document.body.classList.toggle('view-plan', t >= .5);
    },
    done() {
      const plan = state.viewMode === 'plan';
      const camera = plan ? orthoCamera : perspCamera;
      orbit.target.copy(plan ? centerPlan : center3d);
      setActiveCamera(camera);
      orbit.object = transform.camera = camera;
      if (plan !== toPlan) {
        if (plan) applyPlanOrbitSettings();
        else {
          apply3dOrbitSettings();
          orbit.maxDistance = Math.max(36, radius + 1);
        }
        setPlanRendering(plan);
        resize();
      }
      orbit.enabled = true;
      document.body.classList.toggle('view-plan', plan);
      document.body.classList.toggle('view-morph', false);
      document.body.style?.removeProperty('--plan-progress');
      requestRender();
    },
  };
  viewTween.update(viewTween.progress);
  requestRender();
}

function applyPlanCamera(fit) {
  setActiveCamera(orthoCamera);
  orbit.object = orthoCamera;
  transform.camera = orthoCamera;
  applyPlanOrbitSettings();
  setPlanRendering(true);
  orthoCamera.up.set(0, 0, -1);
  if (fit) fitCameraToLayout();
  else {
    const t = orbit.target;
    orthoCamera.position.set(t.x, 40, t.z);
    orthoCamera.lookAt(t.x, 0, t.z);
    resize();
    orbit.update();
  }
}

function apply3dCamera(fit, opts) {
  setActiveCamera(perspCamera);
  orbit.object = perspCamera;
  transform.camera = perspCamera;
  perspCamera.fov = DEFAULT_FOV;
  perspCamera.up.copy(VIEW_UP);
  perspCamera.updateProjectionMatrix();
  apply3dOrbitSettings();
  setPlanRendering(false);
  if (fit && opts.forceFit) fitCameraToLayout();
  else {
    restoreFloorView();
  }
}

/**
 * @param {"plan"|"3d"} mode
 * @param {{ fit?: boolean, silent?: boolean, forceFit?: boolean }} [opts]
 */
export function setViewMode(mode, opts = {}) {
  const next = mode === "plan" ? "plan" : "3d";
  if (viewTween && !opts.instant && !opts.forceFit) {
    state.viewMode = next;
    syncViewUi();
    return;
  }
  interruptViewTransition();
  if (next === "plan" && !canUsePlanView()) {
    if (!opts.silent) toast("全楼层预览时不可切换平面，请先选择单层", "warn");
    syncViewUi();
    return;
  }
  if (next === state.viewMode) {
    if (opts.fit) fitCameraToLayout();
    return;
  }

  if (state.viewMode === "3d" && next === "plan") {
    saved3d.pos.copy(perspCamera.position);
    saved3d.target.copy(orbit.target);
  }
  captureFloorView();
  orbit.stopDamping();
  state.viewMode = next;
  const fit = opts.forceFit || !floorViews.get(state.activeFloorId)?.[next];

  const sourceTarget = orbit.target.clone();
  const animate = !opts.instant && !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (next === 'plan') {
    applyPlanCamera(fit);
    if (!fit) restoreFloorView();
  } else apply3dCamera(fit, opts);
  if (animate) beginViewTween(sourceTarget);

  syncViewUi();
  resize();
  const touchInput = document.body.classList.contains('touch-input');
  if (!opts.silent) {
    toast(touchInput
      ? (state.viewMode === 'plan' && state.editMode ? '平面视图：空白处单指平移 · 双指平移和缩放' : '单指旋转视角 · 双指平移和缩放')
      : state.viewMode === "plan" ? (state.editMode ? "平面视图：拖拽平移 · 滚轮缩放" : "平面视图：左键水平旋转 · 右键平移 · 滚轮缩放") : "3D 视图：左键旋转 · 右键平移 · 滚轮缩放");
  }
  if (state.editMode) {
    const hint = document.getElementById("hint");
    if (hint) {
      hint.textContent =
        touchInput ? '选中后单指拖动对象 · 双指平移和缩放视角' : state.viewMode === "plan"
          ? "平面绘图：空白处拖拽平移 · 滚轮缩放 · 左侧工具画墙/放家具"
          : "3D 编辑：左键旋转 · 右键平移户型与中轴 · 选中后可拖移对象";
    }
  }
}
